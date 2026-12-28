/** Experimental audio device only. The caller owns session, ASR and transport. */
export type DuplexAudioOptions = {
  sampleRateHz: number;
  frameSize: number;
  deviceId?: string;
  /** Cancels setup and stops the resulting device if already open. */
  signal?: AbortSignal;
  /** Return the IPC send promise so outstanding input stays bounded. */
  onFrame(frame: Float32Array): void | Promise<void>;
  onError(error: Error): void;
};

export type DuplexAudio = {
  /** Mono float32, with an absolute Unix deadline in milliseconds. */
  enqueueOutput(frame: Float32Array, expiresAtMs: number): void;
  /**
   * Clear queued audio on the worklet thread. Output submitted until its clear
   * acknowledgement is dropped; samples already handed to the OS cannot be recalled.
   */
  clearOutput(): void;
  stop(): Promise<void>;
};

export const duplexWorkletName = "open-interview-duplex";

// The audio thread owns the playback queue. Capture acknowledgements bound the
// audio-thread-to-renderer message backlog if the renderer stops responding.
export const duplexWorkletSource = `
class OpenInterviewDuplex extends AudioWorkletProcessor {
  constructor() {
    super();
    this.inflight = 0;
    this.failed = false;
    this.queue = [];
    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'capture-ack') this.inflight = Math.max(0, this.inflight - 1);
      else if (msg.type === 'clear') {
        this.queue = [];
        this.port.postMessage({ type: 'cleared' });
      }
      else if (msg.type === 'output') this.queue.push({
        id: msg.id, samples: new Float32Array(msg.samples), offset: 0,
        expiresAtMs: msg.expiresAtMs, deadlineAudioTime: msg.deadlineAudioTime
      });
    };
  }
  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    if (input && input.length && !this.failed) {
      if (this.inflight >= 32) {
        this.failed = true;
        this.queue = [];
        this.port.postMessage({ type: 'error', message: 'Capture renderer backlog exceeded' });
      } else {
        const copy = new Float32Array(input);
        this.inflight++;
        this.port.postMessage({ type: 'capture', samples: copy.buffer }, [copy.buffer]);
      }
    }
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;
    output.fill(0);
    const blockStartMs = Date.now();
    let index = 0;
    while (this.queue.length && index < output.length && !this.failed) {
      const chunk = this.queue[0];
      const remainingMs = Math.min(
        chunk.expiresAtMs - (blockStartMs + index * 1000 / sampleRate),
        (chunk.deadlineAudioTime - (currentTime + index / sampleRate)) * 1000
      );
      if (remainingMs <= 0) {
        this.queue.shift();
        this.port.postMessage({ type: 'played', id: chunk.id });
        continue;
      }
      const allowed = Math.ceil(remainingMs * sampleRate / 1000);
      const count = Math.min(output.length - index, chunk.samples.length - chunk.offset, allowed);
      output.set(chunk.samples.subarray(chunk.offset, chunk.offset + count), index);
      index += count;
      chunk.offset += count;
      if (chunk.offset === chunk.samples.length) {
        this.queue.shift();
        this.port.postMessage({ type: 'played', id: chunk.id });
      }
    }
    return true;
  }
}
registerProcessor('${duplexWorkletName}', OpenInterviewDuplex);
`;

function waitDuringSetup<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    const remove = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) { remove(); onAbort(); }
    void work.then(
      (value) => { remove(); resolve(value); },
      (error: unknown) => { remove(); reject(error); },
    );
  });
}

