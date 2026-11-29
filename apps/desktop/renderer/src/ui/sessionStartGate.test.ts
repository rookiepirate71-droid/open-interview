import { describe, expect, it } from "vitest";
import type { MicrophoneAccess } from "../../../../../packages/shared/src/desktopApi";
import { planSessionStart } from "./sessionStartGate";

describe("planSessionStart", () => {
  // Every access state, including the one the hook passes when it could not
  // read the permission at all (`unknown`).
  const accessStates: MicrophoneAccess[] = [
    "granted",
    "denied",
    "not-determined",
    "restricted",
    "unknown",
  ];

  it("starts a text interview whatever the microphone permission says", () => {
    for (const access of accessStates) {
      const decision = planSessionStart("text", access);
      expect(decision, access).toEqual({ kind: "start", needsMicrophone: false });
    }
  });

  it("starts a text interview when the microphone was never queried", () => {
    // The hook skips the permission lookup entirely in text mode, so this is
    // the state it actually calls with.
    expect(planSessionStart("text", undefined)).toEqual({
      kind: "start",
      needsMicrophone: false,
    });
  });

  it("never opens the microphone for a text interview, even when it is allowed", () => {
    // The regression this guards: text mode quietly keeping capture open, which
    // would record a candidate who chose not to be recorded.
    const decision = planSessionStart("text", "granted");
    expect(decision.kind === "start" && decision.needsMicrophone).toBe(false);
  });

  it("refuses a voice interview when the OS blocks the microphone", () => {
    expect(planSessionStart("voice", "denied")).toEqual({
      kind: "refuse",
      access: "denied",
    });
    expect(planSessionStart("voice", "restricted")).toEqual({
      kind: "refuse",
      access: "restricted",
    });
  });

  it("keeps every voice interview that starts on the microphone path", () => {
    // Existing behaviour: only a hard OS block refuses. "not-determined" must
    // still try, because that is the state before Windows shows its prompt.
    for (const access of ["granted", "not-determined", "unknown"] as const) {
      expect(planSessionStart("voice", access), access).toEqual({
        kind: "start",
        needsMicrophone: true,
      });
    }
  });
});
