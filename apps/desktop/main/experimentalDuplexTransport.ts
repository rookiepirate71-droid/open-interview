/** Experimental main-process transport. It is not connected to the desktop UI. */
export type DuplexSocket = {
  readonly bufferedAmount: number;
  send(data: string | Uint8Array): void;
  close(): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  addEventListener(type: "close" | "error", listener: (event: Event) => void): void;
};

type Identity = { sessionId: string; turnId: number; version: number };
type ModelText = Identity & { text: string; final: false; expiresAt: number };
type PlaybackChunk = Identity & { expiresAt: number; pcm: Float32Array };
type Options = Identity & {
  url: string;
  openSocket: (url: string) => DuplexSocket;
  /** Stop already scheduled playback synchronously, including audio handed to a device. */
  invalidatePlayback: () => void;
  onReady: (format: { sampleRate: number; frameSize: number }) => void;
  onFailure: (reason: string) => void;
  onStateAck?: (state: Identity) => void;
  onContextAck?: (ack: Identity & { status: string; frames: number | null }) => void;
  onOutputReady?: () => void;
  /** A rolling estimate, never a final transcript or proof of spoken content. */
  onModelText?: (text: ModelText) => void;
  onPartialObservation?: (observation: Identity & { text: string }) => void;
  ackTimeoutMs?: number;
  /** Tests may inject a clock; production must use synchronized Unix time. */
  nowSeconds?: () => number;
};

