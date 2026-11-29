import { describe, expect, it } from "vitest";
import { analyzeDelivery, deliveryBlock } from "./delivery";

function wav(amplitude: number, seconds = 2): Uint8Array {
  const sampleRate = 16_000;
  const frames = Math.round(sampleRate * seconds);
  const pcm = new Uint8Array(frames * 2);
  const view = new DataView(pcm.buffer);
  for (let index = 0; index < frames; index += 1) {
    const sample = Math.round(
      amplitude * Math.sin((index / sampleRate) * 2 * Math.PI * 180),
    );
    view.setInt16(index * 2, sample, true);
  }
  const out = new Uint8Array(44 + pcm.length);
  const outView = new DataView(out.buffer);
  out.set(new TextEncoder().encode("RIFF"), 0);
  outView.setUint32(4, 36 + pcm.length, true);
  out.set(new TextEncoder().encode("WAVEfmt "), 8);
  outView.setUint32(16, 16, true);
  outView.setUint16(20, 1, true);
  outView.setUint16(22, 1, true);
  outView.setUint32(24, sampleRate, true);
  outView.setUint32(28, sampleRate * 2, true);
  outView.setUint16(32, 2, true);
  outView.setUint16(34, 16, true);
  out.set(new TextEncoder().encode("data"), 36);
  outView.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

const answer =
  "I owned the payments migration. I made the write path idempotent first, measured duplicate charges, and reduced them from one point two percent to zero point zero three percent.";

describe("delivery cues", () => {
  it("distinguishes a quiet, short answer from a confident one with audio", () => {
    const quiet = analyzeDelivery("Maybe I think it was sort of fine.", {
      data: wav(600),
      sampleRateHz: 16_000,
      channels: 1,
    });
    const strong = analyzeDelivery(answer, {
      data: wav(18_000),
      sampleRateHz: 16_000,
      channels: 1,
    });

    expect(quiet.tone).toBe("hesitant");
    expect(quiet.confidence).toBeLessThan(0.45);
    expect(strong.confidence).toBeGreaterThan(quiet.confidence);
    expect(strong.energy).toBeGreaterThan(quiet.energy ?? 0);
  });

  it("works on typed answers without inventing audio energy", () => {
    const cue = analyzeDelivery(answer);
    expect(cue.energy).toBeUndefined();
    expect(cue.paceWpm).toBeUndefined();
    expect(cue.confidence).toBeGreaterThan(0.5);
    expect(cue.words).toBeGreaterThan(20);
  });

  it("marks delivery as routing context, never a score", () => {
    const text = deliveryBlock(analyzeDelivery(answer));
    expect(text).toContain("not a score");
    expect(text).toContain("Do not mention it, score it, praise it");
  });
});
