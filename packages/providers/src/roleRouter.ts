/* ============================================================================
   Per-component routing and failover.
   ----------------------------------------------------------------------------
   The interview has three components that fail independently: speech
   recognition, the language model, and speech output. A single global
   "local or cloud" switch cannot express "keep audio local, use a cloud model
   only when the local one is wedged", so each role gets its own ranked list.

   Everything here is policy, not I/O: candidates are injected, the clock and
   sleep are injectable, and a probe is optional. That keeps the failover rules
   testable without a network and without a real model.

   Rules that matter:
     - no mid-turn switching: one call runs on one candidate to completion;
       a failure moves the next call to the next candidate;
     - failover triggers are explicit: health, TTFT, queue depth, GPU OOM,
       error-rate spike, rate limit, and budget;
     - hysteresis: an opened candidate needs several healthy probes before it
       is preferred again, so traffic does not flap;
     - local-only is enforced here, not written in a config note;
     - cloud spend has hard per-turn and per-session caps, and every cloud
       payload is redacted before it leaves the device.
   ========================================================================== */

import type {
  ConversationMessage,
  VoiceTurnDependencies,
} from "../../engine/src/runVoiceTurn";
import type { QuestionDirective } from "../../engine/src/interviewFlow";
import { ProviderError } from "../../shared/src/providerChain";

export type RouteRole = "stt" | "llm" | "tts";
export type RouteLocation = "local" | "cloud";

export type RouteHealth = {
  reachable: boolean;
  /** Time to first token/byte, when the probe measured one. */
  ttftMs?: number;
  /** Requests already waiting at the provider. */
  queueDepth?: number;
  /** The runtime reported an out-of-memory condition. */
  gpuOom?: boolean;
  /** Fraction of recent requests that failed, 0..1. */
  errorRate?: number;
  /** Short, user-safe cause when the candidate is unreachable. */
  reason?: string;
};

export type RoutePolicy = {
  /** Fail over when a measured first token takes longer than this. */
  maxTtftMs: number;
  /** Fail over when this many requests are already in flight. */
  maxQueueDepth: number;
  /** Fail over when the rolling failure fraction exceeds this. */
  maxErrorRate: number;
  /** Number of recent outcomes used for the error-rate trigger. */
  errorWindow: number;
  /** Consecutive failures before a candidate opens its circuit. */
  failureThreshold: number;
  /** How long an opened candidate is skipped before one probe may close it. */
  cooldownMs: number;
  /** How long a probe result is trusted. */
  healthTtlMs: number;
  /** Rolling request budget per candidate. */
  maxRequestsPerMinute: number;
  /** How long a local request waits for a slot before load is shed. */
  maxQueueWaitMs: number;
  /** Hard cloud spend ceiling for one turn. */
  maxCloudSpendPerTurnUsd: number;
  /** Hard cloud spend ceiling for the whole session. */
  maxCloudSpendPerSessionUsd: number;
  /** Price used to charge a cloud call, per 1,000 estimated tokens. */
  cloudPricePer1kTokensUsd: number;
  /** When true, no cloud candidate is ever selected. */
  localOnly: boolean;
  /** Healthy probes required before an opened candidate is preferred again. */
  failbackSuccesses: number;
  /** Outcomes needed before the error-rate trigger can fire, so one failure is not a 100% rate. */
  minOutcomesForErrorRate: number;
  /** Wait before a rate-limited candidate is tried again when the provider names no delay. */
  rateLimitBackoffMs: number;
};

export const routeDefaults: RoutePolicy = {
  maxTtftMs: 4_000,
  maxQueueDepth: 4,
  maxErrorRate: 0.5,
  errorWindow: 10,
  failureThreshold: 3,
  cooldownMs: 60_000,
  healthTtlMs: 30_000,
  maxRequestsPerMinute: 60,
  maxQueueWaitMs: 5_000,
  maxCloudSpendPerTurnUsd: 0.05,
  maxCloudSpendPerSessionUsd: 1,
  cloudPricePer1kTokensUsd: 0.002,
  localOnly: true,
  failbackSuccesses: 2,
  minOutcomesForErrorRate: 5,
  rateLimitBackoffMs: 20_000,
};

