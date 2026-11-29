import type { SessionRecord } from "../../../packages/shared/src/persistence";

export const maxSessions = 200;
export const maxTranscriptLines = 2_000;
export const maxTranscriptText = 10_000;

/**
 * The monolithic sessions.json is read whole, so a file above this is refused
 * before Node tries to allocate it. Above V8's max string length the read would
 * throw ERR_STRING_TOO_LONG, which latches the store as damaged and also blocks
 * purge - the one escape hatch the user has.
 */
export const maxSessionFileBytes = 128 * 1024 * 1024;

/**
 * The same caps the read side enforces, checked before a write. Without this,
 * one oversized save produces a file the next read rejects as corrupt and
 * quarantines, losing the entire history.
 */
export function sessionRecordProblem(record: SessionRecord): string | undefined {
  if (typeof record.id !== "string" || !record.id.trim()) {
    return "That interview has no id and cannot be saved.";
  }
  if (typeof record.model !== "string" || !record.model.trim()) {
    return "That interview has no model and cannot be saved.";
  }
  if (
    !Number.isFinite(record.startedAt) ||
    !Number.isFinite(record.endedAt)
  ) {
    return "That interview has invalid timestamps and cannot be saved.";
  }
  if (!Array.isArray(record.transcript)) {
    return "That interview has no transcript and cannot be saved.";
  }
  if (record.transcript.length > maxTranscriptLines) {
    return `That interview has ${record.transcript.length} transcript lines; the limit is ${maxTranscriptLines}.`;
  }
  const invalidLine = record.transcript.find(
    (line) =>
      !line ||
      (line.role !== "interviewer" && line.role !== "candidate") ||
      typeof line.text !== "string",
  );
  if (invalidLine) {
    return "That interview has an invalid transcript line and cannot be saved.";
  }
  const oversized = record.transcript.find(
    (line) => line.text.length > maxTranscriptText,
  );
  if (oversized) {
    return `A transcript line is ${oversized.text.length} characters; the limit is ${maxTranscriptText}.`;
  }
  return undefined;
}
