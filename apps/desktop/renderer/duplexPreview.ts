import type { DesktopApi, DuplexPreviewIdentity } from "../../../packages/shared/src/desktopApi";
import type { DuplexAudio, DuplexAudioOptions } from "./duplexAudio";

type Api = Required<Pick<DesktopApi, "startExperimentalDuplex" | "duplexFrame" | "duplexInterrupt" | "duplexResume" | "duplexClose" | "onDuplexEvent">>;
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
  let stopPromise: Promise<void> | undefined;
  let audioAbort: AbortController | undefined;

  function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    generation += 1;
    clearGeneration += 1;
    running = false;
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
  return {
    async start(rubricVersionId: string, consent: boolean, deviceId?: string) {
      if (running) throw new Error("A duplex preview is already running");
      stopPromise = undefined;
      running = true;
      const run = ++generation;
      unsubscribe = api.onDuplexEvent((event) => {
        if (run !== generation || (session && event.sessionId !== session.sessionId)) return;
        if (event.type === "clear") { clearGeneration += 1; device?.clearOutput(); }
        else fail();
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
            if (run !== generation || clear !== clearGeneration || !session || !output || output.sessionId !== session.sessionId || output.turnId !== session.turnId || output.version !== session.version) return;
            device?.enqueueOutput(output.pcm, output.expiresAtMs);
          },
          onError: () => { if (run === generation) fail(); },
        });
        if (run !== generation) { await opened.stop(); throw new Error("Preview was cancelled"); }
        device = opened;
        return started;
      } catch (error) {
        if (run === generation) await stop();
        throw error;
      }
    },
    async interrupt() {
      if (!session || !device) throw new Error("Duplex preview is not active");
      clearGeneration += 1;
      device.clearOutput();
      session = await api.duplexInterrupt(session.sessionId);
    },
    async resume() {
      if (!session || !device) throw new Error("Duplex preview is not active");
      clearGeneration += 1;
      device.clearOutput();
      session = await api.duplexResume(session.sessionId);
    },
    stop,
  };
}
