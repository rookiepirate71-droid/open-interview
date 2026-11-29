import { describe, expect, it } from "vitest";
import {
  audioDeviceStorageKey,
  persistAudioDeviceId,
  readStoredAudioDeviceId,
  toAudioInputs,
} from "./audioDevices";

function device(kind: string, deviceId: string, label: string) {
  return { kind, deviceId, label } as MediaDeviceInfo;
}

describe("toAudioInputs", () => {
  it("keeps audio inputs and drops outputs and video devices", () => {
    expect(
      toAudioInputs([
        device("audioinput", "mic-1", "Headset"),
        device("audiooutput", "speaker-1", "Speakers"),
        device("videoinput", "cam-1", "Camera"),
      ]),
    ).toEqual([{ deviceId: "mic-1", label: "Headset" }]);
  });

  it("gives an unnamed device a numbered fallback label", () => {
    expect(
      toAudioInputs([
        device("audioinput", "mic-1", ""),
        device("audioinput", "mic-2", "  "),
      ]),
    ).toEqual([
      { deviceId: "mic-1", label: "Microphone 1" },
      { deviceId: "mic-2", label: "Microphone 2" },
    ]);
  });
});

describe("audio device persistence", () => {
  function memoryStorage() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
  }

  it("round-trips a selected device", () => {
    const storage = memoryStorage();
    persistAudioDeviceId(storage, "mic-1");
    expect(storage.getItem(audioDeviceStorageKey)).toBe("mic-1");
    expect(readStoredAudioDeviceId(storage)).toBe("mic-1");
  });

  it("clears the choice when the default is selected", () => {
    const storage = memoryStorage();
    persistAudioDeviceId(storage, "mic-1");
    persistAudioDeviceId(storage, undefined);
    expect(readStoredAudioDeviceId(storage)).toBeUndefined();
  });

  it("treats blank and unavailable storage as no choice", () => {
    const storage = memoryStorage();
    storage.setItem(audioDeviceStorageKey, "   ");
    expect(readStoredAudioDeviceId(storage)).toBeUndefined();
    expect(
      readStoredAudioDeviceId({
        getItem() {
          throw new Error("blocked");
        },
      }),
    ).toBeUndefined();
  });
});
