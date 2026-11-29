import type { OllamaMessage } from "./localPrompts";
import {
  LocalProviderError,
  localBaseUrl,
  providerTimeouts,
  readJson,
  request,
  requireRecord,
  requireSuccess,
  withTimeout,
  type JsonRecord,
  type ProviderSignal,
} from "./localTransport";

export const localDefaults = {
  whisperUrl: "http://127.0.0.1:8178",
  ollamaUrl: "http://127.0.0.1:11434",
  piperUrl: "http://127.0.0.1:5000",
};

/** The model list is shown in a picker, not logged or stored. */
const maxListedModels = 200;
/**
 * Ollama falls back to the model's Modelfile default, which is 2048 on most
 * models. The interviewer resends recent turns every call, so the window is
 * stated explicitly instead of inherited.
 */
const ollamaContextWindow = 8192;
/** How long Ollama keeps the model and its KV cache resident between calls. */
export const ollamaKeepAlive = "5m";

export const ollamaExtractionLimits = {
  firstOutputMs: 10 * 60_000,
  idleMs: 2 * 60_000,
  callMs: 20 * 60_000,
  maxLineBytes: 64 * 1024,
  maxResponseBytes: 512 * 1024,
} as const;

type OllamaChatOptions = ProviderSignal & {
  temperature: number;
  maxTokens: number;
  /** Pinned sampling seed, so a scoring run can be reproduced. */
  seed?: number;
  format?: JsonRecord;
  timeoutMs?: number;
  stream?: boolean;
  onProgress?: () => void;
  /** Called once, when the first non-empty token arrives. Used for TTFT. */
  onFirstToken?: () => void;
  /** Smaller limits make stream-deadline tests fast and deterministic. */
  streamTimeouts?: Partial<typeof ollamaExtractionLimits>;
};

type OllamaStreamRecord = {
  message?: { content?: unknown };
  done?: unknown;
  done_reason?: unknown;
};

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new LocalProviderError("Ollama request was cancelled");
}

