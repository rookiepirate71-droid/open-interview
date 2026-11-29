import { describe, expect, it } from "vitest";
import type {
  SessionRecord,
  SessionSummary,
} from "../../../packages/shared/src/persistence";
import { toStoredSession } from "./sessionViews";

const transcript: SessionRecord["transcript"] = [
  { role: "interviewer", text: "Tell me about a launch." },
  { role: "candidate", text: "I led one." },
  { role: "candidate", text: "It shipped on time." },
];

function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "session-1",
    rubricVersionId: "rubric-7",
    model: "llama3.2:3b",
    startedAt: 1_000,
    endedAt: 2_000,
    transcript,
    report: {
      role: "Product Manager",
      overall: 78,
    } as SessionRecord["report"],
    ...overrides,
  };
}

const summary: SessionSummary = {
  id: "session-1",
  role: "Product Manager",
  model: "llama3.2:3b",
  overall: 78,
  startedAt: 1_000,
  endedAt: 2_000,
  hasReport: true,
  turnCount: 2,
};

describe("toStoredSession", () => {
  it("omits the transcript for a library listing", () => {
    const view = toStoredSession(record(), {
      includeTranscript: false,
      summary,
    });

    expect(view).not.toHaveProperty("transcript");
    expect(view).toMatchObject({
      id: "session-1",
      role: "Product Manager",
      overall: 78,
      hasReport: true,
      turnCount: 2,
    });
  });

  it("includes the transcript for the detail view", () => {
    const view = toStoredSession(record(), { includeTranscript: true });

    expect(view.transcript).toEqual(transcript);
    expect(view.turnCount).toBe(2);
  });

  it("carries the per-stage provider audit into the detail view", () => {
    const view = toStoredSession(
      record({
        routeAudit: [
          {
            role: "llm",
            providerId: "local-ollama",
            location: "local",
            model: "llama3.2:3b",
            durationMs: 20,
            outcome: "ok",
          },
        ],
      }),
      { includeTranscript: true },
    );

    expect(view.routeAudit).toEqual([
      expect.objectContaining({ role: "llm", providerId: "local-ollama" }),
    ]);
  });

  it("carries client-side metrics into the detail view", () => {
    const metrics = {
      audioLevelPeak: 42,
      audioLevelAverage: 12,
      deviceChanges: 1,
      reconnects: 1,
      droppedTurns: 0,
      turnCount: 2,
      turnLatencyP50Ms: 800,
      turnLatencyP95Ms: 1_200,
    };
    const view = toStoredSession(record({ metrics }), {
      includeTranscript: true,
    });

    expect(view.metrics).toEqual(metrics);
  });

  it("falls back to the frozen rubric role and counts turns without a summary", () => {
    const view = toStoredSession(
      record({
        report: undefined,
        rubric: { role: "Staff Engineer" } as SessionRecord["rubric"],
      }),
      { includeTranscript: true },
    );

    expect(view.role).toBe("Staff Engineer");
    expect(view.hasReport).toBe(false);
    expect(view).not.toHaveProperty("overall");
    expect(view.turnCount).toBe(2);
  });

  it("uses Interview when nothing names the role", () => {
    const view = toStoredSession(
      record({ report: undefined, rubric: undefined }),
      { includeTranscript: false },
    );

    expect(view.role).toBe("Interview");
  });
});
