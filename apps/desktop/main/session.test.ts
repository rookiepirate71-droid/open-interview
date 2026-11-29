import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Rubric } from "../../../packages/shared/src/rubric";
import type {
  CompetencyJudge,
  JudgeInput,
} from "../../../packages/engine/src/scoreInterview";
import type { VoiceTurnDependencies } from "../../../packages/engine/src/runVoiceTurn";
import { createSession, type SessionDependencies } from "./session";
import { directiveCompetencyId, type QuestionDirective } from "../../../packages/engine/src/interviewFlow";
import { FileSessionStore } from "./sessionStore";
import type { SessionRecord, SessionRouteAudit } from "../../../packages/shared/src/persistence";
import type { InterviewBrain } from "../../../packages/shared/src/desktopApi";

function competency(id: string, weight: number): Rubric["competencies"][number] {
  return {
    id,
    name: `${id} competency`,
    weight,
    signals: [`${id} signal one`, `${id} signal two`, `${id} signal three`],
    questions: [{ text: `About ${id}, first?` }, { text: `About ${id}, again?` }],
    anchors: {
      "1": `${id} worst`,
      "2": `${id} weak`,
      "3": `${id} fine`,
      "4": `${id} good`,
      "5": `${id} best`,
    },
  };
}

const rubric: Rubric = {
  $id: "rubric.v1",
  role: "Fixture",
  level: "mid",
  duration_minutes: 20,
  competencies: [competency("a", 60), competency("b", 40)],
  rules: { max_followups_per_competency: 1, must_cover: [] },
};

type Harness = {
  session: ReturnType<typeof createSession>;
  asked: Array<string | undefined>;
  transcribed: string[];
  judgeCalls: JudgeInput[];
  seenBrains: InterviewBrain[];
  judgeBrains: InterviewBrain[];
  replyPrompts: Array<string | undefined>;
  openingPrompts: Array<string | undefined>;
  scoringPrompts: Array<string | undefined>;
  /** Every text handed to speech synthesis, in order. */
  synthesized: string[];
  releaseInterviewer: () => void;
};

