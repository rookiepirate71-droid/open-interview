/**
 * Why a capture could not start. One generic message would send a candidate who
 * denied microphone access back into a flow that can never succeed.
 */
export type CaptureFailureKind =
  | "permission-denied"
  | "no-input-device"
  | "input-stalled"
  | "route-changed"
  | "unknown";

export class CaptureFailure extends Error {
  readonly kind: CaptureFailureKind;

  constructor(kind: CaptureFailureKind, message: string) {
    super(message);
    this.name = "CaptureFailure";
    this.kind = kind;
  }
}

export function classifyCaptureFailure(error: unknown): CaptureFailure {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new CaptureFailure(
        "permission-denied",
        "Microphone access was blocked. Allow it for this app in system settings, then start the interview again.",
      );
    case "NotFoundError":
    case "OverconstrainedError":
      return new CaptureFailure(
        "no-input-device",
        "No microphone input is available on this device.",
      );
    case "NotReadableError":
    case "AbortError":
      return new CaptureFailure(
        "input-stalled",
        "The microphone is in use by another program or stopped delivering audio.",
      );
    default:
      return new CaptureFailure(
        "unknown",
        error instanceof Error
          ? error.message
          : "The microphone could not be opened.",
      );
  }
}

/** Root-mean-square of a time-domain buffer, scaled to 0..100. */
export function audioLevelFromSamples(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(100, Math.round(rms * 100 * 3));
}

export function encodePcm16Wav(
  samples: Float32Array,
  sampleRateHz: number,
): Uint8Array {
  if (!Number.isInteger(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error("Sample rate must be a positive integer");
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    const pcmValue =
      sample < 0 ? Math.round(sample * 32_768) : Math.round(sample * 32_767);
    view.setInt16(44 + index * 2, pcmValue, true);
  }

  return new Uint8Array(buffer);
}

/** The narrowest transition band allowed, in normalised input frequency. */
const minTransitionWidth = 0.05;
/** The widest transition band allowed, which keeps the tap count bounded. */
const maxTransitionWidth = 0.1;
/** The shortest half-length that still gives a real passband. */
const minimumHalf = 7;
/**
 * A half-length that keeps the passband flat and the stopband deep for a 3:1
 * decimation; wider transitions in the design resolve to this or shorter.
 */
const targetHalf = 31;

/**
 * Blackman-windowed sinc coefficients for one source/target rate pair. The
 * window is what buys the stopband: a bare sinc rolls off slowly, and the
 * decimation aliases anything above the output Nyquist straight back into the
 * speech band. The sum is forced to 1 so DC is preserved exactly.
 *
 * The cutoff is expressed in normalised input frequency (0.5 is the input
 * Nyquist) and placed at the output Nyquist divided by the decimation factor,
 * so the transition band stops exactly where the folding would begin.
 */
function designFilter(
  sourceRateHz: number,
  targetRateHz: number,
): { cutoff: number; taps: Float32Array } {
  const factor = sourceRateHz / targetRateHz;
  // A transition band that scales with the decimation keeps the tap count
  // roughly constant: a 3:1 decimation needs no finer a band than 10:1 does.
  const transition = Math.min(
    maxTransitionWidth,
    Math.max(minTransitionWidth, 0.3 / factor),
  );
  // The cutoff is the output Nyquist expressed in the input's normalised
  // frequency, i.e. 0.5 / factor, so the passband ends where folding begins.
  const cutoff = 0.5 / factor;
  const half = Math.max(
    minimumHalf,
    Math.min(targetHalf, Math.ceil(3 / transition)),
  );
  const length = half * 2 + 1;
  const taps = new Float32Array(length);
  let total = 0;
  for (let index = 0; index < length; index += 1) {
    const offset = index - half;
    // Ideal lowpass impulse response: h[n] = sin(2*pi*fc*n)/(pi*n), with
    // h[0] = 2*fc. This is the shape that has unity DC gain and a real stopband.
    const sinc =
      offset === 0
        ? 2 * cutoff
        : Math.sin(2 * Math.PI * cutoff * offset) / (Math.PI * offset);
    const phase = (2 * Math.PI * index) / (length - 1);
    const window =
      0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
    const tap = sinc * window;
    taps[index] = tap;
    total += tap;
  }
  if (total !== 0) {
    for (let index = 0; index < length; index += 1) {
      taps[index] /= total;
    }
  }
  return { cutoff, taps };
}

/**
 * A resampler for one rate pair. The filter is designed once and reused, so a
 * session never pays the design cost per buffer.
 */
class Resampler {
  private readonly rateRatio: number;
  private readonly half: number;
  private readonly taps: Float32Array;

  constructor(
    private readonly sourceRateHz: number,
    private readonly targetRateHz: number,
  ) {
    const { taps } = designFilter(sourceRateHz, targetRateHz);
    this.taps = taps;
    this.half = (taps.length - 1) / 2;
    this.rateRatio = sourceRateHz / targetRateHz;
  }

  run(samples: Float32Array): Float32Array {
    const outputLength = Math.ceil(
      (samples.length * this.targetRateHz) / this.sourceRateHz,
    );
    const output = new Float32Array(outputLength);
    const inputLength = samples.length;

    for (let index = 0; index < outputLength; index += 1) {
      const position = index * this.rateRatio;
      // The centre of the filter sits on the first input sample at or before
      // the exact position, so the interpolated sample lands where it belongs.
      const base = Math.floor(position) - this.half;
      let sum = 0;
      for (let tap = 0; tap < this.taps.length; tap += 1) {
        const inputIndex = base + tap;
        // Out-of-range samples are treated as silence rather than clamped: a
        // clamped edge would invent amplitude that was never recorded.
        if (inputIndex >= 0 && inputIndex < inputLength) {
          sum += samples[inputIndex] * this.taps[tap];
        }
      }
      output[index] = sum;
    }

    return output;
  }
}

/** One resampler per rate pair; sessions use a single pair. */
const resamplerCache = new Map<string, Resampler>();

export function resampleMono(
  samples: Float32Array,
  sourceRateHz: number,
  targetRateHz: number,
): Float32Array {
  if (
    !Number.isInteger(sourceRateHz) ||
    sourceRateHz <= 0 ||
    !Number.isInteger(targetRateHz) ||
    targetRateHz <= 0
  ) {
    throw new Error("Sample rates must be positive integers");
  }

  if (sourceRateHz === targetRateHz) {
    return samples.slice();
  }

  // Upsampling cannot alias: there is nothing above the output Nyquist to fold
  // down, so the cheap linear path stays correct there.
  if (targetRateHz > sourceRateHz) {
    const outputLength = Math.ceil(
      (samples.length * targetRateHz) / sourceRateHz,
    );
    const output = new Float32Array(outputLength);
    const ratio = sourceRateHz / targetRateHz;
    for (let index = 0; index < outputLength; index += 1) {
      const position = index * ratio;
      const firstIndex = Math.min(Math.floor(position), samples.length - 1);
      const nextIndex = Math.min(firstIndex + 1, samples.length - 1);
      const fraction = position - firstIndex;
      output[index] =
        samples[firstIndex] +
        (samples[nextIndex] - samples[firstIndex]) * fraction;
    }
    return output;
  }

  const key = `${sourceRateHz}:${targetRateHz}`;
  let resampler = resamplerCache.get(key);
  if (!resampler) {
    resampler = new Resampler(sourceRateHz, targetRateHz);
    resamplerCache.set(key, resampler);
  }
  return resampler.run(samples);
}
