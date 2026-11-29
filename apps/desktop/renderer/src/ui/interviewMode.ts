import type { InterviewMode } from "./store";

/**
 * The answer mode is a preference, not interview state: it survives a finished
 * interview, a reload and a crash. It is stored inside the same preferences
 * record as the other display choices so a renderer cannot end up with two
 * records disagreeing.
 */
export const preferencesKey = "open-interview.preferences";

/**
 * The mode in force for a live session.
 *
 * A session snapshots its mode when it starts, and handlers that outlive a
 * render (reply playback, the focus handler, the screen effect, mute) read the
 * snapshot rather than the live preference, so a change cannot make them
 * disagree mid-turn.
 *
 * The snapshot only ever moves towards `text`. A voice interview that is
 * switched to text must close its microphone immediately — the candidate asked
 * not to be recorded — but a text interview must never acquire a microphone it
 * did not open, because that is the promise the mode exists to make.
 */
export function sessionModeAfter(
  sessionMode: InterviewMode,
  preference: InterviewMode,
): InterviewMode {
  return preference === "text" ? "text" : sessionMode;
}

/**
 * Only the exact stored value selects text. Anything else — a missing key, a
 * hand-edited record, a future value this renderer does not understand — falls
 * back to voice, which is the default and the path that asks before it records.
 */
export function parseStoredInterviewMode(raw: string | null): InterviewMode {
  if (!raw) {
    return "voice";
  }
  try {
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== "object" || stored === null) {
      return "voice";
    }
    return (stored as { interviewMode?: unknown }).interviewMode === "text"
      ? "text"
      : "voice";
  } catch {
    return "voice";
  }
}

type ReadableStorage = {
  getItem(key: string): string | null;
};

/**
 * Read the stored preference. A renderer with storage disabled throws on
 * `getItem`; that must not stop the app from starting, so a failure is the
 * default mode rather than an error.
 */
export function readStoredInterviewMode(storage: ReadableStorage): InterviewMode {
  try {
    return parseStoredInterviewMode(storage.getItem(preferencesKey));
  } catch {
    return "voice";
  }
}

/**
 * The value the store starts with, read during the first render.
 *
 * It has to be synchronous: the resume effect runs in the same commit as mount,
 * and it decides whether to reopen the microphone from this value. Restoring it
 * in an effect would run too late, and a reloaded text interview would come
 * back as voice and record the candidate.
 */
export function readStartupInterviewMode(): InterviewMode {
  try {
    if (typeof window === "undefined") {
      return "voice";
    }
    return readStoredInterviewMode(window.localStorage);
  } catch {
    return "voice";
  }
}
