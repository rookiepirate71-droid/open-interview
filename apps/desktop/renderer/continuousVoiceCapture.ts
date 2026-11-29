import {
  classifyCaptureFailure,
  audioLevelFromSamples,
  encodePcm16Wav,
  resampleMono,
  type CaptureFailureKind,
} from "./audio";
import { buildCaptureConstraints } from "./audioConstraints";
import { captureWorkletBlobUrl, captureWorkletName } from "./captureWorklet";
import { VoiceActivityDetector } from "./voiceActivity";

const targetSampleRateHz = 16_000;

/** Buffer size handed to the processor, i.e. ~85ms of audio at 48 kHz. */
const captureBufferSamples = 4096;

/**
 * How long to wait for audio that was still in flight when the turn closed.
 * The detector fires from inside one buffer, so up to one buffer of the word's
 * tail is not yet delivered; this waits for the buffer that covers the close
 * instant rather than adding a fixed delay to every turn.
 */
const drainDeadlineMs = 500;

/** No audio at all for this long means the stream is gone, not quiet. */
const streamStallMs = 3_000;

export type ContinuousVoiceCapture = {
  isMuted(): boolean;
  setListening(listening: boolean): void;
  setMuted(muted: boolean): void;
  /** Enable the higher gate and speech-onset callback while TTS is playing. */
  setPlaybackActive(active: boolean): void;
  setSilenceDurationMs(durationMs: number): void;
  /** Host-clock end of the last audio delivered, whether silent or not. */
  lastAudioAtMs(): number;
  stop(): Promise<void>;
};

/** A capture fault raised while running, as opposed to while opening. */
type CaptureFault = { kind: CaptureFailureKind; message: string };

