import { describe, expect, it } from "vitest";
import type { SessionRouteAudit } from "../../../../../packages/shared/src/persistence";
import { sessionUsedSpeech } from "./reportAudio";

function entry(role: SessionRouteAudit["role"]): SessionRouteAudit {
  return {
    role,
    providerId: `${role}-provider`,
    location: "local",
    durationMs: 10,
    outcome: "ok",
  };
}

describe("sessionUsedSpeech", () => {
  it("reports a voice session from its opening synthesis", () => {
    expect(sessionUsedSpeech([entry("tts"), entry("llm")])).toBe(true);
  });

  it("reports a text session, which never reaches synthesis", () => {
    expect(sessionUsedSpeech([entry("llm")])).toBe(false);
  });

  it("reports an audit with no calls at all as no speech", () => {
    expect(sessionUsedSpeech([])).toBe(false);
  });

  it("does not guess when the record predates the audit", () => {
    expect(sessionUsedSpeech(undefined)).toBeUndefined();
  });
});
