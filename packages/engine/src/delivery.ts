/**
 * Cheap delivery cues from the candidate's own answer.
 *
 * These are not emotion recognition and they are never scored. They exist to
 * help the interviewer choose *how* to ask the next question: a short, flat
 * answer gets one concrete example; a fast, high-energy answer gets a request
 * to slow down and name a trade-off; a hedged answer gets a request for a
 * specific outcome. The report and the scorer never see these values.
 */

export type DeliveryCue = {
  /** 0 = very hesitant/flat, 1 = very confident/energetic. */
  confidence: number;
  /** 0..1 RMS energy, when audio was available. */
  energy?: number;
  /** Words per minute, when audio was available. */
  paceWpm?: number;
  /** Fraction of words that are fillers or hedges. */
  hesitationRate: number;
  words: number;
  tone: "steady" | "hesitant" | "energetic" | "flat" | "concise";
  /** One short line for the interviewer prompt. */
  summary: string;
};

type AudioLike = {
  data: Uint8Array;
  sampleRateHz: number;
  channels: number;
};

const fillerPattern =
  /\b(?:um+|uh+|erm+|hmm+|like|you know|i mean|sort of|kind of)\b/gi;
const hedgePattern =
  /\b(?:maybe|probably|perhaps|possibly|i think|i guess|not sure|might|could be|i believe)\b/gi;

function pcmEnergy(audio: AudioLike): number | undefined {
  const data = audio.data;
  if (data.byteLength < 44) return undefined;
  let offset = 44;
  // Prefer the data chunk when the WAV has one; the renderer sends WAV.
  if (
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46
  ) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let cursor = 12;
    while (cursor + 8 <= data.byteLength) {
      const id = String.fromCharCode(
        data[cursor]!,
        data[cursor + 1]!,
        data[cursor + 2]!,
        data[cursor + 3]!,
      );
      const size = view.getUint32(cursor + 4, true);
      if (id === "data") {
        offset = cursor + 8;
        break;
      }
      cursor += 8 + size + (size % 2);
    }
  }
  const frames = Math.floor((data.byteLength - offset) / 2);
  if (frames < 1) return undefined;
  let sum = 0;
  for (let index = 0; index < frames; index += 1) {
    const sample =
      (data[offset + index * 2]! | (data[offset + index * 2 + 1]! << 8)) << 16;
    const value = sample >> 16;
    sum += value * value;
  }
  const rms = Math.sqrt(sum / frames) / 32768;
  return Math.max(0, Math.min(1, rms / 0.12));
}

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function analyzeDelivery(
  transcript: string,
  audio?: AudioLike,
): DeliveryCue {
  const text = transcript.trim();
  const words = text ? text.split(/\s+/).length : 0;
  const hesitationCount =
    countMatches(text, fillerPattern) + countMatches(text, hedgePattern);
  const hesitationRate = words > 0 ? hesitationCount / words : 0;
  const energy = audio ? pcmEnergy(audio) : undefined;
  const durationSeconds = audio
    ? (audio.data.byteLength - 44) /
      (audio.sampleRateHz * Math.max(1, audio.channels) * 2)
    : undefined;
  const paceWpm =
    durationSeconds && durationSeconds > 0.8
      ? words / (durationSeconds / 60)
      : undefined;

  let confidence = 0.5;
  if (energy !== undefined) {
    confidence += (energy - 0.45) * 0.28;
  }
  if (paceWpm !== undefined) {
    // 110–170 wpm is a comfortable speaking range; far outside it reads as
    // rushed or strained. This is a question-routing signal, not a verdict.
    const distance = Math.abs(paceWpm - 140);
    confidence += Math.max(-0.18, 0.10 - distance / 400);
  } else {
    // Typed answers have no audio. Reward a concrete, developed answer.
    confidence += words >= 40 && words <= 180 ? 0.12 : words < 15 ? -0.15 : 0;
  }
  confidence -= hesitationRate * 0.9;
  if (words < 12) confidence -= 0.12;
  const specificity = countMatches(
    text,
    /\b(?:\d|because|so that|measured|led|owned|built|reduced|migrated|designed)\b/gi,
  );
  confidence += Math.min(0.1, specificity * 0.02);
  confidence = clamp(confidence, 0.05, 0.95);

  let tone: DeliveryCue["tone"] = "steady";
  if (hesitationRate > 0.06 || confidence < 0.4) {
    tone = "hesitant";
  } else if (energy !== undefined && energy < 0.2 && words < 40) {
    tone = "flat";
  } else if (energy !== undefined && energy > 0.65 && (paceWpm ?? 0) > 160) {
    tone = "energetic";
  } else if (words < 25) {
    tone = "concise";
  }

  const detail = [
    tone,
    paceWpm ? `${Math.round(paceWpm)} wpm` : undefined,
    hesitationRate > 0.04 ? "hedging or fillers" : "low hedging",
    words >= 40 ? "developed answer" : "short answer",
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");

  return {
    confidence: Number(confidence.toFixed(2)),
    ...(energy !== undefined ? { energy: Number(energy.toFixed(2)) } : {}),
    ...(paceWpm !== undefined ? { paceWpm: Math.round(paceWpm) } : {}),
    hesitationRate: Number(hesitationRate.toFixed(3)),
    words,
    tone,
    summary: `Delivery cues (not a score): ${detail}.`,
  };
}

export function deliveryBlock(cue?: DeliveryCue): string {
  if (!cue) return "";
  return [
    cue.summary,
    "Use delivery only to choose the next question. Do not mention it, score it, praise it, or infer the candidate's feelings.",
  ].join("\n");
}
