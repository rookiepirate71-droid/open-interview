import { describe, expect, it } from "vitest";
import {
  createMemoryMonitor,
  evaluateMemoryGrowth,
  readProcessMemory,
} from "./memoryMonitor";

const metric = (pid: number, type: string, mb: number) => ({
  pid,
  type,
  memory: {
    workingSetSize: mb * 1024,
    peakWorkingSetSize: mb * 1024,
  },
});

describe("readProcessMemory", () => {
  it("converts kilobytes to bytes and sums the processes", () => {
    const snapshot = readProcessMemory(
      [metric(1, "Browser", 100), metric(2, "Renderer", 50)],
      1_000,
    );
    expect(snapshot.totalBytes).toBe(150 * 1024 ** 2);
    expect(snapshot.processes[1]).toMatchObject({
      pid: 2,
      type: "Renderer",
      workingSetBytes: 50 * 1024 ** 2,
    });
  });
});

describe("evaluateMemoryGrowth", () => {
  it("does not warn for a small or slow rise", () => {
    const baseline = readProcessMemory([metric(1, "Browser", 100)], 0);
    const current = readProcessMemory([metric(1, "Browser", 150)], 1);
    expect(evaluateMemoryGrowth(baseline, current).leaking).toBe(false);
  });

  it("warns when both the byte floor and the ratio are crossed", () => {
    const baseline = readProcessMemory([metric(1, "Browser", 100)], 0);
    const current = readProcessMemory([metric(1, "Browser", 400)], 1);
    expect(evaluateMemoryGrowth(baseline, current)).toMatchObject({
      leaking: true,
      growth: 300 * 1024 ** 2,
    });
  });
});

describe("createMemoryMonitor", () => {
  it("samples at startup and warns once when the threshold is crossed", () => {
    let now = 0;
    let workingSet = 100;
    let tick: (() => void) | undefined;
    const warnings: string[] = [];
    const monitor = createMemoryMonitor({
      getMetrics: () => [metric(1, "Browser", workingSet)],
      now: () => now,
      warn: (message) => warnings.push(message),
      setIntervalFn: ((callback: () => void) => {
        tick = callback;
        return { unref: () => undefined } as unknown as ReturnType<
          typeof setInterval
        >;
      }) as unknown as typeof setInterval,
      clearIntervalFn: (() => undefined) as unknown as typeof clearInterval,
    });

    monitor.start();
    expect(monitor.current()?.totalBytes).toBe(100 * 1024 ** 2);

    now = 60_000;
    workingSet = 400;
    tick?.();

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("memory:");
    monitor.stop();
  });
});
