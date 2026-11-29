import { describe, expect, it } from "vitest";
import {
  gpuCrashThreshold,
  gpuCrashWindowMs,
  shouldEnterSafeMode,
} from "./gpuSafeMode";

describe("shouldEnterSafeMode", () => {
  it("does not enter safe mode for a single crash", () => {
    expect(shouldEnterSafeMode({ crashes: 1, lastCrashAt: 1_000 }, 2_000)).toBe(
      false,
    );
  });

  it("enters after the threshold inside the window", () => {
    expect(
      shouldEnterSafeMode(
        { crashes: gpuCrashThreshold, lastCrashAt: 1_000 },
        1_000 + gpuCrashWindowMs,
      ),
    ).toBe(true);
  });

  it("ignores an old crash record", () => {
    expect(
      shouldEnterSafeMode(
        { crashes: gpuCrashThreshold, lastCrashAt: 1_000 },
        1_000 + gpuCrashWindowMs + 1,
      ),
    ).toBe(false);
  });
});
