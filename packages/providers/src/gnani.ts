import { ProviderError, type ProviderProfile } from "../../shared/src/providerChain";
import { splitPcm16Wav } from "./audioClips";
import { providerTimeouts, withTimeout } from "./localProviders";

export const gnaniBaseUrl = "https://api.vachana.ai";
const gnaniProviderId = "gnani";
/**
 * Gnani's documented model values. Prisma v2.5 is the stable default; v3.0 is
 * available for `indic-auto` and mixed-language audio. Timbre v2.5 is the
 * recommended TTS model in the current API docs.
 */
export const gnaniSttModel = "prisma-v2.5";
export const gnaniSttModelV3 = "prisma-v3.0";
export const gnaniTtsModel = "timbre-v2.5";
export const gnaniDefaultVoice = "Nalini";
/**
 * Prisma's REST endpoint rejects clips over 30 seconds (HTTP 400
 * MAX_AUDIO_DURATION_EXCEEDED, checked 2026-11-07). Longer audio is split into
 * clips of this length and the transcripts are joined.
 */
export const gnaniMaxClipSeconds = 25;
/** Wait before retrying a 429 with no Retry-After: another client held the key's one slot. */
const gnaniRetryDelayMs = 1_500;

const gnaniLanguages = [
  "bn-IN",
  "en-IN",
  "gu-IN",
  "hi-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "pa-IN",
  "ta-IN",
  "te-IN",
] as const;

type GnaniLanguage = (typeof gnaniLanguages)[number];
export type { GnaniLanguage };
type GnaniSpeechLanguage = GnaniLanguage | "auto" | "hi-en";

interface GnaniConfig {
  apiKey: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
}

interface GnaniAudioInput {
  data: Uint8Array;
  contentType: string;
}

interface GnaniAudioConfig {
  sampleRate?: number;
  numChannels?: number;
  sampleWidth?: number;
  encoding?: "linear_pcm" | "pcm_s16le" | "pcm_mulaw" | "pcm_alaw" | "oggopus";
  container?: "wav" | "raw" | "mp3" | "ogg" | "mulaw" | "alaw";
  bitrate?: string;
}

interface SubstitutionRule {
  patterns: string[];
  replacement: string;
}

interface TranscribeOptions {
  language: GnaniLanguage;
  /** Gnani model value, e.g. prisma-v2.5 or prisma-v3.0. */
  model?: string;
  signal?: AbortSignal;
  format?: "verbatim" | "transcribe";
  biasList?: string[];
  biasScore?: number;
  substitutionMap?: SubstitutionRule[];
}

interface SynthesizeOptions {
  voice?: string;
  language?: GnaniSpeechLanguage;
  model?: string;
  speed?: "slow" | "medium" | "fast" | number;
  audio?: GnaniAudioConfig;
  signal?: AbortSignal;
}

interface TranscriptResult {
  text: string;
  requestId?: string;
}

interface SynthesizedAudio {
  audio: Uint8Array;
  contentType: string;
}

export class GnaniError extends Error {
  readonly name = "GnaniError";
}

interface GnaniClient {
  transcribe(audio: GnaniAudioInput, options: TranscribeOptions): Promise<TranscriptResult>;
  synthesize(text: string, options?: SynthesizeOptions): Promise<SynthesizedAudio>;
}

export function gnaniProfile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: gnaniProviderId,
    family: "speech",
    label: "Gnani (Prisma + Timbre)",
    baseUrl: gnaniBaseUrl,
    capabilities: { stt: true, tts: true, structuredOutput: "none", streaming: false },
    models: { stt: gnaniSttModel, tts: gnaniTtsModel },
    dataLeavesDevice: true,
    ...overrides,
  };
}

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const containerTypes: Record<NonNullable<GnaniAudioConfig["container"]>, string> = {
  wav: "audio/wav",
  raw: "application/octet-stream",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  mulaw: "audio/basic",
  alaw: "audio/alaw",
};

