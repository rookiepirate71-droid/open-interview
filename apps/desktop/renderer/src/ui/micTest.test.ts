import { describe, expect, it } from "vitest";
import { createToneWav, levelFromSamples } from "./micTest";

describe("createToneWav", () => {
  it("writes a canonical mono 16-bit WAV header", () => {
    const wav = createToneWav({ seconds: 0.1, sampleRate: 8_000 });
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8_000);
    expect(view.getUint32(40, true)).toBe(1_600);
  });
});

describe("levelFromSamples", () => {
  it("reports silence as zero and a loud signal near the top", () => {
    expect(levelFromSamples(new Float32Array(64))).toBe(0);
    const loud = new Float32Array(64).fill(0.5);
    expect(levelFromSamples(loud)).toBeGreaterThan(50);
  });
});
