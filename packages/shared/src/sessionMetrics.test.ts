import { describe, expect, it } from "vitest";
import { validateClientSessionMetrics } from "./sessionMetrics";

const valid = {
  audioLevelPeak: 42,
  audioLevelAverage: 12,
  deviceChanges: 1,
  reconnects: 1,
  droppedTurns: 0,
  turnCount: 4,
  turnLatencyP50Ms: 900,
  turnLatencyP95Ms: 1_400,
};

describe("validateClientSessionMetrics", () => {
  it("accepts a bounded metrics payload", () => {
    expect(validateClientSessionMetrics(valid)).toEqual(valid);
  });

  it("rejects out-of-range or missing fields", () => {
    expect(validateClientSessionMetrics({ ...valid, audioLevelPeak: 101 })).toBeUndefined();
    expect(validateClientSessionMetrics({ ...valid, turnCount: -1 })).toBeUndefined();
    expect(validateClientSessionMetrics({ ...valid, reconnects: "1" })).toBeUndefined();
    expect(validateClientSessionMetrics(undefined)).toBeUndefined();
  });

  it("keeps latency optional", () => {
    const { turnLatencyP50Ms: _p50, turnLatencyP95Ms: _p95, ...withoutLatency } = valid;
    expect(validateClientSessionMetrics(withoutLatency)).toEqual(withoutLatency);
  });
});
