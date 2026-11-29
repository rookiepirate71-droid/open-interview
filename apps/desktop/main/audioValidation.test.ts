import { describe, expect, it } from "vitest";
import { validateAudio } from "./audioValidation";

function createPcmWav(): Uint8Array {
  const bytes = new Uint8Array(48);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, 4, true);
  view.setInt16(44, 100, true);
  view.setInt16(46, -100, true);
  return bytes;
}

describe("validateAudio", () => {
  it("accepts a 16 kHz mono PCM WAV for the local STT provider", () => {
    const bytes = createPcmWav();

    expect(validateAudio(bytes)).toEqual({
      data: bytes,
      contentType: "audio/wav",
      sampleRateHz: 16_000,
      channels: 1,
    });
  });

  it("rejects a WAV whose data chunk size does not match its payload", () => {
    const bytes = createPcmWav();
    new DataView(bytes.buffer).setUint32(40, 2, true);

    expect(() => validateAudio(bytes)).toThrow(
      "Recording must be 16 kHz mono PCM WAV audio",
    );
  });

  it("rejects a WAV with no audio samples", () => {
    const bytes = createPcmWav().slice(0, 44);
    const view = new DataView(bytes.buffer);
    view.setUint32(4, bytes.byteLength - 8, true);
    view.setUint32(40, 0, true);

    expect(() => validateAudio(bytes)).toThrow(
      "The recording is empty or longer than the 8 MB limit",
    );
  });
});
