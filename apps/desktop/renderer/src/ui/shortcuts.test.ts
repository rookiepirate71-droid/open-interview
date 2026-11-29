import { describe, expect, it } from "vitest";
import {
  interviewShortcuts,
  isTypingTarget,
  resolveShortcut,
} from "./shortcuts";

describe("resolveShortcut", () => {
  it("maps the interview keys", () => {
    expect(resolveShortcut({ key: "m" }, undefined)).toBe("toggle-mute");
    expect(resolveShortcut({ key: "R" }, undefined)).toBe("repeat-question");
    expect(resolveShortcut({ key: "?" }, undefined)).toBe("help");
  });

  it("ignores a modifier combination and an unknown key", () => {
    expect(resolveShortcut({ key: "m", ctrlKey: true }, undefined)).toBeUndefined();
    expect(resolveShortcut({ key: "m", metaKey: true }, undefined)).toBeUndefined();
    expect(resolveShortcut({ key: "x" }, undefined)).toBeUndefined();
  });

  it("does not steal a key while the candidate is typing", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
      expect(resolveShortcut({ key: "m" }, { tagName })).toBeUndefined();
    }
    expect(
      resolveShortcut({ key: "m" }, { tagName: "DIV", isContentEditable: true }),
    ).toBeUndefined();
    expect(resolveShortcut({ key: "m" }, { tagName: "BUTTON" })).toBe(
      "toggle-mute",
    );
  });

  it("has a description for every shortcut", () => {
    for (const shortcut of interviewShortcuts) {
      expect(shortcut.description.length).toBeGreaterThan(0);
    }
  });
});

describe("isTypingTarget", () => {
  it("handles a missing or plain target", () => {
    expect(isTypingTarget(undefined)).toBe(false);
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ isContentEditable: true })).toBe(true);
  });
});
