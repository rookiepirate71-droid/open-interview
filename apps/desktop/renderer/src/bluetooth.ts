/**
 * Bluetooth headsets are the one input class where Chromium's device list is
 * enough to warn before the interview: the microphone may open in the
 * hands-free (HFP) profile, which lowers quality and adds latency. The app does
 * not switch profiles; it names the trade-off and recommends a wired device.
 */
const bluetoothLabelPattern =
  /bluetooth|hands[- ]?free|hfp|airpods|beats|jabra|plantronics|headset/i;

export function isBluetoothLikeLabel(label: string): boolean {
  return bluetoothLabelPattern.test(label);
}

export function hasBluetoothInput(
  devices: Array<{ label: string }> | undefined,
): boolean {
  return devices?.some((device) => isBluetoothLikeLabel(device.label)) ?? false;
}

export const bluetoothGuidance =
  "A Bluetooth headset can switch to the hands-free (HFP) profile when the microphone opens. That lowers audio quality and adds latency. A wired or USB microphone is more predictable.";
