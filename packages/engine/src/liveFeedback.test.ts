import { afterEach, describe, expect, it, vi } from "vitest";
import type { RubricVersionRecord } from "../../shared/src/persistence";
import type { CompetencyJudge } from "./verdict";
import { createLiveFeedback, type FeedbackIdentity, type HeardQuestion, type FinalTranscript } from "./liveFeedback";

const identity: FeedbackIdentity = { sessionId: "fixture-session", turnId: 0, version: 0 };
const rubric: RubricVersionRecord = {
  id: "v1", rubricId: "r1", version: 1, approved: true, sources: [], createdAt: 0, issues: [],
  rubric: { $id: "rubric.v1", role: "Engineer", level: "mid", duration_minutes: 20,
    competencies: [{ id: "design", name: "Design", weight: 100, signals: ["tradeoffs"],
      questions: [{ text: "How did you design it?" }],
      anchors: { "1": "No detail", "2": "Some detail", "3": "Basic detail", "4": "Tradeoffs", "5": "Tradeoffs and results" } }],
    rules: { max_followups_per_competency: 1, must_cover: [] } },
};
const question = (overrides: Partial<HeardQuestion> = {}): HeardQuestion => ({
  identity, status: "verified", source: "human-review", competencyId: "design", text: "How did you design it?", ...overrides,
});
const final = (revision = 1, overrides: Partial<FinalTranscript> = {}): FinalTranscript => ({
  identity, revision, final: true, reliability: "verified", text: "I used a queue to isolate writes.", ...overrides,
});
const validVerdict = { level: "4" as const, evidence: ["used a queue"], rationale: "The answer identifies a tradeoff." };
function fixture(judge: CompetencyJudge = { judge: vi.fn().mockResolvedValue(validVerdict) }, record = rubric) {
  return createLiveFeedback({ identity, rubricVersionId: "v1", loadRubric: async () => record, judge, debounceMs: 10 });
}
afterEach(() => vi.useRealTimers());

