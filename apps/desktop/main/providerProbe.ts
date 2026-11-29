import type { ProviderProfile } from "../../../packages/shared/src/providerChain";

/**
 * The provider probe behind the Settings form and `providers:test` (blueprint
 * 24.1). It answers three questions the user actually has:
 *
 *   1. Is the URL alive?
 *   2. Did the provider accept the key?
 *   3. Which models or speech roles does this key unlock?
 *
 * It deliberately sends no candidate audio and no transcript. For Gnani the
 * check is a deliberately incomplete request: authentication runs before body
 * validation, so an invalid key returns 401/403 while a valid key returns a
 * cheap 400/422 without running inference. OpenAI-compatible providers expose
 * `/models`, which is the cheapest authenticated call they offer.
 *
 * The router's recurring health check uses `mode: "reachability"`: it must not
 * add a second authenticated request before every interview turn.
 */

/** Matches the model-list budget in localProviders, which probes the same way. */
export const providerTestTimeoutMs = 15_000;

export type ProviderTestResult = {
  reachable: boolean;
  /** True when the provider accepted the key (or no key is needed). */
  authenticated?: boolean;
  latencyMs: number;
  message: string;
  /** Model ids returned by `/models`, when the provider has one. */
  models?: string[];
  /** Speech scopes confirmed by the cheap Gnani request. */
  roles?: { llm?: boolean; stt?: boolean; tts?: boolean };
  suggestedModel?: string;
};

type Fetcher = typeof fetch;

type ProbeDeps = {
  fetcher?: Fetcher;
  timeoutMs?: number;
  now?: () => number;
  /**
   * "auth" asks whether the key works and lists models. "reachability" only
   * checks the host, for the router's recurring health check.
   */
  mode?: "auth" | "reachability";
};

type GnaniState = "accepted" | "rejected" | "scope" | "busy" | "unknown" | "unreachable";

/** Ollama exposes its model list under the API root; the hosted families under /models. */
function probePath(profile: ProviderProfile): string {
  if (profile.family === "speech") {
    return "stt/v3";
  }
  if (profile.family === "sarvam") {
    return "speech-to-text";
  }
  return profile.family === "ollama" ? "api/tags" : "models";
}

/** A base URL without a trailing slash would drop its last path segment. */
function probeUrl(profile: ProviderProfile): URL {
  const base = profile.baseUrl.endsWith("/")
    ? profile.baseUrl
    : `${profile.baseUrl}/`;
  return new URL(probePath(profile), base);
}

function isSarvamHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "api.sarvam.ai";
  } catch {
    return false;
  }
}

function probeHeaders(
  profile: ProviderProfile,
  key: string | undefined,
): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (!key) {
    return headers;
  }
  if (profile.family === "speech") {
    headers["x-api-key-id"] = key;
  } else if (
    profile.family === "sarvam" ||
    (profile.family === "openai-compat" && isSarvamHost(profile.baseUrl))
  ) {
    headers["api-subscription-key"] = key;
  } else {
    headers.authorization = `Bearer ${key}`;
  }
  return headers;
}

function modelIds(body: unknown): string[] {
  if (typeof body !== "object" || body === null) {
    return [];
  }
  const record = body as { data?: unknown; models?: unknown };
  const rows = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];
  const ids = rows.flatMap((row): string[] => {
    if (typeof row === "string") return [row];
    if (typeof row !== "object" || row === null) return [];
    const entry = row as { id?: unknown; name?: unknown; model?: unknown };
    const id =
      typeof entry.id === "string"
        ? entry.id
        : typeof entry.name === "string"
          ? entry.name
          : typeof entry.model === "string"
            ? entry.model
            : undefined;
    return id ? [id] : [];
  });
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right)).slice(0, 200);
}

function timeoutMessage(timeoutMs: number): string {
  return `The provider did not answer within ${Math.round(timeoutMs / 1000)} s.`;
}

function transportMessage(error: unknown): string {
  return error instanceof Error
    ? `Could not reach the provider: ${error.message}`
    : "Could not reach the provider.";
}

