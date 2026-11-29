import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Rubric } from "../../../packages/shared/src/rubric";
import type {
  CompetencyJudge,
  JudgeInput,
} from "../../../packages/engine/src/scoreInterview";
import type { VoiceTurnDependencies } from "../../../packages/engine/src/runVoiceTurn";
import { directiveCompetencyId } from "../../../packages/engine/src/interviewFlow";
import type { ClientSessionMetrics } from "../../../packages/shared/src/sessionMetrics";
import { validateIpcResponse } from "../../../packages/shared/src/ipcSchema";
import { createSession } from "./session";
import { FileSessionStore } from "./sessionStore";
import { createSessionService } from "./sessionService";

/**
 * A text interview ends where the candidate can see it or it does not.
 *
 * `session.test.ts` proves the engine builds a report. These tests start one
 * layer further out, where the app actually lives: the completed record is
 * written by the real `FileSessionStore`, read back through the real
 * `SessionService`, and the result must pass the `sessions:get` IPC response
 * contract — the same value the renderer's report screen receives. A typed
 * session with no audio must reach that screen; a report that only exists in
 * memory, or only in a test double, is not the promise text mode makes.
 */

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
  role: "Payments engineer",
  level: "mid",
  duration_minutes: 20,
  competencies: [competency("a", 60), competency("b", 40)],
  rules: { max_followups_per_competency: 1, must_cover: [] },
};

/** The metrics a text session sends at the end: typed turns, no microphone. */
const textMetrics: ClientSessionMetrics = {
  audioLevelPeak: 0,
  audioLevelAverage: 0,
  deviceChanges: 0,
  reconnects: 0,
  droppedTurns: 0,
  turnCount: 3,
  turnLatencyP50Ms: 900,
  turnLatencyP95Ms: 1_400,
};

type Options = {
  /**
   * `missing` is the machine the text mode exists for: no speech engine
   * installed at all, so every synthesis call would throw.
   */
  speechEngine?: "present" | "missing";
  /** Scoring is unavailable, as when the local model is not responding. */
  failScoring?: boolean;
};

/** How many times the engine was asked to speak during the run. */
let synthesised = 0;

function providers(options: Options): VoiceTurnDependencies {
  let replies = 0;
  return {
    speechToText: {
      async transcribe() {
        return { text: "I measured the query." };
      },
    },
    interviewer: {
      async respond(_messages, { directive } = {}) {
        replies += 1;
        const competencyId = directive
          ? directiveCompetencyId(directive)
          : undefined;
        return competencyId
          ? `Next question about ${competencyId}?`
          : `Follow-up number ${replies}?`;
      },
    },
    textToSpeech: {
      async synthesize() {
        synthesised += 1;
        if (options.speechEngine === "missing") {
          throw new Error("RouteExhaustedError: local-piper: health check failed");
        }
        return new Uint8Array([0, 1, 2, 3]);
      },
    },
  };
}

function judgeOf(options: Options): CompetencyJudge {
  return {
    async judge(_input: JudgeInput) {
      if (options.failScoring) {
        throw new Error("the local model did not answer");
      }
      return { level: "3", evidence: ["measured"], rationale: "Fine." };
    },
  };
}

/**
 * One typed interview against a real store on disk, then a second store over
 * the same file so the assertions read the reload path, not this process's
 * memory.
 */