/** Open an AudioWorklet at the negotiated rate; no implicit frame resampling. */
export async function startDuplexAudio(options: DuplexAudioOptions): Promise<DuplexAudio> {
  const { sampleRateHz, frameSize, signal } = options;
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(sampleRateHz) || sampleRateHz < 1 || sampleRateHz > 192_000 ||
      !Number.isSafeInteger(frameSize) || frameSize < 1 || frameSize > 12_000 || frameSize > sampleRateHz * 2) {
    throw new Error("Invalid duplex audio format");
  }
  let acquired: MediaStream | undefined;
  const acquiring = navigator.mediaDevices.getUserMedia({
    audio: {
      ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
      channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    },
  }).then((stream) => {
    if (signal?.aborted) {
      for (const track of stream.getTracks()) track.stop();
      signal.throwIfAborted();
    }
    acquired = stream;
    return stream;
  });
  const stream = await waitDuringSetup(acquiring, signal).catch((error: unknown) => {
    for (const track of acquired?.getTracks() ?? []) track.stop();
    throw error;
  });
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let workletUrl: string | undefined;
  let stopped = false;
  let stopPromise: Promise<void> | undefined;
  let inputBuffer = new Float32Array(frameSize);
  let inputLength = 0;
  const inputFrames: Float32Array[] = [];
  const maxInputFrames = Math.max(1, Math.floor(sampleRateHz * 2 / frameSize));
  let inputBusy = false;
  let lastCaptureAt = performance.now();
  let stallTimer: ReturnType<typeof setInterval> | undefined;
  let outputSamples = 0;
  let clearPending = false;
  let nextOutputId = 0;
  const outstandingOutput = new Map<number, number>();
  let captureTrack: MediaStreamTrack | undefined;

  // A reported setting is not proof that acoustic echo is suppressed.
  function requireEchoSetting(): void {
    try {
      const tracks = stream.getAudioTracks();
      const track = tracks[0];
      if (tracks.length !== 1 || !track || (captureTrack && track !== captureTrack) ||
          track.readyState !== "live" || !track.enabled) throw new Error();
      const setting: unknown = track.getSettings().echoCancellation;
      // remote-only need not cover this app's local Web Audio playback.
      if (setting !== true && setting !== "all") throw new Error();
      let supported: boolean | undefined;
      try { supported = navigator.mediaDevices.getSupportedConstraints?.().echoCancellation; } catch { /* Unknown. */ }
      if (supported === false) throw new Error();
      let capability: unknown;
      try { capability = track.getCapabilities?.().echoCancellation; } catch { /* Unknown. */ }
      if (capability === false || (Array.isArray(capability) && !capability.includes(setting))) throw new Error();
      captureTrack = track;
    } catch {
      throw new Error("Microphone echo cancellation is disabled, unavailable, or unverified");
    }
  }

  function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    stopped = true;
    signal?.removeEventListener("abort", onAbort);
    if (stallTimer !== undefined) clearInterval(stallTimer);
    inputFrames.length = 0;
    outstandingOutput.clear();
    outputSamples = 0;
    if (node) {
      node.port.onmessage = null;
      node.port.onmessageerror = null;
      node.onprocessorerror = null;
      try { node.port.postMessage({ type: "clear" }); } catch { /* Port may already be closed. */ }
      node.disconnect();
    }
    source?.disconnect();
    if (context) context.onstatechange = null;
    const tracksToStop = new Set(stream.getTracks());
    if (captureTrack) tracksToStop.add(captureTrack);
    for (const track of tracksToStop) {
      track.onended = null;
      track.stop();
    }
    if (workletUrl) URL.revokeObjectURL(workletUrl);
    stopPromise = context ? context.close() : Promise.resolve();
    return stopPromise;
  }

  function fail(error: Error): void {
    if (stopped) return;
    void stop().catch(() => {});
    options.onError(error);
  }

  async function sendFrames(): Promise<void> {
    if (inputBusy) return;
    inputBusy = true;
    try {
      while (!stopped && inputFrames.length) {
        try { requireEchoSetting(); }
        catch (error) { fail(error as Error); return; }
        const frame = inputFrames.shift()!;
        await options.onFrame(frame);
      }
    } catch {
      fail(new Error("Duplex input transport failed"));
    } finally {
      inputBusy = false;
    }
  }

  function capture(samples: Float32Array): void {
    for (const value of samples) {
      if (!Number.isFinite(value)) {
        fail(new Error("Non-finite microphone audio"));
        return;
      }
      inputBuffer[inputLength++] = value;
      if (inputLength === frameSize) {
        try { requireEchoSetting(); }
        catch (error) { fail(error as Error); return; }
        // Include a currently pending onFrame call in the queue bound.
        if (inputFrames.length + Number(inputBusy) >= maxInputFrames) {
          fail(new Error("Duplex capture queue overflow"));
          return;
        }
        inputFrames.push(inputBuffer);
        inputBuffer = new Float32Array(frameSize);
        inputLength = 0;
        void sendFrames();
      }
    }
  }

  function onAbort(): void {
    void stop().catch(() => {});
  }

  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    requireEchoSetting();
    context = new AudioContext({ sampleRate: sampleRateHz });
    if (context.sampleRate !== sampleRateHz || !context.audioWorklet ||
        typeof AudioWorkletNode !== "function") {
      throw new Error("The negotiated audio format or AudioWorklet is unavailable");
    }
    await waitDuringSetup(context.resume(), signal);
    signal?.throwIfAborted();
    workletUrl = URL.createObjectURL(new Blob([duplexWorkletSource], { type: "text/javascript" }));
    await waitDuringSetup(context.audioWorklet.addModule(workletUrl), signal);
    signal?.throwIfAborted();
    source = context.createMediaStreamSource(stream);
    node = new AudioWorkletNode(context, duplexWorkletName, {
      numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, outputChannelCount: [1],
    });
    node.port.onmessage = (event: MessageEvent) => {
      if (stopped) return;
      const message = event.data;
      if (message?.type === "capture" && message.samples instanceof ArrayBuffer &&
          message.samples.byteLength > 0 && message.samples.byteLength % 4 === 0 &&
          message.samples.byteLength <= sampleRateHz * 8) {
        lastCaptureAt = performance.now();
        capture(new Float32Array(message.samples));
        if (!stopped) {
          try { node?.port.postMessage({ type: "capture-ack" }); }
          catch { fail(new Error("AudioWorklet channel failed")); }
        }
      } else if (message?.type === "played" && Number.isSafeInteger(message.id)) {
        const count = outstandingOutput.get(message.id);
        if (count !== undefined) {
          outputSamples -= count;
          outstandingOutput.delete(message.id);
        }
      } else if (message?.type === "cleared" && clearPending) {
        outstandingOutput.clear();
        outputSamples = 0;
        clearPending = false;
      } else if (message?.type === "error") {
        fail(new Error("AudioWorklet capture failed or overflowed"));
      } else {
        fail(new Error("Invalid AudioWorklet message"));
      }
    };
    node.port.onmessageerror = () => fail(new Error("AudioWorklet message could not be decoded"));
    node.onprocessorerror = () => fail(new Error("AudioWorklet processor failed"));
    context.onstatechange = () => {
      if (context?.state !== "running") fail(new Error("Audio context stopped"));
    };
    if (context.state !== "running") throw new Error("Audio context did not start");
    requireEchoSetting();
    for (const track of stream.getAudioTracks()) {
      if (track.readyState === "ended") throw new Error("Microphone disconnected");
      track.onended = () => fail(new Error("Microphone disconnected"));
    }
    source.connect(node);
    node.connect(context.destination);
    lastCaptureAt = performance.now();
    stallTimer = setInterval(() => {
      try { requireEchoSetting(); }
      catch (error) { fail(error as Error); return; }
      if (performance.now() - lastCaptureAt >= 3000) fail(new Error("Microphone input stalled"));
    }, 1000);
  } catch (error) {
    const cleanup = stop();
    if (signal?.aborted) void cleanup.catch(() => {});
    else await cleanup;
    throw error;
  }

  return {
    enqueueOutput(frame, expiresAtMs) {
      if (stopped) throw new Error("Duplex audio is stopped");
      try { requireEchoSetting(); }
      catch (error) { fail(error as Error); throw error; }
      if (!(frame instanceof Float32Array) || frame.length !== frameSize ||
          !Number.isFinite(expiresAtMs) || !frame.every(Number.isFinite)) {
        const error = new Error("Invalid duplex output frame or deadline");
        fail(error);
        throw error;
      }
      if (expiresAtMs <= Date.now() || clearPending) return;
      if (outputSamples + frame.length > sampleRateHz * 2) {
        const error = new Error("Duplex output queue overflow");
        fail(error);
        throw error;
      }
      const id = nextOutputId++;
      const copy = frame.slice();
      outputSamples += copy.length;
      outstandingOutput.set(id, copy.length);
      try {
        const deadlineAudioTime = context!.currentTime + (expiresAtMs - Date.now()) / 1000;
        node!.port.postMessage({ type: "output", id, samples: copy.buffer, expiresAtMs, deadlineAudioTime }, [copy.buffer]);
      } catch {
        const error = new Error("AudioWorklet channel failed");
        fail(error);
        throw error;
      }
    },
    clearOutput() {
      if (stopped || clearPending) return;
      clearPending = true;
      try { node!.port.postMessage({ type: "clear" }); }
      catch {
        const error = new Error("AudioWorklet channel failed");
        fail(error);
        throw error;
      }
    },
    stop,
  };
}
