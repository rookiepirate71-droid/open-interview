import { describe, expect, it, vi } from "vitest";
import {
  IPC_CHANNEL_VALUES,
  IPC_EVENT_CHANNEL_VALUES,
} from "../../../../packages/shared/src/ipcChannels";
import { exampleIpcRequest } from "../../../../packages/shared/src/ipcSchema";
import type { DesktopHandlers } from "./handlers";
import { UntrustedSenderError } from "./sender";

const electron = vi.hoisted(() => ({
  listeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(
      channel: string,
      listener: (event: unknown, ...args: unknown[]) => unknown,
    ) {
      electron.listeners.set(channel, listener);
    },
  },
}));

const { registerIpcHandlers } = await import("./register");

const policy = { allowedOrigins: ["http://127.0.0.1:5173"] };
const trusted = {
  senderFrame: { url: "http://127.0.0.1:5173/", parent: null },
  sender: { isDestroyed: () => false, send: vi.fn() },
};
const untrusted = {
  senderFrame: { url: "http://evil.example/", parent: null },
};

const handlers = new Proxy({}, { get: () => vi.fn() }) as DesktopHandlers;

describe("registerIpcHandlers", () => {
  it("registers every shared channel exactly once", () => {
    electron.listeners.clear();
    registerIpcHandlers(handlers, policy);

    const channels = [...electron.listeners.keys()];
    expect(channels).toHaveLength(IPC_CHANNEL_VALUES.length);
    expect(new Set(channels).size).toBe(channels.length);
    expect([...channels].sort()).toEqual([...IPC_CHANNEL_VALUES].sort());
  });

  it("declares 50 request channels and four event channels", () => {
    expect(IPC_CHANNEL_VALUES).toHaveLength(50);
    expect(IPC_EVENT_CHANNEL_VALUES).toEqual([
      "rubric:extract-progress",
      "models:download-progress",
      "deep-link:open-session",
      "duplex:event",
    ]);
  });

  it("streams extraction progress and only lets its sender cancel its request", async () => {
    electron.listeners.clear();
    const senderA = { id: 1, isDestroyed: () => false, send: vi.fn() };
    const senderB = { id: 2, isDestroyed: () => false, send: vi.fn() };
    let requestSignal: AbortSignal | undefined;
    const extraction = vi.fn(
      (_request: unknown, options: { signal: AbortSignal; onProgress: (progress: unknown) => void }) =>
        new Promise((resolve) => {
          requestSignal = options.signal;
          options.onProgress({
            phase: "finding-competencies",
            completed: 0,
            total: 2,
            state: "generating",
          });
          options.signal.addEventListener(
            "abort",
            () =>
              resolve({
                draft: {
                  id: "draft",
                  rubricId: "rubric",
                  version: 1,
                  rubric: {},
                  sources: [],
                  approved: false,
                  createdAt: 0,
                  issues: [],
                },
                issues: [],
                dropped: [],
                classification: {
                  archetype: {},
                  alternatives: [],
                  scores: [],
                  title: "Role",
                  seniority: {},
                  confidence: 0,
                  needsConfirmation: false,
                },
                seniority: {},
                plan: {},
              }),
            { once: true },
          );
        }),
    );
    const handlers = new Proxy({}, { get: () => vi.fn() }) as DesktopHandlers;
    const configured = { ...handlers, extract: extraction } as DesktopHandlers;
    registerIpcHandlers(configured, policy);

    const extractHandler = electron.listeners.get("rubric:extract");
    const cancelHandler = electron.listeners.get("rubric:extract-cancel");
    expect(extractHandler).toBeDefined();
    expect(cancelHandler).toBeDefined();
    const requestId = "test-request";
    const eventA = { ...trusted, sender: senderA };
    const eventB = { ...trusted, sender: senderB };
    const pending = extractHandler!(eventA, { text: "jd", model: "model" }, requestId) as Promise<unknown>;

    expect(senderA.send).toHaveBeenCalledWith(
      "rubric:extract-progress",
      expect.objectContaining({ requestId, phase: "finding-competencies" }),
    );
    await expect(cancelHandler!(eventB, requestId)).resolves.toBe(false);
    expect(requestSignal?.aborted).toBe(false);
    await expect(cancelHandler!(eventA, requestId)).resolves.toBe(true);
    await expect(pending).resolves.toMatchObject({ plan: {} });
    expect(requestSignal?.aborted).toBe(true);
    expect(senderB.send).not.toHaveBeenCalled();
  });

  it("passes end options through and rejects a malformed request before the handler", async () => {
    electron.listeners.clear();
    const endSession = vi.fn(async () => undefined);
    const benchmark = vi.fn(async () => ({
      reachable: true,
      model: "m",
      totalMs: 1,
      bytes: 1,
      message: "ok",
    }));
    registerIpcHandlers(
      { ...handlers, endSession, benchmark } as DesktopHandlers,
      policy,
    );

    await electron.listeners.get("voice:end")!(trusted, {
      clearTranscript: true,
    });
    expect(endSession).toHaveBeenCalledWith({ clearTranscript: true });

    await expect(
      electron.listeners.get("voice:benchmark")!(trusted),
    ).rejects.toThrow(/Invalid voice:benchmark request/);
    expect(benchmark).not.toHaveBeenCalled();
  });

  it("guards and disables experimental duplex start", async () => {
    electron.listeners.clear();
    registerIpcHandlers(handlers, policy);
    const start = electron.listeners.get("duplex:start")!;
    await expect(start(untrusted, "r1", true)).rejects.toBeInstanceOf(UntrustedSenderError);
    await expect(start(trusted, "", true)).rejects.toThrow(/Invalid duplex:start request/);
    await expect(start(trusted, "r1", false)).rejects.toThrow(/Invalid duplex:start request/);
    await expect(start(trusted, "r1", true)).rejects.toThrow(/unavailable/);
  });

  it("guards every registered listener", async () => {
    electron.listeners.clear();
    registerIpcHandlers(handlers, policy);

    for (const [channel, listener] of electron.listeners) {
      await expect(listener(untrusted)).rejects.toBeInstanceOf(
        UntrustedSenderError,
      );
      void channel;
    }
  });

  it("lets a trusted sender through every listener", async () => {
    electron.listeners.clear();
    registerIpcHandlers(handlers, policy);

    for (const [channel, listener] of electron.listeners) {
      const args = exampleIpcRequest(channel);
      try {
        await listener(trusted, ...args);
      } catch (error) {
        // A Proxy handler returns undefined for every channel, so response
        // validation may reject it. The sender check is what this test covers.
        expect(error, channel).not.toBeInstanceOf(UntrustedSenderError);
      }
    }
  });
});
