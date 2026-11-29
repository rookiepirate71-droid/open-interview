import { describe, expect, it } from "vitest";
import { ProviderError } from "../../shared/src/providerChain";
import {
  createGnaniClient,
  gnaniBaseUrl,
  gnaniDefaultVoice,
  gnaniMaxClipSeconds,
  gnaniProfile,
  gnaniSttModel,
  gnaniSttModelV3,
  gnaniTtsModel,
} from "./gnani";

function pcmWav(seconds: number, sampleRate = 16_000): Uint8Array {
  const pcm = new Uint8Array(Math.round(seconds * sampleRate) * 2);
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, 36 + pcm.length, true);
  out.set(new TextEncoder().encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  out.set(new TextEncoder().encode("data"), 36);
  view.setUint32(40, pcm.length, true);
  return out;
}

const audio = { data: new Uint8Array([0x52, 0x49, 0x46, 0x46]), contentType: "audio/wav" };

function recording(handler: () => Response | Promise<Response>) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    requests.push({ url, init });
    return handler();
  }) as typeof fetch;
  return { requests, fetcher };
}

describe("createGnaniClient", () => {
  it("transcribes through stt/v3 with the Gnani key and multipart audio", async () => {
    const { requests, fetcher } = recording(() =>
      Response.json({ success: true, request_id: "req_1", transcript: "नमस्ते" }),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await expect(client.transcribe(audio, { language: "hi-IN" })).resolves.toEqual({
      text: "नमस्ते",
      requestId: "req_1",
    });

    expect(requests[0]?.url).toBe(`${gnaniBaseUrl}/stt/v3`);
    expect(requests[0]?.init?.method).toBe("POST");
    const headers = new Headers(requests[0]?.init?.headers);
    expect(headers.get("x-api-key-id")).toBe("test-key");
    expect(headers.get("content-type")).toBeNull();

    const body = requests[0]?.init?.body;
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get("language_code")).toBe("hi-IN");
    expect(form.get("model")).toBe(gnaniSttModel);
    const file = form.get("audio_file") as unknown as { name: string; type: string };
    expect(file.name).toBe("audio.wav");
    expect(file.type).toBe("audio/wav");
  });

  it("sends an explicit Prisma v3 request when selected", async () => {
    const { requests, fetcher } = recording(() =>
      Response.json({ transcript: "नमस्ते" }),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await client.transcribe(audio, {
      language: "hi-IN",
      model: gnaniSttModelV3,
    });

    const form = requests[0]?.init?.body as FormData;
    expect(form.get("model")).toBe("prisma-v3.0");
  });

  it("reports a rejected key", async () => {
    const { fetcher } = recording(() => new Response("{}", { status: 401 }));
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await expect(client.transcribe(audio, { language: "hi-IN" })).rejects.toThrow(
      "Gnani service returned HTTP 401",
    );
  });

  it("synthesizes with the documented defaults and returns binary audio", async () => {
    const { requests, fetcher } = recording(
      () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "audio/wav; charset=binary" },
        }),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    const result = await client.synthesize("नमस्ते");

    expect(result.audio).toEqual(new Uint8Array([1, 2, 3]));
    expect(result.contentType).toBe("audio/wav");
    expect(requests[0]?.url).toBe(`${gnaniBaseUrl}/api/v1/tts/inference`);
    const headers = new Headers(requests[0]?.init?.headers);
    expect(headers.get("x-api-key-id")).toBe("test-key");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      text: "नमस्ते",
      voice: gnaniDefaultVoice,
      model: gnaniTtsModel,
      language: "auto",
      speed: 1,
    });
  });

  it("maps a named speed to its numeric preset", async () => {
    const { requests, fetcher } = recording(() => new Response(new Uint8Array([0])));
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await client.synthesize("नमस्ते", { speed: "fast" });

    expect(JSON.parse(String(requests[0]?.init?.body)).speed).toBe(1.15);
  });

  it("rejects an out-of-range speed before calling the service", async () => {
    const { requests, fetcher } = recording(() => new Response(new Uint8Array([0])));
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await expect(client.synthesize("नमस्ते", { speed: 2 })).rejects.toThrow(
      "Gnani speed must be between 0.85 and 1.15",
    );
    expect(requests).toHaveLength(0);
  });

  it("requires an API key", () => {
    expect(() => createGnaniClient({ apiKey: "  " })).toThrow("A Gnani API key is required");
  });

  it("only accepts HTTPS or loopback base URLs", () => {
    expect(() => createGnaniClient({ apiKey: "key", baseUrl: "ftp://example.com" })).toThrow(/HTTPS/);
    expect(() =>
      createGnaniClient({ apiKey: "key", baseUrl: "http://127.0.0.1:8080" }),
    ).not.toThrow();
  });

  it("reports a timeout", async () => {
    const fetcher = (async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    }) as typeof fetch;
    const client = createGnaniClient({ apiKey: "test-key", fetcher, timeoutMs: 5 });

    await expect(client.synthesize("नमस्ते")).rejects.toThrow("Gnani did not answer in time");
  });

  it("classifies a rate limit and keeps the server's wait", async () => {
    const { fetcher } = recording(
      () =>
        new Response("{}", {
          status: 429,
          headers: { "retry-after": "7" },
        }),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    const error = await client.transcribe(audio, { language: "en-IN" }).catch((caught) => caught);

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe("rate-limited");
    expect(error.retryAfterSeconds).toBe(7);
  });

  it("classifies a clip over the duration limit as a rejected request, not a sick provider", async () => {
    const { fetcher } = recording(
      () =>
        Response.json(
          {
            success: false,
            error: {
              type: "MAX_AUDIO_DURATION_EXCEEDED",
              message: "Audio duration exceeds maximum allowed duration of 30 seconds",
            },
          },
          { status: 400 },
        ),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    const error = await client.transcribe(audio, { language: "en-IN" }).catch((caught) => caught);

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe("rejected");
    expect(error.message).toContain("MAX_AUDIO_DURATION_EXCEEDED");
  });

  it("splits a long answer into clips at the provider's limit and joins the transcripts", async () => {
    const requests: Uint8Array[] = [];
    let call = 0;
    const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
      const form = init?.body as FormData;
      const file = form.get("audio_file") as unknown as Blob;
      requests.push(new Uint8Array(await file.arrayBuffer()));
      call += 1;
      return Response.json({ transcript: `part ${call}` });
    }) as typeof fetch;
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    const result = await client.transcribe(
      { data: pcmWav(70), contentType: "audio/wav" },
      { language: "en-IN" },
    );

    expect(result.text).toBe("part 1 part 2 part 3");
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      const seconds = (request.length - 44) / (16_000 * 2);
      expect(seconds).toBeLessThanOrEqual(gnaniMaxClipSeconds);
    }
  });

  it("retries a 429 with no Retry-After once before giving up", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("{}", { status: 429 });
      }
      return Response.json({ transcript: "recovered" });
    }) as typeof fetch;
    const client = createGnaniClient({ apiKey: "test-key", fetcher, retryDelayMs: 1 });

    await expect(client.transcribe(audio, { language: "en-IN" })).resolves.toEqual({
      text: "recovered",
    });
    expect(calls).toBe(2);
  });

  it("sends one request at a time because the key allows one active request", async () => {
    let active = 0;
    let peak = 0;
    const fetcher = (async (input: string | URL | Request) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      const url = input instanceof URL ? input.href : String(input);
      return url.endsWith("stt/v3")
        ? Response.json({ transcript: "answer" })
        : new Response(new Uint8Array([1]), { headers: { "content-type": "audio/wav" } });
    }) as typeof fetch;
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await Promise.all([
      client.transcribe(audio, { language: "en-IN" }),
      client.synthesize("hello"),
    ]);

    expect(peak).toBe(1);
  });

  it("exposes a speech provider profile", () => {
    expect(gnaniProfile()).toEqual({
      id: "gnani",
      family: "speech",
      label: "Gnani (Prisma + Timbre)",
      baseUrl: "https://api.vachana.ai",
      capabilities: { stt: true, tts: true, structuredOutput: "none", streaming: false },
      models: { stt: gnaniSttModel, tts: gnaniTtsModel },
      dataLeavesDevice: true,
    });
  });

  it("reports an unreachable service", async () => {
    const fetcher = (async () => {
      throw new Error("boom");
    }) as typeof fetch;
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await expect(client.synthesize("नमस्ते")).rejects.toThrow("Gnani is not reachable");
  });

  it("rejects a JSON body where audio was expected", async () => {
    const { fetcher } = recording(() => Response.json({ error: "nope" }));
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    await expect(client.synthesize("नमस्ते")).rejects.toThrow("Gnani returned an unreadable response");
  });

  it("sends only the requested audio configuration", async () => {
    const { requests, fetcher } = recording(
      () => new Response(new Uint8Array([0]), { headers: { "content-type": "audio/mpeg" } }),
    );
    const client = createGnaniClient({ apiKey: "test-key", fetcher });

    const result = await client.synthesize("नमस्ते", {
      audio: { container: "mp3", sampleRate: 24000 },
    });

    expect(JSON.parse(String(requests[0]?.init?.body)).audio_config).toEqual({
      container: "mp3",
      sample_rate: 24000,
    });
    expect(result.contentType).toBe("audio/mpeg");
  });
});
