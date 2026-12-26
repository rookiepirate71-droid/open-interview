import type { RubricVersionRecord } from "../../../packages/shared/src/persistence";
import type { createExperimentalDuplexSession } from "./experimentalDuplexSession";
import type { createExperimentalDuplexTransport } from "./experimentalDuplexTransport";

export type DuplexAsrObservation = { kind: "partial" | "final"; text: string };
/** Trusted developer plugin. It must honor abort and keep audio and text local. */
export type DuplexAsr = {
  onFrame(frame: Float32Array, signal: AbortSignal): Promise<DuplexAsrObservation[]>;
  close(): void | Promise<void>;
};
export type DuplexAsrFactory = (format: { sampleRateHz: number; frameSize: number }, signal?: AbortSignal) => DuplexAsr | Promise<DuplexAsr>;
type Session = ReturnType<typeof createExperimentalDuplexSession>;
type SessionOptions = Parameters<typeof createExperimentalDuplexSession>[0];
type Identity = { sessionId: string; turnId: number; version: number };
import type { DuplexPreviewEvent } from "../../../packages/shared/src/desktopApi";

type Event = DuplexPreviewEvent;
type Sink = (event: Event) => void;
type Options = {
  enabled: boolean;
  loadAsrFactory: () => Promise<DuplexAsrFactory>;
  loadRubric: (versionId: string) => Promise<RubricVersionRecord | null>;
  sequentialActive: () => Promise<boolean>;
  createSession: (options: SessionOptions) => Session;
  createTransport: typeof createExperimentalDuplexTransport;
  openSocket: SessionOptions["openSocket"];
  serverUrl: string;
  startupTimeoutMs?: number;
  outputAckTimeoutMs?: number;
};

