import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOllamaChat } from "./ollamaChat";

const encoder = new TextEncoder();
const baseUrl = new URL("http://127.0.0.1:11434/");
const messages = [{ role: "user" as const, content: "return json" }];

function line(content: string, done = false): Uint8Array {
  return encoder.encode(`${JSON.stringify({ message: { content }, done })}\n`);
}

function chunkedResponse(parts: Uint8Array[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    }),
  );
}

function extractionOptions(overrides: Record<string, number> = {}) {
  return {
    temperature: 0,
    maxTokens: 20,
    seed: 7,
    stream: true as const,
    streamTimeouts: {
      firstOutputMs: 100,
      idleMs: 100,
      callMs: 500,
      maxLineBytes: 65_536,
      maxResponseBytes: 524_288,
      ...overrides,
    },
  };
}

afterEach(() => vi.useRealTimers());

describe("streamed Ollama chat", () => {
  it("assembles NDJSON split across byte chunks and reports chunk activity", async () => {
    const payload = encoder.encode(
      `${JSON.stringify({ message: { content: '{"ok":' }, done: false })}\n` +
        `${JSON.stringify({ message: { content: "true}" }, done: false })}\n` +
        `${JSON.stringify({ message: { content: "" }, done: true })}\n`,
    );
    const activity: number[] = [];
    let body: Record<string, unknown> | undefined;

    const result = await requestOllamaChat(
      "local-model",
      baseUrl,
      async (_input, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return chunkedResponse([
          payload.slice(0, 7),
          payload.slice(7, 31),
          payload.slice(31),
        ]);
      },
      messages,
      { ...extractionOptions(), onProgress: () => activity.push(activity.length) },
    );

    expect(result).toBe('{"ok":true}');
    expect(body?.stream).toBe(true);
    expect((body?.options as { seed?: number }).seed).toBe(7);
    expect(activity.length).toBeGreaterThan(0);
  });

  it("rejects an NDJSON record over the configured line bound", async () => {
    await expect(
      requestOllamaChat(
        "local-model",
        baseUrl,
        async () => chunkedResponse([line("x".repeat(40))]),
        messages,
        extractionOptions({ maxLineBytes: 24 }),
      ),
    ).rejects.toThrow(/line.*limit/i);
  });

  it("rejects accumulated assistant content over the configured response bound", async () => {
    await expect(
      requestOllamaChat(
        "local-model",
        baseUrl,
        async () => chunkedResponse([line("x".repeat(40))]),
        messages,
        extractionOptions({ maxLineBytes: 256, maxResponseBytes: 12 }),
      ),
    ).rejects.toThrow(/response.*limit/i);
  });

  it("times out when Ollama never produces its first stream chunk", async () => {
    vi.useFakeTimers();
    const pending = requestOllamaChat(
      "local-model",
      baseUrl,
      async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as { stream: boolean };
        return request.stream
          ? new Response(new ReadableStream<Uint8Array>({ start() {} }))
          : Response.json({ message: { content: "legacy response" } });
      },
      messages,
      extractionOptions({ firstOutputMs: 10, idleMs: 20, callMs: 50 }),
    );

    const rejected = expect(pending).rejects.toThrow(/first.*output/i);
    await vi.advanceTimersByTimeAsync(11);
    await rejected;
  });

  it("resets the idle deadline as output arrives but still enforces the call cap", async () => {
    vi.useFakeTimers();
    let interval: ReturnType<typeof setInterval> | undefined;
    const chunk = line("x");
    const pending = requestOllamaChat(
      "local-model",
      baseUrl,
      async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as { stream: boolean };
        if (!request.stream) {
          return Response.json({ message: { content: "legacy response" } });
        }
        const signal = init?.signal;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              interval = setInterval(() => stream.enqueue(chunk), 5);
              signal?.addEventListener("abort", () => {
                if (interval) clearInterval(interval);
                stream.close();
              }, { once: true });
            },
            cancel() {
              if (interval) clearInterval(interval);
            },
          }),
        );
      },
      messages,
      extractionOptions({ firstOutputMs: 10, idleMs: 12, callMs: 30 }),
    );

    const rejected = expect(pending).rejects.toMatchObject({
      message: expect.stringMatching(/call limit/i),
    });
    await vi.advanceTimersByTimeAsync(31);
    await rejected;
    if (interval) clearInterval(interval);
  });
});
