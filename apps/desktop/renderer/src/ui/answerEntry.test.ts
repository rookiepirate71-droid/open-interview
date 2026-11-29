import { describe, expect, it } from "vitest";
import { shouldSendOnEnter } from "./answerEntry";

/**
 * The regression these cases exist to catch: Enter stops sending in the text
 * interview, or Shift+Enter starts sending as well, so a candidate can no
 * longer write a multi-line answer at all.
 */
describe("shouldSendOnEnter", () => {
  it("sends on a bare Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: false, isComposing: false })).toBe(true);
  });

  it("writes a new line on Shift+Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: true, isComposing: false })).toBe(false);
  });

  it("never sends while an input method editor is composing", () => {
    // The IME uses Enter to commit characters; sending here would submit a
    // half-typed word.
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
  });

  it("ignores every other key", () => {
    for (const key of ["a", "Tab", "Escape", "NumpadEnter", " "]) {
      expect(shouldSendOnEnter({ key, shiftKey: false, isComposing: false }), key).toBe(false);
    }
  });
});