describe("private live feedback", () => {
  it("requires an approved matching rubric", async () => {
    await expect(fixture(undefined, { ...rubric, approved: false })).rejects.toThrow("approved rubric");
    await expect(fixture(undefined, { ...rubric, id: "other" })).rejects.toThrow("approved rubric");
  });
  it("uses a finalized verified transcript and exact attested approved question", async () => {
    vi.useFakeTimers();
    const judge = { judge: vi.fn().mockResolvedValue(validVerdict) };
    const pipeline = await fixture(judge);
    const result = pipeline.evaluate(final(), question());
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toMatchObject({ state: "available", rubricVersionId: "v1", competencyId: "design", verdict: validVerdict });
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(judge.judge.mock.calls[0][0].answers).toEqual([{ competencyId: "design", question: question().text, answer: final().text }]);
  });
  it("never evaluates uncertain or mismatched question and transcript", async () => {
    const judge = { judge: vi.fn().mockResolvedValue(validVerdict) };
    const pipeline = await fixture(judge);
    expect(await pipeline.evaluate(final(1, { reliability: "uncertain" }), question())).toMatchObject({ state: "unavailable", reason: "uncertain-transcript" });
    expect(await pipeline.evaluate(final(2), question({ status: "uncertain" }))).toMatchObject({ reason: "uncertain-question" });
    expect(await pipeline.evaluate(final(3), question({ source: undefined }))).toMatchObject({ reason: "uncertain-question" });
    expect(await pipeline.evaluate(final(4), question({ text: "A different question?" }))).toMatchObject({ reason: "uncertain-question" });
    expect(await pipeline.evaluate(final(5), question({ identity: { ...identity, version: 1 } }))).toMatchObject({ reason: "uncertain-question" });
    expect(judge.judge).not.toHaveBeenCalled();
  });
  it("rejects partials and stale revisions and cancels pending debounce", async () => {
    vi.useFakeTimers();
    const judge = { judge: vi.fn().mockResolvedValue(validVerdict) };
    const pipeline = await fixture(judge);
    const result = pipeline.evaluate(final(1), question());
    expect(pipeline.observePartial(identity, 2)).toBe(true);
    expect(await result).toMatchObject({ reason: "stale" });
    expect(pipeline.observePartial(identity, 2)).toBe(false);
    expect(await pipeline.evaluate(final(1), question())).toMatchObject({ reason: "stale" });
    await vi.runAllTimersAsync();
    expect(judge.judge).not.toHaveBeenCalled();
  });
  it("discards a late evaluator that ignores abort after a state change", async () => {
    vi.useFakeTimers();
    let complete!: (value: typeof validVerdict) => void;
    const judge = { judge: vi.fn().mockImplementation(() => new Promise((resolve) => { complete = resolve; })) };
    const pipeline = await fixture(judge);
    const old = pipeline.evaluate(final(), question());
    await vi.advanceTimersByTimeAsync(10);
    const signal = judge.judge.mock.calls[0][1].signal as AbortSignal;
    pipeline.advance({ ...identity, version: 1 });
    expect(signal.aborted).toBe(true);
    expect(await old).toMatchObject({ reason: "stale" });
    complete(validVerdict);
    await Promise.resolve();
    expect(await pipeline.evaluate(final(2), question())).toMatchObject({ reason: "stale" });
  });
  it("cancels in-flight work on close", async () => {
    vi.useFakeTimers();
    const judge = { judge: vi.fn().mockImplementation(() => new Promise(() => {})) };
    const pipeline = await fixture(judge);
    const result = pipeline.evaluate(final(), question());
    await vi.advanceTimersByTimeAsync(10);
    pipeline.close();
    expect(await result).toMatchObject({ reason: "closed" });
    expect(judge.judge.mock.calls[0][1].signal.aborted).toBe(true);
    expect(await pipeline.evaluate(final(2), question())).toMatchObject({ reason: "closed" });
  });
  it("rejects invented, normalized-but-not-exact, and protected-trait verdicts", async () => {
    vi.useFakeTimers();
    for (const verdict of [
      { ...validVerdict, evidence: ["invented experience"] },
      { ...validVerdict, evidence: ["Used a queue"] },
      { ...validVerdict, rationale: "The candidate has a confident personality." },
    ]) {
      const pipeline = await fixture({ judge: vi.fn().mockResolvedValue(verdict) });
      const result = pipeline.evaluate(final(), question());
      await vi.advanceTimersByTimeAsync(10);
      expect(await result).toMatchObject({ reason: "invalid-verdict" });
    }
  });
  it("rejects rubric content that explicitly scores a protected trait", async () => {
    const unsafe = structuredClone(rubric);
    unsafe.rubric.competencies[0].signals.push("accent");
    const judge = { judge: vi.fn().mockResolvedValue(validVerdict) };
    const pipeline = await fixture(judge, unsafe);
    expect(await pipeline.evaluate(final(), question())).toMatchObject({ reason: "unsupported-rubric" });
    expect(judge.judge).not.toHaveBeenCalled();
  });
  it("does not let a judge mutate the candidate evidence used for validation", async () => {
    vi.useFakeTimers();
    const pipeline = await fixture({ async judge(input) {
      input.answers[0].answer = "invented experience";
      return { ...validVerdict, evidence: ["invented experience"] };
    } });
    const result = pipeline.evaluate(final(), question());
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toMatchObject({ reason: "invalid-verdict" });
  });
  it("does not leak evaluator errors", async () => {
    vi.useFakeTimers();
    const pipeline = await fixture({ async judge() { throw new Error("private content"); } });
    const result = pipeline.evaluate(final(), question());
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toMatchObject({ state: "unavailable", reason: "evaluation-failed" });
    expect(JSON.stringify(await result)).not.toContain("private content");
  });
});