export async function startContinuousVoiceCapture(options: {
  onVoiceSegment(audio: Uint8Array): void;
  silenceDurationMs: number;
  /** Exact input to open; omit for the system default. */
  deviceId?: string;
  /** Called once when the candidate starts speaking over the interviewer. */
  onBargeIn?(): void;
  onError?(failure: CaptureFault): void;
  /** RMS level of the current frame, 0–100, for the session metrics. */
  onAudioLevel?(level: number): void;
}): Promise<ContinuousVoiceCapture> {
  const stream = await navigator.mediaDevices
    .getUserMedia(buildCaptureConstraints({ deviceId: options.deviceId }))
    .catch((error: unknown) => {
      throw classifyCaptureFailure(error);
    });
  const context = new AudioContext();
  let onDeviceChange: (() => void) | undefined;
  let workletUrl: string | undefined;

  try {
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const silentOutput = context.createGain();
    silentOutput.gain.value = 0;
    let listening = false;
    let muted = false;
    let playbackActive = false;
    let bargeInNotified = false;
    let stopped = false;
    let routeChangeReported = false;
    const detector = new VoiceActivityDetector({
      sampleRateHz: context.sampleRate,
      silenceDurationMs: options.silenceDurationMs,
      onSpeechStart: () => {
        if (!playbackActive || bargeInNotified) return;
        bargeInNotified = true;
        options.onBargeIn?.();
      },
    });
    // Host-clock end of the most recently delivered audio, so a turn that
    // closes mid-buffer can wait for the rest of that buffer.
    let deliveredEndMs = performance.now();

    function reportRouteChange(message: string): void {
      if (stopped || routeChangeReported) return;
      routeChangeReported = true;
      options.onError?.({ kind: "route-changed", message });
    }

    for (const track of stream.getAudioTracks()) {
      track.enabled = false;
    }

    function drainUntilBoundary(): Promise<void> {
      const boundary = performance.now();
      return new Promise((resolve) => {
        const deadline = setTimeout(() => {
          clearInterval(poll);
          resolve();
        }, drainDeadlineMs);
        const poll = setInterval(() => {
          if (deliveredEndMs >= boundary) {
            clearTimeout(deadline);
            clearInterval(poll);
            resolve();
          }
        }, 10);
      });
    }

    function handleFrame(frame: Float32Array): void {
      if (stopped) {
        return;
      }
      deliveredEndMs = performance.now();
      if (muted || !listening) {
        detector.reset();
        return;
      }
      options.onAudioLevel?.(audioLevelFromSamples(frame));

      const segment = detector.processFrame(frame);
      if (segment) {
        listening = false;
        for (const track of stream.getAudioTracks()) {
          track.enabled = false;
        }
        void drainUntilBoundary().then(() => {
          if (stopped) {
            return;
          }
          const audio = resampleMono(
            segment,
            context.sampleRate,
            targetSampleRateHz,
          );
          options.onVoiceSegment(encodePcm16Wav(audio, targetSampleRateHz));
        });
      }
    }

    let scriptProcessor: ScriptProcessorNode | undefined;
    let workletNode: AudioWorkletNode | undefined;

    if (context.audioWorklet && typeof AudioWorkletNode === "function") {
      try {
        workletUrl = captureWorkletBlobUrl();
        await context.audioWorklet.addModule(workletUrl);
        workletNode = new AudioWorkletNode(context, captureWorkletName, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        workletNode.port.onmessage = (event: MessageEvent) => {
          if (event.data instanceof ArrayBuffer) {
            handleFrame(new Float32Array(event.data));
          }
        };
        source.connect(workletNode);
        workletNode.connect(silentOutput);
      } catch {
        // A renderer without worklet support, or a policy that blocks the
        // module, falls back to the older processor rather than losing audio.
        workletNode?.disconnect();
        workletNode = undefined;
        if (workletUrl) {
          URL.revokeObjectURL(workletUrl);
          workletUrl = undefined;
        }
      }
    }

    if (!workletNode) {
      scriptProcessor = context.createScriptProcessor(
        captureBufferSamples,
        1,
        1,
      );
      scriptProcessor.onaudioprocess = (event) => {
        handleFrame(event.inputBuffer.getChannelData(0));
      };
      source.connect(scriptProcessor);
      scriptProcessor.connect(silentOutput);
    }
    silentOutput.connect(context.destination);

    // An unplugged headset or a revoked permission ends the track without
    // ending the context, so capture would otherwise sit in "listening" for
    // the rest of the interview while recording nothing.
    const tracks = stream.getAudioTracks();
    const onTrackEnded = () =>
      reportRouteChange("The microphone disconnected.");
    for (const track of tracks) {
      track.onended = onTrackEnded;
    }

    // A Bluetooth profile switch or a default-device change can leave the
    // track alive while the selected input is gone. Check the device list so
    // recovery starts before the next silent turn.
    const onDeviceChangeHandler = () => {
      if (!options.deviceId || stopped) return;
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const present = devices.some(
            (device) =>
              device.kind === "audioinput" &&
              device.deviceId === options.deviceId,
          );
          if (!present) {
            reportRouteChange("The selected microphone disconnected.");
          }
        })
        .catch(() => {
          // A failed enumeration is not proof the device is gone.
        });
    };
    onDeviceChange = onDeviceChangeHandler;
    navigator.mediaDevices.addEventListener(
      "devicechange",
      onDeviceChangeHandler,
    );
    const onStateChange = () => {
      if (context.state === "suspended" || context.state === "closed") {
        options.onError?.({
          kind: "input-stalled",
          message: "The microphone stopped delivering audio.",
        });
      }
    };
    context.onstatechange = onStateChange;

    return {
      isMuted: () => muted,
      lastAudioAtMs: () => deliveredEndMs,
      setListening(value) {
        listening = value;
        detector.reset();
        if (!value) {
          playbackActive = false;
          detector.setPlaybackActive(false);
        }
        bargeInNotified = false;
        deliveredEndMs = performance.now();
        for (const track of stream.getAudioTracks()) {
          track.enabled = value && !muted;
        }
      },
      setMuted(value) {
        muted = value;
        detector.reset();
        for (const track of stream.getAudioTracks()) {
          track.enabled = listening && !muted;
        }
      },
      setPlaybackActive(value) {
        playbackActive = value;
        bargeInNotified = false;
        detector.setPlaybackActive(value);
      },
      setSilenceDurationMs(durationMs) {
        detector.setSilenceDurationMs(durationMs);
      },
      async stop() {
        stopped = true;
        listening = false;
        if (scriptProcessor) {
          scriptProcessor.onaudioprocess = null;
        }
        if (workletNode) {
          workletNode.port.onmessage = null;
        }
        context.onstatechange = null;
        if (onDeviceChange) {
          navigator.mediaDevices.removeEventListener(
            "devicechange",
            onDeviceChange,
          );
        }
        for (const track of tracks) {
          track.onended = null;
        }
        source.disconnect();
        scriptProcessor?.disconnect();
        workletNode?.disconnect();
        silentOutput.disconnect();
        if (workletUrl) {
          URL.revokeObjectURL(workletUrl);
          workletUrl = undefined;
        }
        for (const track of stream.getTracks()) {
          track.stop();
        }
        await context.close();
      },
    };
  } catch (error) {
    if (onDeviceChange) {
      navigator.mediaDevices.removeEventListener(
        "devicechange",
        onDeviceChange,
      );
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    await context.close();
    throw error;
  }
}

export { streamStallMs };
