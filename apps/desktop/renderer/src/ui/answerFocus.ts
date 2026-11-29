import type { InterviewMode, Phase } from "./store";

export type AnswerFocusDecision = "focus" | "leave";

export type AnswerFocusInput = {
  /** The mode in force for the live session. */
  mode: InterviewMode;
  /** The phase the screen rendered on the previous commit. */
  from: Phase;
  /** The phase it renders now. */
  to: Phase;
  /** False once the interview has ended and the box is disabled. */
  inputEnabled: boolean;
  /** True when focus is already inside a text field the candidate is using. */
  activeElementIsTextEntry: boolean;
};

/**
 * Whether handing the turn back should move focus into the typed-answer box.
 *
 * A keyboard-only candidate sends with Enter while the Send button has focus.
 * The button then disables itself, because sending clears the box and an empty
 * box cannot be sent. Disabling the focused element drops focus to the document
 * body, so the next Tab restarts at the skip link and the whole page has to be
 * traversed again before the next answer. That is the loop the text mode has to
 * keep intact: type, Enter, type.
 *
 * The move happens only on the transition *into* `awaitingText`, only in text
 * mode, only while the box is enabled, and never when the candidate is already
 * typing in a text field. A voice interview is never moved: its answers are
 * spoken and its focus is not the interviewer's to take.
 */
export function planAnswerFocus(input: AnswerFocusInput): AnswerFocusDecision {
  if (input.mode !== "text") {
    return "leave";
  }
  if (input.to !== "awaitingText" || input.from === "awaitingText") {
    return "leave";
  }
  if (!input.inputEnabled) {
    return "leave";
  }
  if (input.activeElementIsTextEntry) {
    return "leave";
  }
  return "focus";
}

/**
 * Input types that hold text the candidate would lose by having focus moved.
 *
 * A checkbox or a button is not a place a candidate types, so focusing the
 * answer box from one of those is safe; a search or number field is.
 */
const nonTextInputTypes: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/**
 * Whether the active element is a text field.
 *
 * Duck-typed rather than an `instanceof` check so the decision can be reasoned
 * about — and tested — without a DOM.
 */
export function isTextEntry(element: unknown): boolean {
  if (typeof element !== "object" || element === null) {
    return false;
  }
  const tagName = (element as { tagName?: unknown }).tagName;
  if (typeof tagName !== "string") {
    return false;
  }
  const tag = tagName.toUpperCase();
  if (tag === "TEXTAREA") {
    return !(element as { readOnly?: unknown }).readOnly;
  }
  if (tag !== "INPUT") {
    return false;
  }
  if ((element as { readOnly?: unknown }).readOnly) {
    return false;
  }
  const type = (element as { type?: unknown }).type;
  if (typeof type !== "string") {
    return true;
  }
  return !nonTextInputTypes.has(type.toLowerCase());
}
