import { describe, expect, it, vi } from "vitest";
import {
  IPC_CHANNEL_VALUES,
  IPC_EVENT_CHANNEL_VALUES,
} from "../../../packages/shared/src/ipcChannels";
import type { DesktopApi } from "../../../packages/shared/src/desktopApi";

const electron = vi.hoisted(() => ({
  invoked: [] as string[],
  api: undefined as unknown,
  listeners: new Map<string, Array<(...args: unknown[]) => void>>(),
}));

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]) {
      electron.invoked.push(channel);
      if (channel === "rubric:extract") {
        const requestId = args[1];
        for (const listener of electron.listeners.get(IPC_EVENT_CHANNEL_VALUES[0]) ?? []) {
          listener({}, {
            requestId,
            phase: "finding-competencies",
            completed: 0,
            total: 2,
            state: "generating",
          });
        }
      }
      return Promise.resolve(undefined);
    },
    on(channel: string, listener: (...args: unknown[]) => void) {
      const listeners = electron.listeners.get(channel) ?? [];
      listeners.push(listener);
      electron.listeners.set(channel, listeners);
    },
    removeListener(channel: string, listener: (...args: unknown[]) => void) {
      electron.listeners.set(
        channel,
        (electron.listeners.get(channel) ?? []).filter((entry) => entry !== listener),
      );
    },
  },
  contextBridge: {
    exposeInMainWorld(_key: string, api: unknown) {
      electron.api = api;
    },
  },
}));

await import("./index");

const api = electron.api as DesktopApi;

describe("preload API", () => {
  it("exposes the desktop API under openChakra", () => {
    expect(electron.api).toBeDefined();
  });

  it("invokes every shared channel exactly once", async () => {
    electron.invoked.length = 0;

    await api.listModels();
    await api.detectStack();
    await api.getWorkspace();
    await api.getMicrophoneAccess();
    await api.getLiveSession();
    await api.benchmark("model");
    await api.benchmarkAll("model");
    await api.repeatQuestion();
    await api.requestHumanSupport("session");
    await api.getMemoryUsage();
    await api.getPowerStatus();
    await api.getVersionContract();
    await api.rescoreSession("session", "model");
    await api.listModelAssets();
    await api.downloadModel("asset", () => undefined);
    await api.removeModel("asset");
    await api.classify("text");
    await api.extract({ text: "text", model: "model" }, "request-1", () => undefined);
    await api.cancelExtraction("request-1");
    await api.listRubrics();
    await api.getRubric("id");
    await api.saveRubric({ name: "name", rubric: {} as never, sources: [] });
    await api.approveRubric("id");
    await api.duplexAvailable!();
    await api.startExperimentalDuplex!("id", true);
    await api.duplexFrame!("session", new Float32Array());
    await api.duplexSubscribeOutput!("session");
    await api.duplexAckOutput!("session", 1);
    await api.duplexInterrupt!("session");
    await api.duplexResume!("session");
    await api.duplexClose!("session");
    await api.startSession("model");
    await api.submitAudio(new Uint8Array());
    await api.submitText("text");
    await api.requestEndConfirmation();
    await api.endSession({ clearTranscript: true });
    await api.listSessions();
    await api.getSession("id");
    await api.deleteSession("id");
    await api.saveReportExport({ filename: "f.md", content: "# f" });
    await api.getStorageUsage();
    await api.purgeAll();
    await api.getDiagnostics();
    await api.readJobDescriptionFile();
    await api.listProviders();
    await api.saveProvider({ profile: {} as never });
    await api.removeProvider("id");
    await api.keychainAvailable();
    await api.testProvider("id");
    await api.probeProvider({ profile: {} as never });

    expect(electron.invoked).toHaveLength(IPC_CHANNEL_VALUES.length);
    expect(new Set(electron.invoked).size).toBe(electron.invoked.length);
    expect([...electron.invoked].sort()).toEqual(
      [...IPC_CHANNEL_VALUES].sort(),
    );
  });

  it("forwards only matching extraction progress and removes the listener when finished", async () => {
    const received: unknown[] = [];
    await api.extract(
      { text: "text", model: "model" },
      "request-2",
      (progress) => received.push(progress),
    );

    expect(received).toEqual([
      expect.objectContaining({ requestId: "request-2", state: "generating" }),
    ]);
    expect(electron.listeners.get(IPC_EVENT_CHANNEL_VALUES[0])).toEqual([]);
  });

  it("forwards a confirmed deep link, ignores non-strings, and unsubscribes", () => {
    const received: string[] = [];
    const unsubscribe = api.onOpenSession((sessionId) => received.push(sessionId));
    const channel = "deep-link:open-session";

    for (const listener of electron.listeners.get(channel) ?? []) {
      listener({}, "session-1");
      listener({}, 42);
    }

    expect(received).toEqual(["session-1"]);
    unsubscribe();
    expect(electron.listeners.get(channel)).toEqual([]);
  });
});