async function probeReachability(
  profile: ProviderProfile,
  key: string | undefined,
  deps: ProbeDeps,
): Promise<ProviderTestResult> {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? providerTestTimeoutMs;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  try {
    const response = await fetcher(probeUrl(profile), {
      method: "GET",
      headers: probeHeaders(profile, key),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = now() - startedAt;
    if (!response.ok) {
      // Speech endpoints and some OpenAI-compatible gateways do not implement a
      // model list. A 404/405 still proves the host reached an HTTP service.
      const endpointRejectsRead =
        (profile.family === "speech" ||
          profile.family === "sarvam" ||
          profile.family === "openai-compat") &&
        (response.status === 404 || response.status === 405);
      if (endpointRejectsRead) {
        return {
          reachable: true,
          latencyMs,
          message: `Answered in ${latencyMs} ms.`,
        };
      }
      return {
        reachable: false,
        latencyMs,
        message:
          response.status === 401 || response.status === 403
            ? "The key was rejected. Check it and try again."
            : `The provider answered HTTP ${response.status}.`,
      };
    }
    return { reachable: true, latencyMs, message: `Answered in ${latencyMs} ms.` };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      reachable: false,
      latencyMs: now() - startedAt,
      message: timedOut ? timeoutMessage(timeoutMs) : transportMessage(error),
    };
  }
}

async function probeModelList(
  profile: ProviderProfile,
  key: string | undefined,
  deps: ProbeDeps,
): Promise<ProviderTestResult> {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? providerTestTimeoutMs;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  try {
    const response = await fetcher(probeUrl(profile), {
      method: "GET",
      headers: probeHeaders(profile, key),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = now() - startedAt;
    if (response.status === 401 || response.status === 403) {
      return {
        reachable: true,
        authenticated: false,
        latencyMs,
        message: "The key was rejected. Check it and try again.",
      };
    }
    if (response.status === 429) {
      return {
        reachable: true,
        latencyMs,
        message: "The provider accepted the connection but is rate limiting; the key was not confirmed.",
      };
    }
    if (response.status === 404 || response.status === 405) {
      return {
        reachable: true,
        latencyMs,
        message:
          "The provider answered, but it does not expose a model list, so the key could not be checked.",
      };
    }
    if (!response.ok) {
      return {
        reachable: false,
        latencyMs,
        message: `The provider answered HTTP ${response.status}.`,
      };
    }
    const body: unknown = await response.json().catch(() => undefined);
    const models = modelIds(body);
    return {
      reachable: true,
      authenticated: true,
      latencyMs,
      models,
      ...(models.length === 1 ? { suggestedModel: models[0] } : {}),
      message:
        models.length > 0
          ? `Key accepted in ${latencyMs} ms. ${models.length} model${models.length === 1 ? "" : "s"} available.`
          : `Key accepted in ${latencyMs} ms. The provider returned no model list.`,
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      reachable: false,
      latencyMs: now() - startedAt,
      message: timedOut ? timeoutMessage(timeoutMs) : transportMessage(error),
    };
  }
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const record = body as {
    error?: { type?: unknown; code?: unknown };
    detail?: { error_code?: unknown; code?: unknown };
  };
  const value =
    record.error?.type ??
    record.error?.code ??
    record.detail?.error_code ??
    record.detail?.code;
  return typeof value === "string" ? value : undefined;
}

function gnaniState(status: number, code: string | undefined): GnaniState {
  if (/INVALID_API_KEY|MISSING_API_KEY|UNAUTHORIZED/i.test(code ?? "")) {
    return "rejected";
  }
  if (/SCOPE_NOT_ALLOWED|FORBIDDEN/i.test(code ?? "")) {
    return "scope";
  }
  if (/RATE_LIMITED/i.test(code ?? "")) {
    return "busy";
  }
  if (status === 401) return "rejected";
  if (status === 403) return "scope";
  if (status === 429) return "busy";
  if (status >= 200 && status < 300) return "accepted";
  if ([400, 409, 413, 415, 422].includes(status)) return "accepted";
  return "unknown";
}

async function probeGnaniEndpoint(
  profile: ProviderProfile,
  key: string,
  kind: "stt" | "tts",
  deps: ProbeDeps,
): Promise<{ state: GnaniState; status?: number; code?: string }> {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? providerTestTimeoutMs;
  const base = profile.baseUrl.endsWith("/") ? profile.baseUrl : `${profile.baseUrl}/`;
  const headers = probeHeaders(profile, key);
  const url =
    kind === "stt"
      ? new URL("stt/v3", base)
      : new URL("api/v1/tts/inference", base);
  const init: RequestInit =
    kind === "stt"
      ? {
          method: "POST",
          headers,
          body: (() => {
            const form = new FormData();
            // No audio file: a valid key reaches body validation and returns
            // 400/422 without running inference. An invalid key stops at auth.
            form.set("language_code", "en-IN");
            form.set("model", profile.models.stt ?? "prisma-v2.5");
            return form;
          })(),
          signal: AbortSignal.timeout(timeoutMs),
        }
      : {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            // Empty text: same idea as the empty STT form, but for Timbre.
            text: "",
            voice: "Nalini",
            model: profile.models.tts ?? "timbre-v2.5",
            language: "en-IN",
          }),
          signal: AbortSignal.timeout(timeoutMs),
        };
  try {
    const response = await fetcher(url, init);
    const body: unknown = await response.json().catch(() => undefined);
    return {
      state: gnaniState(response.status, errorCode(body)),
      status: response.status,
      ...(errorCode(body) ? { code: errorCode(body) } : {}),
    };
  } catch (error) {
    return {
      state:
        error instanceof Error && error.name === "TimeoutError"
          ? "unknown"
          : "unreachable",
    };
  }
}

async function probeGnani(
  profile: ProviderProfile,
  key: string,
  deps: ProbeDeps,
): Promise<ProviderTestResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();

  const stt = await probeGnaniEndpoint(profile, key, "stt", deps);
  if (stt.state === "unreachable") {
    return {
      reachable: false,
      latencyMs: now() - startedAt,
      message: "Could not reach Gnani. Check the base URL and network.",
    };
  }
  const tts = await probeGnaniEndpoint(profile, key, "tts", deps);
  const latencyMs = now() - startedAt;
  const roles = {
    stt: stt.state === "accepted",
    tts: tts.state === "accepted",
  };
  const acceptedAny = stt.state === "accepted" || tts.state === "accepted";
  const rejectedAny = stt.state === "rejected" || tts.state === "rejected";
  const scoped = stt.state === "scope" || tts.state === "scope";
  const busy = stt.state === "busy" || tts.state === "busy";

  if (tts.state === "unreachable") {
    return {
      reachable: false,
      latencyMs,
      roles,
      message: "Gnani answered the speech check but not the voice check.",
    };
  }
  if (!acceptedAny && rejectedAny) {
    return {
      reachable: true,
      authenticated: false,
      latencyMs,
      roles,
      message: "The key was rejected by Gnani.",
    };
  }
  if (busy && !acceptedAny) {
    return {
      reachable: true,
      latencyMs,
      roles,
      message: "Gnani accepted the connection but is busy; the key was not confirmed.",
    };
  }
  if (scoped) {
    const available = [roles.stt ? "Prisma" : undefined, roles.tts ? "Timbre" : undefined]
      .filter((role): role is string => Boolean(role));
    const missing = [roles.stt ? undefined : "Prisma", roles.tts ? undefined : "Timbre"]
      .filter((role): role is string => Boolean(role));
    return {
      reachable: true,
      authenticated: available.length > 0,
      latencyMs,
      roles,
      message:
        available.length > 0
          ? `Key accepted in ${latencyMs} ms. ${available.join(" and ")} available; ${missing.join(" and ")} is not in this key's scope.`
          : "The key is valid, but it has neither Prisma nor Timbre scope.",
    };
  }
  if (acceptedAny) {
    return {
      reachable: true,
      authenticated: true,
      latencyMs,
      roles,
      message:
        roles.stt && roles.tts
          ? `Key accepted for Prisma and Timbre in ${latencyMs} ms.`
          : `Key accepted in ${latencyMs} ms; only one speech role answered.`,
    };
  }
  return {
    reachable: true,
    latencyMs,
    roles,
    message: "Gnani answered, but the key could not be confirmed.",
  };
}

export async function probeProvider(
  profile: ProviderProfile,
  key: string | undefined,
  deps: ProbeDeps = {},
): Promise<ProviderTestResult> {
  if (deps.mode !== "reachability") {
    if (profile.family === "speech" && key) {
      return probeGnani(profile, key, deps);
    }
    if (profile.family === "ollama" || profile.family === "openai-compat") {
      return probeModelList(profile, key, deps);
    }
  }
  return probeReachability(profile, key, deps);
}
