import { describe, expect, it, vi } from "vitest";
import {
  maxTurnMs,
  VoiceActivityDetector,
  voiceWindowMs,
} from "./voiceActivity";

/** Production capture geometry: 4096-sample buffers at 48 kHz. */
const captureFrameSamples = 4096;
const captureSampleRateHz = 48_000;

function mixedFrame(speechWindows: number, silentWindows: number): Float32Array {
  const windowSamples = Math.round(
    (captureSampleRateHz * voiceWindowMs) / 1000,
  );
  const frame = new Float32Array(captureFrameSamples);
  for (let window = 0; window < speechWindows + silentWindows; window += 1) {
    const start = window * windowSamples;
    if (start + windowSamples > frame.length) {
      break;
    }
    if (window < speechWindows) {
      frame.fill(0.05, start, start + windowSamples);
    }
  }
  return frame;
}

describe("VoiceActivityDetector", () => {
  it("reports a speech start once after the minimum utterance length", () => {
    const onSpeechStart = vi.fn();
    const detector = new VoiceActivityDetector({
      sampleRateHz: 1_000,
      silenceDurationMs: 500,
      minSpeechDurationMs: 100,
      preRollMs: 0,
      threshold: 0.1,
      onSpeechStart,
    });

    detector.processFrame(new Float32Array(50).fill(0.2));
    expect(onSpeechStart).not.toHaveBeenCalled();
    detector.processFrame(new Float32Array(50).fill(0.2));
    expect(onSpeechStart).toHaveBeenCalledTimes(1);
    detector.processFrame(new Float32Array(50).fill(0.2));
    expect(onSpeechStart).toHaveBeenCalledTimes(1);
  });

  it("uses the higher barge-in gate while the interviewer is speaking", () => {
    const onSpeechStart = vi.fn();
    const detector = new VoiceActivityDetector({
      sampleRateHz: 1_000,
      silenceDurationMs: 500,
      minSpeechDurationMs: 100,
      preRollMs: 0,
      threshold: 0.1,
      bargeInThreshold: 0.3,
      onSpeechStart,
    });

    detector.setPlaybackActive(true);
    detector.processFrame(new Float32Array(200).fill(0.2));
    expect(onSpeechStart).not.toHaveBeenCalled();

    detector.processFrame(new Float32Array(200).fill(0.4));
    expect(onSpeechStart).toHaveBeenCalledTimes(1);
  });

  it("emits speech after the configured silence gap without a manual stop", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: 1_000,
      silenceDurationMs: 500,
      minSpeechDurationMs: 100,
      preRollMs: 0,
      threshold: 0.1,
    });

    expect(detector.processFrame(new Float32Array(100).fill(0.2))).toBeUndefined();
    for (let index = 0; index < 4; index += 1) {
      expect(detector.processFrame(new Float32Array(100))).toBeUndefined();
    }

    const segment = detector.processFrame(new Float32Array(100));
    expect(segment).toBeInstanceOf(Float32Array);
    expect(segment?.[0]).toBeCloseTo(0.2);
  });

  it("ignores short noise below the minimum speech duration", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: 1_000,
      silenceDurationMs: 200,
      minSpeechDurationMs: 300,
      preRollMs: 0,
      threshold: 0.1,
    });

    detector.processFrame(new Float32Array(100).fill(0.2));
    expect(detector.processFrame(new Float32Array(200))).toBeUndefined();
  });

  it("restarts the silence timer when speech resumes before the threshold", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: 1_000,
      silenceDurationMs: 500,
      minSpeechDurationMs: 100,
      preRollMs: 0,
      threshold: 0.1,
    });

    detector.processFrame(new Float32Array(100).fill(0.2));
    detector.processFrame(new Float32Array(200));
    detector.processFrame(new Float32Array(100).fill(0.2));
    for (let index = 0; index < 4; index += 1) {
      expect(detector.processFrame(new Float32Array(100))).toBeUndefined();
    }

    expect(detector.processFrame(new Float32Array(100))).toBeInstanceOf(
      Float32Array,
    );
  });

  it("does not end a turn on a frame that is mostly speech with a phoneme gap", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: captureSampleRateHz,
      silenceDurationMs: 1000,
      minSpeechDurationMs: 250,
      preRollMs: 0,
      threshold: 0.002,
    });

    // One capture buffer, ~85ms: loud speech, a 20ms gap, loud speech again.
    // Judged as a single block this averages below a typical gate and would
    // end the answer mid-word.
    expect(detector.processFrame(mixedFrame(3, 1))).toBeUndefined();

    let segment: Float32Array | undefined;
    for (let index = 0; index < 12; index += 1) {
      segment = detector.processFrame(new Float32Array(captureFrameSamples)) ?? segment;
    }

    // The 1s gap never accumulated, because the gap between the two speech
    // windows reset it, so the answer is still open after a full second.
    expect(segment).toBeUndefined();
  });

  it("still ends a turn after a genuinely continuous silence", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: captureSampleRateHz,
      silenceDurationMs: 500,
      minSpeechDurationMs: 250,
      preRollMs: 0,
      threshold: 0.002,
    });

    // Long enough to clear the minimum utterance length, then silent throughout.
for (let index = 0; index < 4; index += 1) {
      detector.processFrame(new Float32Array(captureFrameSamples).fill(0.05));
    }

    let segment: Float32Array | undefined;
    for (let index = 0; index < 8; index += 1) {
      segment =
        detector.processFrame(new Float32Array(captureFrameSamples)) ?? segment;
    }

    expect(segment).toBeInstanceOf(Float32Array);
  });

  it("force-ends a turn that would otherwise run past the maximum", () => {
    const detector = new VoiceActivityDetector({
      sampleRateHz: captureSampleRateHz,
      // Long enough that only the hard cap can end this turn.
      silenceDurationMs: 5000,
      minSpeechDurationMs: 250,
      preRollMs: 0,
      threshold: 0.002,
    });

    const loud = new Float32Array(captureFrameSamples).fill(0.2);
    const perFrameMs = (captureFrameSamples / captureSampleRateHz) * 1000;
    const framesNeeded = Math.ceil(maxTurnMs / perFrameMs) + 1;

    let segment: Float32Array | undefined;
    for (let index = 0; index < framesNeeded; index += 1) {
      segment = detector.processFrame(loud) ?? segment;
    }

    expect(segment).toBeInstanceOf(Float32Array);
    expect((segment?.length ?? 0) / captureSampleRateHz).toBeGreaterThan(100);
  });
});
