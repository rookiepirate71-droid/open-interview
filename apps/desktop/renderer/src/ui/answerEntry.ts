/**
 * How a key press in the typed-answer box is interpreted.
 *
 * A text interview is typed, and answers are longer than a search query, so the
 * box is multi-line: `Shift+Enter` writes a new line and a bare `Enter` sends.
 * That is the contract candidates already know from chat, and it is the one a
 * screen reader announces correctly ("edit multi-line" rather than "edit
 * text").
 *
 * `isComposing` matters: while an input method editor (Japanese, Korean,
 * Chinese, Vietnamese) is composing, `Enter` commits the candidate's characters
 * to the field. Sending at that moment would submit half a word and throw the
 * rest away, so a composing Enter is never a send.
 */
export function shouldSendOnEnter(event: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
}): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}
