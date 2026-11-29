/** A short 440 Hz tone as a WAV blob, for the speaker test. */
export function createToneWav({
  seconds = 1,
  frequency = 440,
  sampleRate = 44_100,
}: {
  seconds?: number;
  frequency?: number;
  sampleRate?: number;
} = {}): Uint8Array {
  const samples = Math.max(1, Math.floor(seconds * sampleRate));
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.sin((2 * Math.PI * frequency * index) / sampleRate);
    view.setInt16(44 + index * 2, Math.round(value * 0.25 * 32767), true);
  }
  return bytes;
}

/** Root-mean-square of a time-domain buffer, scaled to 0..100. */
export function levelFromSamples(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(100, Math.round(rms * 100 * 3));
}
