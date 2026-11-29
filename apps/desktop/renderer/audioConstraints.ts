/**
 * The one place the app states what it wants from Chromium's audio pipeline.
 * `echoCancellation`, `noiseSuppression`, and `autoGainControl` are requests to
 * the browser's WebRTC audio processing; the app does not ship its own AEC.
 */
export type CaptureConstraintOptions = {
  /** Exact input to open; omit for the system default. */
  deviceId?: string;
};

export function buildCaptureConstraints(
  options: CaptureConstraintOptions = {},
): MediaStreamConstraints {
  return {
    audio: {
      ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  };
}

/** The comparison path: the same mono capture with browser processing off. */
export function buildReferenceConstraints(
  options: CaptureConstraintOptions = {},
): MediaStreamConstraints {
  return {
    audio: {
      ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  };
}
