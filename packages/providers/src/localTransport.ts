/**
 * Transport primitives shared by every loopback provider. Keeping them here
 * means the provider factories only describe what to send, not how a failure
 * is worded or how a URL is validated.
 */

export type JsonRecord = Record<string, unknown>;

export type ProviderSignal = {
  signal?: AbortSignal;
};

export class LocalProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalProviderError";
  }
}

/**
 * Every local call is bounded. Without this, a service that accepts the
 * connection and never answers holds the interview turn open forever.
 */
export const providerTimeouts = {
  chat: 120_000,
  transcription: 60_000,
  synthesis: 60_000,
  tags: 15_000,
  /** Detection is a startup affordance: it must never hold the UI open. */
  probe: 4_000,
};

export function withTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Turns transport failures into an error that names the service, so a user can
 * tell speech recognition down from the model down from speech output down.
 */
export async function request(
  provider: string,
  fetcher: typeof fetch,
  input: string | URL,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetcher(input, init);
  } catch (error) {
    if (init.signal?.aborted) {
      const reason = init.signal.reason;
      if (
        reason instanceof LocalProviderError ||
        (reason instanceof Error && reason.name === "AbortError")
      ) {
        throw reason;
      }
      throw new LocalProviderError(`${provider} did not answer in time`);
    }
    throw new LocalProviderError(`${provider} is not reachable on this device`);
  }
}

export async function readJson(
  response: Response,
  provider: string,
): Promise<JsonRecord> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new LocalProviderError(`${provider} returned an unreadable response`);
  }
  return requireRecord(body, provider);
}

export function localBaseUrl(value: string, provider: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalProviderError(`${provider} URL is invalid`);
  }

  const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

  if (
    url.protocol !== "http:" ||
    !loopbackHosts.has(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new LocalProviderError(`${provider} URL must use a loopback URL`);
  }

  return new URL(url.toString().replace(/\/+$/, "") + "/");
}

export function requireRecord(value: unknown, provider: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new LocalProviderError(`${provider} returned an invalid response`);
  }
  return value as JsonRecord;
}

export async function requireSuccess(
  response: Response,
  provider: string,
): Promise<void> {
  if (!response.ok) {
    // Drain the error body before throwing. An unread body on a
    // `Connection: close` socket makes Node's undici assert and crash.
    await response.body?.cancel();
    throw new LocalProviderError(
      `${provider} service returned HTTP ${response.status}`,
    );
  }
}
