import type { MicrophoneAccess } from "../../../../../packages/shared/src/desktopApi";
import type { InterviewMode } from "./store";

/**
 * What starting an interview is allowed to do, decided before any device is
 * touched.
 *
 * `needsMicrophone` is the only thing that authorises opening a capture, so a
 * text interview cannot end up holding the microphone even on a device where
 * the OS would have granted it.
 */
export type StartDecision =
  | { kind: "start"; needsMicrophone: boolean }
  | { kind: "refuse"; access: "denied" | "restricted" };

/**
 * A text interview exists so that a candidate whose OS blocks microphone access
 * for desktop apps can still be interviewed end to end. That makes the
 * microphone checks a property of the voice mode alone: in text mode the
 * platform is never asked about the microphone at all, which is why `access` is
 * `undefined` there.
 *
 * Keeping this out of the hook is deliberate. The refusal table is the part
 * worth reviewing and testing, and it needs no DOM to exercise.
 */
export function planSessionStart(
  mode: InterviewMode,
  access: MicrophoneAccess | undefined,
): StartDecision {
  if (mode === "text") {
    return { kind: "start", needsMicrophone: false };
  }
  if (access === "denied" || access === "restricted") {
    return { kind: "refuse", access };
  }
  return { kind: "start", needsMicrophone: true };
}
