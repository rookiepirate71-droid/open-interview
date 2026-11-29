import { describe, expect, it, vi } from "vitest";
import { createInterviewPowerBlocker } from "./interviewPowerBlocker";

function fakeApi() {
  const started = new Set<number>();
  let next = 1;
  return {
    start: vi.fn(() => {
      const id = next++;
      started.add(id);
      return id;
    }),
    stop: vi.fn((id: number) => {
      started.delete(id);
    }),
    isStarted: vi.fn((id: number) => started.has(id)),
    started,
  };
}

describe("createInterviewPowerBlocker", () => {
  it("starts once and stops once", () => {
    const api = fakeApi();
    const blocker = createInterviewPowerBlocker(api);

    blocker.start();
    blocker.start();
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(api.started.size).toBe(1);

    blocker.stop();
    blocker.stop();
    expect(api.stop).toHaveBeenCalledTimes(1);
    expect(api.started.size).toBe(0);
  });

  it("starts again after a stop", () => {
    const api = fakeApi();
    const blocker = createInterviewPowerBlocker(api);

    blocker.start();
    blocker.stop();
    blocker.start();

    expect(api.start).toHaveBeenCalledTimes(2);
    expect(api.started.size).toBe(1);
  });
});