const recordingNames: Record<string, string> = {
  "audio/wav": "audio.wav",
  "audio/x-wav": "audio.wav",
  "audio/wave": "audio.wav",
  "audio/mpeg": "audio.mp3",
  "audio/mp3": "audio.mp3",
  "audio/ogg": "audio.ogg",
  "audio/webm": "audio.webm",
  "audio/flac": "audio.flac",
  "audio/x-flac": "audio.flac",
  "audio/mp4": "audio.m4a",
};

const speedPresets = { slow: 0.85, medium: 1, fast: 1.15 } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function gnaniBase(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new GnaniError("Gnani URL is invalid");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new GnaniError("Gnani URL is invalid");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopbackHosts.has(url.hostname))) {
    throw new GnaniError("Gnani URL must use HTTPS");
  }
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}

function toFormData(audio: GnaniAudioInput, options: TranscribeOptions): FormData {
  const mediaType = audio.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const form = new FormData();
  form.set(
    "audio_file",
    new Blob([new Uint8Array(audio.data).buffer], { type: audio.contentType }),
    recordingNames[mediaType] ?? "audio.wav",
  );
  form.set("language_code", options.language);
  form.set("model", options.model ?? gnaniSttModel);
  if (options.format) {
    form.set("format", options.format);
  }
  if (options.biasList?.length) {
    form.set("bias_list", JSON.stringify(options.biasList));
    form.set("bias_score", String(options.biasScore ?? 1));
  }
  if (options.substitutionMap?.length) {
    form.set("substitution_map", JSON.stringify(options.substitutionMap));
    form.set("enable_substitution", "true");
  }
  return form;
}

function toAudioConfig(audio: GnaniAudioConfig): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (audio.sampleRate !== undefined) config.sample_rate = audio.sampleRate;
  if (audio.numChannels !== undefined) config.num_channels = audio.numChannels;
  if (audio.sampleWidth !== undefined) config.sample_width = audio.sampleWidth;
  if (audio.encoding !== undefined) config.encoding = audio.encoding;
  if (audio.container !== undefined) config.container = audio.container;
  if (audio.bitrate !== undefined) config.bitrate = audio.bitrate;
  return config;
}

function resolveSpeed(speed: SynthesizeOptions["speed"]): number {
  if (speed === undefined) {
    return speedPresets.medium;
  }
  if (typeof speed === "string") {
    return speedPresets[speed];
  }
  if (!Number.isFinite(speed) || speed < speedPresets.slow || speed > speedPresets.fast) {
    throw new GnaniError("Gnani speed must be between 0.85 and 1.15");
  }
  return speed;
}

/**
 * Gnani's two error shapes both carry a short code: the speech envelope has
 * `error.type`, the gateway has `detail.error_code`. The code is kept only when
 * it is a plain constant, so no message text or payload reaches a log.
 */
function gnaniErrorCode(body: unknown): string | undefined {
  if (!isRecord(body)) {
    return undefined;
  }
  const envelope = isRecord(body.error) ? body.error.type : undefined;
  const gateway = isRecord(body.detail) ? body.detail.error_code : undefined;
  const code =
    typeof envelope === "string" ? envelope : typeof gateway === "string" ? gateway : undefined;
  return code && /^[A-Z_]{3,64}$/.test(code) ? code : undefined;
}

async function httpError(response: Response): Promise<ProviderError> {
  const code = gnaniErrorCode(await response.json().catch(() => undefined));
  const label = `Gnani service returned HTTP ${response.status}${code ? ` (${code})` : ""}`;
  if (response.status === 401 || response.status === 403) {
    return new ProviderError("unauthorized", label);
  }
  if (response.status === 404) {
    return new ProviderError("not-found", label);
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    return new ProviderError(
      "rate-limited",
      label,
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    );
  }
  if (response.status >= 500) {
    return new ProviderError("server-error", label);
  }
  return new ProviderError("rejected", label);
}

