import { describe, expect, it } from "vitest";
import { splitPcm16Wav } from "./audioClips";

function pcmWav(seconds: number, sampleRate = 16_000, channels = 1): Uint8Array {
  const frames = Math.round(seconds * sampleRate);
  const pcm = new Uint8Array(frames * channels * 2);
  for (let index = 0; index < pcm.length; index += 1) {
    pcm[index] = index % 251;
  }
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, 36 + pcm.length, true);
  out.set(new TextEncoder().encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  out.set(new TextEncoder().encode("data"), 36);
  view.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

function pcmOf(wav: Uint8Array): Uint8Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const size = view.getUint32(40, true);
  return wav.subarray(44, 44 + size);
}

function secondsOf(wav: Uint8Array, sampleRate = 16_000, channels = 1): number {
  return pcmOf(wav).length / (sampleRate * channels * 2);
}

/**
 * Compares audio by hand: `toEqual` deep-diffs typed arrays element by element,
 * which took ~43s on the 2.2 MB answer below and blew the 15s test timeout.
 */
function firstByteDifference(actual: Uint8Array, expected: Uint8Array): string | undefined {
  const shared = Math.min(actual.length, expected.length);
  for (let index = 0; index < shared; index += 1) {
    if (actual[index] !== expected[index]) {
      return `byte ${index}: got ${actual[index]}, expected ${expected[index]}`;
    }
  }
  return actual.length === expected.length
    ? undefined
    : `length: got ${actual.length}, expected ${expected.length}`;
}

describe("splitPcm16Wav", () => {
  it("splits a long answer into clips no longer than the limit and keeps every sample", () => {
    const audio = pcmWav(70);

    const clips = splitPcm16Wav(audio, 25);

    expect(clips).toHaveLength(3);
    expect(clips.map((clip) => secondsOf(clip))).toEqual([25, 25, 20]);
    const joined = new Uint8Array(clips.reduce((total, clip) => total + pcmOf(clip).length, 0));
    let offset = 0;
    for (const clip of clips) {
      joined.set(pcmOf(clip), offset);
      offset += pcmOf(clip).length;
    }
    expect(firstByteDifference(joined, pcmOf(audio))).toBeUndefined();
  });

  it("leaves audio that already fits untouched", () => {
    const audio = pcmWav(20);

    const clips = splitPcm16Wav(audio, 25);

    expect(clips).toHaveLength(1);
    expect(firstByteDifference(clips[0], audio)).toBeUndefined();
  });

  it("leaves a non-PCM WAV untouched rather than corrupting it", () => {
    const audio = new Uint8Array([1, 2, 3, 4]);

    expect(splitPcm16Wav(audio, 25)).toEqual([audio]);
  });

  it("keeps stereo frames together", () => {
    const audio = pcmWav(60, 8_000, 2);

    const clips = splitPcm16Wav(audio, 25);

    expect(clips.map((clip) => secondsOf(clip, 8_000, 2))).toEqual([25, 25, 10]);
    for (const clip of clips) {
      expect(pcmOf(clip).length % 4).toBe(0);
    }
  });
});
