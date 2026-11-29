/**
 * Splits 16-bit PCM WAV audio into clips of at most `maxSeconds`, so a provider
 * with a per-request length limit can still take a long answer, in pieces.
 * Audio that is already short enough, or that is not PCM WAV, comes back whole
 * and unchanged.
 */
export function splitPcm16Wav(data: Uint8Array, maxSeconds: number): Uint8Array[] {
  const wav = readPcm16Wav(data);
  if (!wav) {
    return [data];
  }
  const frameBytes = wav.channels * 2;
  const clipBytes = Math.max(frameBytes, Math.floor(maxSeconds * wav.sampleRate) * frameBytes);
  if (wav.pcm.length <= clipBytes) {
    return [data];
  }
  const clips: Uint8Array[] = [];
  for (let offset = 0; offset < wav.pcm.length; offset += clipBytes) {
    clips.push(
      encodePcm16Wav(wav.pcm.subarray(offset, offset + clipBytes), wav.sampleRate, wav.channels),
    );
  }
  return clips;
}

type Pcm16Wav = { sampleRate: number; channels: number; pcm: Uint8Array };

function readText(data: Uint8Array, offset: number): string {
  return String.fromCharCode(...data.subarray(offset, offset + 4));
}

function readPcm16Wav(data: Uint8Array): Pcm16Wav | undefined {
  if (data.length < 12 || readText(data, 0) !== "RIFF" || readText(data, 8) !== "WAVE") {
    return undefined;
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let format: { sampleRate: number; channels: number } | undefined;
  let offset = 12;
  while (offset + 8 <= data.length) {
    const id = readText(data, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= data.length) {
      const audioFormat = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const bitsPerSample = view.getUint16(body + 14, true);
      if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate < 1) {
        return undefined;
      }
      format = { sampleRate, channels };
    } else if (id === "data") {
      if (!format) {
        return undefined;
      }
      const end = Math.min(data.length, body + size);
      const usable = end - body - ((end - body) % (format.channels * 2));
      return { ...format, pcm: data.subarray(body, body + usable) };
    }
    offset = body + size + (size % 2);
  }
  return undefined;
}

function encodePcm16Wav(pcm: Uint8Array, sampleRate: number, channels: number): Uint8Array {
  const encoder = new TextEncoder();
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  out.set(encoder.encode("RIFF"), 0);
  view.setUint32(4, 36 + pcm.length, true);
  out.set(encoder.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  out.set(encoder.encode("data"), 36);
  view.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}
