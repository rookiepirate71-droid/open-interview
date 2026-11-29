import { describe, expect, it } from "vitest";
import { createSessionMetricsCollector, meterTurn } from "./sessionMetrics";

describe("session metrics collector", () => {
  it("summarises audio levels, device changes, reconnects, and turns", () => {
    const metrics = createSessionMetricsCollector();
    metrics.recordAudioLevel(10);
    metrics.recordAudioLevel(30);
    metrics.recordAudioLevel(20);
    metrics.recordDeviceChange();
    metrics.recordReconnect();
    metrics.recordTurn(1_000);
    metrics.recordTurn(500);
    metrics.recordTurn(2_000);

    expect(metrics.snapshot()).toEqual({
      audioLevelPeak: 30,
      audioLevelAverage: 20,
      deviceChanges: 1,
      reconnects: 1,
      droppedTurns: 0,
      turnCount: 3,
      turnLatencyP50Ms: 1_000,
      turnLatencyP95Ms: 2_000,
    });
  });

  it("clamps audio levels and resets cleanly", () => {
    const metrics = createSessionMetricsCollector();
    metrics.recordAudioLevel(-5);
    metrics.recordAudioLevel(500);
    expect(metrics.snapshot().audioLevelPeak).toBe(100);
    metrics.reset();
    expect(metrics.snapshot()).toEqual({
      audioLevelPeak: 0,
      audioLevelAverage: 0,
      deviceChanges: 0,
      reconnects: 0,
      droppedTurns: 0,
      turnCount: 0,
    });
  });
});

describe("metered turns", () => {
  // The regression this protects: a typed answer bypassed the turn meter, so a
  // complete text interview was stored with turnCount 0 and no latency, while
  // the report presented those zeros as measurements.
  it("records the duration of a completed turn and returns its result", async () => {
    const metrics = createSessionMetricsCollector();
    let clock = 0;
    const tick = () => (clock += 250);

    const result = await meterTurn(metrics, async () => "reply", tick);

    expect(result).toBe("reply");
    const snapshot = metrics.snapshot();
    expect(snapshot.turnCount).toBe(1);
    expect(snapshot.turnLatencyP50Ms).toBe(250);
    expect(snapshot.droppedTurns).toBe(0);
  });

  it("counts a failed turn as dropped and rethrows the same error", async () => {
    const metrics = createSessionMetricsCollector();
    const failure = new Error("the speech service did not answer");

    await expect(
      meterTurn(
        metrics,
        async () => {
          throw failure;
        },
        () => 0,
      ),
    ).rejects.toBe(failure);

    const snapshot = metrics.snapshot();
    expect(snapshot.droppedTurns).toBe(1);
    expect(snapshot.turnCount).toBe(0);
    expect(snapshot.turnLatencyP50Ms).toBeUndefined();
  });
});
