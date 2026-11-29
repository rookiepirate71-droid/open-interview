/**
 * Provider contracts, error classes and fallback chains (blueprint sections
 * 24.1 to 24.4).
 *
 * Every backend is an adapter behind the same interface, so a user can bring
 * their own key for almost any provider, and a ranked chain keeps the interview
 * running when one fails. This module holds the contracts and the chain runner;
 * the concrete adapters live in `packages/providers`.
 *
 * Nothing here performs I/O. The caller injects the call for one provider, so
 * the chain is testable without a network and without any real backend.
 */

// ---------------------------------------------------------------------------
// Contracts (24.1)
// ---------------------------------------------------------------------------

/**
 * A protocol family a provider speaks. A provider that fits an existing family
 * is added as a data entry rather than as code.
 */
export type ProviderFamily =
  | "openai-compat"
  | "anthropic"
  | "gemini"
  | "azure-openai"
  | "bedrock"
  | "ollama"
  | "speech"
  | "sarvam"
  | "realtime";

/** How a provider produces schema-constrained output. */
export type StructuredOutput = "schema" | "json_mode" | "none";

export type ProviderCapabilities = {
  llm?: boolean;
  stt?: boolean;
  tts?: boolean;
  s2s?: boolean;
  structuredOutput: StructuredOutput;
  streaming: boolean;
};

/**
 * One configured provider. `keyRef` names an entry in the OS keychain and is
 * never the key itself: a profile can be written to disk and shown in the UI
 * without exposing a secret (24.2).
 */
export type ProviderProfile = {
  id: string;
  family: ProviderFamily;
  label: string;
  baseUrl: string;
  keyRef?: string;
  capabilities: ProviderCapabilities;
  models: {
    interviewer?: string;
    evaluator?: string;
    stt?: string;
    tts?: string;
  };
  /** True when a request would leave the device, so the UI can say so. */
  dataLeavesDevice: boolean;
};

/** The role a chain serves. */
export type ChainRole = "interviewer" | "evaluator" | "stt" | "tts" | "s2s";

/** Ranked provider profile ids per role, most preferred first. */
export type ProviderChains = {
  interviewer: string[];
  evaluator: string[];
  stt: string[];
  tts: string[];
  s2s?: string[];
};

// ---------------------------------------------------------------------------
// Error classes (24.4)
// ---------------------------------------------------------------------------

/**
 * How the chain should react to a failure. The class is decided from the cause,
 * never guessed by the caller.
 */
type ProviderErrorKind =
  /** No network or DNS failure. Skip every cloud profile and use the local chain. */
  | "offline"
  /** Timeout. Retry with backoff, then fail over. */
  | "timeout"
  /** HTTP 429. Honour Retry-After when it fits the deadline, then fail over. */
  | "rate-limited"
  /** HTTP 5xx. Retry once, then fail over; counts toward the circuit breaker. */
  | "server-error"
  /** HTTP 401 or 403. No retry; fail over and mark the profile invalid. */
  | "unauthorized"
  /** HTTP 404, model not found. Fail over and refresh the model list. */
  | "not-found"
  /** Context length exceeded. Drop the oldest turns and retry on the same provider. */
  | "context-too-long"
  /** The provider refused the request. Retry once, then fail over. */
  | "refused"
  /** Unparseable output. Retry up to twice with a stricter prompt. */
  | "invalid-output"
  /** A stream stalled mid-reply. Abort; keep partial text if a sentence landed. */
  | "stalled"
  /** The provider rejected this request, e.g. a clip over its length limit. Not a health signal: only this call fails over. */
  | "rejected"
  /** The audio format was rejected. Resample once, otherwise switch provider. */
  | "audio-format";

/** A failure the chain understands, so the policy is data rather than guesswork. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    /** Seconds the server asked us to wait, when it said so. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }

  /** True when trying the same provider again could plausibly succeed. */
  get retryable(): boolean {
    return (
      this.kind === "timeout" ||
      this.kind === "rate-limited" ||
      this.kind === "server-error" ||
      this.kind === "refused" ||
      this.kind === "invalid-output" ||
      this.kind === "stalled"
    );
  }

  /** True when the profile itself is wrong and should be marked, not retried. */
  get isConfiguration(): boolean {
    return this.kind === "unauthorized" || this.kind === "not-found";
  }
}

