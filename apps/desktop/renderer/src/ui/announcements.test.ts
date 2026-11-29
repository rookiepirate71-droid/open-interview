import { describe, expect, it } from "vitest";
import {
  allPhases,
  showsLiveCaptions,
  statusLabel,
} from "./announcements";

/**
 * The regression this file exists to catch: an audio-only status label reaching
 * a text interview. The label is announced (the status line is `aria-live`) and
 * it is also the presence ring's accessible name, so a wrong label tells a
 * keyboard or screen-reader candidate that a microphone they never opened is
 * listening, muted, paused or speaking.
 */
const audioVocabulary = /microphone|listen|audio|pause|speak|record/i;

describe("statusLabel in a text interview", () => {
  it("never claims a microphone, audio or speech, in any phase", () => {
    for (const phase of allPhases) {
      const label = statusLabel("text", phase);
      expect(label, `text mode, phase ${phase}`).toBeTruthy();
      expect(label, `text mode, phase ${phase}`).not.toMatch(audioVocabulary);
    }
  });

  it("only ever falls back to the waiting label, never rewords another phase", () => {
    // A new phase must be given a deliberate text-mode answer rather than
    // inheriting an audio one by default. If this fails, either the phase is
    // safe in both modes and belongs outside `audioOnlyPhases`, or it needs a
    // label that is true without a device.
    const textSafe = allPhases.filter(
      (phase) => statusLabel("text", phase) === statusLabel("voice", phase),
    );
    const downgraded = allPhases.filter(
      (phase) => !textSafe.includes(phase),
    );
    for (const phase of downgraded) {
      expect(statusLabel("text", phase), `text mode, phase ${phase}`).toBe(
        "Waiting for your answer",
      );
    }
    // The phases that must survive unchanged: the interview lifecycle itself.
    for (const phase of ["ready", "starting", "thinking", "ending", "ended", "error"] as const) {
      expect(textSafe).toContain(phase);
    }
  });

  it("hands the turn back as a waiting state, not a listening one", () => {
    expect(statusLabel("text", "awaitingText")).toBe("Waiting for your answer");
  });
});

describe("statusLabel in a voice interview", () => {
  it("keeps the microphone states the voice path is reviewed against", () => {
    // `e2e/mute.spec.ts` and the provider specs assert this wording, and the
    // voice path is unchanged by the text-mode work.
    expect(statusLabel("voice", "listening")).toBe("Listening");
    expect(statusLabel("voice", "muted")).toBe("Microphone muted");
    expect(statusLabel("voice", "reconnecting")).toBe(
      "Reconnecting the microphone",
    );
    expect(statusLabel("voice", "paused")).toBe("Paused");
    expect(statusLabel("voice", "speaking")).toBe("Speaking");
  });
});

describe("showsLiveCaptions", () => {
  it("hides captions in a text interview even when the preference is on", () => {
    // Regression: the transcript is already a live log, so a second live region
    // reads every interviewer turn twice in a mode that has no speech at all.
    expect(showsLiveCaptions("text", true)).toBe(false);
  });

  it("keeps captions for the voice interview that asked for them", () => {
    expect(showsLiveCaptions("voice", true)).toBe(true);
    expect(showsLiveCaptions("voice", false)).toBe(false);
    expect(showsLiveCaptions("text", false)).toBe(false);
  });
});
