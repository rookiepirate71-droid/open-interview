import { describe, expect, it } from "vitest";
import {
  LocalProviderError,
  localBaseUrl,
  request,
  requireRecord,
  requireSuccess,
} from "./localTransport";

describe("localBaseUrl", () => {
  it("accepts loopback HTTP and normalizes trailing slashes", () => {
    expect(localBaseUrl("http://127.0.0.1:11434", "Ollama").toString()).toBe(
      "http://127.0.0.1:11434/",
    );
    expect(localBaseUrl("http://localhost:5000///", "Piper").toString()).toBe(
      "http://localhost:5000/",
    );
    expect(localBaseUrl("http://[::1]:8178", "Whisper").toString()).toBe(
      "http://[::1]:8178/",
    );
  });

  it.each([
    ["https://127.0.0.1:11434", "loopback"],
    ["http://example.com", "loopback"],
    ["http://user:pass@127.0.0.1:11434", "loopback"],
    ["http://127.0.0.1:11434/?x=1", "loopback"],
    ["http://127.0.0.1:11434/#x", "loopback"],
  ])("rejects %s", (value, message) => {
    expect(() => localBaseUrl(value, "Ollama")).toThrow(LocalProviderError);
    expect(() => localBaseUrl(value, "Ollama")).toThrow(message);
  });

  it("rejects a URL that cannot be parsed", () => {
    expect(() => localBaseUrl("not a url", "Ollama")).toThrow(/invalid/);
  });
});

describe("requireRecord", () => {
  it("accepts a plain object", () => {
    expect(requireRecord({ ok: true }, "Ollama")).toEqual({ ok: true });
  });

  it.each([null, [], "text", 42])("rejects %s", (value) => {
    expect(() => requireRecord(value, "Ollama")).toThrow(
      "Ollama returned an invalid response",
    );
  });
});

describe("requireSuccess", () => {
  it("passes a successful response", async () => {
    await expect(
      requireSuccess(new Response("ok"), "Ollama"),
    ).resolves.toBeUndefined();
  });

  it("names the provider and status on failure", async () => {
    await expect(
      requireSuccess(new Response("bad", { status: 503 }), "Whisper"),
    ).rejects.toThrow("Whisper service returned HTTP 503");
  });
});

describe("request abort reasons", () => {
  it("preserves a caller cancellation instead of relabeling it as a timeout", async () => {
    const controller = new AbortController();
    const reason = new DOMException("Rubric build cancelled", "AbortError");
    controller.abort(reason);

    await expect(
      request(
        "Ollama",
        async (_input, init) => {
          throw init?.signal?.reason;
        },
        "http://127.0.0.1:11434/api/chat",
        { signal: controller.signal },
      ),
    ).rejects.toBe(reason);
  });

  it("preserves an explicit stream timeout message", async () => {
    const controller = new AbortController();
    const reason = new LocalProviderError("Ollama stopped producing output");
    controller.abort(reason);

    await expect(
      request(
        "Ollama",
        async (_input, init) => {
          throw init?.signal?.reason;
        },
        "http://127.0.0.1:11434/api/chat",
        { signal: controller.signal },
      ),
    ).rejects.toBe(reason);
  });
});
