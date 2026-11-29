import type { ClientSessionMetrics } from "../../../../../packages/shared/src/sessionMetrics";

const maxLatencySamples = 500;

export type SessionMetricsCollector = {
  reset(): void;
  recordAudioLevel(level: number): void;
  recordDeviceChange(): void;
  recordReconnect(): void;
  recordDroppedTurn(): void;
  recordTurn(durationMs: number): void;
  snapshot(): ClientSessionMetrics;
};

function percentile(sorted: number[], fraction: number): number | undefined {
  if (sorted.length === 0) return undefined;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1),
  );
  return sorted[index];
}

/**
 * Runs one interview turn and records its outcome in the session metrics.
 *
 * Both transports go through here. A typed answer is as much a turn as a spoken
 * one, so a text interview must not be reported as zero turns, and a failed
 * turn must be counted whichever way the answer was sent. The rejection is
 * rethrown unchanged: the caller still owns its own error handling.
 */
export async function meterTurn<T>(
  metrics: Pick<SessionMetricsCollector, "recordTurn" | "recordDroppedTurn">,
  run: () => Promise<T>,
  now: () => number = () => performance.now(),
): Promise<T> {
  const startedAt = now();
  try {
    const result = await run();
    metrics.recordTurn(now() - startedAt);
    return result;
  } catch (error) {
    metrics.recordDroppedTurn();
    throw error;
  }
}

export function createSessionMetricsCollector(): SessionMetricsCollector {
  let peak = 0;
  let sum = 0;
  let levelCount = 0;
  let deviceChanges = 0;
  let reconnects = 0;
  let droppedTurns = 0;
  let latencies: number[] = [];

  return {
    reset() {
      peak = 0;
      sum = 0;
      levelCount = 0;
      deviceChanges = 0;
      reconnects = 0;
      droppedTurns = 0;
      latencies = [];
    },
    recordAudioLevel(level) {
      if (!Number.isFinite(level)) return;
      const bounded = Math.min(100, Math.max(0, level));
      peak = Math.max(peak, bounded);
      sum += bounded;
      levelCount += 1;
    },
    recordDeviceChange() {
      deviceChanges += 1;
    },
    recordReconnect() {
      reconnects += 1;
    },
    recordDroppedTurn() {
      droppedTurns += 1;
    },
    recordTurn(durationMs) {
      if (!Number.isFinite(durationMs) || durationMs < 0) return;
      latencies.push(durationMs);
      if (latencies.length > maxLatencySamples) latencies.shift();
    },
    snapshot() {
      const sorted = [...latencies].sort((left, right) => left - right);
      const p50 = percentile(sorted, 0.5);
      const p95 = percentile(sorted, 0.95);
      return {
        audioLevelPeak: Math.round(peak),
        audioLevelAverage:
          levelCount === 0 ? 0 : Math.round((sum / levelCount) * 10) / 10,
        deviceChanges,
        reconnects,
        droppedTurns,
        turnCount: latencies.length,
        ...(p50 !== undefined ? { turnLatencyP50Ms: Math.round(p50) } : {}),
        ...(p95 !== undefined ? { turnLatencyP95Ms: Math.round(p95) } : {}),
      };
    },
  };
}
