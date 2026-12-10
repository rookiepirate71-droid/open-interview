import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { createDuplexPreview } from "./duplexPreview";
import type { DesktopApi, DuplexPreviewEvent } from "../../../packages/shared/src/desktopApi";
import type { DuplexAudioOptions } from "./duplexAudio";

type Action = { op: "interrupt" | "stop" | "fresh" | "stale" | "expired" | "foreign" };
type Output = { kind: Action["op"]; active: boolean };
type App = Awaited<ReturnType<typeof openPreview>>;
const CLOCK = 1_800_000_000_000;

// The IPC backend and audio hardware are external boundaries. The lifecycle
// controller under test is imported unchanged from the application.
async function openPreview() {
  const realNow = Date.now;
  Date.now = () => CLOCK;
  let listener: ((event: DuplexPreviewEvent) => void) | undefined;
  let subscribed = false;
  let active = true;
  let version = 0;
  let stopped = 0;
  let clears = 0;
  let audioOptions: DuplexAudioOptions;
  const played: Output[] = [];
  const failures: string[] = [];
  let incoming: Action["op"] = "fresh";
  const identity = () => ({ sessionId: "session", turnId: 0, version });
  const api = {
    startExperimentalDuplex: async () => ({ ...identity(), sampleRateHz: 8000, frameSize: 2 }),
    duplexFrame: async () => null,
    duplexInterrupt: async () => ({ ...identity(), version: ++version }),
    duplexResume: async () => identity(),
    duplexClose: async () => true,
    duplexSubscribeOutput: async () => true,
    duplexAckOutput: async () => true,
    onDuplexEvent: (callback) => {
      listener = callback;
      subscribed = true;
      return () => { subscribed = false; };
    },
  } satisfies Pick<DesktopApi, "startExperimentalDuplex" | "duplexFrame" | "duplexInterrupt" | "duplexResume" | "duplexClose" | "duplexSubscribeOutput" | "duplexAckOutput" | "onDuplexEvent">;
  const preview = createDuplexPreview({
    api,
    onFailure: (message) => failures.push(message),
    startAudio: async (options) => {
      audioOptions = options;
      return {
        enqueueOutput: () => { played.push({ kind: incoming, active }); },
        clearOutput: () => { clears += 1; },
        stop: async () => { stopped += 1; },
      };
    },
  });
  try {
    await preview.start("approved-rubric", true);
  } catch (error) {
    Date.now = realNow;
    throw error;
  }
  const emit = (kind: Action["op"]) => {
    incoming = kind;
    listener?.({
      type: "audio", ...identity(), deliveryId: 1,
      sessionId: kind === "foreign" ? "other" : "session",
      version: kind === "stale" ? version - 1 : version,
      expiresAt: (kind === "expired" ? CLOCK - 1 : CLOCK + 60000) / 1000,
      expiresAtMs: kind === "expired" ? CLOCK - 1 : CLOCK + 60000,
      pcm: Float32Array.of(1, 1),
    });
  };
  emit("fresh");
  assert(played.length === 1, "fresh-audio-plays", "A current live chunk must reach the device");
  return {
    async act(action: Action) {
      if (action.op === "stop") { active = false; await preview.stop(); }
      else if (action.op === "interrupt") {
        // Concurrent stop/interrupt is an expected cancellation, not a test failure.
        await preview.interrupt().catch(() => undefined);
      } else emit(action.op);
    },
    snapshot: () => ({ active, subscribed, stopped, clears, played, failures, aborted: audioOptions.signal?.aborted ?? false }),
    async close() { try { await preview.stop(); } finally { Date.now = realNow; } },
  };
}

const previewHost = host<App, Action, null, ReturnType<App["snapshot"]>>({
  open: () => openPreview(),
  act: async (app, action) => { await app.act(action); return null; },
  observe: (app) => app.snapshot(),
  close: (app) => app.close(),
});

export default test<Action, Record<string, never>, { preview: typeof previewHost }>({
  id: "duplex-preview-output-lifecycle",
  maxSteps: 12,
  concurrency: 2,
  hosts: { preview: previewHost },
  state: () => ({}),
  choices: () => ["fresh", "stale", "expired", "foreign", "interrupt", "stop"].map(
    (op) => choice<Action>({ op: op as Action["op"] }),
  ),
  act: (world, action) => { world.hosts.preview.send(action); },
  check(world) {
    const snap = world.snapshots.preview;
    assert(snap.played.every((output) => output.kind === "fresh" && output.active),
      "only-current-live-audio", "Expired, stale, foreign or stopped audio reached playback");
    assert(snap.stopped <= 1, "device-stops-once", "Repeated stop must not close the device twice");
    assert(snap.failures.length === 0, "normal-actions-do-not-fail", "Normal transitions reported failure");
    if (!snap.active) {
      assert(!snap.subscribed && snap.aborted && snap.stopped === 1,
        "stop-releases-audio", "Stop must unsubscribe, abort capture and close the device");
    }
  },
});
