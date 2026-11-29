import { describe, expect, it } from "vitest";
import { isTextEntry, planAnswerFocus } from "./answerFocus";

const textTurn = {
  mode: "text",
  from: "thinking",
  to: "awaitingText",
  inputEnabled: true,
  activeElementIsTextEntry: false,
} as const;

/**
 * The regression these cases exist to catch: a text interview that drops focus
 * to the document body after every sent answer, so a keyboard-only candidate
 * must tab through the whole page again for each turn.
 */
describe("planAnswerFocus", () => {
  it("moves focus into the answer box when a typed turn ends", () => {
    expect(planAnswerFocus(textTurn)).toBe("focus");
    expect(planAnswerFocus({ ...textTurn, from: "speaking" })).toBe("focus");
  });

  it("moves focus when a text interview opens", () => {
    // The first question arrives while focus is on a Start button that has
    // unmounted, so the box is the only useful place to be.
    expect(planAnswerFocus({ ...textTurn, from: "connecting" })).toBe("focus");
  });

  it("leaves focus alone on every other transition", () => {
    for (const to of ["ready", "starting", "connecting", "thinking", "speaking", "ending", "ended", "error"] as const) {
      expect(planAnswerFocus({ ...textTurn, to }), `to ${to}`).toBe("leave");
    }
  });

  it("does not re-focus while the turn is already waiting", () => {
    // A re-render during `awaitingText` (a caption, a timer tick, a notice)
    // must not pull focus out of wherever the candidate put it.
    expect(planAnswerFocus({ ...textTurn, from: "awaitingText" })).toBe("leave");
  });

  it("never takes focus from a candidate who is already typing", () => {
    expect(
      planAnswerFocus({ ...textTurn, activeElementIsTextEntry: true }),
    ).toBe("leave");
  });

  it("never moves focus in a voice interview", () => {
    // The typed box exists there as a fallback, but speaking is the medium; the
    // interviewer must not move a voice candidate's focus mid-answer.
    expect(planAnswerFocus({ ...textTurn, mode: "voice" })).toBe("leave");
  });

  it("leaves focus alone once the interview has ended", () => {
    expect(planAnswerFocus({ ...textTurn, inputEnabled: false })).toBe("leave");
  });
});

describe("isTextEntry", () => {
  it("recognises the fields a candidate types in", () => {
    expect(isTextEntry({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTextEntry({ tagName: "input", type: "TEXT" })).toBe(true);
    expect(isTextEntry({ tagName: "INPUT" })).toBe(true);
    expect(isTextEntry({ tagName: "INPUT", type: "search" })).toBe(true);
    expect(isTextEntry({ tagName: "TEXTAREA" })).toBe(true);
  });

  it("does not treat buttons or non-text inputs as typing targets", () => {
    expect(isTextEntry({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTextEntry({ tagName: "INPUT", type: "submit" })).toBe(false);
    expect(isTextEntry({ tagName: "BUTTON" })).toBe(false);
    expect(isTextEntry({ tagName: "SELECT" })).toBe(false);
  });

  it("does not treat a read-only field as somewhere the candidate is typing", () => {
    expect(isTextEntry({ tagName: "INPUT", type: "text", readOnly: true })).toBe(
      false,
    );
    expect(isTextEntry({ tagName: "TEXTAREA", readOnly: true })).toBe(false);
  });

  it("ignores anything that is not an element", () => {
    // Focus can be on the document body, which has no tagName.
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(undefined)).toBe(false);
    expect(isTextEntry("INPUT")).toBe(false);
    expect(isTextEntry({})).toBe(false);
  });
});
