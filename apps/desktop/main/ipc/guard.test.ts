import { describe, expect, it, vi } from "vitest";
import { guard } from "./guard";
import { UntrustedSenderError } from "./sender";

const policy = { allowedOrigins: ["http://127.0.0.1:5173"] };

const trusted = {
  senderFrame: { url: "http://127.0.0.1:5173/", parent: null },
};
const untrusted = {
  senderFrame: { url: "http://evil.example/", parent: null },
};

const benchmark = {
  reachable: true,
  model: "m",
  totalMs: 1,
  bytes: 1,
  message: "ok",
};

describe("guard", () => {
  it("runs the handler for the app's renderer after validating the request", async () => {
    const handler = vi.fn(() => benchmark);
    await expect(
      guard(policy, "voice:benchmark", handler)(trusted, "m"),
    ).resolves.toEqual(benchmark);
    expect(handler).toHaveBeenCalledWith(trusted, "m");
  });

  it("refuses another origin before the handler runs", async () => {
    const handler = vi.fn(() => benchmark);
    await expect(
      guard(policy, "voice:benchmark", handler)(untrusted, "m"),
    ).rejects.toBeInstanceOf(UntrustedSenderError);
    expect(handler).not.toHaveBeenCalled();
  });

  it("names the channel in the refusal", async () => {
    await expect(
      guard(policy, "storage:purge", () => true)(untrusted),
    ).rejects.toThrow(/storage:purge/);
  });

  it("passes asynchronous results through", async () => {
    const guarded = guard(policy, "sessions:list", async () => ({
      sessions: [],
      total: 0,
      nextOffset: null,
    }));
    await expect(guarded(trusted)).resolves.toEqual({
      sessions: [],
      total: 0,
      nextOffset: null,
    });
  });

  it("rejects a malformed request before the handler runs", async () => {
    const handler = vi.fn(() => benchmark);
    await expect(
      guard(policy, "voice:benchmark", handler)(trusted),
    ).rejects.toThrow(/Invalid voice:benchmark request/);
    await expect(
      guard(policy, "voice:benchmark", handler)(trusted, 42),
    ).rejects.toThrow(/Invalid voice:benchmark request/);
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a malformed response before it crosses the boundary", async () => {
    await expect(
      guard(policy, "voice:list-models", () => "not-an-array")(trusted),
    ).rejects.toThrow(/Invalid voice:list-models response/);
  });

  it("rejects an unknown channel", async () => {
    await expect(
      guard(policy, "voice:unknown", () => "x")(trusted),
    ).rejects.toThrow(/unknown IPC channel/);
  });
});
