import type { VoiceTurnDependencies } from "../../engine/src/runVoiceTurn";
import { ProviderError } from "../../shared/src/providerChain";
import { providerTimeouts, withTimeout } from "./localTransport";

/**
 * Sarvam's speech endpoints. Chat is handled by the OpenAI-compatible adapter
 * because Sarvam exposes `/v1/chat/completions`; these two endpoints are
 * different and use the `api-subscription-key` header.
 *
 * Sarvam is a cloud provider: the profile that creates this adapter is marked
 * `dataLeavesDevice`, and the router skips it when the workspace is local-only.
 */
export const sarvamBaseUrl = "https://api.sarvam.ai";
export const sarvamSttModel = "saaras:v4";
export const sarvamTtsModel = "bulbul:v3";
export const sarvamDefaultSpeaker = "priya";

export type SarvamLanguage =
  | "bn-IN"
  | "en-IN"
  | "gu-IN"
  | "hi-IN"
  | "kn-IN"
  | "ml-IN"
  | "mr-IN"
  | "od-IN"
  | "pa-IN"
  | "ta-IN"
  | "te-IN"
  | "as-IN"
  | "ur-IN"
  | "ne-IN";

export type SarvamSpeechOptions = {
  apiKey: string;
  baseUrl?: string;
  language?: SarvamLanguage;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

function sarvamBase(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("invalid-output", "Sarvam URL is invalid");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ProviderError("invalid-output", "Sarvam URL is invalid");
  }
  if (url.protocol !== "https:") {
    throw new ProviderError("invalid-output", "Sarvam URL must use HTTPS");
  }
  return new URL(url.href.endsWith("/") ? url.href : `${url.href}/`);
}

async function sarvamError(
  response: Response,
  label: string,
): Promise<ProviderError> {
  const raw = await response.text().catch(() => "");
  let detail = raw.slice(0, 240);
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: unknown };
    };
    if (typeof parsed.error?.message === "string") {
      detail = parsed.error.message.slice(0, 240);
    }
  } catch {
    // Keep the raw text.
  }
  if (response.status === 401 || response.status === 403) {
    return new ProviderError(
      "unauthorized",
      `${label} rejected the key (HTTP ${response.status}).`,
    );
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after"));
    return new ProviderError(
      "rate-limited",
      `${label} is rate limited (HTTP 429).`,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }
  if (response.status >= 500) {
    return new ProviderError(
      "server-error",
      `${label} answered HTTP ${response.status}.`,
    );
  }
  return new ProviderError(
    "invalid-output",
    `${label} rejected the request (HTTP ${response.status})${detail ? `: ${detail}` : "."}`,
  );
}

export function createSarvamSpeech({
  apiKey,
  baseUrl = sarvamBaseUrl,
  language = "en-IN",
  fetcher = fetch,
  timeoutMs = providerTimeouts.transcription,
}: SarvamSpeechOptions): Pick<
  VoiceTurnDependencies,
  "speechToText" | "textToSpeech"
> {
  const base = sarvamBase(baseUrl);
  const key = apiKey.trim();
  if (!key) {
    throw new ProviderError("unauthorized", "A Sarvam API key is required");
  }

  return {
    speechToText: {
      async transcribe(audio, { signal }) {
        const form = new FormData();
        form.append(
          "file",
          new Blob([new Uint8Array(audio.data).buffer], {
            type: audio.contentType,
          }),
          "candidate.wav",
        );
        form.append("model", sarvamSttModel);
        form.append("language_code", language);
        form.append("mode", "transcribe");

        const response = await fetcher(new URL("speech-to-text", base), {
          method: "POST",
          headers: { "api-subscription-key": key },
          body: form,
          signal: withTimeout(signal, timeoutMs),
          redirect: "error",
        });
        if (!response.ok) throw await sarvamError(response, "Sarvam");
        const body = (await response.json().catch(() => undefined)) as
          | { transcript?: unknown }
          | undefined;
        if (typeof body?.transcript !== "string" || !body.transcript.trim()) {
          throw new ProviderError(
            "invalid-output",
            "Sarvam returned no transcript.",
          );
        }
        return { text: body.transcript };
      },
    },
    textToSpeech: {
      async synthesize(text, { signal }) {
        const response = await fetcher(new URL("text-to-speech", base), {
          method: "POST",
          headers: {
            "api-subscription-key": key,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            text: text.slice(0, 2_500),
            language_code: language,
            model: sarvamTtsModel,
            speaker: sarvamDefaultSpeaker,
            speech_sample_rate: 24_000,
            output_audio_codec: "wav",
          }),
          signal: withTimeout(signal, timeoutMs),
          redirect: "error",
        });
        if (!response.ok) throw await sarvamError(response, "Sarvam");
        const body = (await response.json().catch(() => undefined)) as
          | { audios?: unknown }
          | undefined;
        if (
          !Array.isArray(body?.audios) ||
          typeof body.audios[0] !== "string" ||
          body.audios[0].length === 0
        ) {
          throw new ProviderError(
            "invalid-output",
            "Sarvam returned no audio.",
          );
        }
        const audio = new Uint8Array(Buffer.from(body.audios[0], "base64"));
        if (audio.length === 0) {
          throw new ProviderError(
            "invalid-output",
            "Sarvam returned empty audio.",
          );
        }
        return audio;
      },
    },
  };
}