async function runTextInterview(
  options: Options,
  run: (result: {
    closing: Awaited<ReturnType<ReturnType<typeof createSession>["submitText"]>>;
    session: ReturnType<typeof createSession>;
    service: ReturnType<typeof createSessionService>;
  }) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "open-interview-text-report-"));
  try {
    const sessionsPath = join(directory, "sessions.json");
    const store = new FileSessionStore(sessionsPath);
    const session = createSession({
      openingMode: "competency",
      resolveRubric: async () => ({ rubric, versionId: "version-1" }),
      assertBrainReady: async () => undefined,
      providersFor: () => providers(options),
      judgeFor: () => judgeOf(options),
      openingQuestion: async () => "Walk me through a recent project?",
      saveCompleted: (record) => store.save(record),
    });

    synthesised = 0;
    // A text interview: the candidate answers by typing and nothing is ever
    // spoken, whatever the machine has installed.
    await session.startSession("local-test-model", undefined, {
      answerMode: "text",
    });
    await session.submitText("I measured the query before changing it.");
    await session.submitText("Then I added an index on the tenant column.");
    await session.submitText("The p95 latency dropped from 900ms to 120ms.");
    await session.requestEndConfirmation();
    const closing = await session.submitText("Yes, that is all.");

    // The renderer's end call, exactly as useVoiceSession makes it.
    await session.endSession({ clearTranscript: false, metrics: textMetrics });

    await run({
      closing,
      session,
      service: createSessionService(new FileSessionStore(sessionsPath)),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("a text interview's report reaches the candidate", () => {
  it("is written to disk and passes the sessions:get contract after a reload", async () => {
    await runTextInterview({}, async ({ closing, service }) => {
      // What the renderer's playReply receives: the closing line carries the
      // report and the signal that ends the session.
      expect(closing.endAfterPlayback).toBe(true);
      expect(closing.report?.competencies.length).toBeGreaterThan(0);

      const page = await service.list();
      expect(validateIpcResponse("sessions:list", page).ok).toBe(true);
      const [summary] = page.sessions;
      expect(summary.hasReport).toBe(true);

      const view = await service.get(summary.id);
      expect(view).not.toBeNull();
      const validation = validateIpcResponse("sessions:get", view);
      expect(validation.ok ? [] : validation.errors).toEqual([]);
      expect(view?.hasReport).toBe(true);
      expect(view?.report?.summary.length).toBeGreaterThan(0);
      expect(view?.report?.role).toBe("Payments engineer");
      expect(view?.metrics).toEqual(textMetrics);

      // Every typed answer is in the transcript and counted, so a text session
      // is not saved as a session with nothing in it.
      const typedLines =
        view?.transcript?.filter((line) => line.role === "candidate") ?? [];
      expect(typedLines.length).toBeGreaterThanOrEqual(3);
      expect(view?.turnCount).toBe(typedLines.length);
      expect(
        view?.transcript?.some((line) =>
          line.text.includes("p95 latency dropped"),
        ),
      ).toBe(true);
    });
  });

  it("runs start to report on a machine with no speech engine at all", async () => {
    // Phyllis's packaged run: `voice:start` died with RouteExhaustedError and
    // the interview could not begin. Nothing may be synthesised, so a missing
    // Piper is not on the path.
    await runTextInterview(
      { speechEngine: "missing" },
      async ({ closing, service }) => {
        expect(synthesised).toBe(0);
        expect(closing.endAfterPlayback).toBe(true);
        expect(closing.report?.competencies.length).toBeGreaterThan(0);
        expect(closing.audio.byteLength).toBe(0);

        const [summary] = (await service.list()).sessions;
        expect(summary.hasReport).toBe(true);
        const view = await service.get(summary.id);
        expect(validateIpcResponse("sessions:get", view).ok).toBe(true);
        expect(view?.report?.summary.length).toBeGreaterThan(0);
        expect(view?.metrics).toEqual(textMetrics);
      },
    );
  });

  it("never asks a working speech engine to speak either", async () => {
    // The 17-call baseline from the packaged run: every typed turn paid for
    // audio no text path plays. Even with Piper running, text mode must not
    // spend it.
    await runTextInterview({ speechEngine: "present" }, async ({ service }) => {
      expect(synthesised).toBe(0);
      const [summary] = (await service.list()).sessions;
      const view = await service.get(summary.id);
      expect(view?.hasReport).toBe(true);
    });
  });

  it("closes with an incomplete report when scoring is unavailable, and says so", async () => {
    await runTextInterview({ failScoring: true }, async ({ closing, service }) => {
      // No scores, but a clean close: the candidate meets a plain sentence and
      // an honest, marked-incomplete report rather than a thrown error, and the
      // transcript is still kept.
      expect(closing.endAfterPlayback).toBe(true);
      expect(closing.reply.length).toBeGreaterThan(0);
      expect(closing.report?.overall).toBeUndefined();
      expect(closing.report?.unscored?.length).toBeGreaterThan(0);

      const [summary] = (await service.list()).sessions;
      expect(summary.hasReport).toBe(true);
      const view = await service.get(summary.id);
      expect(validateIpcResponse("sessions:get", view).ok).toBe(true);
      expect(view?.report?.overall).toBeUndefined();
      expect(view?.report?.unscored?.length).toBeGreaterThan(0);
    });
  });
});