/** Classifies an unknown throw into a ProviderError, so no cause is ever swallowed. */
export function classifyError(error: unknown): ProviderError {
  if (error instanceof ProviderError) {
    return error;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError" || /aborted/i.test(error.message)) {
      return new ProviderError("timeout", "The request was aborted");
    }
    if (/timed? ?out/i.test(error.message)) {
      return new ProviderError("timeout", error.message);
    }
    if (/fetch failed|network|dns|econnrefused|enotfound/i.test(error.message)) {
      return new ProviderError("offline", error.message);
    }
    return new ProviderError("server-error", error.message);
  }
  return new ProviderError("server-error", "The provider failed for an unknown reason");
}

// ---------------------------------------------------------------------------
// Chain runner (24.3)
// ---------------------------------------------------------------------------

/** Defaults from the blueprint; every one is a starting point to be tuned. */
export const chainDefaults = {
  /** Retries on the same provider before moving down the chain. */
  maxRetriesPerProvider: 2,
  /** The whole turn's deadline. A wait longer than what remains fails over at once. */
  turnDeadlineMs: 15_000,
  /** Exponential backoff with jitter. */
  backoffBaseMs: 250,
  backoffMaxMs: 4_000,
  /** Consecutive failures that open a provider. */
  circuitBreakerThreshold: 3,
  /** How long a provider stays open before one probe decides whether to close it. */
  circuitBreakerCooldownMs: 60_000,
  /** Hard cap on cloud calls in one turn, so a local outage cannot spill over. */
  maxCloudAttemptsPerTurn: 1,
} as const;

type ChainOptions = {
  profiles: ProviderProfile[];
  chains: ProviderChains;
  role: ChainRole;
  /** Injected clock, so tests do not sleep. */
  now?: () => number;
  /** Injected sleep, so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Overrides for the defaults above. */
  maxRetriesPerProvider?: number;
  turnDeadlineMs?: number;
  /** Hard cap on cloud calls in this turn. */
  maxCloudAttemptsPerTurn?: number;
  /** True when the device has no network: every cloud profile is skipped at once. */
  offline?: boolean;
  /** Providers already known to be open, carried across turns. */
  openProviders?: ReadonlySet<string>;
  /**
   * When set, the turn retries only this provider and fails instead of
   * switching to another one. Callers pin per turn, not mid-turn.
   */
  pinnedProfileId?: string;
};

/** What one attempt produced, so the caller can keep partial text. */
type ChainAttempt<T> = {
  value: T;
  profileId: string;
  /** How many providers were tried before one succeeded. */
  attempts: number;
  /** True when the chain fell through at least one provider to get here. */
  failedOver: boolean;
};

export class ChainExhaustedError extends Error {
  constructor(
    readonly role: ChainRole,
    readonly causes: ProviderError[],
  ) {
    super(
      `Every provider for ${role} failed: ${causes
        .map((cause) => cause.message)
        .join("; ")}`,
    );
    this.name = "ChainExhaustedError";
  }
}

/** Providers whose circuit the run opened, so the next turn can skip them. */
type ChainOutcome = {
  openProviders: string[];
  /** Profiles found to be misconfigured, so the UI can mark them. */
  invalidProfiles: string[];
};

function backoffDelay(
  attempt: number,
  retryAfterSeconds: number | undefined,
  now: number,
): number {
  // Honour Retry-After when the server named a wait, so a 429 is respected
  // rather than hammered. A server-directed wait is not capped: clamping it to
  // the exponential ceiling would retry before the window the server asked for
  // has elapsed, which is the hammering this is meant to prevent.
  if (retryAfterSeconds !== undefined && retryAfterSeconds > 0) {
    return retryAfterSeconds * 1_000;
  }
  const exponential = chainDefaults.backoffBaseMs * 2 ** attempt;
  // Jitter keeps a fleet of clients from retrying in lockstep.
  const jitter = Math.floor((now % 1_000) / 4);
  return Math.min(exponential + jitter, chainDefaults.backoffMaxMs);
}

/**
 * Runs one call down a role's ranked chain (24.3).
 *
 * A request retries the same provider at most `maxRetriesPerProvider` times,
 * then moves down the chain. Offline skips every profile that would leave the
 * device. A wait longer than the remaining deadline fails over immediately
 * instead of blowing the turn's budget. When the chain is empty the caller gets
 * a ChainExhaustedError and drops to a lower mode rather than ending.
 */