function harness(
  options: {
    installed?: string[];
    judge?: CompetencyJudge;
now?: () => number;
    holdInterviewer?: boolean;
    failFirstTurn?: boolean;
    failClosingSpeech?: boolean;
    /** Speech output dies at some point in the interview. */
    speechFailure?: () => boolean;
    saveCompleted?: (record: SessionRecord) => Promise<void>;
    routeAudit?: (brain: InterviewBrain) => SessionRouteAudit[];
    unloadBrain?: (brain: InterviewBrain) => Promise<void>;
    installedProviders?: string[];
    ttsAudio?: Uint8Array;
    openingMode?: "introduction" | "competency";
  } = {},
): Harness {
  const asked: Array<string | undefined> = [];
  const transcribed: string[] = [];
  const judgeCalls: JudgeInput[] = [];
  const seenBrains: InterviewBrain[] = [];
  const judgeBrains: InterviewBrain[] = [];
  const replyPrompts: Array<string | undefined> = [];
  const openingPrompts: Array<string | undefined> = [];
  const scoringPrompts: Array<string | undefined> = [];
  const synthesized: string[] = [];
  let releaseInterviewer = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseInterviewer = resolve;
  });
  let turns = 0;

  const providers: VoiceTurnDependencies = {
speechToText: {
      async transcribe() {
        transcribed.push("I measured the query.");
        return { text: "I measured the query." };
      },
    },
interviewer: {
      async respond(_messages, { directive, systemPrompt } = {}) {
        const competencyId = directive
          ? directiveCompetencyId(directive)
          : undefined;
        if (competencyId) asked.push(competencyId);
        replyPrompts.push(systemPrompt);
        turns += 1;
        if (options.failFirstTurn && turns === 1) {
          throw new Error("the local model did not answer");
        }
        if (options.holdInterviewer) {
          await gate;
        }
        return directive?.type === "project_probe"
          ? "Project follow-up?"
          : `Reply about ${competencyId ?? directive?.type ?? "wrap up"}?`;
      },
    },
    textToSpeech: {
      async synthesize(text: string) {
        synthesized.push(text);
        // The closing line is spoken after a confirmed end; failing it stands
        // in for the voice engine being unreachable at the worst moment.
        if (
          options.speechFailure?.() ||
          (options.failClosingSpeech &&
            /thank you|interview is|that is all/i.test(text))
        ) {
          throw new Error("Piper did not answer");
        }
        return options.ttsAudio ?? new Uint8Array([1]);
      },
    },
  };

  const dependencies: SessionDependencies = {
    openingMode: options.openingMode ?? "competency",
    resolveRubric: async () => ({ rubric, versionId: "version-1" }),
    assertBrainReady: async (brain) => {
      seenBrains.push(brain);
      if (brain.kind === "local") {
        const installed = options.installed ?? ["local-test-model"];
        if (!installed.includes(brain.model)) {
          throw new Error(`"${brain.model}" is not installed on this device.`);
        }
        return;
      }
      const providers = options.installedProviders ?? ["cloud-brain"];
      if (!providers.includes(brain.providerId)) {
        throw new Error(`"${brain.providerId}" is not configured.`);
      }
    },
    providersFor: () => providers,
    ...(options.saveCompleted ? { saveCompleted: options.saveCompleted } : {}),
    ...(options.routeAudit ? { routeAudit: options.routeAudit } : {}),
    ...(options.unloadBrain ? { unloadBrain: options.unloadBrain } : {}),
    judgeFor: (brain, systemPrompt) => {
      judgeBrains.push(brain);
      scoringPrompts.push(systemPrompt);
      return (
        options.judge ?? {
          async judge(input) {
            judgeCalls.push(input);
            return { level: "3", evidence: ["measured"], rationale: "Fine." };
          },
        }
      );
    },
    openingQuestion: async (_brain, directive, _signal, systemPrompt) => {
      const competencyId = directiveCompetencyId(directive);
      if (competencyId) asked.push(competencyId);
      openingPrompts.push(systemPrompt);
      return directive.type === "introduction"
        ? "Opening introduction?"
        : `Opening about ${competencyId ?? "wrap up"}?`;
    },
    systemPromptFor: () => "reply prompt",
    openingSystemPromptFor: () => "opening prompt",
    scoringSystemPromptFor: () => "scoring prompt",
    ...(options.now ? { now: options.now } : {}),
  };

  return {
    session: createSession(dependencies),
    asked,
    transcribed,
    judgeCalls,
    seenBrains,
    judgeBrains,
    replyPrompts,
    openingPrompts,
    scoringPrompts,
    synthesized,
    releaseInterviewer,
  };
}

/** A clock that jumps a fixed step on every read, so time can be controlled. */
function stepClock(stepMs: number): () => number {
  let clock = 0;
  return () => {
    clock += stepMs;
    return clock;
  };
}

