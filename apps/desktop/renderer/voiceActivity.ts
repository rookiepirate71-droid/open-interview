type VoiceActivityOptions = {
  sampleRateHz: number;
  silenceDurationMs: number;
  minSpeechDurationMs?: number;
  preRollMs?: number;
  threshold?: number;
  /** Called once when speech has lasted long enough to be a real interruption. */
  onSpeechStart?: () => void;
  /** A higher gate used while the interviewer is speaking. */
  bargeInThreshold?: number;
};

/**
 * The analysis window. 20 ms matches the speech-rate scale at which a phoneme
 * gap is distinguishable from a pause, and keeps the hangover timer honest:
 * a one-second pause must be fifty consecutive silent windows.
 */
export const voiceWindowMs = 20;

/**
 * A turn is force-ended past this length so one candidate cannot hold the
 * microphone open indefinitely or grow a segment the 8 MB payload limit would
 * reject outright.
 */
export const maxTurnMs = 120_000;

/**
 * RMS amplitude gate, roughly -54 dBFS. Deliberately far lower than a typical
 * gate so quiet laptop microphones still register as speech; the minimum
 * utterance length below is what stops background noise from opening a turn.
 */
const speechThreshold = 0.002;

export class VoiceActivityDetector {
  private readonly sampleRateHz: number;
  private readonly minSpeechSamples: number;
  private readonly maxPreRollSamples: number;
  private readonly maxTrailingSilenceSamples: number;
  private readonly baseThreshold: number;
  private readonly bargeInThreshold: number;
  private readonly onSpeechStart?: () => void;
  private playbackActive = false;
  private speechStartNotified = false;
  private silenceSamples: number;
  private preRollFrames: Float32Array[] = [];
  private preRollSamples = 0;
  private segmentFrames: Float32Array[] = [];
  private speechSamples = 0;
  private trailingSilenceSamples = 0;
  private speaking = false;

  constructor(options: VoiceActivityOptions) {
    if (!Number.isInteger(options.sampleRateHz) || options.sampleRateHz <= 0) {
      throw new Error("Sample rate must be a positive integer");
    }

    this.sampleRateHz = options.sampleRateHz;
    this.minSpeechSamples = Math.round(
      ((options.minSpeechDurationMs ?? 250) * options.sampleRateHz) / 1000,
    );
    this.maxPreRollSamples = Math.round(
      ((options.preRollMs ?? 200) * options.sampleRateHz) / 1000,
    );
    this.maxTrailingSilenceSamples = Math.round(
      (100 * options.sampleRateHz) / 1000,
    );
    this.baseThreshold = options.threshold ?? speechThreshold;
    this.bargeInThreshold =
      options.bargeInThreshold ?? Math.max(this.baseThreshold, 0.012);
    this.onSpeechStart = options.onSpeechStart;
    this.silenceSamples = this.toSamples(options.silenceDurationMs);
  }

  processFrame(frame: Float32Array): Float32Array | undefined {
    if (frame.length === 0) {
      return undefined;
    }

    // A frame is judged in short windows, not as one block. Judging 85ms of
    // audio by its average marks a frame that is mostly speech with a
    // phoneme gap as silence, which ends the turn mid-answer.
    for (const window of this.window(frame)) {
      const segment = this.processWindow(window);
      if (segment) {
        return segment;
      }
    }
    return undefined;
  }