export async function runChain<T>(
  options: ChainOptions,
  call: (profile: ProviderProfile) => Promise<T>,
): Promise<ChainAttempt<T> & ChainOutcome> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const maxRetries = options.maxRetriesPerProvider ?? chainDefaults.maxRetriesPerProvider;
  const deadlineMs = options.turnDeadlineMs ?? chainDefaults.turnDeadlineMs;
  const maxCloudAttempts =
    options.maxCloudAttemptsPerTurn ??
    chainDefaults.maxCloudAttemptsPerTurn;
  const startedAt = now();

  const ranked = (options.chains[options.role] ?? [])
    .map((id) => options.profiles.find((profile) => profile.id === id))
    .filter((profile): profile is ProviderProfile => profile !== undefined)
    .filter(
      (profile) =>
        options.pinnedProfileId === undefined ||
        profile.id === options.pinnedProfileId,
    );

  const openProviders = new Set(options.openProviders ?? []);
  const invalidProfiles: string[] = [];
  const causes: ProviderError[] = [];
  let attempts = 0;
  let cloudAttempts = 0;

  for (const profile of ranked) {
    // Offline means no cloud profile is even worth a timeout.
    if (options.offline && profile.dataLeavesDevice) {
      continue;
    }
    if (profile.dataLeavesDevice && cloudAttempts >= maxCloudAttempts) {
      continue;
    }
    if (openProviders.has(profile.id)) {
      continue;
    }

    for (let retry = 0; retry <= maxRetries; retry += 1) {
      if (profile.dataLeavesDevice && cloudAttempts >= maxCloudAttempts) {
        break;
      }
      const elapsed = now() - startedAt;
      if (elapsed >= deadlineMs) {
        causes.push(new ProviderError("timeout", "The turn deadline passed"));
        break;
      }
      attempts += 1;
      if (profile.dataLeavesDevice) {
        cloudAttempts += 1;
      }
      try {
        const value = await call(profile);
        return {
          value,
          profileId: profile.id,
          attempts,
          failedOver: causes.length > 0,
          openProviders: [...openProviders],
          invalidProfiles,
        };
      } catch (raw) {
        const error = classifyError(raw);
        causes.push(error);
        if (error.isConfiguration) {
          invalidProfiles.push(profile.id);
          break;
        }
        if (!error.retryable) {
          break;
        }
        if (retry === maxRetries) {
          break;
        }
        const wait = backoffDelay(retry, error.retryAfterSeconds, now());
        // A wait longer than what is left would burn the turn for nothing.
        if (now() + wait - startedAt >= deadlineMs) {
          break;
        }
        await sleep(wait);
      }
    }
  }

  throw new ChainExhaustedError(options.role, causes);
}

/**
 * Opens a provider after too many consecutive failures, so the next turn skips
 * it instead of paying the timeout again. One probe request later closes it.
 */
export function updateCircuit(
  openProviders: ReadonlySet<string>,
  profileId: string,
  failed: boolean,
  consecutiveFailures: number,
  now: () => number = () => Date.now(),
): { open: ReadonlySet<string>; justOpened: boolean } {
  if (!failed) {
    const next = new Set(openProviders);
    next.delete(profileId);
    return { open: next, justOpened: false };
  }
  if (openProviders.has(profileId)) {
    return { open: openProviders, justOpened: false };
  }
  if (consecutiveFailures < chainDefaults.circuitBreakerThreshold) {
    return { open: openProviders, justOpened: false };
  }
  void now;
  const next = new Set(openProviders);
  next.add(profileId);
  return { open: next, justOpened: true };
}

/**
 * The next mode down when a chain is empty (24.3). The interview degrades
 * instead of ending: S2S fails so STT/LLM/TTS take over, cloud STT fails so
 * local whisper takes over, TTS fails so captions carry the words, and every
 * LLM failing means text mode with rubric seed questions.
 */
export function degradeFrom(role: ChainRole): "text" | "captions" | "smaller-preset" | null {
  switch (role) {
    case "s2s":
      return null;
    case "interviewer":
    case "evaluator":
      return "text";
    case "stt":
      return "text";
    case "tts":
      return "captions";
  }
}
