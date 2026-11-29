import { describe, expect, it } from "vitest";
import {
  buildCaptureConstraints,
  buildReferenceConstraints,
} from "./audioConstraints";

describe("capture constraints", () => {
  it("requests the app's mono AEC, noise suppression, and auto gain", () => {
    expect(buildCaptureConstraints()).toEqual({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  });

  it("adds an exact device id only when one is chosen", () => {
    expect(buildCaptureConstraints({ deviceId: "mic-1" })).toEqual({
      audio: {
        deviceId: { exact: "mic-1" },
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  });

  it("builds a reference path with browser processing off", () => {
    expect(buildReferenceConstraints()).toEqual({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  });
});