async function readOllamaStream(
  response: Response,
  signal: AbortSignal,
  limits: typeof ollamaExtractionLimits,
  onActivity: () => void,
  setReader: (reader: ReadableStreamDefaultReader<Uint8Array>) => void,
  onFirstToken?: () => void,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new LocalProviderError("Ollama returned no response stream");
  }
  setReader(reader);

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  let content = "";
  let contentBytes = 0;
  let finished = false;
  let firstTokenSeen = false;

  function parseLine(rawLine: string): void {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) return;
    if (encoder.encode(line).byteLength > limits.maxLineBytes) {
      throw new LocalProviderError("Ollama response line exceeded its size limit");
    }

    let record: OllamaStreamRecord;
    try {
      record = JSON.parse(line) as OllamaStreamRecord;
    } catch {
      throw new LocalProviderError("Ollama returned an invalid streamed response");
    }

    const chunk = record.message?.content;
    if (chunk !== undefined && typeof chunk !== "string") {
      throw new LocalProviderError("Ollama returned invalid streamed content");
    }
    if (typeof chunk === "string") {
      contentBytes += encoder.encode(chunk).byteLength;
      if (contentBytes > limits.maxResponseBytes) {
        throw new LocalProviderError("Ollama response exceeded its size limit");
      }
      if (chunk.trim() && onFirstToken && !firstTokenSeen) {
        firstTokenSeen = true;
        onFirstToken();
      }
      content += chunk;
    }
    if (record.done_reason === "length") {
      throw new LocalProviderError(
        "Ollama stopped before it finished the answer; the reply was cut off",
      );
    }
    if (record.done === true) finished = true;
  }

  const onAbort = () => {
    void reader.cancel(abortError(signal)).catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();

  try {
    while (!finished) {
      if (signal.aborted) throw abortError(signal);
      const result = await reader.read();
      if (signal.aborted) throw abortError(signal);
      if (result.done) break;

      onActivity();
      pending += decoder.decode(result.value, { stream: true });
      let newline = pending.indexOf("\n");
      while (newline >= 0) {
        parseLine(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        newline = pending.indexOf("\n");
      }
      if (encoder.encode(pending).byteLength > limits.maxLineBytes) {
        throw new LocalProviderError("Ollama response line exceeded its size limit");
      }
    }

    pending += decoder.decode();
    if (pending.trim()) parseLine(pending);
    if (signal.aborted) throw abortError(signal);
    if (!finished) {
      throw new LocalProviderError("Ollama stream ended before the answer was complete");
    }
    if (!content.trim()) {
      throw new LocalProviderError("Ollama returned an empty response");
    }
    return content.trim();
  } finally {
    signal.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
  }
}

export async function requestOllamaChat(
  model: string,
  baseUrl: URL,
  fetcher: typeof fetch,
  messages: OllamaMessage[],
  options: OllamaChatOptions,
): Promise<string> {
  if (options.stream) {
    return requestOllamaChatStream(model, baseUrl, fetcher, messages, options);
  }

  const response = await request("Ollama", fetcher, new URL("api/chat", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      // Keep the model resident for the whole interview so the KV cache is not
      // rebuilt on every turn; Ollama unloads it after this idle window.
      keep_alive: ollamaKeepAlive,
      // A reasoning model emits chain-of-thought before the answer. Ollama puts
      // it in `message.thinking`, or inlines it into `content` on older builds,
      // where it destroys the JSON and burns the whole num_predict budget.
      think: false,
      messages,
      format: options.format,
      options: {
        temperature: options.temperature,
        num_predict: options.maxTokens,
        ...(options.seed !== undefined ? { seed: options.seed } : {}),
        // Explicit because the Modelfile default is 2048 on most models, and
        // the interviewer resends recent turns on every call.
        num_ctx: ollamaContextWindow,
      },
    }),
    signal: withTimeout(options.signal, options.timeoutMs ?? providerTimeouts.chat),
    redirect: "error",
  });
  await requireSuccess(response, "Ollama");

  const body = await readJson(response, "Ollama");
  const message = requireRecord(body.message, "Ollama");
  if (typeof message.content !== "string" || !message.content.trim()) {
    throw new LocalProviderError("Ollama returned an empty response");
  }
  if (body.done_reason === "length") {
    // Reported as its own error: we set num_predict, so a cutoff is a budget
    // problem, not the "invalid model output" the caller would otherwise infer.
    throw new LocalProviderError(
      "Ollama stopped before it finished the answer; the reply was cut off",
    );
  }
  return message.content.trim();
}

async function requestOllamaChatStream(
  model: string,
  baseUrl: URL,
  fetcher: typeof fetch,
  messages: OllamaMessage[],
  options: OllamaChatOptions,
): Promise<string> {
  const limits = { ...ollamaExtractionLimits, ...options.streamTimeouts };
  const deadline = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, deadline.signal])
    : deadline.signal;
  let timeoutError: LocalProviderError | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let firstOutputTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let callTimer: ReturnType<typeof setTimeout> | undefined;
  let firstOutputReceived = false;

  const expire = (message: string) => {
    if (timeoutError) return;
    timeoutError = new LocalProviderError(message);
    deadline.abort(timeoutError);
    void reader?.cancel(timeoutError).catch(() => undefined);
  };
  const onActivity = () => {
    if (!firstOutputReceived) {
      firstOutputReceived = true;
      if (firstOutputTimer) clearTimeout(firstOutputTimer);
    }
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(
      () =>
        expire(
          `Ollama stopped producing output for ${Math.max(1, Math.round(limits.idleMs / 60_000))} minutes`,
        ),
      limits.idleMs,
    );
    options.onProgress?.();
  };

  firstOutputTimer = setTimeout(
    () =>
      expire(
        `Ollama did not produce its first output within ${Math.max(1, Math.round(limits.firstOutputMs / 60_000))} minutes`,
      ),
    limits.firstOutputMs,
  );
  callTimer = setTimeout(
    () =>
      expire(
        `Ollama exceeded its ${Math.max(1, Math.round(limits.callMs / 60_000))}-minute call limit`,
      ),
    limits.callMs,
  );

  try {
    const response = await request("Ollama", fetcher, new URL("api/chat", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: true,
        keep_alive: ollamaKeepAlive,
        think: false,
        messages,
        format: options.format,
        options: {
          temperature: options.temperature,
          num_predict: options.maxTokens,
          ...(options.seed !== undefined ? { seed: options.seed } : {}),
          num_ctx: ollamaContextWindow,
        },
      }),
      signal,
      redirect: "error",
    });
    await requireSuccess(response, "Ollama");
    return await readOllamaStream(response, signal, limits, onActivity, (value) => {
      reader = value;
    }, options.onFirstToken);
  } catch (error) {
    if (timeoutError) throw timeoutError;
    throw error;
  } finally {
    if (firstOutputTimer) clearTimeout(firstOutputTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (callTimer) clearTimeout(callTimer);
    await reader?.cancel().catch(() => undefined);
  }
}

