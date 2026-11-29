import type { ProviderProfile } from "../../shared/src/providerChain";
import type { RouteLimits } from "./roleRouter";

/**
 * Request limits for each remote provider, and the page each one came from.
 * The router paces every cloud candidate to these numbers, so a turn does not
 * send a burst the provider would reject.
 *
 * Where a provider publishes no number, the app default is used and labelled
 * "app default". The app stays at or under 80% of a published per-minute limit
 * and 90% of a published daily limit, so a retry or a second interview does
 * not tip it over. Local services (Ollama, whisper.cpp, Piper) have no provider
 * limit; they are bounded by the router's local waiting room instead.
 */
export type ProviderRateLimit = {
  id: string;
  label: string;
  /** The page the published limit came from, or "app default". */
  source: string;
  checkedOn: string;
  publishedPerMinute?: number;
  publishedPerDay?: number;
  requestsPerMinute: number;
  requestsPerDay?: number;
  notes: string;
};

const checkedOn = "2026-11-07";

export const providerRateLimits = {
  gnani: {
    id: "gnani",
    label: "Gnani Prisma and Timbre",
    source: "https://docs.gnani.ai/api/STT/speech-to-text (Authentication and rate limits)",
    checkedOn,
    requestsPerMinute: 30,
    notes:
      "No per-minute number is published. Gnani allows one active request per key; a second returns HTTP 429 RATE_LIMITED with no Retry-After. The client sends one request at a time and retries that 429 once after 1.5 s. Prisma v2.5 accepts clips up to 30 s, so the client splits longer audio into 25 s clips. A 6-request sequential burst returned no 429 (2026-11-07).",
  },
  sarvamStt: {
    id: "sarvam-stt",
    label: "Sarvam speech to text (real-time REST)",
    source: "https://docs.sarvam.ai/api/getting-started/pricing#rate-limits",
    checkedOn,
    publishedPerMinute: 60,
    requestsPerMinute: 48,
    notes:
      "Pay as you go: 60 requests per minute. Pro is 100 and Growth is 4,000. The batch (20 per minute) and WebSocket (20 concurrent) limits do not apply to this path.",
  },
  sarvamTts: {
    id: "sarvam-tts",
    label: "Sarvam text to speech (Bulbul, REST)",
    source: "https://docs.sarvam.ai/api/getting-started/pricing#rate-limits",
    checkedOn,
    publishedPerMinute: 60,
    requestsPerMinute: 48,
    notes:
      "Pay as you go: 60 requests per minute for REST and HTTP streaming. Pro is 200 and Growth is 1,000.",
  },
  sarvamChat: {
    id: "sarvam-chat",
    label: "Sarvam language model (chat)",
    source: "https://docs.sarvam.ai/api/getting-started/pricing#rate-limits",
    checkedOn,
    publishedPerMinute: 50,
    requestsPerMinute: 40,
    notes:
      "Pay as you go: 50 requests per minute for the default models and 60 for sarvam-105b. The stricter figure is used for every Sarvam model.",
  },
  openrouterFree: {
    id: "openrouter-free",
    label: "OpenRouter free model (:free)",
    source: "https://openrouter.ai/docs/api-reference/limits (Free usage limits)",
    checkedOn,
    publishedPerMinute: 20,
    publishedPerDay: 50,
    requestsPerMinute: 16,
    requestsPerDay: 45,
    notes:
      "Free models allow 20 requests per minute and 50 per day. Accounts that have bought at least 10 credits get 1,000 per day. The app uses the 50 figure because it is the one a new account hits.",
  },
  openrouterPaid: {
    id: "openrouter-paid",
    label: "OpenRouter paid model",
    source: "https://openrouter.ai/docs/api-reference/limits (Rate limits)",
    checkedOn,
    requestsPerMinute: 60,
    notes:
      "Paid models have no platform request cap. Credits and the in-flight spend budget apply instead, and a 429 from an upstream provider carries Retry-After when the provider sends one.",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    source: "https://platform.openai.com/docs/guides/rate-limits",
    checkedOn,
    requestsPerMinute: 60,
    notes:
      "Limits depend on the usage tier and the model, so no single number applies. The page does not list the free tier's per-minute limit. The app default is used; check the account's limits page for the real figure. A 429 slow_down with Retry-After is honoured.",
  },
  opencode: {
    id: "opencode",
    label: "OpenCode (Zen, pay as you go)",
    source: "https://opencode.ai/docs/zen (Models and Pricing)",
    checkedOn,
    requestsPerMinute: 60,
    notes:
      "The models page publishes no request-rate limit; it lists pay-as-you-go pricing, budgets and free models for a limited time. The app default is used. The route https://opencode.ai/zen/v1 answered on 2026-11-07 (models 200; a bad chat body 400, not 404).",
  },
  openaiCompatible: {
    id: "openai-compatible",
    label: "Other OpenAI-compatible provider",
    source: "app default",
    checkedOn,
    requestsPerMinute: 30,
    notes:
      "No published limit is known for an arbitrary endpoint, so the app uses a conservative default. A 429 with Retry-After is honoured.",
  },
} satisfies Record<string, ProviderRateLimit>;

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "";
  }
}

/** The published limit that applies to one role of one provider profile. */
export function rateLimitFor(
  profile: ProviderProfile,
  role: "llm" | "stt" | "tts",
  model?: string,
): ProviderRateLimit {
  const host = hostOf(profile.baseUrl);
  if (profile.family === "speech") return providerRateLimits.gnani;
  if (profile.family === "sarvam") {
    return role === "tts" ? providerRateLimits.sarvamTts : providerRateLimits.sarvamStt;
  }
  if (host === "api.sarvam.ai") return providerRateLimits.sarvamChat;
  if (host === "openrouter.ai") {
    return model?.endsWith(":free") ? providerRateLimits.openrouterFree : providerRateLimits.openrouterPaid;
  }
  if (host === "api.openai.com") return providerRateLimits.openai;
  if (host === "opencode.ai") return providerRateLimits.opencode;
  return providerRateLimits.openaiCompatible;
}

/** The limits the router enforces for one role of one provider profile. */
export function routeLimitsFor(
  profile: ProviderProfile,
  role: "llm" | "stt" | "tts",
  model?: string,
): RouteLimits {
  const limit = rateLimitFor(profile, role, model);
  return {
    requestsPerMinute: limit.requestsPerMinute,
    ...(limit.requestsPerDay !== undefined ? { requestsPerDay: limit.requestsPerDay } : {}),
  };
}
