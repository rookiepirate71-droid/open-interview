import { describe, expect, it } from "vitest";
import {
  benchmarkAll,
  readWavFormat,
  turnVerdict,
} from "./benchmarkAll";

function wav(sampleRate = 22_050, channels = 1): Uint8Array {
  const bytes = new Uint8Array(44 + 64);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + 64, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, 64, true);
  return bytes;
}

function fakeFetch({
  piper = true,
  whisper = true,
}: { piper?: boolean; whisper?: boolean } = {}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/synthesize")) {
      if (!piper) return new Response("down", { status: 503 });
      return new Response(wav().buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "audio/wav" },
      });
    }
    if (url.endsWith("/inference")) {
      if (!whisper) return new Response("down", { status: 503 });
      return new Response(JSON.stringify({ text: "I debugged a production issue." }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/api/generate")) {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"response":"OK"}'));
            controller.close();
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/api/chat")) {
      void init;
      return new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              evidence: "debugged",
              reply: "What did you learn from that debugging session?",
            }),
          },
          done_reason: "stop",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

describe("readWavFormat", () => {
  it("reads channels and sample rate from a canonical WAV header", () => {
    expect(readWavFormat(wav(16_000, 2))).toEqual({
      sampleRateHz: 16_000,
      channels: 2,
    });
  });

  it("falls back conservatively for a non-WAV body", () => {
    expect(readWavFormat(new Uint8Array([1, 2, 3]))).toEqual({
      sampleRateHz: 22_050,
      channels: 1,
    });
  });
});

describe("turnVerdict", () => {
  it("maps total latency to a fast, usable, or slow verdict", () => {
    expect(turnVerdict(1_000)).toBe("fast");
    expect(turnVerdict(5_000)).toBe("usable");
    expect(turnVerdict(9_000)).toBe("slow");
  });
});

describe("benchmarkAll", () => {
  it("measures STT, LLM, TTS, and a synthetic turn", async () => {
    const result = await benchmarkAll({
      model: "local-test-model",
      fetcher: fakeFetch(),
    });

    expect(result.stt.reachable).toBe(true);
    expect(result.llm.reachable).toBe(true);
    expect(result.tts.reachable).toBe(true);
    expect(result.turn).toMatchObject({
      reachable: true,
      transcript: "I debugged a production issue.",
      reply: "What did you learn from that debugging session?",
    });
    expect(result.turn.verdict).toMatch(/fast|usable|slow/);
    expect(result.turn.sttMs).toBeTypeOf("number");
    expect(result.turn.llmMs).toBeTypeOf("number");
    expect(result.turn.ttsMs).toBeTypeOf("number");
  });

  it("reports a stopped speech service without hiding the working LLM", async () => {
    const result = await benchmarkAll({
      model: "local-test-model",
      fetcher: fakeFetch({ piper: false }),
    });

    expect(result.tts.reachable).toBe(false);
    expect(result.stt.reachable).toBe(false);
    expect(result.turn.reachable).toBe(false);
    expect(result.turn.verdict).toBe("unavailable");
    expect(result.llm.reachable).toBe(true);
  });
});
