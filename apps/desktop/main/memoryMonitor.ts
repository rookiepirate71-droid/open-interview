/* ============================================================================
   Process memory, for a 60-minute interview rather than a 60-second demo.
   ----------------------------------------------------------------------------
   Electron already exposes per-process working sets. This module turns them
   into a stable shape, samples them on an interval, and warns when the total
   has grown past both a byte floor and a ratio. It does not kill a process or
   set a hard limit: a warning that names the process is more useful than a
   silent restart in the middle of an interview.
   ========================================================================== */

export type ProcessMemory = {
  pid: number;
  type: string;
  workingSetBytes: number;
  peakWorkingSetBytes: number;
};

export type MemorySnapshot = {
  atMs: number;
  totalBytes: number;
  processes: ProcessMemory[];
};

type ProcessMetricLike = {
  pid: number;
  type: string;
  memory: {
    workingSetSize: number;
    peakWorkingSetSize: number;
  };
};

const kilobytes = 1024;

export function readProcessMemory(
  metrics: ProcessMetricLike[],
  atMs = Date.now(),
): MemorySnapshot {
  const processes = metrics.map((metric) => ({
    pid: metric.pid,
    type: metric.type,
    workingSetBytes: metric.memory.workingSetSize * kilobytes,
    peakWorkingSetBytes: metric.memory.peakWorkingSetSize * kilobytes,
  }));
  return {
    atMs,
    totalBytes: processes.reduce(
      (total, process) => total + process.workingSetBytes,
      0,
    ),
    processes,
  };
}

export function evaluateMemoryGrowth(
  baseline: MemorySnapshot,
  current: MemorySnapshot,
  {
    growthBytes = 200 * 1024 * 1024,
    growthRatio = 0.25,
  }: { growthBytes?: number; growthRatio?: number } = {},
): { leaking: boolean; growth: number; ratio: number } {
  const growth = current.totalBytes - baseline.totalBytes;
  const ratio =
    baseline.totalBytes > 0 ? growth / baseline.totalBytes : growth > 0 ? 1 : 0;
  return {
    leaking: growth >= growthBytes && ratio >= growthRatio,
    growth,
    ratio,
  };
}

export function createMemoryMonitor({
  getMetrics,
  intervalMs = 60_000,
  now = Date.now,
  warn = (message: string) => console.warn(message),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}: {
  getMetrics: () => ProcessMetricLike[];
  intervalMs?: number;
  now?: () => number;
  warn?: (message: string) => void;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}): {
  start(): void;
  stop(): void;
  current(): MemorySnapshot | undefined;
} {
  let baseline: MemorySnapshot | undefined;
  let latest: MemorySnapshot | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  function sample(): MemorySnapshot {
    const snapshot = readProcessMemory(getMetrics(), now());
    latest = snapshot;
    return snapshot;
  }

  return {
    start() {
      if (timer) return;
      baseline = sample();
      timer = setIntervalFn(() => {
        const snapshot = sample();
        if (!baseline) return;
        const result = evaluateMemoryGrowth(baseline, snapshot);
        if (result.leaking) {
          warn(
            `memory: working set grew ${Math.round(result.growth / 1024 ** 2)} MB (${Math.round(
              result.ratio * 100,
            )}%) since startup; processes=${snapshot.processes
              .map((process) => `${process.type}:${Math.round(process.workingSetBytes / 1024 ** 2)}MB`)
              .join(",")}`,
          );
          baseline = snapshot;
        }
      }, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) {
        clearIntervalFn(timer);
        timer = undefined;
      }
    },
    current: () => latest,
  };
}
