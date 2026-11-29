import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseStoredInterviewMode,
  readStartupInterviewMode,
  readStoredInterviewMode,
  sessionModeAfter,
} from "./interviewMode";

describe("parseStoredInterviewMode", () => {
  it("restores text from the preferences record", () => {
    expect(parseStoredInterviewMode('{"interviewMode":"text"}')).toBe("text");
  });

  it("ignores a record that cannot be trusted", () => {
    // Every one of these would otherwise be a way to start a text interview by
    // accident, or to start a voice one after the candidate chose text.
    for (const raw of [
      null,
      "",
      "not json",
      "null",
      "[]",
      "{}",
      '{"interviewMode":"Text"}',
      '{"interviewMode":"voice"}',
      '{"interviewMode":true}',
      '{"interviewMode":null}',
    ]) {
      expect(parseStoredInterviewMode(raw), String(raw)).toBe("voice");
    }
  });
});

describe("readStoredInterviewMode", () => {
  it("reads the preferences record the app writes", () => {
    const storage = {
      getItem: (key: string) =>
        key === "open-interview.preferences"
          ? '{"captions":true,"interviewMode":"text"}'
          : null,
    };
    expect(readStoredInterviewMode(storage)).toBe("text");
  });

  it("falls back to voice when storage is empty or blocked", () => {
    expect(readStoredInterviewMode({ getItem: () => null })).toBe("voice");
    expect(
      readStoredInterviewMode({
        getItem: () => {
          throw new Error("storage disabled");
        },
      }),
    ).toBe("voice");
  });
});

describe("readStartupInterviewMode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores text during startup, before any effect can open the microphone", () => {
    // This is the value the store's first render uses. The resume effect reads
    // it in the same commit, so an effect-based restore would be too late.
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => '{"interviewMode":"text"}',
      },
    });
    expect(readStartupInterviewMode()).toBe("text");
  });

  it("defaults to voice without a renderer window", () => {
    vi.stubGlobal("window", undefined);
    expect(readStartupInterviewMode()).toBe("voice");
  });
});

describe("sessionModeAfter", () => {
  it("closes a voice interview down to text", () => {
    expect(sessionModeAfter("voice", "text")).toBe("text");
  });

  it("never lets a text interview acquire a microphone", () => {
    // The regression this guards: switching the preference back to voice while
    // a text interview is live must not turn the microphone on.
    expect(sessionModeAfter("text", "voice")).toBe("text");
  });

  it("keeps the session mode when the preference did not change", () => {
    expect(sessionModeAfter("voice", "voice")).toBe("voice");
    expect(sessionModeAfter("text", "text")).toBe("text");
  });
});
