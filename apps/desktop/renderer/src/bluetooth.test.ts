import { describe, expect, it } from "vitest";
import {
  bluetoothGuidance,
  hasBluetoothInput,
  isBluetoothLikeLabel,
} from "./bluetooth";

describe("isBluetoothLikeLabel", () => {
  it("recognises common headset labels", () => {
    expect(isBluetoothLikeLabel("Headset (Bluetooth)")).toBe(true);
    expect(isBluetoothLikeLabel("AirPods Pro")).toBe(true);
    expect(isBluetoothLikeLabel("Jabra Evolve2 65 Hands-Free")).toBe(true);
    expect(isBluetoothLikeLabel("WH-1000XM5 (HFP)")).toBe(true);
  });

  it("leaves a wired or built-in microphone alone", () => {
    expect(isBluetoothLikeLabel("Microphone Array (Realtek)")).toBe(false);
    expect(isBluetoothLikeLabel("USB Audio Device")).toBe(false);
    expect(isBluetoothLikeLabel("")).toBe(false);
  });
});

describe("hasBluetoothInput", () => {
  it("reports whether any device in the list looks Bluetooth", () => {
    expect(hasBluetoothInput([{ label: "USB Mic" }])).toBe(false);
    expect(
      hasBluetoothInput([{ label: "USB Mic" }, { label: "AirPods" }]),
    ).toBe(true);
    expect(hasBluetoothInput(undefined)).toBe(false);
  });

  it("has guidance that names the profile and the recommendation", () => {
    expect(bluetoothGuidance).toContain("HFP");
    expect(bluetoothGuidance).toContain("wired or USB");
  });
});
