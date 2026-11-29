import { describe, expect, it } from "vitest";
import { microphoneAccessGuidance } from "./microphoneAccess";

describe("microphoneAccessGuidance", () => {
  it("tells the candidate how to unblock Windows microphone access", () => {
    expect(microphoneAccessGuidance("denied")).toContain(
      "Privacy & security → Microphone",
    );
    expect(microphoneAccessGuidance("restricted")).toContain(
      "Let desktop apps access your microphone",
    );
  });

  it("explains the first prompt without blocking the interview", () => {
    expect(microphoneAccessGuidance("not-determined")).toContain("choose Allow");
  });

  it("has nothing to say when access is granted or unknown", () => {
    expect(microphoneAccessGuidance("granted")).toBeUndefined();
    expect(microphoneAccessGuidance("unknown")).toBeUndefined();
  });
});