export async function listLocalOllamaModels(options?: {
  ollamaUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<string[]> {
  const baseUrl = localBaseUrl(
    options?.ollamaUrl ?? localDefaults.ollamaUrl,
    "Ollama",
  );
  const fetcher = options?.fetcher ?? fetch;
  const response = await request("Ollama", fetcher, new URL("api/tags", baseUrl), {
    redirect: "error",
    signal: withTimeout(undefined, options?.timeoutMs ?? providerTimeouts.tags),
  });
  await requireSuccess(response, "Ollama");

  const body = await readJson(response, "Ollama");
  if (!Array.isArray(body.models)) {
    throw new LocalProviderError("Ollama returned an invalid model list");
  }

  const installed = body.models
    .flatMap((entry: unknown) => {
      if (
        typeof entry !== "object" ||
        entry === null ||
        !("name" in entry) ||
        typeof entry.name !== "string"
      ) {
        return [];
      }
      // A non-null remote_host is an Ollama Cloud model: selecting it would
      // send the transcript off this device, which the rest of the app promises
      // cannot happen. Such an entry is never offered.
      const remoteHost = "remote_host" in entry ? entry.remote_host : null;
      if (remoteHost !== null && remoteHost !== undefined) {
        return [];
      }
      return [entry.name];
    })
    .slice(0, maxListedModels);

  const capabilities = await Promise.all(
    installed.map((name) =>
      modelCapabilities(name, baseUrl, fetcher, options?.timeoutMs),
    ),
  );
  return installed.filter((_, index) => capabilities[index]);
}

/**
 * `api/show` is asked once per candidate model so an embedding-only entry never
 * reaches the picker and then fails every call. A model whose capabilities
 * cannot be read is kept: an older Ollama that has no `api/show` must not make
 * every installed model disappear.
 */
async function modelCapabilities(
  name: string,
  baseUrl: URL,
  fetcher: typeof fetch,
  timeoutMs?: number,
): Promise<boolean> {
  try {
    const response = await request("Ollama", fetcher, new URL("api/show", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: name }),
      redirect: "error",
      signal: withTimeout(undefined, timeoutMs ?? providerTimeouts.tags),
    });
    if (!response.ok) {
      return true;
    }
    const shown = requireRecord(await response.json(), "Ollama");
    if (!Array.isArray(shown.capabilities)) {
      return true;
    }
    return shown.capabilities.includes("completion");
  } catch {
    return true;
  }
}

export async function unloadOllamaModel(options: {
  model: string;
  ollamaUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<void> {
  if (!options.model.trim()) {
    return;
  }
  const baseUrl = localBaseUrl(
    options.ollamaUrl ?? localDefaults.ollamaUrl,
    "Ollama",
  );
  const fetcher = options.fetcher ?? fetch;
  try {
    const response = await fetcher(new URL("api/generate", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: options.model,
        prompt: "",
        stream: false,
        keep_alive: 0,
      }),
      redirect: "error",
      signal: withTimeout(undefined, options.timeoutMs ?? providerTimeouts.tags),
    });
    await response.body?.cancel();
  } catch {
    // Best-effort: the model still unloads when its keep_alive window expires.
  }
}