type Context = { expiresAt: number; phase: "sent" | "accepted" | "injected" | "expired" };
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function createExperimentalDuplexTransport(options: Options) {
  const url = new URL(options.url);
  if (url.protocol !== "ws:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password || url.pathname !== "/ws" || url.search || url.hash) throw new Error("Duplex transport requires a loopback ws:// URL ending in /ws");
  if (typeof options.sessionId !== "string" || !options.sessionId.trim() || options.sessionId.length > 256 || !natural(options.turnId) || !natural(options.version)) throw new Error("Invalid session identity");
  const timeoutMs = options.ackTimeoutMs ?? 10000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error("Invalid acknowledgement timeout");
  const now = options.nowSeconds ?? (() => Date.now() / 1000);
  const socket = options.openSocket(url.toString());
  let state: "ready" | "started" | "start-clear" | "active" | "closed" = "ready";
  let frameSize = 0;
  let sampleRate = 0;
  let turnId = options.turnId;
  let version = options.version;
  let context: Context | undefined;
  let awaitingState = false;
  let stateCleared = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let output: Float32Array[] = [];
  let queuedSamples = 0;

  function invalidate() {
    output = [];
    queuedSamples = 0;
    options.invalidatePlayback();
  }
  function cancelTimeout() {
    if (timeout !== undefined) clearTimeout(timeout);
    timeout = undefined;
  }
  function cancelExpiry() {
    if (expiryTimer !== undefined) clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }
  function stop(reason?: string) {
    if (state === "closed") return;
    state = "closed";
    cancelTimeout();
    cancelExpiry();
    context = undefined;
    try { invalidate(); } finally { socket.close(); }
    if (reason) options.onFailure(reason);
  }
  function fail() { stop("Duplex transport stopped due to a protocol or audio error"); }
  function armTimeout() {
    cancelTimeout();
    timeout = setTimeout(fail, timeoutMs);
  }
  function expire() {
    if (context && context.phase !== "expired" && now() >= context.expiresAt) {
      context.phase = "expired";
      cancelTimeout();
      cancelExpiry();
      invalidate();
    }
  }
  function scheduleExpiry() {
    cancelExpiry();
    if (!context || context.phase === "expired") return;
    const remaining = (context.expiresAt - now()) * 1000;
    if (remaining <= 0) { expire(); return; }
    expiryTimer = setTimeout(() => { expire(); if (context?.phase !== "expired") scheduleExpiry(); }, Math.min(Math.ceil(remaining), 2147483647));
  }
  function send(data: string | Uint8Array) {
    const length = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
    if (length > 65536 || socket.bufferedAmount + length > 65536) throw new Error("send buffer full");
    socket.send(data);
  }
  function checkOwner(sessionId: string) {
    if (sessionId !== options.sessionId || state !== "active") throw new Error("Inactive or mismatched session");
  }
  function identity(payload: Record<string, unknown>): "current" | "old" {
    if (payload.session_id !== options.sessionId || !natural(payload.turn_id) || !natural(payload.version)) throw new Error("invalid identity");
    if (payload.version < version && payload.turn_id <= turnId) return "old";
    if (payload.version !== version || payload.turn_id !== turnId) throw new Error("unexpected identity");
    return "current";
  }
  function allowed(payload: Record<string, unknown>): boolean {
    expire();
    if (!context || context.phase !== "injected" || awaitingState) return false;
    if (payload.expires_at !== context.expiresAt) throw new Error("invalid expiry");
    return true;
  }
  armTimeout();
  socket.addEventListener("message", (message) => {
    if (state === "closed") return;
    try {
      if (typeof message.data !== "string" || message.data.length > 65536) throw new Error("invalid message");
      const data: unknown = JSON.parse(message.data);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid message");
      const payload = data as Record<string, unknown>;
      if (state === "ready" && payload.type === "ready") {
        if (!natural(payload.sample_rate) || payload.sample_rate < 1 || payload.sample_rate > 192000 || !natural(payload.frame_size) || payload.frame_size < 1 || payload.frame_size > 12000) throw new Error("invalid format");
        sampleRate = payload.sample_rate;
        frameSize = payload.frame_size;
        send(JSON.stringify({ type: "start", mode: "external", session_id: options.sessionId, turn_id: turnId, version }));
        state = "started";
        armTimeout();
      } else if (state === "started" && payload.type === "started" && payload.mode === "external" && identity(payload) === "current") {
        state = "start-clear";
        armTimeout();
      } else if (state === "start-clear" && payload.type === "clear" && payload.reason === "start" && identity(payload) === "current") {
        invalidate();
        state = "active";
        cancelTimeout();
        options.onReady({ sampleRate, frameSize });
      } else if (state === "active") {
        if (identity(payload) === "old") return;
        if (payload.type === "clear") {
          if (payload.reason === "state_changed" && awaitingState && !stateCleared) {
            stateCleared = true;
            invalidate();
          } else if (payload.reason === "expired" && context) {
            context.phase = "expired";
            cancelTimeout();
            cancelExpiry();
            invalidate();
          } else if (payload.reason === "engine_reset_required") {
            throw new Error("engine reset required");
          } else throw new Error("unexpected clear");
        } else if (payload.type === "state_ack") {
          if (!awaitingState || !stateCleared || payload.status !== "accepted") throw new Error("invalid state acknowledgement");
          awaitingState = false;
          cancelTimeout();
          options.onStateAck?.({ sessionId: options.sessionId, turnId, version });
        } else if (payload.type === "context_ack") {
          if (!context || typeof payload.status !== "string" || !(payload.frames === null || natural(payload.frames))) throw new Error("invalid context acknowledgement");
          const status = payload.status;
          if (context.phase === "expired" && (status === "accepted" || status === "injected")) {
            // Delayed acknowledgements cannot revive locally expired context.
            return;
          } else if (status === "accepted" && context.phase === "sent") {
            context.phase = "accepted";
            cancelTimeout();
          } else if (status === "injected" && context.phase === "accepted" && natural(payload.frames)) {
            context.phase = "injected";
            expire();
          } else if (status === "expired") {
            if (context.phase !== "expired") {
              context.phase = "expired";
              cancelTimeout();
              cancelExpiry();
              invalidate();
            }
          } else throw new Error("context rejected or acknowledgement out of order");
          options.onContextAck?.({ sessionId: options.sessionId, turnId, version, status, frames: payload.frames as number | null });
        } else if (payload.type === "audio") {
          if (typeof payload.output_allowed !== "boolean") throw new Error("invalid audio metadata");
          if (!payload.output_allowed || !allowed(payload) || payload.pcm_f32le === null) return;
          if (typeof payload.pcm_f32le !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload.pcm_f32le)) throw new Error("invalid audio encoding");
          const bytes = Buffer.from(payload.pcm_f32le, "base64");
          if (bytes.length !== frameSize * 4 || queuedSamples + frameSize > sampleRate * 2) throw new Error("invalid audio or playback overflow");
          const samples = new Float32Array(frameSize);
          for (let i = 0; i < frameSize; i++) {
            samples[i] = bytes.readFloatLE(i * 4);
            if (!Number.isFinite(samples[i])) throw new Error("non-finite audio");
          }
          output.push(samples);
          queuedSamples += samples.length;
          options.onOutputReady?.();
        } else if (payload.type === "model_text") {
          if (payload.final !== false || typeof payload.text !== "string" || payload.text.length > 8192) throw new Error("invalid model text");
          if (allowed(payload) && context) options.onModelText?.({ sessionId: options.sessionId, turnId, version, text: payload.text, final: false, expiresAt: context.expiresAt });
        } else throw new Error("unexpected message");
      } else throw new Error("unexpected message");
    } catch { fail(); }
  });
  socket.addEventListener("error", fail);
  socket.addEventListener("close", () => { if (state !== "closed") fail(); });

  return {
    sendFrame(sessionId: string, samples: Float32Array) {
      checkOwner(sessionId);
      try {
        if (!(samples instanceof Float32Array) || samples.length !== frameSize) throw new Error("invalid frame");
        const bytes = new Uint8Array(frameSize * 4);
        const view = new DataView(bytes.buffer);
        for (let i = 0; i < frameSize; i++) {
          if (!Number.isFinite(samples[i])) throw new Error("non-finite frame");
          view.setFloat32(i * 4, samples[i], true);
        }
        send(bytes);
      } catch { fail(); throw new Error("Duplex audio frame rejected"); }
    },
    /** Partial ASR is an observation only; no state or playback changes. */
    observePartial(sessionId: string, observedTurnId: number, text: string) {
      checkOwner(sessionId);
      if (observedTurnId !== turnId || typeof text !== "string" || text.length > 8000) throw new Error("Invalid partial observation");
      options.onPartialObservation?.({ sessionId, turnId, version, text });
    },
    /** An explicit interruption can advance the version without publishing context. */
    advanceState(sessionId: string, nextTurnId: number, nextVersion: number) {
      checkOwner(sessionId);
      if (awaitingState || !natural(nextTurnId) || !natural(nextVersion) || nextTurnId < turnId || nextVersion <= version) throw new Error("Invalid state transition");
      try {
        invalidate();
        cancelExpiry();
        cancelTimeout();
        context = undefined;
        turnId = nextTurnId;
        version = nextVersion;
        awaitingState = true;
        stateCleared = false;
        armTimeout();
        send(JSON.stringify({ type: "state", session_id: sessionId, turn_id: turnId, version }));
      } catch { fail(); throw new Error("Duplex state transition rejected"); }
    },
    /** The reference must already be approved for the speech model. */
    publishContext(input: Identity & { expiresAt: number; visibility: "model"; reference: string }) {
      checkOwner(input.sessionId);
      const allowedKeys = ["sessionId", "turnId", "version", "expiresAt", "visibility", "reference"];
      if (Object.keys(input).some((key) => !allowedKeys.includes(key)) || awaitingState || context || input.turnId !== turnId || input.version !== version || input.visibility !== "model" || typeof input.reference !== "string" || !input.reference.trim() || input.reference.length > 8192 || typeof input.expiresAt !== "number" || !Number.isFinite(input.expiresAt) || input.expiresAt <= now()) throw new Error("Invalid public context");
      try {
        context = { expiresAt: input.expiresAt, phase: "sent" };
        armTimeout();
        scheduleExpiry();
        send(JSON.stringify({ type: "context", session_id: input.sessionId, turn_id: input.turnId, version: input.version, expires_at: input.expiresAt, visibility: "model", reference: input.reference }));
      } catch { fail(); throw new Error("Duplex context rejected"); }
    },
    takeOutput(sessionId: string): PlaybackChunk | undefined {
      checkOwner(sessionId);
      expire();
      if (!context || context.phase !== "injected" || awaitingState) return undefined;
      const chunk = output.shift();
      if (!chunk) return undefined;
      queuedSamples -= chunk.length;
      return { sessionId, turnId, version, expiresAt: context.expiresAt, pcm: chunk };
    },
    close() { stop(); },
  };
}
