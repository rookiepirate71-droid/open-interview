import { describe, expect, it } from "vitest";
import {
  effectiveMotionTier,
  initialState,
  isSessionActive,
  reduce,
  remainingMs,
  roundSteps,
  type StoreState,
} from "./store";
import { remainingLabel } from "./strings";

function apply(state: StoreState, ...actions: Parameters<typeof reduce>[1][]): StoreState {
  return actions.reduce((current, action) => reduce(current, action), state);
}

describe("renderer store", () => {
  it("selects the first model when nothing was chosen", () => {
    const state = reduce(initialState, { type: "models", models: ["llama3.2", "qwen"] });

    expect(state.selectedModel).toBe("llama3.2");
  });

  it("keeps a model the user already picked", () => {
    const state = apply(
      initialState,
      { type: "models", models: ["llama3.2"] },
      { type: "model", model: "qwen" },
      { type: "models", models: ["llama3.2", "qwen"] },
    );

    expect(state.selectedModel).toBe("qwen");
  });

  it("switches the reasoning brain between local and a provider", () => {
    const cloud = reduce(initialState, {
      type: "brain",
      providerId: "opencode",
    });

    expect(cloud.selectedBrainProviderId).toBe("opencode");
    expect(
      reduce(cloud, { type: "brain", providerId: undefined })
        .selectedBrainProviderId,
    ).toBeUndefined();
  });

  it("keeps the transcript in order with unique ids", () => {
    const state = apply(
      initialState,
      { type: "say", line: { role: "interviewer", text: "What changed?" } },
      { type: "say", line: { role: "candidate", text: "We added an index." } },
      { type: "say", line: { role: "interviewer", text: "How much did it help?" } },
    );

    expect(state.transcript.map((line) => line.text)).toEqual([
      "What changed?",
      "We added an index.",
      "How much did it help?",
    ]);
    expect(new Set(state.transcript.map((line) => line.id)).size).toBe(3);
  });

  it("clears the previous run when a session starts", () => {
    const dirty = apply(
      initialState,
      { type: "say", line: { role: "candidate", text: "stale answer" } },
      { type: "caption", text: "stale caption" },
      { type: "report", report: { role: "old", level: "mid", competencies: [], uncoveredMustCover: [], summary: "old" } },
      { type: "notice", notice: "stale notice" },
    );

    const fresh = reduce(dirty, { type: "sessionStart", startedAtMs: 1_000 });

    expect(fresh.transcript).toEqual([]);
    expect(fresh.caption).toBeUndefined();
    expect(fresh.report).toBeUndefined();
    expect(fresh.notice).toBeUndefined();
    expect(fresh.startedAtMs).toBe(1_000);
  });

  it("treats a session as live until it finishes", () => {
    const started = reduce(initialState, { type: "sessionStart", startedAtMs: 0 });

    expect(isSessionActive(started)).toBe(true);
    expect(
      isSessionActive(reduce(started, { type: "sessionEnd", finishedAtMs: 10 })),
    ).toBe(false);
    expect(isSessionActive(initialState)).toBe(false);
  });

  it("unmutes back to listening without ending the interview", () => {
    const state = apply(
      initialState,
      { type: "sessionStart", startedAtMs: 1_000 },
      { type: "phase", phase: "listening" },
      { type: "muted", muted: true },
    );

    expect(state.phase).toBe("muted");
    expect(state.muted).toBe(true);

    const unmuted = reduce(state, { type: "muted", muted: false });

    expect(unmuted.muted).toBe(false);
    expect(unmuted.phase).toBe("listening");
    expect(unmuted.startedAtMs).toBe(1_000);
    expect(unmuted.finishedAtMs).toBeUndefined();
  });

  it("keeps a turn's phase when the microphone is muted mid-turn", () => {
    const thinking = apply(
      initialState,
      { type: "sessionStart", startedAtMs: 1_000 },
      { type: "phase", phase: "thinking" },
      { type: "muted", muted: true },
    );

    expect(thinking.phase).toBe("thinking");
    expect(thinking.muted).toBe(true);
    expect(reduce(thinking, { type: "muted", muted: false }).phase).toBe(
      "thinking",
    );
  });

  it("does not turn a stale pre-session mute into a listening phase", () => {
    const state = apply(
      initialState,
      { type: "muted", muted: true },
      { type: "muted", muted: false },
    );

    expect(state.muted).toBe(false);
    expect(state.phase).toBe("ready");
  });

  it("moves to the error phase when an error arrives", () => {
    const state = apply(
      initialState,
      { type: "phase", phase: "listening" },
      { type: "error", error: "Whisper did not answer" },
    );

    expect(state.phase).toBe("error");
    expect(state.error).toBe("Whisper did not answer");
  });

  it("keeps the error visible while the phase moves on", () => {
    // A turn that fails dispatches the error and then resumes listening, so the
    // error must survive the phase change or the candidate is told nothing.
    const state = apply(
      initialState,
      { type: "error", error: "boom" },
      { type: "phase", phase: "thinking" },
      { type: "phase", phase: "listening" },
    );

    expect(state.phase).toBe("listening");
    expect(state.error).toBe("boom");
  });

  it("clears the error only when the next turn explicitly starts", () => {
    const state = apply(
      initialState,
      { type: "error", error: "boom" },
      { type: "clearError" },
    );

    expect(state.error).toBeUndefined();
  });

  it("returns to a usable phase when an error is dismissed", () => {
    const active = apply(
      initialState,
      { type: "sessionStart", startedAtMs: 1_000 },
      { type: "error", error: "boom" },
    );
    expect(reduce(active, { type: "clearError" }).phase).toBe("listening");

    const idle = apply(initialState, { type: "error", error: "boom" });
    expect(reduce(idle, { type: "clearError" }).phase).toBe("ready");
  });

  it("drops a stale error when a new session starts", () => {
    const state = apply(
      initialState,
      { type: "error", error: "boom" },
      { type: "sessionStart", startedAtMs: 5 },
    );

    expect(state.error).toBeUndefined();
  });

  it("counts down against the rubric duration", () => {
    const state = apply(
      initialState,
      {
        type: "rubric",
        rubric: {
          id: "v1",
          rubricId: "r",
          version: 1,
          rubric: {
            $id: "rubric.v1",
            role: "Backend engineer",
            level: "mid",
            duration_minutes: 20,
            competencies: [],
            rules: { max_followups_per_competency: 1, must_cover: [] },
          },
          sources: [],
          approved: true,
          createdAt: 0,
          issues: [],
        },
      },
      { type: "sessionStart", startedAtMs: 0 },
    );

    expect(remainingMs(state, 5 * 60_000)).toBe(15 * 60_000);
    expect(remainingMs(state, 40 * 60_000)).toBe(0);
    expect(remainingMs(initialState, 0)).toBeUndefined();
  });

  it("keeps models and the choice when the app resets", () => {
    const state = apply(
      initialState,
      { type: "models", models: ["llama3.2"] },
      { type: "say", line: { role: "candidate", text: "hello" } },
      { type: "reset" },
    );

    expect(state.models).toEqual(["llama3.2"]);
    expect(state.transcript).toEqual([]);
  });

  it("keeps display preferences through a reset", () => {
    const state = apply(
      initialState,
      { type: "captions", captions: false },
      { type: "showTimer", showTimer: false },
      { type: "outputDevice", deviceId: "speaker-1" },
      { type: "theme", theme: "dark" },
      { type: "reset" },
    );

    expect(state.captions).toBe(false);
    expect(state.showTimer).toBe(false);
    expect(state.outputDeviceId).toBe("speaker-1");
    expect(state.theme).toBe("dark");
  });

  it("starts on the light interface and can follow the system theme", () => {
    expect(initialState.theme).toBe("light");
    expect(reduce(initialState, { type: "theme", theme: "system" }).theme).toBe(
      "system",
    );
  });

  it("tracks offline and online events", () => {
    const offline = reduce(initialState, { type: "online", online: false });
    expect(offline.online).toBe(false);
    expect(reduce(offline, { type: "online", online: true }).online).toBe(true);
  });

  it("keeps the clear-on-completion preference through a reset", () => {
    const state = apply(
      initialState,
      { type: "clearTranscriptOnComplete", clear: true },
      { type: "reset" },
    );
    expect(state.clearTranscriptOnComplete).toBe(true);
  });

  it("never animates when motion is off, auto or reduced", () => {
    expect(effectiveMotionTier("full", false)).toBe("full");
    expect(effectiveMotionTier("light", false)).toBe("light");
    expect(effectiveMotionTier("off", false)).toBe("static");
    expect(effectiveMotionTier("auto", false)).toBe("static");
    expect(effectiveMotionTier("full", true)).toBe("static");
  });
});

