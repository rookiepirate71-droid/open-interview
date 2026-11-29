import { describe, expect, it, vi } from "vitest";
import { createGnaniSpeech } from "./gnaniProviders";

const audio = {
  data: new Uint8Array([1, 2, 3, 4]),
  contentType: "audio/wav",
  sampleRateHz: 16_000,
  channels: 1,
};

describe("createGnaniSpeech", () => {
  it("maps transcription and synthesis onto the interview role interfaces", async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("stt/v3")) {
          expect(new Headers(init?.headers).get("x-api-key-id")).toBe("key");
          const form = init?.body as FormData;
          expect(form.get("model")).toBe("prisma-v2.5");
          expect(form.get("language_code")).toBe("en-IN");
          return Response.json({ transcript: "hello from gnani" });
        }
        if (url.endsWith("api/v1/tts/inference")) {
          expect(
            new Headers(init?.headers).get("x-api-key-id"),
          ).toBe("key");
          expect(JSON.parse(String(init?.body))).toMatchObject({
            voice: "Nalini",
            model: "timbre-v2.5",
            language: "en-IN",
          });
          return new Response(new Uint8Array([9, 8, 7]), {
            status: 200,
            headers: { "content-type": "audio/wav" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    );
    const speech = createGnaniSpeech({
      apiKey: "key",
      baseUrl: "https://api.example.test/",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      speech.speechToText.transcribe(audio, {}),
    ).resolves.toEqual({ text: "hello from gnani" });
    await expect(
      speech.textToSpeech.synthesize("hello", {}),
    ).resolves.toEqual(new Uint8Array([9, 8, 7]));
  });

  it("uses the selected Prisma/Timbre models and voice", async () => {
    const forms: FormData[] = [];
    const ttsBodies: Array<Record<string, unknown>> = [];
    const speech = createGnaniSpeech({
      apiKey: "key",
      baseUrl: "https://api.example.test/",
      language: "hi-IN",
      sttModel: "prisma-v3.0",
      ttsModel: "timbre-v3.0",
      voice: "Shivani",
      timeoutMs: 5_000,
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith("stt/v3")) {
          forms.push(init?.body as FormData);
          return Response.json({ transcript: "नमस्ते" });
        }
        ttsBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(new Uint8Array([1]), {
          headers: { "content-type": "audio/wav" },
        });
      },
    });

    await speech.speechToText.transcribe(audio, {});
    await speech.textToSpeech.synthesize("नमस्ते", {});

    expect(forms[0]?.get("model")).toBe("prisma-v3.0");
    expect(forms[0]?.get("language_code")).toBe("hi-IN");
    expect(ttsBodies[0]).toMatchObject({
      model: "timbre-v3.0",
      voice: "Shivani",
      language: "hi-IN",
    });
  });

  it("passes a rejected key through as an error", async () => {
    const speech = createGnaniSpeech({
      apiKey: "bad",
      baseUrl: "https://api.example.test/",
      fetcher: async () => new Response("unauthorized", { status: 401 }),
      timeoutMs: 5_000,
    });

    await expect(speech.speechToText.transcribe(audio, {})).rejects.toThrow(
      /HTTP 401/,
    );
  });
});
