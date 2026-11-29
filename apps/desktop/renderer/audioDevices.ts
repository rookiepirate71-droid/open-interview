export type AudioInput = {
  deviceId: string;
  label: string;
};

export const audioDeviceStorageKey = "open-interview.audio-device";

/** Keep only inputs and give unnamed devices a stable, readable label. */
export function toAudioInputs(
  devices: readonly Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">[],
): AudioInput[] {
  return devices
    .filter((device) => device.kind === "audioinput")
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label.trim() || `Microphone ${index + 1}`,
    }));
}

export async function listAudioInputs(): Promise<AudioInput[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return toAudioInputs(devices);
}

/** Fire when a device is plugged in, unplugged, or becomes the default. */
export function watchAudioInputs(onChange: () => void): () => void {
  const media = navigator.mediaDevices;
  media.addEventListener("devicechange", onChange);
  return () => media.removeEventListener("devicechange", onChange);
}

export function readStoredAudioDeviceId(
  storage: Pick<Storage, "getItem">,
): string | undefined {
  try {
    const value = storage.getItem(audioDeviceStorageKey);
    return value && value.trim() ? value : undefined;
  } catch {
    return undefined;
  }
}

export function persistAudioDeviceId(
  storage: Pick<Storage, "setItem" | "removeItem">,
  deviceId: string | undefined,
): void {
  try {
    if (deviceId) {
      storage.setItem(audioDeviceStorageKey, deviceId);
    } else {
      storage.removeItem(audioDeviceStorageKey);
    }
  } catch {
    // Storage can be unavailable; the choice still works for this session.
  }
}
