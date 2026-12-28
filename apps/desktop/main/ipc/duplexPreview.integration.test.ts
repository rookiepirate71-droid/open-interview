import { describe, expect, it, vi } from "vitest";
import type { DesktopApi } from "../../../../packages/shared/src/desktopApi";
import type { DesktopHandlers } from "./handlers";
import { createExperimentalDuplexGateway } from "../experimentalDuplexGateway";
import { createExperimentalDuplexSession } from "../experimentalDuplexSession";
import { createExperimentalDuplexTransport } from "../experimentalDuplexTransport";
import { createDuplexPreview } from "../../renderer/duplexPreview";
import type { DuplexAudioOptions } from "../../renderer/duplexAudio";

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  listeners: new Map<string, Array<(...args: unknown[]) => void>>(),
  api: undefined as unknown,
  sender: {
    isDestroyed: () => false,
    once: vi.fn((..._args: unknown[]) => {}), removeListener: vi.fn((..._args: unknown[]) => {}),
    send(channel: string, value: unknown) { for (const listener of fake.listeners.get(channel) ?? []) listener({}, value); },
  },
}));
vi.mock("electron", () => ({
  ipcMain: { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => Promise<unknown>) { fake.handlers.set(channel, listener); } },
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]) { return fake.handlers.get(channel)!({ senderFrame: { url: "http://127.0.0.1:5173/", parent: null, send: fake.sender.send }, sender: fake.sender }, ...args); },
    on(channel: string, listener: (...args: unknown[]) => void) { fake.listeners.set(channel, [...(fake.listeners.get(channel) ?? []), listener]); },
    removeListener(channel: string, listener: (...args: unknown[]) => void) { fake.listeners.set(channel, (fake.listeners.get(channel) ?? []).filter((item) => item !== listener)); },
  },
  contextBridge: { exposeInMainWorld(_name: string, api: unknown) { fake.api = api; } },
}));
const { registerIpcHandlers } = await import("./register");
await import("../../preload/index");

class FakeSocket {
  bufferedAmount = 0;
  listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  id = ""; turn = 0; version = 0; expires = 0; context = false; injected = false;
  constructor() { queueMicrotask(() => this.message({ type: "ready", sample_rate: 8, frame_size: 2 })); }
  addEventListener(type: string, listener: (event: MessageEvent) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  close() {}
  message(value: object) { for (const callback of this.listeners.get("message") ?? []) callback({ data: JSON.stringify(value) } as MessageEvent); }
  send(raw: string | Uint8Array) {
    if (typeof raw !== "string") {
      queueMicrotask(() => {
        const id = { session_id: this.id, turn_id: this.turn, version: this.version };
        if (this.context && !this.injected) { this.injected = true; this.message({ type: "context_ack", ...id, status: "injected", frames: 1 }); }
        const bytes = Buffer.alloc(8); bytes.writeFloatLE(0.25, 0); bytes.writeFloatLE(-0.5, 4);
        this.message({ type: "audio", ...id, expires_at: this.context ? this.expires : null, output_allowed: this.context, pcm_f32le: this.context ? bytes.toString("base64") : null });
      });
      return;
    }
    const data = JSON.parse(raw);
    if (data.type === "start") {
      this.id = data.session_id; this.turn = data.turn_id; this.version = data.version;
      queueMicrotask(() => { const id = { session_id: this.id, turn_id: this.turn, version: this.version }; this.message({ type: "started", mode: "external", ...id }); this.message({ type: "clear", reason: "start", ...id }); });
    } else if (data.type === "context") {
      this.expires = data.expires_at; this.context = true; this.injected = false;
      queueMicrotask(() => this.message({ type: "context_ack", session_id: this.id, turn_id: this.turn, version: this.version, status: "accepted", frames: null }));
    } else if (data.type === "state") {
      this.turn = data.turn_id; this.version = data.version; this.context = false;
      queueMicrotask(() => { const id = { session_id: this.id, turn_id: this.turn, version: this.version }; this.message({ type: "clear", reason: "state_changed", ...id }); this.message({ type: "state_ack", status: "accepted", ...id }); });
    }
  }
}

describe("developer duplex preview", () => {
  it("connects guarded IPC, transport, fake ASR and audio without scoring", async () => {
    const observations: Float32Array[] = [], errors: string[] = [];
    const gateway = createExperimentalDuplexGateway({
      enabled: true, serverUrl: "ws://127.0.0.1:8081/ws", sequentialActive: async () => false,
      loadAsrFactory: async () => () => ({ onFrame: async (pcm) => { observations.push(pcm); return [{ kind: "partial", text: "private" }]; }, close: () => {} }),
      loadRubric: async () => ({ id: "r", approved: true, rubric: { competencies: [{ questions: [{ text: "Describe a project" }] }] } } as never),
      createSession: createExperimentalDuplexSession, createTransport: createExperimentalDuplexTransport,
      openSocket: () => new FakeSocket() as never,
    });
    const handlers = new Proxy({}, { get: () => vi.fn() }) as DesktopHandlers;
    registerIpcHandlers(handlers, { allowedOrigins: ["http://127.0.0.1:5173"] }, gateway);
    const api = fake.api as Required<DesktopApi>;
    const sent: Float32Array[] = [], clears: number[] = [], stopped: number[] = [];
    let audioOptions: DuplexAudioOptions | undefined;
    const preview = createDuplexPreview({
      api, onFailure: (error) => errors.push(error),
      startAudio: async (options) => { audioOptions = options; return { enqueueOutput: (frame) => sent.push(frame), clearOutput: () => clears.push(1), stop: async () => { stopped.push(1); } }; },
    });
    const started = await preview.start("r", true);
    await audioOptions!.onFrame(Float32Array.of(0, 0));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(Array.from(sent[0])).toEqual([0.25, -0.5]);
    expect(observations.length).toBeGreaterThan(0);
    expect(started.sessionId).toBeTruthy();
    await preview.interrupt();
    expect(clears.length).toBeGreaterThan(0);
    await preview.resume();
    await preview.stop();
    expect(stopped).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(gateway.isActive()).toBe(false);
    await api.startExperimentalDuplex("r", true);
    const onDestroyed = fake.sender.once.mock.calls.at(-1)?.[1] as (() => void) | undefined;
    expect(onDestroyed).toBeDefined();
    onDestroyed!();
    expect(gateway.isActive()).toBe(false);
  });
});
