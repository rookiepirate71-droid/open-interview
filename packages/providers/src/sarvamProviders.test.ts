import { describe, expect, it, vi } from "vitest";
import { createSarvamSpeech } from "./sarvamProviders";

const audio = {
  data: new Uint8Array([1, 2, 3, 4]),
  contentType: "audio/wav",
  sampleRateHz: 16_000,
  channels: 1,
};

describe("createSarvamSpeech", () => {
  it("maps Sarvam transcription and synthesis onto the interview roles", async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.endsWith("speech-to-text")) {
          expect(headers.get("api-subscription-key")).toBe("key");
          return Response.json({ transcript: "hello from sarvam" });
        }
        if (url.endsWith("text-to-speech")) {
          expect(headers.get("api-subscription-key")).toBe("key");
          const payload = JSON.parse(String(init?.body)) as {
            model: string;
            language_code: string;
            output_audio_codec: string;
          };
          expect(payload.model).toBe("bulbul:v3");
          expect(payload.language_code).toBe("en-IN");
          expect(payload.output_audio_codec).toBe("wav");
          return Response.json({
            audios: [Buffer.from([9, 8, 7]).toString("base64")],
          });
        }
        return new Response("not found", { status: 404 });
      },
    );
    const speech = createSarvamSpeech({
      apiKey: "key",
      baseUrl: "https://api.example.test/",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      speech.speechToText.transcribe(audio, {}),
    ).resolves.toEqual({ text: "hello from sarvam" });
    await expect(
      speech.textToSpeech.synthesize("hello", {}),
    ).resolves.toEqual(new Uint8Array([9, 8, 7]));
  });

  it("maps a rejected key to an unauthorized provider error", async () => {
    const speech = createSarvamSpeech({
      apiKey: "bad",
      baseUrl: "https://api.example.test/",
      fetcher: async () => new Response("unauthorized", { status: 401 }),
      timeoutMs: 5_000,
    });

    await expect(speech.speechToText.transcribe(audio, {})).rejects.toMatchObject(
      { kind: "unauthorized" },
    );
  });
});