describe("roundSteps", () => {
  const plan = [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 20, style: "coding_or_debugging" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
  ];

  it("returns nothing when the plan defines no rounds", () => {
    expect(roundSteps([], 3)).toEqual([]);
  });

  it("marks the first round current at the start", () => {
    const states = roundSteps(plan, 0).map((step) => step.state);

    expect(states).toEqual(["current", "upcoming", "upcoming"]);
  });

  it("advances to the next round once its window opens", () => {
    const states = roundSteps(plan, 6).map((step) => step.state);

    expect(states).toEqual(["done", "current", "upcoming"]);
  });

  it("treats the exact boundary as the start of the next round", () => {
    // At minute 5 the intro window has closed, so technical is current rather
    // than intro: a boundary belongs to the round that starts there.
    const states = roundSteps(plan, 5).map((step) => step.state);

    expect(states).toEqual(["done", "current", "upcoming"]);
  });

  it("records where each round starts on the cumulative clock", () => {
    expect(roundSteps(plan, 0).map((step) => step.startMinute)).toEqual([0, 5, 25]);
  });

  it("marks the last round current while it runs and done after", () => {
    expect(roundSteps(plan, 28).map((step) => step.state)).toEqual([
      "done",
      "done",
      "current",
    ]);
    expect(roundSteps(plan, 30).map((step) => step.state)).toEqual([
      "done",
      "done",
      "done",
    ]);
  });

  it("skips rounds with no minutes, so they never show a zero window", () => {
    const withEmpty = [
      { id: "intro", minutes: 5, style: "background" },
      { id: "architecture", minutes: 0, style: "scenario" },
      { id: "wrap", minutes: 5, style: "candidate_questions" },
    ];

    expect(roundSteps(withEmpty, 0).map((step) => step.id)).toEqual([
      "intro",
      "wrap",
    ]);
    // The skipped round must not shift the cumulative clock either.
    expect(roundSteps(withEmpty, 0).map((step) => step.startMinute)).toEqual([0, 5]);
  });

  it("has exactly one current round while any time remains", () => {
    for (const minute of [0, 2, 5, 12, 24, 29]) {
      const current = roundSteps(plan, minute).filter(
        (step) => step.state === "current",
      );

      expect(current).toHaveLength(1);
    }
  });
});

describe("audio device selection", () => {
  it("stores and clears the selected microphone", () => {
    const selected = reduce(initialState, {
      type: "audioDevice",
      deviceId: "mic-1",
    });
    expect(selected.audioDeviceId).toBe("mic-1");

    const cleared = reduce(selected, {
      type: "audioDevice",
      deviceId: undefined,
    });
    expect(cleared.audioDeviceId).toBeUndefined();
  });
});

describe("remainingLabel", () => {
  it("formats remaining time as minutes and seconds", () => {
    expect(remainingLabel(0)).toBe("0:00");
    expect(remainingLabel(65_000)).toBe("1:05");
    expect(remainingLabel(1_500)).toBe("0:02");
    expect(remainingLabel(-5_000)).toBe("0:00");
  });
});