/** One owner, bounded asynchronous ASR, no persistence or scoring. */
export function createExperimentalDuplexGateway(options: Options) {
  let owner: object | undefined;
  let session: Session | undefined;
  let identity: Identity | undefined;
  let asr: DuplexAsr | undefined;
  let abort: AbortController | undefined;
  let active = false;
  let generation = 0;
  let revision = 0;
  let frameSize = 0;
  let processing = false;
  let pendingAck: { resolve: (identity: Identity) => void; reject: (error: Error) => void } | undefined;
  const pending: Float32Array[] = [];
  let sink: Sink | undefined;
  let pushOutput = false;
  let nextDeliveryId = 0;
  let inFlight: { id: number; timer: ReturnType<typeof setTimeout> } | undefined;
  const deliveryTimeoutMs = options.outputAckTimeoutMs ?? 2000;
  if (!Number.isSafeInteger(deliveryTimeoutMs) || deliveryTimeoutMs < 1) throw new Error("Invalid duplex output timeout");
  const startupTimeoutMs = options.startupTimeoutMs ?? 10000;
  if (!Number.isSafeInteger(startupTimeoutMs) || startupTimeoutMs < 1) throw new Error("Invalid duplex startup timeout");

  function waitForStartup<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new Error("Duplex preview cancelled")); return; }
      const timer = setTimeout(() => finish(() => reject(new Error("Duplex startup timed out"))), startupTimeoutMs);
      function onAbort() { finish(() => reject(new Error("Duplex preview cancelled"))); }
      function finish(action: () => void) { clearTimeout(timer); signal.removeEventListener("abort", onAbort); action(); }
      signal.addEventListener("abort", onAbort, { once: true });
      work.then((value) => finish(() => resolve(value)), (error) => finish(() => reject(error)));
    });
  }

  function shutdown() {
    generation += 1;
    abort?.abort();
    abort = undefined;
    pendingAck?.reject(new Error("Duplex session closed"));
    pendingAck = undefined;
    pending.length = 0;
    pushOutput = false;
    if (inFlight) clearTimeout(inFlight.timer);
    inFlight = undefined;
    const oldSession = session;
    const oldAsr = asr;
    session = undefined;
    asr = undefined;
    identity = undefined;
    owner = undefined;
    sink = undefined;
    active = false;
    processing = false;
    try { oldSession?.close(); } finally {
      if (oldAsr) Promise.resolve().then(() => oldAsr.close()).catch(() => {});
    }
  }
  function fail() {
    const notify = sink;
    const sessionId = identity?.sessionId;
    shutdown();
    if (sessionId) notify?.({ type: "failure", sessionId });
  }
  function requireOwner(candidate: object, sessionId: string): Identity {
    if (!active || candidate !== owner || !session || !identity || identity.sessionId !== sessionId) throw new Error("Inactive or mismatched duplex session");
    return identity;
  }
  function pumpOutput() {
    if (!pushOutput || inFlight || !session || !identity || !sink) return;
    const chunk = session.takeOutput(identity.sessionId);
    if (!chunk) return;
    const id = ++nextDeliveryId;
    const run = generation;
    // Keep the credit across a clear until the renderer acknowledges discard,
    // so repeated state changes cannot grow the outbound IPC queue.
    const timer = setTimeout(() => {
      if (run === generation && inFlight?.id === id) fail();
    }, deliveryTimeoutMs);
    inFlight = { id, timer };
    try { sink({ ...chunk, type: "audio", deliveryId: id }); }
    catch { fail(); }
  }
  async function processFrames(run: number) {
    if (processing) return;
    processing = true;
    try {
      while (run === generation && pending.length && asr && abort && identity && session) {
        const observations = await asr.onFrame(pending.shift()!, abort.signal);
        if (run !== generation) return;
        if (!Array.isArray(observations) || observations.length > 16) throw new Error("invalid ASR observations");
        for (const observation of observations) {
          if (!observation || !["partial", "final"].includes(observation.kind) || typeof observation.text !== "string" || observation.text.length > 8000) throw new Error("invalid ASR observation");
          // A final ASR result remains an observation; no unverified answer is scored.
          session!.observePartial(identity!.sessionId, identity!.turnId, revision++, observation.text);
        }
      }
    } catch { if (run === generation) fail(); }
    finally { if (run === generation) processing = false; }
  }

  return {
    isActive: () => active,
    available: () => options.enabled,
    async start(candidate: object, rubricVersionId: string, consent: boolean, notify: Sink) {
      if (!options.enabled) throw new Error("Developer duplex preview is disabled");
      if (consent !== true) throw new Error("Explicit local duplex consent is required");
      if (active) throw new Error("Another duplex preview is active");
      active = true;
      owner = candidate;
      sink = notify;
      abort = new AbortController();
      const signal = abort.signal;
      const run = ++generation;
      try {
        if (await waitForStartup(options.sequentialActive(), signal)) throw new Error("End the current interview before starting duplex preview");
        let makeAsr: DuplexAsrFactory;
        try { makeAsr = await waitForStartup(options.loadAsrFactory(), signal); }
        catch {
          if (signal.aborted) throw new Error("Duplex preview cancelled");
          throw new Error("A trusted local streaming ASR plugin is missing, timed out or could not load");
        }
        if (run !== generation) throw new Error("Duplex preview cancelled");
        if (typeof makeAsr !== "function") throw new Error("A trusted local streaming ASR plugin is required");
        session = options.createSession({
          loadRubric: options.loadRubric, createTransport: options.createTransport,
          openSocket: options.openSocket, serverUrl: options.serverUrl,
          onClear: (id) => { if (run === generation) sink?.({ type: "clear", sessionId: id.sessionId }); },
          onFailure: () => { if (run === generation) fail(); },
          onOutputReady: () => { if (run === generation) pumpOutput(); },
          onStateAck: (state) => {
            if (run !== generation || !pendingAck || !identity || state.sessionId !== identity.sessionId || state.turnId !== identity.turnId || state.version !== identity.version) throw new Error("Unexpected state acknowledgement");
            const acknowledgement = pendingAck;
            pendingAck = undefined;
            acknowledgement.resolve({ ...identity });
          },
        });
        const started = await session.start(rubricVersionId);
        if (run !== generation) throw new Error("Duplex preview cancelled");
        identity = { sessionId: started.sessionId, turnId: started.turnId, version: started.version };
        frameSize = started.frameSize;
        const initializing = Promise.resolve().then(() => makeAsr({ sampleRateHz: started.sampleRateHz, frameSize }, signal));
        void initializing.then((late) => {
          if (run !== generation && late && typeof late.close === "function") Promise.resolve().then(() => late.close()).catch(() => {});
        }, () => {});
        let instance: DuplexAsr;
        try { instance = await waitForStartup(initializing, signal); }
        catch {
          if (signal.aborted) throw new Error("Duplex preview cancelled");
          throw new Error("The trusted local ASR plugin could not initialize or timed out");
        }
        if (run !== generation) throw new Error("Duplex preview cancelled");
        if (!instance || typeof instance.onFrame !== "function" || typeof instance.close !== "function") throw new Error("Invalid trusted local streaming ASR plugin");
        asr = instance;
        revision = 0;
        return started;
      } catch (error) {
        if (run === generation) shutdown();
        throw error;
      }
    },
    frame(candidate: object, sessionId: string, pcm: unknown) {
      requireOwner(candidate, sessionId);
      if (!(pcm instanceof Float32Array) || pcm.length !== frameSize || !pcm.every(Number.isFinite) || pending.length + Number(processing) >= 32) {
        fail();
        throw new Error("Invalid duplex frame or ASR backlog");
      }
      try {
        session!.sendFrame(sessionId, pcm);
        pending.push(pcm.slice());
        void processFrames(generation);
        return pushOutput ? null : session!.takeOutput(sessionId) ?? null;
      } catch { fail(); throw new Error("Duplex frame transport failed"); }
    },
    subscribeOutput(candidate: object, sessionId: string) {
      requireOwner(candidate, sessionId);
      pushOutput = true;
      pumpOutput();
      return true;
    },
    acknowledgeOutput(candidate: object, sessionId: string, deliveryId: number) {
      requireOwner(candidate, sessionId);
      if (!pushOutput || !inFlight || inFlight.id !== deliveryId) return false;
      clearTimeout(inFlight.timer);
      inFlight = undefined;
      pumpOutput();
      return true;
    },
    async interrupt(candidate: object, sessionId: string) {
      const id = requireOwner(candidate, sessionId);
      if (pendingAck) throw new Error("Duplex state change is already pending");
      const ack = new Promise<Identity>((resolve, reject) => { pendingAck = { resolve, reject }; });
      void ack.catch(() => {});
      try {
        session!.interrupt(sessionId);
        id.version += 1;
        return await ack;
      } catch {
        if (identity === id) fail();
        throw new Error("Duplex interruption failed");
      }
    },
    async resume(candidate: object, sessionId: string) {
      const id = requireOwner(candidate, sessionId);
      if (pendingAck) throw new Error("Duplex state change is already pending");
      const ack = new Promise<Identity>((resolve, reject) => { pendingAck = { resolve, reject }; });
      void ack.catch(() => {});
      try {
        session!.resume(sessionId);
        id.version += 1;
        return await ack;
      } catch {
        if (identity === id) fail();
        throw new Error("Duplex resume failed");
      }
    },
    close(candidate: object, sessionId?: string) {
      if (candidate !== owner || (sessionId !== undefined && identity?.sessionId !== sessionId)) return false;
      shutdown();
      return true;
    },
  };
}
