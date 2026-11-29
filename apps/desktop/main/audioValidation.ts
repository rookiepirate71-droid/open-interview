import type { AudioInput } from "../../../packages/engine/src/runVoiceTurn";

const maxAudioBytes = 8 * 1024 * 1024;

export function validateAudio(audio: unknown): AudioInput {
  if (!(audio instanceof Uint8Array)) {
    throw new Error("The microphone recording was not received correctly");
  }
  if (audio.byteLength < 46 || audio.byteLength > maxAudioBytes) {
    throw new Error("The recording is empty or longer than the 8 MB limit");
  }

  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  const readText = (offset: number, length: number) =>
    new TextDecoder().decode(audio.subarray(offset, offset + length));
  if (
    readText(0, 4) !== "RIFF" ||
    readText(8, 4) !== "WAVE" ||
    view.getUint32(4, true) !== audio.byteLength - 8 ||
    readText(12, 4) !== "fmt " ||
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint32(24, true) !== 16_000 ||
    view.getUint32(28, true) !== 32_000 ||
    view.getUint16(32, true) !== 2 ||
    view.getUint16(34, true) !== 16 ||
    readText(36, 4) !== "data" ||
    view.getUint32(40, true) !== audio.byteLength - 44
  ) {
    throw new Error("Recording must be 16 kHz mono PCM WAV audio");
  }

  return {
    data: audio,
    contentType: "audio/wav",
    sampleRateHz: 16_000,
    channels: 1,
  };
}
