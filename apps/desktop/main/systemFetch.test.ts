import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createSystemProxyFetch } from "./systemFetch";

class FakeResponse extends EventEmitter {
  statusCode = 200;
  headers: Record<string, string[]> = {
    "content-type": ["text/plain"],
    "x-test": ["one", "two"],
  };
}

class FakeRequest extends EventEmitter {
  headers = new Map<string, string>();
  body = "";
  ended = false;
  aborted = false;
  auth: { username?: string; password?: string } | undefined;

  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }

  write(chunk: string | Buffer): void {
    this.body += chunk.toString();
  }

  end(): void {
    this.ended = true;
    this.emit(
      "login",
      { isProxy: true },
      (username?: string, password?: string) => {
        this.auth = { username, password };
      },
    );
    const response = new FakeResponse();
    this.emit("response", response);
    response.emit("data", Buffer.from("hello"));
    response.emit("end");
  }

  abort(): void {
    this.aborted = true;
  }
}

describe("createSystemProxyFetch", () => {
  it("answers a proxy login challenge and returns a standard Response", async () => {
    const request = new FakeRequest();
    const fetchFn = createSystemProxyFetch({
      credentials: { username: "proxy-user", password: "proxy-pass" },
      request: () => request,
      defaultSession: {} as Electron.Session,
    });

    const response = await fetchFn("https://example.test/v1/models", {
      headers: { accept: "application/json" },
    });

    expect(request.auth).toEqual({
      username: "proxy-user",
      password: "proxy-pass",
    });
    expect(request.headers.get("accept")).toBe("application/json");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("hello");
    expect(response.headers.get("x-test")).toBe("one, two");
  });

  it("cancels the challenge when no proxy credentials are configured", async () => {
    const request = new FakeRequest();
    const fetchFn = createSystemProxyFetch({
      request: () => request,
      defaultSession: {} as Electron.Session,
    });

    await fetchFn("https://example.test/v1/models");

    expect(request.auth).toEqual({ username: undefined, password: undefined });
  });

  it("writes a text body and serializes multipart FormData", async () => {
    const request = new FakeRequest();
    const fetchFn = createSystemProxyFetch({
      request: () => request,
      defaultSession: {} as Electron.Session,
    });

    await fetchFn("https://example.test/v1/chat", {
      method: "POST",
      body: '{"model":"x"}',
    });
    expect(request.body).toBe('{"model":"x"}');
    expect(request.ended).toBe(true);

    const next = new FakeRequest();
    const multipart = createSystemProxyFetch({
      request: () => next,
      defaultSession: {} as Electron.Session,
    });
    const form = new FormData();
    form.set("model", "prisma-v2.5");
    form.set(
      "audio_file",
      new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" }),
      "audio.wav",
    );

    await multipart("https://example.test/stt/v3", {
      method: "POST",
      body: form,
    });

    expect(next.headers.get("content-type")).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    expect(next.body).toContain('name="model"');
    expect(next.body).toContain("prisma-v2.5");
    expect(next.body).toContain('filename="audio.wav"');
  });

  it("aborts the Chromium request when the signal fires", async () => {
    const request = new FakeRequest();
    request.end = function end() {
      this.ended = true;
    };
    const fetchFn = createSystemProxyFetch({
      request: () => request,
      defaultSession: {} as Electron.Session,
    });
    const controller = new AbortController();
    const pending = fetchFn("https://example.test/slow", {
      signal: controller.signal,
    });

    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
    expect(request.aborted).toBe(true);
  });
});
