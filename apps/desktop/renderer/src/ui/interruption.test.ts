import { describe, expect, it } from "vitest";
import { shouldPauseForInterruption } from "./interruption";

describe("shouldPauseForInterruption", () => {
  it("pauses an active, listening interview", () => {
    expect(
      shouldPauseForInterruption({
        active: true,
        turnInProgress: false,
        muted: false,
      }),
    ).toBe(true);
  });

  it("does not pause a finished, muted, or in-flight turn", () => {
    for (const state of [
      { active: false, turnInProgress: false, muted: false },
      { active: true, turnInProgress: true, muted: false },
      { active: true, turnInProgress: false, muted: true },
    ]) {
      expect(shouldPauseForInterruption(state)).toBe(false);
    }
  });
});