/** A 16 kHz mono PCM WAV header plus one sample, as the renderer would send. */
function wavBytes(): Uint8Array {
  const bytes = new Uint8Array(44 + 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes.byteLength - 44, true);
  return bytes;
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

describe("interview session", () => {
  it("opens with an introduction and project, then asks a project follow-up", async () => {
    const { session, asked } = harness({ openingMode: "introduction" });
    const opening = await session.startSession("local-test-model");

    expect(opening.reply).toBe("Opening introduction?");
    expect(asked).toEqual([]);

    const project = await session.submitText(
      "I am a backend engineer. My proudest project was a payments migration.",
    );
    expect(project.reply).toBe("Project follow-up?");
    expect(asked).toEqual([]);

    const competency = await session.submitText(
      "I owned the idempotency work and cut duplicate charges.",
    );
    expect(competency.reply).toBe("Reply about a?");
    expect(asked).toEqual(["a"]);
  });

  it("repeats the current question without recording an answer", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");

    const reply = await session.submitText("Can you repeat the question?");

    expect(reply.reply).toBe("Of course. Opening about a?");
    expect(asked).toEqual(["a"]);
    expect(session.snapshot().answers).toEqual([]);
    expect(session.snapshot().transcript).toEqual([
      { role: "interviewer", content: "Opening about a?" },
      { role: "candidate", content: "Can you repeat the question?" },
      { role: "interviewer", content: "Of course. Opening about a?" },
    ]);

    await session.submitText("I measured the query first.");
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Opening about a?",
        answer: "I measured the query first.",
      },
    ]);
  });

  it("lets the candidate pause without consuming the answer", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");

    const reply = await session.submitText("Wait.");
    expect(reply.reply).toBe("No rush. Take your time. I'm listening.");
    expect(asked).toEqual(["a"]);
    expect(session.snapshot().answers).toEqual([]);

    await session.submitText("I measured the query first.");
    expect(session.snapshot().answers).toHaveLength(1);
  });

  it("explains the same question in simpler words when the candidate is stuck", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");

    const reply = await session.submitText("I don't understand the question.");

    expect(reply.reply).toBe("Reply about a?");
    expect(asked).toEqual(["a", "a"]);
    expect(session.snapshot().answers).toEqual([]);

    // The clarified question is now the question being answered.
    await session.submitText("I measured the query first.");
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Reply about a?",
        answer: "I measured the query first.",
      },
    ]);
  });

  it("moves to the next competency when the candidate asks to skip", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");
    await session.submitText("I measured the query first.");
    expect(session.snapshot().answers).toHaveLength(1);

    const reply = await session.submitText("Can we move on?");

    expect(reply.reply).toBe("Reply about b?");
    expect(asked).toEqual(["a", "a", "b"]);
    expect(session.snapshot().answers).toHaveLength(1);
  });

  it("records an answer against the competency that was actually asked", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");

    expect(asked).toEqual(["a"]);
    await session.submitText("I measured the query first.");

    // The next directive probes "a", so the answer belongs to "a" and not to
    // whatever the interview asks about afterwards.
    expect(asked).toEqual(["a", "a"]);
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Opening about a?",
        answer: "I measured the query first.",
      },
    ]);
  });

  it("records the answer spoken before the wrap-up confirmation", async () => {
    const { session, asked } = harness({ now: stepClock(19 * 60_000) });
    await session.startSession("local-test-model");
    asked.length = 0;

    const reply = await session.submitText("That is what I would say is next.");

    expect(reply.reply).toBe(
      "Are you sure you want to end the interview now? Say yes to end it, or no to continue.",
    );
    expect(asked).toEqual([]);
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Opening about a?",
        answer: "That is what I would say is next.",
      },
    ]);
    expect(session.snapshot().pendingEndConfirmation).toBe(true);
  });

  it("treats a spoken no that declines the wrap-up as conversation, not an answer", async () => {
    const { session } = harness({ now: stepClock(19 * 60_000) });
    await session.startSession("local-test-model");
    await session.submitText("A final answer.");
    expect(session.snapshot().answers).toHaveLength(1);

    const reply = await session.submitText("No, keep going please.");

    expect(session.snapshot().pendingEndConfirmation).toBe(false);
    expect(session.snapshot().answers).toHaveLength(1);
    expect(reply.reply).not.toContain("Are you sure");
  });

  it("asks for confirmation before ending and reports the score on yes", async () => {
    const { session, judgeCalls } = harness({ now: stepClock(19 * 60_000) });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");

    const confirm = await session.requestEndConfirmation();
    expect(confirm.reply).toContain("Are you sure");
    expect(confirm.endAfterPlayback).toBeUndefined();

    const closing = await session.submitText("Yes, that is all.");

    expect(closing.endAfterPlayback).toBe(true);
    expect(closing.report?.rubricVersionId).toBe("version-1");
    expect(judgeCalls).toHaveLength(1);
    expect(session.snapshot().answers).toHaveLength(1);
  });

  it("ends without a report when the candidate never answered anything", async () => {
    const { session, judgeCalls } = harness();
    await session.startSession("local-test-model");
    const confirm = await session.requestEndConfirmation();
    expect(confirm.reply).toContain("Are you sure");

    const reply = await session.submitText("Yes.");

    expect(reply.endAfterPlayback).toBe(true);
    expect(reply.report).toBeUndefined();
    expect(judgeCalls).toHaveLength(0);
  });

  it("carries the transcript back so the renderer can show what was heard", async () => {
    const { session, transcribed } = harness();
    await session.startSession("local-test-model");

    const reply = await session.submitAudio(wavBytes());

    expect(transcribed).toEqual(["I measured the query."]);
    expect(reply.transcript).toBe("I measured the query.");
  });

  it("refuses to start against a model that is not installed", async () => {
    const { session, asked } = harness({ installed: ["some-other-model"] });

    await expect(session.startSession("local-test-model")).rejects.toThrow(
      "not installed",
    );
    expect(asked).toEqual([]);
    expect(session.snapshot().active).toBe(false);
  });

  it("refuses to answer before an interview has started", async () => {
    const { session } = harness();

    await expect(session.submitText("hello")).rejects.toThrow(
      "Start an interview before recording an answer",
    );
  });

