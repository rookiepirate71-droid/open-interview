/* ============================================================================
   The full local performance meter.
   ----------------------------------------------------------------------------
   Three components have to work for a spoken turn: speech recognition, the
   language model, and speech output. A single LLM benchmark cannot tell a user
   whether the interview will feel usable, so this measures each stage and a
   synthetic end-to-end turn.

   Everything is local and measured. A stage that cannot run is reported as
   unavailable with the reason, never filled in with a guess.
   ========================================================================== */

import type { QuestionDirective } from "../../engine/src/interviewFlow";
import { benchmarkOllama } from "./benchmark";
import { createLocalProviders, localDefaults } from "./localProviders";

export type StageProbe = {
  reachable: boolean;
  /** Total time for the stage, in milliseconds. */
  latencyMs: number;
  /** Time to first byte or first token, when it is separately observable. */
  firstByteMs?: number;
  detail: string;
};

export type TurnVerdict = "fast" | "usable" | "slow" | "unavailable";

export type TurnProbe = {
  reachable: boolean;
  totalMs: number;
  sttMs?: number;
  llmMs?: number;
  ttsMs?: number;
  transcript?: string;
  reply?: string;
  verdict: TurnVerdict;
  detail: string;
};

export type FullBenchmark = {
  startedAt: number;
  model: string;
  stt: StageProbe;
  llm: StageProbe;
  tts: StageProbe;
  turn: TurnProbe;
};

export const turnVerdictThresholds = {
  /** Under this, the turn feels conversational. */
  fastMs: 4_000,
  /** Under this, it is usable but noticeable. */
  usableMs: 8_000,
} as const;

export function turnVerdict(totalMs: number): TurnVerdict {
  if (totalMs < turnVerdictThresholds.fastMs) return "fast";
  if (totalMs < turnVerdictThresholds.usableMs) return "usable";
  return "slow";
}

/** Reads the channel count and sample rate from a canonical WAV header. */
export function readWavFormat(audio: Uint8Array): {
  sampleRateHz: number;
  channels: number;
} {
  if (
    audio.byteLength < 28 ||
    String.fromCharCode(...audio.slice(0, 4)) !== "RIFF" ||
    String.fromCharCode(...audio.slice(8, 12)) !== "WAVE"
  ) {
    // Piper and whisper.cpp both use canonical WAV. A non-WAV body is still
    // sent with a conservative format rather than rejected before the probe.
    return { sampleRateHz: 22_050, channels: 1 };
  }
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  return {
    channels: view.getUint16(22, true) || 1,
    sampleRateHz: view.getUint32(24, true) || 22_050,
  };
}

const probeSentence = "Tell me about a time you debugged a production issue.";

/**
 * Runs every probe. A failure is recorded and the next probe still runs, so a
 * stopped Piper does not hide a working Ollama.
 */
export async function benchmarkAll({
  model,
  whisperUrl = localDefaults.whisperUrl,
  ollamaUrl = localDefaults.ollamaUrl,
  piperUrl = localDefaults.piperUrl,
  fetcher = fetch,
  timeoutMs = 30_000,
}: {
  model: string;
  whisperUrl?: string;
  ollamaUrl?: string;
  piperUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<FullBenchmark> {
  const startedAt = Date.now();
  const local = createLocalProviders({
    model,
    whisperUrl,
    ollamaUrl,
    piperUrl,
    fetcher,
  });
  const signal = () => AbortSignal.timeout(timeoutMs);

  let ttsAudio: Uint8Array | undefined;
  let tts: StageProbe;
  try {
    const started = performance.now();
    ttsAudio = await local.textToSpeech.synthesize(probeSentence, {
      signal: signal(),
    });
    const latencyMs = performance.now() - started;
    tts = {
      reachable: true,
      latencyMs,
      firstByteMs: latencyMs,
      detail: `${Math.round(latencyMs)} ms for ${ttsAudio.byteLength} bytes of audio`,
    };
  } catch (error) {
    tts = {
      reachable: false,
      latencyMs: 0,
      detail: error instanceof Error ? error.message : "Piper did not answer",
    };
  }

  let transcript: string | undefined;
  let stt: StageProbe;
  try {
    if (!ttsAudio) {
      throw new Error("speech output is unavailable, so there is no audio to transcribe");
    }
    const format = readWavFormat(ttsAudio);
    const started = performance.now();
    const result = await local.speechToText.transcribe(
      {
        data: ttsAudio,
        contentType: "audio/wav",
        sampleRateHz: format.sampleRateHz,
        channels: format.channels,
      },
      { signal: signal() },
    );
    transcript = result.text;
    const latencyMs = performance.now() - started;
    stt = {
      reachable: true,
      latencyMs,
      detail: `${Math.round(latencyMs)} ms · "${result.text.slice(0, 80)}"`,
    };
  } catch (error) {
    stt = {
      reachable: false,
      latencyMs: 0,
      detail:
        error instanceof Error ? error.message : "Whisper did not answer",
    };
  }

  const llmResult = await benchmarkOllama({
    model,
    baseUrl: ollamaUrl,
    fetcher,
    timeoutMs,
  });
  const llm: StageProbe = {
    reachable: llmResult.reachable,
    latencyMs: llmResult.totalMs,
    ...(llmResult.firstTokenMs !== undefined
      ? { firstByteMs: llmResult.firstTokenMs }
      : {}),
    detail: llmResult.message,
  };

  let turn: TurnProbe;
  try {
    if (!transcript) {
      throw new Error("speech recognition is unavailable, so a turn cannot run");
    }
    const directive: QuestionDirective = {
      type: "ask",
      competencyId: "performance-meter",
      questionSeed: "Tell me about a project you are proud of.",
    };
    const turnStarted = performance.now();
    const sttStarted = turnStarted;
    const transcription = await local.speechToText.transcribe(
      {
        data: ttsAudio as Uint8Array,
        contentType: "audio/wav",
        sampleRateHz: readWavFormat(ttsAudio as Uint8Array).sampleRateHz,
        channels: readWavFormat(ttsAudio as Uint8Array).channels,
      },
      { signal: signal() },
    );
    const sttMs = performance.now() - sttStarted;

    const llmStarted = performance.now();
    const reply = await local.interviewer.respond(
      [
        { role: "interviewer", content: "Tell me about a project." },
        { role: "candidate", content: transcription.text },
      ],
      { directive, signal: signal() },
    );
    const llmMs = performance.now() - llmStarted;

    const ttsStarted = performance.now();
    await local.textToSpeech.synthesize(reply, { signal: signal() });
    const ttsMs = performance.now() - ttsStarted;
    const totalMs = performance.now() - turnStarted;

    turn = {
      reachable: true,
      totalMs,
      sttMs,
      llmMs,
      ttsMs,
      transcript: transcription.text,
      reply,
      verdict: turnVerdict(totalMs),
      detail: `${Math.round(totalMs)} ms total · STT ${Math.round(
        sttMs,
      )} · LLM ${Math.round(llmMs)} · TTS ${Math.round(ttsMs)}`,
    };
  } catch (error) {
    turn = {
      reachable: false,
      totalMs: 0,
      verdict: "unavailable",
      detail: error instanceof Error ? error.message : "the turn did not run",
    };
  }

  return { startedAt, model, stt, llm, tts, turn };
}