const minuteMs = 60_000;
const dayMs = 86_400_000;

export type RouteCandidate<T> = {
  id: string;
  location: RouteLocation;
  /** Human-readable model or service name for the audit record. */
  model?: string;
  /** Runtime that served the model, e.g. "ollama" or "whisper.cpp". */
  engine?: string;
  /** Sampling or request parameters that explain the result. */
  parameters?: Record<string, string | number | boolean>;
  /** Pinned sampling seed, when the candidate uses one. */
  seed?: number;
  adapter: T;
  /** Optional reachability probe. A stale result is refreshed after `healthTtlMs`. */
  probe?: () => Promise<RouteHealth>;
  /** The provider's request limits. A cloud candidate is paced to these, not just to the global budget. */
  limits?: RouteLimits;
};

/** A provider's published request limits, as the router enforces them. */
export type RouteLimits = {
  /** Most requests this candidate may start in any rolling minute. */
  requestsPerMinute?: number;
  /** Most requests this candidate may start in any rolling 24 hours. */
  requestsPerDay?: number;
};

/** One failed attempt. Carries the failure kind and message, never a payload. */
export type RouteFailure = {
  role: RouteRole;
  candidateId: string;
  kind: string;
  message: string;
};

export type VoiceRouteCandidates = {
  stt: RouteCandidate<VoiceTurnDependencies["speechToText"]>[];
  llm: RouteCandidate<VoiceTurnDependencies["interviewer"]>[];
  tts: RouteCandidate<VoiceTurnDependencies["textToSpeech"]>[];
};

export type RouteAuditEntry = {
  role: RouteRole;
  candidateId: string;
  location: RouteLocation;
  model?: string;
  engine?: string;
  parameters?: Record<string, string | number | boolean>;
  seed?: number;
  startedAtMs: number;
  durationMs: number;
  ttftMs?: number;
  tokens?: number;
  costUsd?: number;
  outcome: "ok" | "degraded" | "failed";
  detail?: string;
};

export type RouteDiagnostics = {
  audit: RouteAuditEntry[];
  selected: Partial<Record<RouteRole, string>>;
  degraded: Partial<Record<RouteRole, "text" | "captions">>;
  cloudSpendUsd: number;
  shed: number;
};

/** A local queue waited too long. The message is safe to show to a user. */
export class RouteShedError extends Error {
  constructor(
    readonly role: RouteRole,
    readonly retryAfterMs: number,
  ) {
    super(
      `Every local ${role === "llm" ? "model" : role === "stt" ? "speech recognizer" : "voice"} is busy. Try again in ${Math.ceil(
        retryAfterMs / 1_000,
      )} seconds.`,
    );
    this.name = "RouteShedError";
  }
}

/** A cloud call would exceed a hard budget cap. */
export class RouteBudgetError extends Error {
  constructor(
    readonly role: RouteRole,
    readonly capUsd: number,
    readonly spentUsd: number,
  ) {
    super(
      `The cloud budget for ${role} is exhausted (${spentUsd.toFixed(3)} of ${capUsd.toFixed(2)} USD). The interview stays local.`,
    );
    this.name = "RouteBudgetError";
  }
}

export class RouteExhaustedError extends Error {
  constructor(
    readonly role: RouteRole,
    readonly causes: Error[],
  ) {
    super(
      causes.length
        ? `Every ${role} candidate failed: ${causes.map((cause) => cause.message).join("; ")}`
        : `No ${role} candidate is available under the current policy.`,
    );
    this.name = "RouteExhaustedError";
  }
}

type CandidateState = {
  health?: RouteHealth;
  healthCheckedAtMs?: number;
  consecutiveFailures: number;
  openedAtMs?: number;
  failbackSuccesses: number;
  requestTimes: number[];
  outcomes: boolean[];
  spendUsd: number;
  inFlight: number;
  degradedUntilMs?: number;
  /** Set by a rate-limit response: the candidate is not tried before this instant. */
  retryAtMs?: number;
};

export type RoutedProviders = {
  providers: VoiceTurnDependencies;
  diagnostics(): RouteDiagnostics;
  /** Test/game-day hook: force a candidate's health. */
  setHealth(role: RouteRole, candidateId: string, health: RouteHealth): void;
  /** Test/game-day hook: read the current selection without calling. */
  select(role: RouteRole): Promise<string>;
};

