import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startContinuousVoiceCapture } from "./continuousVoiceCapture";

const track = {
  enabled: true,
  onended: null as (() => void) | null,
  stop: vi.fn(),
};
const stream = {
  getAudioTracks: () => [track],
  getTracks: () => [track],
};

const getUserMedia = vi.fn();
const enumerateDevices = vi.fn();
const addEventListener = vi.fn();
const removeEventListener = vi.fn();

const context = {
  sampleRate: 48_000,
  state: "running",
  destination: {},
  resume: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  createMediaStreamSource: vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
  createScriptProcessor: vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    onaudioprocess: null,
  })),
  createGain: vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
  onstatechange: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  track.enabled = true;
  track.onended = null;
  getUserMedia.mockResolvedValue(stream);
  enumerateDevices.mockResolvedValue([
    { kind: "audioinput", deviceId: "mic-1", label: "Headset" },
  ]);

  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia,
      enumerateDevices,
      addEventListener,
      removeEventListener,
    },
  });
  vi.stubGlobal(
    "AudioContext",
    vi.fn(() => context),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (context as { audioWorklet?: unknown }).audioWorklet;
});

describe("startContinuousVoiceCapture", () => {
  it("requests the exact selected input", async () => {
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
      deviceId: "mic-1",
    });

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ deviceId: { exact: "mic-1" } }),
    });

    await capture.stop();
    expect(removeEventListener).toHaveBeenCalledWith(
      "devicechange",
      expect.any(Function),
    );
  });

  it("omits the device constraint for the system default", async () => {
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
    });

    expect(getUserMedia.mock.calls[0]?.[0]?.audio).not.toHaveProperty(
      "deviceId",
    );
    await capture.stop();
  });

  it("uses the worklet path when the renderer supports it", async () => {
    const addModule = vi.fn().mockResolvedValue(undefined);
    Object.assign(context, { audioWorklet: { addModule } });
    const instances: Array<{
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      port: { onmessage: ((event: MessageEvent) => void) | null };
    }> = [];
    class FakeAudioWorkletNode {
      connect = vi.fn();
      disconnect = vi.fn();
      port = { onmessage: null as ((event: MessageEvent) => void) | null };
      constructor() {
        instances.push(this);
      }
    }
    vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);

    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
    });

    expect(addModule).toHaveBeenCalledWith(expect.stringMatching(/^blob:/));
    expect(context.createScriptProcessor).not.toHaveBeenCalled();
    expect(instances).toHaveLength(1);

    await capture.stop();
    expect(instances[0].disconnect).toHaveBeenCalled();
  });

  it("falls back to the script processor when the worklet module is blocked", async () => {
    Object.assign(context, {
      audioWorklet: { addModule: vi.fn().mockRejectedValue(new Error("blocked")) },
    });
    vi.stubGlobal("AudioWorkletNode", class {});

    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
    });

    expect(context.createScriptProcessor).toHaveBeenCalled();
    await capture.stop();
  });

  it("reports an audio level for each listened frame", async () => {
    const onAudioLevel = vi.fn();
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
      onAudioLevel,
    });
    capture.setListening(true);
    const processor = context.createScriptProcessor.mock.results[0]?.value as {
      onaudioprocess:
        | ((event: {
            inputBuffer: { getChannelData: () => Float32Array };
          }) => void)
        | null;
    };
    processor.onaudioprocess?.({
      inputBuffer: {
        getChannelData: () => new Float32Array(128).fill(0.5),
      },
    });
    expect(onAudioLevel).toHaveBeenCalled();
    expect(onAudioLevel.mock.calls[0]?.[0]).toBeGreaterThan(0);
    await capture.stop();
  });

  it("keeps listening during playback and signals a barge-in", async () => {
    const onVoiceSegment = vi.fn();
    const onBargeIn = vi.fn();
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment,
      onBargeIn,
      silenceDurationMs: 100,
    });
    capture.setListening(true);
    capture.setPlaybackActive(true);
    const processor = context.createScriptProcessor.mock.results[0]?.value as {
      onaudioprocess:
        | ((event: {
            inputBuffer: { getChannelData: () => Float32Array };
          }) => void)
        | null;
    };
    const speech = new Float32Array(128).fill(0.5);
    for (let index = 0; index < 100; index += 1) {
      processor.onaudioprocess?.({
        inputBuffer: { getChannelData: () => speech },
      });
    }
    expect(onBargeIn).toHaveBeenCalledTimes(1);
    expect(track.enabled).toBe(true);

    const silence = new Float32Array(128);
    for (let index = 0; index < 40; index += 1) {
      processor.onaudioprocess?.({
        inputBuffer: { getChannelData: () => silence },
      });
    }
    await vi.waitFor(() => expect(onVoiceSegment).toHaveBeenCalled(), {
      timeout: 1_500,
    });
    await capture.stop();
  });

  it("mutes and unmutes the live track without stopping the capture", async () => {
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
    });
    capture.setListening(true);
    expect(track.enabled).toBe(true);

    capture.setMuted(true);
    expect(capture.isMuted()).toBe(true);
    expect(track.enabled).toBe(false);

    capture.setMuted(false);
    expect(capture.isMuted()).toBe(false);
    expect(track.enabled).toBe(true);
    expect(track.stop).not.toHaveBeenCalled();

    await capture.stop();
  });

  it("reports a route change when the selected device disappears", async () => {
    const onError = vi.fn();
    const capture = await startContinuousVoiceCapture({
      onVoiceSegment: vi.fn(),
      silenceDurationMs: 1_000,
      deviceId: "mic-1",
      onError,
    });

    const listener = addEventListener.mock.calls.find(
      ([type]) => type === "devicechange",
    )?.[1] as (() => void) | undefined;
    expect(listener).toBeTypeOf("function");

    enumerateDevices.mockResolvedValue([]);
    listener?.();

    await vi.waitFor(() =>
      expect(onError).toHaveBeenCalledWith({
        kind: "route-changed",
        message: "The selected microphone disconnected.",
      }),
    );

    // The track ending is the same fault; report it once.
    track.onended?.();
    expect(onError).toHaveBeenCalledTimes(1);

    await capture.stop();
  });
});
