import { describe, expect, it } from "vitest";
import type { StoredSession } from "../../../../../packages/shared/src/desktopApi";
import { initialState, type StoreState } from "./store";
import {
  beginSession,
  endSession,
  isSessionActive,
  openStoredSession,
  remainingMs,
} from "./storeSession";

function dirtyState(): StoreState {
  return {
    ...initialState,
    screen: "interview",
    phase: "listening",
    transcript: [{ id: "line-1", role: "candidate", text: "hello" }],
    caption: "hello",
    report: { role: "Backend Engineer", level: "senior", competencies: [], uncoveredMustCover: [], summary: "s" },
    notice: "notice",
    error: "error",
    degraded: "degraded",
    startedAtMs: 10,
    finishedAtMs: 20,
    viewingSessionId: "old-session",
    draft: { draft: {} } as never,
    classification: { title: "Backend Engineer" } as never,
    approvedRubricId: "rubric-1",
    activeRubric: { id: "rubric-1" } as never,
    motion: "light",
    textSize: "large",
    consent: true,
    muted: true,
    sessions: [{ id: "old" } as never],
  };
}

const stored: StoredSession = {
  id: "s1",
  model: "llama3.2:3b",
  startedAt: 1,
  endedAt: 2,
  role: "Backend Engineer",
  hasReport: true,
  turnCount: 2,
  transcript: [
    { role: "interviewer", text: "Q" },
    { role: "candidate", text: "A" },
  ],
  report: {
    role: "Backend Engineer",
    level: "senior",
    competencies: [],
    uncoveredMustCover: [],
    summary: "s",
  },
};

describe("beginSession", () => {
  it("clears only the per-interview fields", () => {
    const state = dirtyState();
    const next = beginSession(state, 1_000);

    expect(next.transcript).toEqual([]);
    expect(next.caption).toBeUndefined();
    expect(next.report).toBeUndefined();
    expect(next.notice).toBeUndefined();
    expect(next.error).toBeUndefined();
    expect(next.degraded).toBeUndefined();
    expect(next.startedAtMs).toBe(1_000);
    expect(next.finishedAtMs).toBeUndefined();
    // The report screen's Rescore and support actions address the viewed
    // session, so a new interview must not inherit the stored one.
    expect(next.viewingSessionId).toBeUndefined();

    expect(next.screen).toBe("interview");
    expect(next.phase).toBe("listening");
    expect(next.draft).toBe(state.draft);
    expect(next.classification).toBe(state.classification);
    expect(next.approvedRubricId).toBe("rubric-1");
    expect(next.activeRubric).toBe(state.activeRubric);
    expect(next.motion).toBe("light");
    expect(next.textSize).toBe("large");
    expect(next.consent).toBe(true);
    expect(next.muted).toBe(true);
    expect(next.sessions).toBe(state.sessions);
  });
});

describe("endSession", () => {
  it("records the finish time", () => {
    expect(endSession(initialState, 5_000).finishedAtMs).toBe(5_000);
  });
});

describe("openStoredSession", () => {
  it("opens a stored interview in the report view", () => {
    const next = openStoredSession(initialState, stored);

    expect(next.screen).toBe("report");
    expect(next.viewingSessionId).toBe("s1");
    expect(next.report).toBe(stored.report);
    expect(next.transcript).toEqual([
      { id: "stored-s1-0", role: "interviewer", text: "Q" },
      { id: "stored-s1-1", role: "candidate", text: "A" },
    ]);
  });

  it("clears the previous report when the open fails but stays on the screen", () => {
    const previous = openStoredSession(initialState, stored);
    const next = openStoredSession(previous, undefined);

    expect(next.screen).toBe("report");
    expect(next.viewingSessionId).toBeUndefined();
    expect(next.report).toBeUndefined();
    expect(next.transcript).toEqual([]);
    expect(next.caption).toBeUndefined();
  });

  it("treats an omitted transcript as empty", () => {
    const { transcript: _transcript, ...withoutTranscript } = stored;
    expect(
      openStoredSession(initialState, withoutTranscript).transcript,
    ).toEqual([]);
  });
});

describe("remainingMs", () => {
  it("returns undefined before a session starts", () => {
    expect(remainingMs(initialState, 0)).toBeUndefined();
  });

  it("returns zero when there is no active rubric duration", () => {
    expect(remainingMs({ startedAtMs: 0 }, 5 * 60_000)).toBe(0);
  });

  it("counts down and never goes negative", () => {
    const state = {
      startedAtMs: 0,
      activeRubric: { rubric: { duration_minutes: 20 } } as never,
    };
    expect(remainingMs(state, 5 * 60_000)).toBe(15 * 60_000);
    expect(remainingMs(state, 25 * 60_000)).toBe(0);
  });
});

describe("isSessionActive", () => {
  it("is active between start and finish", () => {
    expect(isSessionActive({ startedAtMs: 0 })).toBe(true);
    expect(isSessionActive({ startedAtMs: 0, finishedAtMs: 1 })).toBe(false);
    expect(isSessionActive({})).toBe(false);
  });
});