it("keeps only the answers the interviewer actually responded to", async () => {
    const { session } = harness({ failFirstTurn: true });
    await session.startSession("local-test-model");

    await expect(session.submitText("an answer nobody heard")).rejects.toThrow(
      "the local model did not answer",
    );
    expect(session.snapshot().answers).toEqual([]);
    expect(session.snapshot().transcript).toHaveLength(1);

    const reply = await session.submitText("an answer that was answered");
    expect(reply.reply).toContain("Reply about");
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Opening about a?",
        answer: "an answer that was answered",
      },
    ]);
  });

  it("refuses a second answer while one is still being answered", async () => {
    const { session, releaseInterviewer } = harness({ holdInterviewer: true });
    await session.startSession("local-test-model");

    const first = session.submitText("first answer");

    await expect(session.submitText("second answer")).rejects.toThrow(
      "Wait for the current answer to finish",
    );

    releaseInterviewer();
    await first;
    expect(session.snapshot().answers).toEqual([
      {
        competencyId: "a",
        question: "Opening about a?",
        answer: "first answer",
      },
    ]);
  });

  it("keeps the transcript and answers only while the session is open", async () => {
    const { session, asked } = harness();
    await session.startSession("local-test-model");
    await session.submitText("an answer");

    await session.endSession();

    const snapshot = session.snapshot();
    expect(snapshot.active).toBe(false);
    expect(snapshot.answers).toEqual([]);
    expect(snapshot.transcript).toEqual([]);
    expect(asked).toHaveLength(2);
  });
});