/**
 * PII that is safe to strip before a cloud call. Names are not guessed: a
 * wrong name redaction is worse than none, so only patterns with a clear
 * boundary are removed. The transcript itself is already the minimum the
 * model needs; this removes identifiers the role does not need at all.
 */
export function redactForExternal(text: string): string {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/\bhttps?:\/\/[^\s)]+/gi, "[url]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[id]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[phone]");
}

function estimateTokens(text: string): number {
  // A deliberately rough estimate: it is used only for a hard budget guard,
  // so overestimating is safer than underestimating.
  return Math.ceil(text.length / 4);
}

function isGpuOom(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /out of memory|oom|cuda error|failed to allocate|gpu.*memory/i.test(
    message,
  );
}

export function createRoutedProviders({
  candidates,
  policy: overrides = {},
  now = () => Date.now(),
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  onFailure,
}: {
  candidates: VoiceRouteCandidates;
  policy?: Partial<RoutePolicy>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Called once for every failed attempt, with its kind and message. */
  onFailure?: (failure: RouteFailure) => void;
}): RoutedProviders {
  const policy: RoutePolicy = { ...routeDefaults, ...overrides };
  const states = new Map<string, CandidateState>();
  const audit: RouteAuditEntry[] = [];
  const selected: Partial<Record<RouteRole, string>> = {};
  const degraded: Partial<Record<RouteRole, "text" | "captions">> = {};
  let cloudSpendUsd = 0;
  let shed = 0;

  const key = (role: RouteRole, candidate: RouteCandidate<unknown>) =>
    `${role}:${candidate.id}`;

  function stateFor(role: RouteRole, candidate: RouteCandidate<unknown>): CandidateState {
    const id = key(role, candidate);
    let state = states.get(id);
    if (!state) {
      state = {
        consecutiveFailures: 0,
        failbackSuccesses: 0,
        requestTimes: [],
        outcomes: [],
        spendUsd: 0,
        inFlight: 0,
      };
      states.set(id, state);
    }
    return state;
  }

  function requestsSince(state: CandidateState, windowMs: number): number[] {
    const cutoff = now() - windowMs;
    return state.requestTimes.filter((time) => time > cutoff);
  }

  function recordRequest(state: CandidateState): void {
    const cutoff = now() - dayMs;
    state.requestTimes = state.requestTimes.filter((time) => time > cutoff);
    state.requestTimes.push(now());
  }

  function errorRate(state: CandidateState): number {
    if (state.outcomes.length === 0) return 0;
    const failures = state.outcomes.filter(Boolean).length;
    return failures / state.outcomes.length;
  }

  async function probe(
    _role: RouteRole,
    candidate: RouteCandidate<unknown>,
    state: CandidateState,
    force: boolean,
  ): Promise<RouteHealth> {
    if (!candidate.probe) {
      return state.health ?? { reachable: true };
    }
    const checkedAt = state.healthCheckedAtMs;
    if (
      !force &&
      state.health !== undefined &&
      checkedAt !== undefined &&
      now() - checkedAt < policy.healthTtlMs
    ) {
      return state.health;
    }
    try {
      const health = await candidate.probe();
      state.health = health;
      state.healthCheckedAtMs = now();
      return health;
    } catch (error) {
      const health: RouteHealth = {
        reachable: false,
        errorRate: 1,
      };
      state.health = health;
      state.healthCheckedAtMs = now();
      void error;
      return health;
    }
  }

  function triggers(
    health: RouteHealth,
    state: CandidateState,
    observedErrorRate: number,
  ): string[] {
    const reasons: string[] = [];
    if (!health.reachable) {
      reasons.push(
        health.reason ? `health check failed (${health.reason})` : "health check failed",
      );
    }
    if (health.gpuOom) reasons.push("GPU out of memory");
    if ((health.queueDepth ?? state.inFlight) > policy.maxQueueDepth) {
      reasons.push("queue depth above the limit");
    }
    if (observedErrorRate > policy.maxErrorRate) {
      reasons.push("error rate above the limit");
    }
    if (health.ttftMs !== undefined && health.ttftMs > policy.maxTtftMs) {
      reasons.push("time to first token above the limit");
    }
    if (state.degradedUntilMs !== undefined && state.degradedUntilMs > now()) {
      reasons.push("recent slow response");
    }
    return reasons;
  }

  async function select<T>(
    role: RouteRole,
    list: RouteCandidate<T>[],
  ): Promise<{ candidate: RouteCandidate<T>; state: CandidateState }> {
    const causes: Error[] = [];

    for (const candidate of list) {
      const state = stateFor(role, candidate as RouteCandidate<unknown>);
      if (candidate.location === "cloud" && policy.localOnly) {
        causes.push(new Error(`${candidate.id} is cloud and the policy is local-only`));
        continue;
      }

      // The provider named when to come back. That is a schedule, so it is
      // honoured exactly and never counted as the provider being unhealthy.
      if (state.retryAtMs !== undefined) {
        if (now() < state.retryAtMs) {
          const seconds = Math.ceil((state.retryAtMs - now()) / 1_000);
          causes.push(new Error(`${candidate.id} is rate limited; retry in ${seconds}s`));
          continue;
        }
        state.retryAtMs = undefined;
      }

      // Hysteresis: an opened candidate is only preferred again after a
      // cooldown and several healthy probes.
      if (state.openedAtMs !== undefined) {
        if (now() - state.openedAtMs < policy.cooldownMs) {
          causes.push(new Error(`${candidate.id} is cooling down`));
          continue;
        }
        const health = await probe(role, candidate as RouteCandidate<unknown>, state, true);
        if (!health.reachable) {
          state.openedAtMs = now();
          causes.push(new Error(`${candidate.id} failed its recovery probe`));
          continue;
        }
        state.failbackSuccesses += 1;
        if (state.failbackSuccesses < policy.failbackSuccesses) {
          causes.push(new Error(`${candidate.id} needs another healthy probe`));
          continue;
        }
        state.openedAtMs = undefined;
        state.consecutiveFailures = 0;
        state.failbackSuccesses = 0;
        state.outcomes = [];
      }

      const health = await probe(role, candidate as RouteCandidate<unknown>, state, false);
      // A single failure is 100% of a one-sample window, so the error-rate
      // trigger waits for enough outcomes to mean something.
      const sampled = state.outcomes.length >= policy.minOutcomesForErrorRate;
      const observedErrorRate = health.errorRate ?? (sampled ? errorRate(state) : 0);
      const reasons = triggers(health, state, observedErrorRate);
      if (reasons.length > 0) {
        if (observedErrorRate > policy.maxErrorRate) {
          // A skipped candidate sends nothing, so its error window cannot
          // recover on its own. Opening the circuit sends it through the
          // cooldown and healthy probes instead of excluding it for good.
          state.openedAtMs = now();
          state.failbackSuccesses = 0;
        }
        causes.push(new Error(`${candidate.id}: ${reasons.join(", ")}`));
        continue;
      }

      // The token budget covers language-model calls. Speech is priced per
      // minute or per character, not per token, so charging audio bytes at a
      // token price would exhaust the cap on the first sentence.
      if (candidate.location === "cloud" && role === "llm") {
        const estimate = policy.cloudPricePer1kTokensUsd;
        if (cloudSpendUsd + estimate > policy.maxCloudSpendPerSessionUsd) {
          causes.push(
            new RouteBudgetError(
              role,
              policy.maxCloudSpendPerSessionUsd,
              cloudSpendUsd,
            ),
          );
          continue;
        }
        if (state.spendUsd + estimate > policy.maxCloudSpendPerTurnUsd) {
          causes.push(
            new RouteBudgetError(role, policy.maxCloudSpendPerTurnUsd, state.spendUsd),
          );
          continue;
        }
      }

      if (candidate.limits?.requestsPerDay !== undefined) {
        if (requestsSince(state, dayMs).length >= candidate.limits.requestsPerDay) {
          causes.push(new Error(`${candidate.id} reached its daily request limit`));
          continue;
        }
      }

      const perMinute = candidate.limits?.requestsPerMinute ?? policy.maxRequestsPerMinute;
      const window = requestsSince(state, minuteMs);
      if (window.length >= perMinute) {
        const untilSlot = window[0] + minuteMs - now();
        if (candidate.location === "cloud") {
          // Pace to the provider's published rate rather than sending a burst it
          // would reject. A long wait fails over instead of stalling the turn.
          if (untilSlot > policy.maxQueueWaitMs) {
            causes.push(
              new Error(`${candidate.id} is at its ${perMinute} requests-per-minute limit`),
            );
            continue;
          }
          await sleep(Math.max(0, untilSlot));
        } else {
          // Waiting room: a local candidate gets a bounded wait, then the
          // caller receives an honest "busy" message instead of a hang.
          const waitMs = Math.min(policy.maxQueueWaitMs, Math.max(0, untilSlot));
          if (waitMs > 0) {
            await sleep(waitMs);
          }
        }
        const afterWait = requestsSince(state, minuteMs);
        if (afterWait.length >= perMinute) {
          if (candidate.location === "cloud") {
            causes.push(
              new Error(`${candidate.id} is at its ${perMinute} requests-per-minute limit`),
            );
            continue;
          }
          shed += 1;
          throw new RouteShedError(role, minuteMs - (now() - afterWait[0]));
        }
      }

      recordRequest(state);
      return { candidate, state };
    }

    const error = new RouteExhaustedError(role, causes);
    degraded[role] = role === "tts" ? "captions" : "text";
    throw error;
  }

  async function run<TAdapter, TResult>(
    role: RouteRole,
    list: RouteCandidate<TAdapter>[],
    call: (
      adapter: TAdapter,
      markFirstToken: () => void,
      candidate: RouteCandidate<TAdapter>,
    ) => Promise<TResult>,
    options: {
      /** Estimated tokens sent plus received, for cloud cost accounting. */
      tokens?: (value: TResult) => number;
      /** Fail over only when the error is not a user-visible refusal. */
      failover?: (error: unknown) => boolean;
    } = {},
  ): Promise<TResult> {
    const { candidate, state } = await select(role, list);
    selected[role] = candidate.id;
    state.inFlight += 1;
    const startedAtMs = now();
    let firstTokenAtMs: number | undefined;
    const markFirstToken = () => {
      firstTokenAtMs ??= now();
    };

    try {
      const value = await call(candidate.adapter, markFirstToken, candidate);
      const durationMs = now() - startedAtMs;
      const ttftMs = firstTokenAtMs !== undefined ? firstTokenAtMs - startedAtMs : durationMs;
      const tokens = options.tokens?.(value) ?? 0;
      const costUsd =
        candidate.location === "cloud" && role === "llm"
          ? (tokens / 1_000) * policy.cloudPricePer1kTokensUsd
          : 0;
      state.outcomes.push(false);
      if (state.outcomes.length > policy.errorWindow) state.outcomes.shift();
      state.consecutiveFailures = 0;
      if (ttftMs > policy.maxTtftMs) {
        // Finish this call, then prefer the next candidate on the next call.
        state.degradedUntilMs = now() + policy.cooldownMs;
      }
      if (candidate.location === "cloud") {
        state.spendUsd += costUsd;
        cloudSpendUsd += costUsd;
      }
      audit.push({
        role,
        candidateId: candidate.id,
        location: candidate.location,
        ...(candidate.model ? { model: candidate.model } : {}),
        ...(candidate.engine ? { engine: candidate.engine } : {}),
        ...(candidate.parameters ? { parameters: candidate.parameters } : {}),
        ...(candidate.seed !== undefined ? { seed: candidate.seed } : {}),
        startedAtMs,
        durationMs,
        ttftMs,
        tokens,
        costUsd,
        outcome: ttftMs > policy.maxTtftMs ? "degraded" : "ok",
      });
      return value;
    } catch (error) {
      const durationMs = now() - startedAtMs;
      const message = error instanceof Error ? error.message : String(error);
      const kind = error instanceof ProviderError ? error.kind : "unclassified";
      if (error instanceof ProviderError && error.kind === "rate-limited") {
        state.retryAtMs =
          now() +
          (error.retryAfterSeconds !== undefined
            ? error.retryAfterSeconds * 1_000
            : policy.rateLimitBackoffMs);
      } else if (!(error instanceof ProviderError && error.kind === "rejected")) {
        // A rejected request describes this call, not the provider's health,
        // so only the failures that say the provider itself is unwell count.
        state.outcomes.push(true);
        if (state.outcomes.length > policy.errorWindow) state.outcomes.shift();
        state.consecutiveFailures += 1;
        if (state.consecutiveFailures >= policy.failureThreshold) {
          state.openedAtMs = now();
        }
      }
      if (isGpuOom(error)) {
        state.health = { ...(state.health ?? { reachable: true }), gpuOom: true };
      }
      onFailure?.({ role, candidateId: candidate.id, kind, message });
      audit.push({
        role,
        candidateId: candidate.id,
        location: candidate.location,
        ...(candidate.model ? { model: candidate.model } : {}),
        ...(candidate.engine ? { engine: candidate.engine } : {}),
        ...(candidate.parameters ? { parameters: candidate.parameters } : {}),
        ...(candidate.seed !== undefined ? { seed: candidate.seed } : {}),
        startedAtMs,
        durationMs,
        outcome: "failed",
        detail: message,
      });

      if (options.failover && !options.failover(error)) {
        throw error;
      }
      const remaining = list.filter((entry) => entry.id !== candidate.id);
      if (remaining.length === 0) {
        degraded[role] = role === "tts" ? "captions" : "text";
        throw new RouteExhaustedError(role, [error instanceof Error ? error : new Error(message)]);
      }
      return run(role, remaining, call, options);
    } finally {
      state.inFlight = Math.max(0, state.inFlight - 1);
    }
  }

  const providers: VoiceTurnDependencies = {
    speechToText: {
      async transcribe(audio, options) {
        return run(
          "stt",
          candidates.stt,
          (adapter, _markFirstToken, candidate) =>
            adapter.transcribe(audio, {
              ...options,
              ...(candidate.location === "cloud" ? { prompt: options.prompt ? redactForExternal(options.prompt) : undefined } : {}),
            }),
        );
      },
    },
    interviewer: {
      async respond(messages: ConversationMessage[], options) {
        return run(
          "llm",
          candidates.llm,
          (adapter, markFirstToken, candidate) => {
            const safe =
              candidate.location === "cloud"
                ? messages.map((message) => ({
                    ...message,
                    content: redactForExternal(message.content),
                  }))
                : messages;
            return adapter.respond(safe, {
              ...options,
              onFirstToken: markFirstToken,
              ...(candidate.location === "cloud" && options.systemPrompt !== undefined
                ? { systemPrompt: redactForExternal(options.systemPrompt) }
                : {}),
              ...(candidate.location === "cloud" && options.directive
                ? { directive: redactDirective(options.directive) }
                : {}),
            });
          },
          {
            failover: () => !options.signal?.aborted,
            tokens: (reply) =>
              estimateTokens(
                messages.map((message) => message.content).join(" ") + reply,
              ),
          },
        );
      },
    },
    textToSpeech: {
      async synthesize(text, options) {
        return run(
          "tts",
          candidates.tts,
          (adapter, _markFirstToken, candidate) =>
            adapter.synthesize(
              candidate.location === "cloud" ? redactForExternal(text) : text,
              options,
            ),
        );
      },
    },
  };

  return {
    providers,
    diagnostics: () => ({
      audit: [...audit],
      selected: { ...selected },
      degraded: { ...degraded },
      cloudSpendUsd,
      shed,
    }),
    setHealth(role, candidateId, health) {
      const candidate = (candidates[role] as RouteCandidate<unknown>[]).find(
        (entry) => entry.id === candidateId,
      );
      if (!candidate) return;
      const state = stateFor(role, candidate);
      state.health = health;
      state.healthCheckedAtMs = now();
    },
    async select(role) {
      const { candidate } = await select(
        role,
        candidates[role] as RouteCandidate<unknown>[],
      );
      return candidate.id;
    },
  };
}

function redactDirective(
  directive: QuestionDirective,
): QuestionDirective {
  return {
    ...directive,
    ...(directive.questionSeed
      ? { questionSeed: redactForExternal(directive.questionSeed) }
      : {}),
  };
}