  private processWindow(window: Float32Array): Float32Array | undefined {
    if (this.isSpeech(window)) {
      if (!this.speaking) {
        this.speaking = true;
        this.segmentFrames = this.preRollFrames;
        this.preRollFrames = [];
        this.preRollSamples = 0;
        this.speechSamples = 0;
        this.trailingSilenceSamples = 0;
        this.speechStartNotified = false;
      }
      this.segmentFrames.push(window);
      this.speechSamples += window.length;
      this.trailingSilenceSamples = 0;
      this.silenceSamples = this.defaultSilenceSamples;
      if (!this.speechStartNotified && this.speechSamples >= this.minSpeechSamples) {
        this.speechStartNotified = true;
        this.onSpeechStart?.();
      }
      if (this.segmentDurationMs() >= maxTurnMs) {
        // Forced out rather than waiting on a silence that may never come.
        const segment = this.joinFrames(this.segmentFrames);
        this.reset();
        return segment;
      }
      return undefined;
    }

    if (!this.speaking) {
      this.addPreRoll(window);
      return undefined;
    }

    if (this.trailingSilenceSamples < this.maxTrailingSilenceSamples) {
      const keepSamples = Math.min(
        window.length,
        this.maxTrailingSilenceSamples - this.trailingSilenceSamples,
      );
      if (keepSamples > 0) {
        this.segmentFrames.push(window.slice(0, keepSamples));
      }
    }
    this.trailingSilenceSamples += window.length;
    this.silenceSamples -= window.length;
    if (this.silenceSamples > 0) {
      return undefined;
    }

    const segment =
      this.speechSamples >= this.minSpeechSamples
        ? this.joinFrames(this.segmentFrames)
        : undefined;
    this.reset();
    return segment;
  }

  /** Splits a buffer into fixed analysis windows, copying each one. */
  private *window(frame: Float32Array): Generator<Float32Array> {
    const size = Math.max(
      1,
      Math.round((this.sampleRateHz * voiceWindowMs) / 1000),
    );
    for (let offset = 0; offset < frame.length; offset += size) {
      const end = Math.min(offset + size, frame.length);
      yield frame.slice(offset, end);
    }
  }

  setSilenceDurationMs(durationMs: number): void {
    this.silenceSamples = this.toSamples(durationMs);
  }

  /** Use the higher gate while the interviewer's voice is playing. */
  setPlaybackActive(active: boolean): void {
    this.playbackActive = active;
  }

  reset(): void {
    this.speaking = false;
    this.preRollFrames = [];
    this.preRollSamples = 0;
    this.segmentFrames = [];
    this.speechSamples = 0;
    this.trailingSilenceSamples = 0;
    this.speechStartNotified = false;
    this.silenceSamples = this.defaultSilenceSamples;
  }

  private defaultSilenceSamples = 0;

  private toSamples(durationMs: number): number {
    if (!Number.isInteger(durationMs) || durationMs < 100 || durationMs > 5000) {
      throw new Error("Silence duration must be between 100 and 5000 ms");
    }
    const sampleCount = Math.round((durationMs * this.sampleRateHz) / 1000);
    this.defaultSilenceSamples = sampleCount;
    return sampleCount;
  }

  private isSpeech(frame: Float32Array): boolean {
    let energy = 0;
    for (const sample of frame) {
      energy += sample * sample;
    }
    const threshold = this.playbackActive
      ? this.bargeInThreshold
      : this.baseThreshold;
    return Math.sqrt(energy / frame.length) >= threshold;
  }

  private segmentDurationMs(): number {
    return (this.speechSamples / this.sampleRateHz) * 1000;
  }

  private addPreRoll(frame: Float32Array): void {
    if (this.maxPreRollSamples === 0) {
      return;
    }

    const copy = frame.slice();
    this.preRollFrames.push(copy);
    this.preRollSamples += copy.length;
    while (this.preRollSamples > this.maxPreRollSamples) {
      const excess = this.preRollSamples - this.maxPreRollSamples;
      const oldest = this.preRollFrames[0];
      if (oldest.length <= excess) {
        this.preRollFrames.shift();
        this.preRollSamples -= oldest.length;
      } else {
        this.preRollFrames[0] = oldest.slice(excess);
        this.preRollSamples -= excess;
      }
    }
  }

  private joinFrames(frames: Float32Array[]): Float32Array {
    const totalLength = frames.reduce((sum, frame) => sum + frame.length, 0);
    const joined = new Float32Array(totalLength);
    let offset = 0;
    for (const frame of frames) {
      joined.set(frame, offset);
      offset += frame.length;
    }
    return joined;
  }
}
