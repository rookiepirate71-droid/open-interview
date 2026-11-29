import type { StoredSession } from "../../../../../packages/shared/src/desktopApi";
import type { TranscriptLine } from "./store";

let lineCounter = 0;

function nextLineId(): string {
  lineCounter += 1;
  return `line-${lineCounter}`;
}

/**
 * Appends one spoken line. The id counter is module-global on purpose: ids stay
 * unique across sessions, and `reset` must not rewind them.
 */
export function appendLine(
  transcript: TranscriptLine[],
  line: Omit<TranscriptLine, "id">,
  makeId?: () => string,
): TranscriptLine[] {
  return [...transcript, { ...line, id: makeId ? makeId() : nextLineId() }];
}

/** Re-keys a stored transcript so it cannot collide with live line ids. */
export function fromStoredTranscript(
  session: Pick<StoredSession, "id" | "transcript">,
): TranscriptLine[] {
  return (session.transcript ?? []).map((line, index) => ({
    id: `stored-${session.id}-${index}`,
    role: line.role,
    text: line.text,
  }));
}
