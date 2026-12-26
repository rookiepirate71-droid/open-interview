import type { DesktopApi, DuplexPreviewChunk, DuplexPreviewIdentity } from "../../../packages/shared/src/desktopApi";
import type { DuplexAudio, DuplexAudioOptions } from "./duplexAudio";

type Api = Required<Pick<DesktopApi, "startExperimentalDuplex" | "duplexFrame" | "duplexInterrupt" | "duplexResume" | "duplexClose" | "onDuplexEvent">>
  & Pick<DesktopApi, "duplexSubscribeOutput" | "duplexAckOutput">;
type Options = {
  api: Api;
  startAudio: (options: DuplexAudioOptions) => Promise<DuplexAudio>;
  onFailure: (message: string) => void;
};

/** Developer preview. The caller must show the consent and local-trust warning. */
export function createDuplexPreview({ api, startAudio, onFailure }: Options) {
  let session: DuplexPreviewIdentity | undefined;
  let device: DuplexAudio | undefined;
  let unsubscribe: (() => void) | undefined;
  let generation = 0;
  let clearGeneration = 0;
  let running = false;
  let changingState = false;
  let stopPromise: Promise<void> | undefined;
  let audioAbort: AbortController | undefined;

  function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    generation += 1;
    clearGeneration += 1;
    running = false;
    changingState = false;
    const oldDevice = device;
    const oldSession = session;
    device = undefined;
    session = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    audioAbort?.abort();
    audioAbort = undefined;
    stopPromise = Promise.allSettled([oldDevice?.stop(), api.duplexClose(oldSession?.sessionId)]).then(() => undefined);
    return stopPromise;
  }
  function fail() {
    if (!running) return;
    void stop();
    onFailure("Developer duplex preview stopped; check the local server, ASR plugin and audio device.");
  }
  function play(output: DuplexPreviewChunk) {
    if (changingState || !session || output.sessionId !== session.sessionId ||
        output.turnId !== session.turnId || output.version !== session.version ||
        output.expiresAtMs <= Date.now()) return;
    device?.enqueueOutput(output.pcm, output.expiresAtMs);
  }
  async function changeState(call: Api["duplexInterrupt"]) {
    if (!session || !device || changingState) throw new Error("Duplex preview is not ready for a state change");
    const run = generation;
    changingState = true;
    clearGeneration += 1;
    try {
      device.clearOutput();
      const next = await call(session.sessionId);
      if (run !== generation) throw new Error("Preview was cancelled");
      session = next;
    } finally {
      if (run === generation) changingState = false;
    }
  }
  return {
    async start(rubricVersionId: string, consent: boolean, deviceId?: string) {
      if (running) throw new Error("A duplex preview is already running");
      stopPromise = undefined;
      running = true;
      const run = ++generation;
      const subscribeOutput = api.duplexSubscribeOutput;
      const acknowledgeOutput = api.duplexAckOutput;
      const supportsPush = subscribeOutput !== undefined && acknowledgeOutput !== undefined;
      unsubscribe = api.onDuplexEvent((event) => {
        if (run !== generation || (session && event.sessionId !== session.sessionId)) return;
        try {
          if (event.type === "clear") { clearGeneration += 1; device?.clearOutput(); }
          else if (event.type === "failure") fail();
          else if (event.type === "audio" && supportsPush && session?.sessionId === event.sessionId) {
            play(event);
            if (run !== generation) return;
            void acknowledgeOutput(event.sessionId, event.deliveryId).then((acknowledged) => {
              if (run === generation && !acknowledged) fail();
            }).catch(() => { if (run === generation) fail(); });
          }
        } catch { if (run === generation) fail(); }
      });
      try {
        const started = await api.startExperimentalDuplex(rubricVersionId, consent);
        if (run !== generation) throw new Error("Preview was cancelled");
        session = started;
        audioAbort = new AbortController();
        const opened = await startAudio({
          sampleRateHz: started.sampleRateHz, frameSize: started.frameSize, deviceId,
          signal: audioAbort.signal,
          onFrame: async (frame) => {
            const clear = clearGeneration;
            if (run !== generation || !session) return;
            const output = await api.duplexFrame(session.sessionId, frame);
            if (run !== generation || clear !== clearGeneration || !output) return;
            play(output);
          },
          onError: () => { if (run === generation) fail(); },
        });
        if (run !== generation) { await opened.stop(); throw new Error("Preview was cancelled"); }
        device = opened;
        if (supportsPush && !await subscribeOutput(started.sessionId)) throw new Error("Duplex output subscription failed");
        if (run !== generation) throw new Error("Preview was cancelled");
        return started;
      } catch (error) {
        if (run === generation) await stop();
        throw error;
      }
    },
    interrupt: () => changeState((id) => api.duplexInterrupt(id)),
    resume: () => changeState((id) => api.duplexResume(id)),
    stop,
  };
}