describe("session persistence", () => {
  it("saves the transcript and report without writing audio bytes to disk", async () => {
    const directory = await mkdtemp(join(tmpdir(), "session-audio-"));
    const marker = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0xa1, 0xb2, 0xc3, 0xd4, 0xe5, 0xf6,
    ]);
    const candidateAudio = wavBytes();
    try {
      const store = new FileSessionStore(
        join(directory, "data", "sessions.json"),
      );
      let saveError: unknown;
      const { session } = harness({
        now: stepClock(19 * 60_000),
        ttsAudio: marker,
        saveCompleted: async (record) => {
          try {
            await store.save(record);
          } catch (error) {
            saveError = error;
            throw error;
          }
        },
      });

      await session.startSession("local-test-model");
      await session.submitAudio(candidateAudio);
      await session.requestEndConfirmation();
      await session.submitText("Yes, that is all.");
      await session.endSession();

      const [saved] = await store.list();
      if (saveError) throw saveError;
      expect(saved.hasReport).toBe(true);
      expect(saved.turnCount).toBeGreaterThan(0);

      const files = await filesUnder(directory);
      expect(files.map((file) => basename(file))).toEqual(["sessions.json"]);
      expect(files.every((file) => !/\.(wav|mp3|ogg|webm|m4a|pcm|raw)$/i.test(file))).toBe(true);

      const raw = await readFile(files[0], "utf8");
      expect(raw).toContain("I measured the query.");
      expect(raw).not.toContain(Buffer.from(marker).toString("base64"));
      expect(raw).not.toContain(Buffer.from(marker).toString("hex"));
      expect(raw).not.toContain(Buffer.from(candidateAudio).toString("base64"));
      expect(raw).not.toMatch(/"(audio|audioBytes|wav|pcm)"\s*:/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("persists the final confirmation and closing line in the saved transcript", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    const transcript = saved[0].transcript;
    expect(transcript[transcript.length - 2]).toEqual({
      role: "candidate",
      text: "Yes, that is all.",
    });
    expect(transcript[transcript.length - 1]?.role).toBe("interviewer");
    expect(transcript[transcript.length - 1]?.text.length).toBeGreaterThan(0);
  });

  it("saves the completed interview exactly once when the end is confirmed", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");

    await session.endSession();

    expect(saved).toHaveLength(1);
    expect(saved[0].model).toBe("local-test-model");
    expect(saved[0].rubricVersionId).toBe("version-1");
    expect(saved[0].report).toBeDefined();
    expect(saved[0].transcript.length).toBeGreaterThan(1);
    expect(saved[0].endedAt).toBeGreaterThan(saved[0].startedAt);
  });

  it("repeats the last interviewer question on request", async () => {
    const { session } = harness();
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");

    const last = session
      .snapshot()
      .transcript.filter((line) => line.role === "interviewer")
      .at(-1)?.content;
    const repeated = await session.repeatLastQuestion();

    expect(repeated.reply).toBe(last);
    expect(repeated.audio.byteLength).toBeGreaterThan(0);
  });

  it("stores client-side metrics with the completed session", async () => {
    const saved: SessionRecord[] = [];
    const metrics = {
      audioLevelPeak: 42,
      audioLevelAverage: 12.5,
      deviceChanges: 1,
      reconnects: 1,
      droppedTurns: 0,
      turnCount: 3,
      turnLatencyP50Ms: 900,
      turnLatencyP95Ms: 1_400,
    };
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");

    await session.endSession({ metrics });

    expect(saved[0].metrics).toEqual(metrics);
  });

  it("clears the stored transcript and answers when requested", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");

    await session.endSession({ clearTranscript: true });

    expect(saved).toHaveLength(1);
    expect(saved[0].report).toBeDefined();
    expect(saved[0].transcript).toEqual([]);
    expect(saved[0].answers).toBeUndefined();
  });

  it("does not save a practice run", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model", undefined, { practice: true });
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    expect(saved).toEqual([]);
    expect(session.snapshot().practice).toBe(false);
  });

  it("saves which provider and model handled each stage", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      routeAudit: () => [
        {
          role: "stt",
          providerId: "local-whisper",
          location: "local",
          model: "whisper.cpp",
          durationMs: 12,
          outcome: "ok",
        },
        {
          role: "llm",
          providerId: "local-ollama",
          location: "local",
          model: "local-test-model",
          durationMs: 34,
          outcome: "ok",
        },
        {
          role: "tts",
          providerId: "local-piper",
          location: "local",
          model: "piper",
          durationMs: 5,
          outcome: "ok",
        },
      ],
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    expect(saved[0].routeAudit).toEqual([
      expect.objectContaining({ role: "stt", providerId: "local-whisper" }),
      expect.objectContaining({ role: "llm", providerId: "local-ollama" }),
      expect.objectContaining({ role: "tts", providerId: "local-piper" }),
    ]);
  });

  it("still returns the report when the closing line cannot be spoken", async () => {
    // The interview is complete and scored at that point, so a dead speech
    // engine may cost the candidate the audio; it must not cost the report.
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      failClosingSpeech: true,
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();

    const closing = await session.submitText("Yes, that is all.");
    expect(closing.endAfterPlayback).toBe(true);
    expect(closing.report).toBeDefined();
    expect(closing.audio.byteLength).toBe(0);

    await session.endSession();

    expect(saved).toHaveLength(1);
    expect(saved[0].report).toBeDefined();
  });

  it("still ends a voice interview when speech output dies mid-interview", async () => {
    // The device's audio output can fail after a question was already heard.
    // Both ending turns must degrade to text in voice mode too, instead of
    // stranding the interview before the report.
    let speechWorks = true;
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      speechFailure: () => !speechWorks,
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    speechWorks = false;

    const confirm = await session.requestEndConfirmation();
    expect(confirm.reply).toContain("Are you sure");
    expect(confirm.audio.byteLength).toBe(0);

    const closing = await session.submitText("Yes, that is all.");
    expect(closing.endAfterPlayback).toBe(true);
    expect(closing.report).toBeDefined();

    await session.endSession();

    expect(saved).toHaveLength(1);
    expect(saved[0].report).toBeDefined();
  });

  it("never synthesizes speech for a text interview, and still finishes it", async () => {
    // The target user for text mode is the one whose microphone does not work,
    // which is also the machine least likely to have a speech engine running.
    // A text interview must not call synthesis at all: on a real device the
    // opening was the first hard failure, and every typed turn paid for audio
    // no text path plays.
    const saved: SessionRecord[] = [];
    const { session, synthesized } = harness({
      speechFailure: () => true,
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });

    const opening = await session.startSession("local-test-model", undefined, {
      answerMode: "text",
    });
    expect(opening.audio.byteLength).toBe(0);
    expect(opening.reply.length).toBeGreaterThan(0);

    await session.submitText("I measured the query before changing it.");
    await session.submitText("Then I added an index on the tenant column.");
    const confirm = await session.requestEndConfirmation();
    expect(confirm.audio.byteLength).toBe(0);
    const closing = await session.submitText("Yes, that is all.");

    expect(closing.endAfterPlayback).toBe(true);
    expect(closing.report).toBeDefined();
    expect(synthesized).toEqual([]);

    await session.endSession();

    expect(saved).toHaveLength(1);
    expect(saved[0].report).toBeDefined();
  });

  it("still speaks every turn in a voice interview", async () => {
    // The control for the test above: skipping synthesis must be a property of
    // text mode, not a catch that quietly silences voice.
    const { session, synthesized } = harness();

    const opening = await session.startSession("local-test-model");
    await session.submitText("I measured the query.");

    expect(opening.audio.byteLength).toBeGreaterThan(0);
    expect(synthesized).toHaveLength(2);
  });

  it("fails a voice turn loudly when speech dies mid-question", async () => {
    // HAG-13's rule: a question the candidate cannot hear has to be visible.
    // Text mode skips synthesis; voice mode must never swallow its failure.
    let speechWorks = true;
    const { session } = harness({
      speechFailure: () => !speechWorks,
    });
    await session.startSession("local-test-model");
    speechWorks = false;

    await expect(session.submitText("I measured the query.")).rejects.toThrow(
      /Piper did not answer/,
    );
  });

  it("saves only once even when the end is called twice", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");

    await session.endSession();
    await session.endSession();

    expect(saved).toHaveLength(1);
  });

  it("saves nothing when the interview was abandoned before the end", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");

    await session.endSession();

    expect(saved).toEqual([]);
  });

  it("uses the matching system prompt for replies, opening and scoring", async () => {
    const { session, replyPrompts, openingPrompts, scoringPrompts } = harness();

    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    expect(openingPrompts).toEqual(["opening prompt"]);
    expect(replyPrompts).toContain("reply prompt");
    expect(scoringPrompts).toContain("scoring prompt");
  });

  it("starts a cloud brain without a local model and uses it for opening and scoring", async () => {
    const saved: SessionRecord[] = [];
    const { session, seenBrains, judgeBrains } = harness({
      installedProviders: ["cloud-brain"],
      saveCompleted: async (record) => {
        saved.push(record);
      },
    });

    await session.startSession("", undefined, {
      brainProviderId: "cloud-brain",
    });

    const brain: InterviewBrain = {
      kind: "provider",
      providerId: "cloud-brain",
    };
    expect(session.snapshot().brain).toEqual(brain);

    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    expect(seenBrains).toContainEqual(brain);
    expect(judgeBrains).toContainEqual(brain);
    expect(saved[0].model).toBe("cloud-brain");
    expect(saved[0].report).toBeDefined();
  });

  it("keeps the cloud evaluator label when cloud scoring fails", async () => {
    const saved: SessionRecord[] = [];
    const { session } = harness({
      installedProviders: ["cloud-brain"],
      saveCompleted: async (record) => {
        saved.push(record);
      },
      judge: {
        async judge() {
          throw new Error("cloud score unavailable");
        },
      },
    });

    await session.startSession("", undefined, {
      brainProviderId: "cloud-brain",
    });
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");
    await session.endSession();

    expect(saved[0].report?.evaluatorModel).toBe("cloud-brain");
    expect(saved[0].report?.unscored?.length).toBeGreaterThan(0);
    expect(saved[0].report?.unscored?.[0].reason).toContain(
      "cloud score unavailable",
    );
  });

  it("unloads the model and clears in-memory state when the session ends", async () => {
    const unloaded: string[] = [];
    const { session } = harness({
      unloadBrain: async (brain) => {
        if (brain.kind === "local") {
          unloaded.push(brain.model);
        }
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("an answer");

    await session.endSession();

    expect(unloaded).toEqual(["local-test-model"]);
    const snapshot = session.snapshot();
    expect(snapshot.active).toBe(false);
    expect(snapshot.answers).toEqual([]);
    expect(snapshot.transcript).toEqual([]);
    expect(snapshot.pendingEndConfirmation).toBe(false);
  });

  it("still ends the session when saving fails", async () => {
    const { session } = harness({
      now: stepClock(19 * 60_000),
      saveCompleted: async () => {
        throw new Error("disk is full");
      },
    });
    await session.startSession("local-test-model");
    await session.submitText("I measured the query.");
    await session.requestEndConfirmation();
    await session.submitText("Yes, that is all.");

    // Persistence is best effort: a write failure must not wedge the session.
    await expect(session.endSession()).resolves.toBeUndefined();
  });
});
