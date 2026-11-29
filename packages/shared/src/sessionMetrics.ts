/**
 * Client-side metrics for one interview. They explain a session without
 * recording audio: how loud the microphone was, whether the device changed,
 * how often capture reconnected, and how long turns took.
 */
export type ClientSessionMetrics = {
  /** Peak RMS level, 0–100. */
  audioLevelPeak: number;
  /** Mean RMS level, 0–100. */
  audioLevelAverage: number;
  /** Route/device changes reported during the session. */
  deviceChanges: number;
  /** Successful capture restarts after a drop. */
  reconnects: number;
  /** Turns that failed before a reply. */
  droppedTurns: number;
  /** Turns that produced a reply. */
  turnCount: number;
  /** Median turn latency, when at least one turn completed. */
  turnLatencyP50Ms?: number;
  /** 95th-percentile turn latency, when at least one turn completed. */
  turnLatencyP95Ms?: number;
};

function finite(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

/** Validates the renderer payload before it is written into a session record. */
export function validateClientSessionMetrics(
  input: unknown,
): ClientSessionMetrics | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  if (
    !finite(record.audioLevelPeak, 0, 100) ||
    !finite(record.audioLevelAverage, 0, 100) ||
    !finite(record.deviceChanges, 0, 1_000_000) ||
    !finite(record.reconnects, 0, 1_000_000) ||
    !finite(record.droppedTurns, 0, 1_000_000) ||
    !finite(record.turnCount, 0, 1_000_000)
  ) {
    return undefined;
  }
  const p50 = record.turnLatencyP50Ms;
  const p95 = record.turnLatencyP95Ms;
  if (
    (p50 !== undefined && !finite(p50, 0, 86_400_000)) ||
    (p95 !== undefined && !finite(p95, 0, 86_400_000))
  ) {
    return undefined;
  }
  return {
    audioLevelPeak: record.audioLevelPeak,
    audioLevelAverage: record.audioLevelAverage,
    deviceChanges: Math.round(record.deviceChanges),
    reconnects: Math.round(record.reconnects),
    droppedTurns: Math.round(record.droppedTurns),
    turnCount: Math.round(record.turnCount),
    ...(p50 !== undefined ? { turnLatencyP50Ms: p50 } : {}),
    ...(p95 !== undefined ? { turnLatencyP95Ms: p95 } : {}),
  };
}