export function createGnaniClient(config: GnaniConfig): GnaniClient {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new GnaniError("A Gnani API key is required");
  }
  const base = gnaniBase(config.baseUrl ?? gnaniBaseUrl);
  const fetcher = config.fetcher ?? fetch;
  const retryDelayMs = config.retryDelayMs ?? gnaniRetryDelayMs;

  // Gnani allows one active request per key, and speech and voice share it.
  // Each request waits for the one before it instead of racing it.
  let previous: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(task: () => Promise<T>): Promise<T> => {
    const next = previous.then(task);
    previous = next.catch(() => undefined);
    return next;
  };

  const attempt = async (
    input: URL,
    init: RequestInit,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("x-api-key-id", apiKey);
    let response: Response;
    try {
      response = await fetcher(input, {
        ...init,
        headers,
        redirect: "error",
        signal: withTimeout(signal, timeoutMs),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      const name = error instanceof Error || error instanceof DOMException ? error.name : "";
      if (name === "TimeoutError") {
        throw new ProviderError("timeout", "Gnani did not answer in time");
      }
      throw new ProviderError("offline", "Gnani is not reachable");
    }
    if (!response.ok) {
      throw await httpError(response);
    }
    return response;
  };

  const send = (
    input: URL,
    init: RequestInit,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Response> =>
    oneAtATime(async () => {
      try {
        return await attempt(input, init, timeoutMs, signal);
      } catch (error) {
        // A 429 with no Retry-After is the one-active-request rule: another
        // client on this key held the slot. One short retry usually clears it.
        if (
          !(
            error instanceof ProviderError &&
            error.kind === "rate-limited" &&
            error.retryAfterSeconds === undefined
          )
        ) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        return attempt(input, init, timeoutMs, signal);
      }
    });

  const transcribeClip = async (
    audio: GnaniAudioInput,
    options: TranscribeOptions,
  ): Promise<TranscriptResult> => {
    const response = await send(
      new URL("stt/v3", base),
      { method: "POST", body: toFormData(audio, options) },
      config.timeoutMs ?? providerTimeouts.transcription,
      options.signal,
    );
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GnaniError("Gnani returned an unreadable response");
    }
    if (!isRecord(body) || typeof body.transcript !== "string") {
      throw new GnaniError("Gnani returned an unreadable response");
    }
    return typeof body.request_id === "string"
      ? { text: body.transcript, requestId: body.request_id }
      : { text: body.transcript };
  };

  const transcribe: GnaniClient["transcribe"] = async (audio, options) => {
    const clips = splitPcm16Wav(audio.data, gnaniMaxClipSeconds);
    if (clips.length === 1) {
      return transcribeClip(audio, options);
    }
    const texts: string[] = [];
    let requestId: string | undefined;
    for (const clip of clips) {
      const result = await transcribeClip({ data: clip, contentType: audio.contentType }, options);
      if (result.text.trim()) {
        texts.push(result.text.trim());
      }
      requestId ??= result.requestId;
    }
    return requestId ? { text: texts.join(" "), requestId } : { text: texts.join(" ") };
  };

  const synthesize: GnaniClient["synthesize"] = async (text, options = {}) => {
    const payload: Record<string, unknown> = {
      text,
      voice: options.voice ?? gnaniDefaultVoice,
      model: options.model ?? gnaniTtsModel,
      language: options.language ?? "auto",
      speed: resolveSpeed(options.speed),
    };
    if (options.audio) {
      payload.audio_config = toAudioConfig(options.audio);
    }
    const response = await send(
      new URL("api/v1/tts/inference", base),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
      config.timeoutMs ?? providerTimeouts.synthesis,
      options.signal,
    );
    const declared = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const audio = new Uint8Array(await response.arrayBuffer());
    if (audio.length === 0 || declared === "application/json" || declared === "application/problem+json") {
      throw new GnaniError("Gnani returned an unreadable response");
    }
    return {
      audio,
      contentType: declared || containerTypes[options.audio?.container ?? "wav"],
    };
  };

  return { transcribe, synthesize };
}
