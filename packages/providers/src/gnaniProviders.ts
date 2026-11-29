import type { VoiceTurnDependencies } from "../../engine/src/runVoiceTurn";
import {
  createGnaniClient,
  gnaniBaseUrl,
  gnaniDefaultVoice,
  gnaniSttModel,
  gnaniTtsModel,
  type GnaniLanguage,
} from "./gnani";

/**
 * Gnani's speech client adapted to the interview's role interfaces. The client
 * already owns the HTTP, key, timeout and audio-format details; this keeps the
 * router from knowing any of them.
 *
 * Gnani is a cloud provider: the profile that creates this adapter is marked
 * `dataLeavesDevice`, and the router skips it when the workspace is local-only.
 */
export type GnaniSpeechOptions = {
  apiKey: string;
  baseUrl?: string;
  /** Gnani's interview-grade Indian English default. */
  language?: GnaniLanguage;
  /** Prisma model value; defaults to the stable prisma-v2.5. */
  sttModel?: string;
  /** Timbre model value; defaults to the recommended timbre-v2.5. */
  ttsModel?: string;
  /** Timbre voice; defaults to Nalini (v2.5 catalog). */
  voice?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

export function createGnaniSpeech({
  apiKey,
  baseUrl = gnaniBaseUrl,
  language = "en-IN",
  sttModel = gnaniSttModel,
  ttsModel = gnaniTtsModel,
  voice = gnaniDefaultVoice,
  fetcher,
  timeoutMs,
}: GnaniSpeechOptions): Pick<
  VoiceTurnDependencies,
  "speechToText" | "textToSpeech"
> {
  const client = createGnaniClient({
    apiKey,
    baseUrl,
    ...(fetcher ? { fetcher } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
  });

  return {
    speechToText: {
      async transcribe(audio, { signal }) {
        const result = await client.transcribe(
          { data: audio.data, contentType: audio.contentType },
          { language, model: sttModel, signal, format: "transcribe" },
        );
        return { text: result.text };
      },
    },
    textToSpeech: {
      async synthesize(text, { signal }) {
        const result = await client.synthesize(text, {
          signal,
          language,
          voice,
          model: ttsModel,
          audio: { container: "wav" },
        });
        return result.audio;
      },
    },
  };
}
