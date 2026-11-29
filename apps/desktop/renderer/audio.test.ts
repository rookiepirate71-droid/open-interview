import { describe, expect, it } from "vitest";
import { encodePcm16Wav, resampleMono } from "./audio";

describe("encodePcm16Wav", () => {
  it("encodes mono float samples as a 16 kHz PCM WAV", () => {
    const wav = encodePcm16Wav(new Float32Array([-1, 0.5]), 16_000);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe("WAVE");
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(4);
    expect(view.getInt16(44, true)).toBe(-32_768);
    expect(view.getInt16(46, true)).toBe(16_384);
  });
});

/** A steady sinusoid at an exact fraction of the sample rate. */
function tone(length: number, cyclesPerSecond: number, sampleRate: number): Float32Array {
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    samples[index] = Math.sin((2 * Math.PI * cyclesPerSecond * index) / sampleRate);
  }
  return samples;
}

/** RMS of a buffer, which is a tone's amplitude and a silence floor at once. */
function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) {
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

describe("resampleMono", () => {
  it("produces the expected output length", () => {
    const samples = new Float32Array(48_000);

    expect(resampleMono(samples, 48_000, 16_000)).toHaveLength(16_000);
  });

  it("returns a copy unchanged at an equal rate", () => {
    const samples = tone(128, 200, 8_000);
    const output = resampleMono(samples, 8_000, 8_000);

    expect(output).not.toBe(samples);
    expect([...output]).toEqual([...samples]);
  });

  it("preserves a tone that sits inside the output band", () => {
    // 300 Hz at 48 kHz is far below the 8 kHz output Nyquist, so it must
    // survive a 3:1 decimation at full amplitude.
    const samples = tone(48_000, 300, 48_000);

    const output = resampleMono(samples, 48_000, 16_000);

    expect(rms(output)).toBeGreaterThan(0.6);
  });

  it("kills a tone above the output Nyquist instead of folding it down", () => {
    // 15 kHz at 48 kHz aliases to 1 kHz at full amplitude when decimated by
    // linear interpolation. The anti-alias filter must reject it: this is the
    // whole reason the filter exists, and a bare sinc would pass enough of it
    // to be audible. The threshold sits far above the measured interior
    // (~0.002) and far below the aliased amplitude a linear path produces
    // (~0.7), so it separates the two rather than tuning to one.
    const samples = tone(48_000, 15_000, 48_000);

    const output = resampleMono(samples, 48_000, 16_000);

    expect(rms(output)).toBeLessThan(0.05);
  });

  it("preserves DC so the recogniser hears no false silence offset", () => {
    const samples = new Float32Array(48_000).fill(0.5);

    const output = resampleMono(samples, 48_000, 16_000);

    // The taps are normalised to sum to 1, so a constant survives untouched in
    // the interior; only the zero-padded edges dip, which is why this measures
    // the middle of the buffer.
    const middle = output.slice(1_000, 15_000);
    expect(rms(middle)).toBeCloseTo(0.5, 2);
  });

  it("upsamples with the cheap path, which cannot alias", () => {
    const samples = tone(8_000, 200, 8_000);

    const output = resampleMono(samples, 8_000, 16_000);

    expect(output).toHaveLength(16_000);
    expect(rms(output)).toBeGreaterThan(0.6);
  });

  it("rejects a non-integer or non-positive sample rate", () => {
    const samples = new Float32Array(8);

    expect(() => resampleMono(samples, 0, 16_000)).toThrow(
      /positive integers/,
    );
    expect(() => resampleMono(samples, 48_000, -1)).toThrow(
      /positive integers/,
    );
    expect(() => resampleMono(samples, 48.5, 16_000)).toThrow(
      /positive integers/,
    );
  });
});
