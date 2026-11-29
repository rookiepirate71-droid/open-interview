import type { SessionRouteAudit } from "../../../../../packages/shared/src/persistence";

/**
 * Whether a reopened interview ever used speech.
 *
 * A reopened report has no answer mode of its own: the mode is a renderer
 * preference, not part of the stored record, so the report cannot ask
 * `interviewMode` about a session that ended in an earlier launch.
 *
 * The route audit is the durable evidence. A voice interview synthesizes its
 * opening line before the first question, so its audit always holds a `tts`
 * entry (the router records failures too); a text interview never reaches the
 * speech engine at all, so it holds none. That makes the audit a better answer
 * than the audio level: a text session and a silent microphone both record
 * level zero, and zeros cannot tell those apart.
 *
 * `undefined` means the record predates the audit, so the report must keep
 * showing what it has rather than guess.
 */
export function sessionUsedSpeech(
  routeAudit: SessionRouteAudit[] | undefined,
): boolean | undefined {
  if (routeAudit === undefined) {
    return undefined;
  }
  return routeAudit.some((entry) => entry.role === "tts");
}
