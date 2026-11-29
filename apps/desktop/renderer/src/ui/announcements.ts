import type { InterviewMode, Phase } from "./store";

/**
 * What the interview says it is doing, per answer mode.
 *
 * This is the copy a screen reader consumes: the status line is a live region,
 * and the presence ring carries the same words in its accessible name.
 *
 * A text interview has no microphone and never speaks. `Listening`,
 * `Reconnecting the microphone`, `Microphone muted`, `Paused` and `Speaking`
 * each describe a device that session does not have, so in text mode those
 * phases report the only thing that is true instead: the interview is waiting
 * for the answer.
 */
const phaseLabel: Record<Phase, string> = {
  ready: "Idle",
  starting: "Opening the interview",
  connecting: "Connecting",
  reconnecting: "Reconnecting the microphone",
  listening: "Listening",
  muted: "Microphone muted",
  thinking: "Thinking",
  speaking: "Speaking",
  awaitingText: "Waiting for your answer",
  paused: "Paused",
  ending: "Ending the interview",
  ended: "Interview ended",
  error: "Needs attention",
};

/**
 * The phases whose label is a claim about audio hardware or speech.
 *
 * Kept as a set rather than a per-mode table so a phase added later is
 * automatically treated as safe for both modes until someone says otherwise,
 * and `phaseLabel` above stays the one place that has to list every phase.
 */
const audioOnlyPhases: ReadonlySet<Phase> = new Set<Phase>([
  "listening",
  "reconnecting",
  "muted",
  "paused",
  "speaking",
]);

/** Every phase the status line can render. Derived from the exhaustive map. */
export const allPhases = Object.keys(phaseLabel) as Phase[];

export function statusLabel(mode: InterviewMode, phase: Phase): string {
  if (mode === "text" && audioOnlyPhases.has(phase)) {
    return phaseLabel.awaitingText;
  }
  return phaseLabel[phase];
}

/**
 * Whether the live caption region is rendered.
 *
 * Captions exist to carry speech that was heard or is being spoken. In a text
 * interview the interviewer's reply is already a transcript line, and the
 * transcript is itself a live log (`role="log"`, `aria-relevant="additions"`),
 * so a captions region would put the same question into a second live region
 * and a screen reader would read every turn twice. The preference still
 * applies to voice interviews, which is where it was chosen.
 */
export function showsLiveCaptions(
  mode: InterviewMode,
  captions: boolean,
): boolean {
  return captions && mode !== "text";
}
