/* ============================================================================
   Detecting what this device can actually run.
   ----------------------------------------------------------------------------
   Two separate questions, deliberately kept apart:

     1. What is installed?  — `detectLocalStack()` asks the three local
        services what they have. Everything it learns comes from a loopback
        URL; a model is only ever "available" if this device already has it.

     2. Which one should be used? — `rankModels()` is a pure function over
        that inventory and a description of the machine.

   Why they are apart: detection touches the network (so it wants to be
   injectable and faked in tests), while selection is a decision (so it wants
   to be pure, total, and legible). Every ranking decision returns the reason
   next to the name, because a model chosen by a heuristic is a model the user
   needs to be able to overrule and understand.

   This deliberately never falls back off the device. Every service named
   here is loopback-only, so "nothing detected" is always the honest answer
   rather than an invitation to send a transcript somewhere.
   ========================================================================== */

import {
  localBaseUrl,
  localDefaults,
  providerTimeouts,
  withTimeout,
} from "./localProviders";

/* ── Types ──────────────────────────────────────────────────────────────── */

type ServiceName = "ollama" | "whisper" | "piper";

export type ServiceProbe = {
  service: ServiceName;
  reachable: boolean;
  latencyMs: number;
  /** One line, safe to show in the UI. Names the thing that is wrong. */
  detail: string;
};

export type GpuProfile = {
  status: "detected" | "unknown";
  vendorId?: number;
  deviceId?: number;
  vendor?: string;
  device?: string;
  driver?: string;
};

import type { DeviceProfileFacts } from "../../shared/src/deviceTier";

export { suggestTier, type DeviceTier } from "../../shared/src/deviceTier";

export type DeviceProfile = Omit<DeviceProfileFacts, "gpu"> & {
  platform: string;
  arch: string;
  /** The CPU model string from the OS, when it reports one. */
  cpuModel?: string;
  freeMemoryBytes: number;
  /**
   * A detected adapter, or an explicit unknown. Nothing is inferred from core
   * count or memory; callers must not present a guess as a measurement.
   */
  gpu: GpuProfile;
};

export type InstalledModel = {
  name: string;
  /** On-disk size as Ollama reports it. 0 when the daemon did not say. */
  sizeBytes: number;
  /** e.g. "8.0B". Empty when the daemon did not say. */
  parameterSize: string;
  family: string;
  capabilities: string[];
};

export type RankedModel = {
  model: InstalledModel;
  /** Higher is better. Negative means unusable on this machine. */
  score: number;
  /** Why it landed where it did, in words a user can check. */
  reason: string;
  /** False when the model is installed but should not be chosen. */
  usable: boolean;
};

export type LocalStackReport = {
  device: DeviceProfile;
  services: ServiceProbe[];
  models: InstalledModel[];
  ranked: RankedModel[];
  /** The auto pick, or null when nothing installed is usable. */
  recommendedModel: string | null;
  /** True when every service the interview needs answered. */
  ready: boolean;
};

/* ── Service probing ────────────────────────────────────────────────────── */

type ServiceUrlsOptions = {
  whisperUrl?: string;
  ollamaUrl?: string;
  piperUrl?: string;
};

type ProbeOptions = ServiceUrlsOptions & {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  device: DeviceProfile;
};

const serviceUrls = (options: ServiceUrlsOptions) => ({
  ollama: localBaseUrl(options.ollamaUrl ?? localDefaults.ollamaUrl, "Ollama"),
  whisper: localBaseUrl(options.whisperUrl ?? localDefaults.whisperUrl, "Whisper"),
  piper: localBaseUrl(options.piperUrl ?? localDefaults.piperUrl, "Piper"),
});

async function timeProbe(fn: () => Promise<void>): Promise<number> {
  const started = Date.now();
  await fn();
  return Date.now() - started;
}

/**
 * whisper.cpp's server exposes no model list — the binary is whichever model
 * the user started it with, so the app cannot know or change it. What a
 * request proves is that the process is up and serving inference, which is
 * the part this app depends on.
 */
async function probeWhisper(
  baseUrl: URL,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ServiceProbe> {
  const label = "Whisper";
  let latencyMs = 0;

  try {
    latencyMs = await timeProbe(async () => {
      const response = await fetcher(baseUrl, {
        method: "GET",
        redirect: "error",
        signal: withTimeout(undefined, timeoutMs),
      });
      // Any answer means something is listening. 404 is as good as 200 here:
      // a bare inference server has no index, and that is not a fault.
      if (response.status >= 500) {
        throw new Error(`HTTP ${response.status}`);
      }
    });

    return {
      service: "whisper",
      reachable: true,
      latencyMs,
      detail: `answering on ${baseUrl.origin}`,
    };
  } catch (error) {
    return {
      service: "whisper",
      reachable: false,
      latencyMs,
      detail: describe(label, error, baseUrl),
    };
  }
}

/**
 * Piper servers vary between builds: some list voices at /voices, some do
 * not. A 404 therefore still counts as "running", just without a voice list.
 * The interview degrades to captions if synthesis is unavailable, so this
 * reports rather than blocks.
 */
async function probePiper(
  baseUrl: URL,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ServiceProbe> {
  let latencyMs = 0;

  try {
    let voices = 0;

    latencyMs = await timeProbe(async () => {
      const response = await fetcher(new URL("voices", baseUrl), {
        method: "GET",
        redirect: "error",
        signal: withTimeout(undefined, timeoutMs),
      });

      if (response.status === 404) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const body: unknown = await response.json();
      if (Array.isArray(body)) {
        voices = body.length;
      } else if (typeof body === "object" && body !== null && "voices" in body) {
        const list = (body as { voices: unknown }).voices;
        if (Array.isArray(list)) voices = list.length;
      }
    });

    return {
      service: "piper",
      reachable: true,
      latencyMs,
      detail: voices
        ? `answering on ${baseUrl.origin} with ${voices} voice${voices === 1 ? "" : "s"}`
        : `answering on ${baseUrl.origin}, no voice list`,
    };
  } catch (error) {
    return {
      service: "piper",
      reachable: false,
      latencyMs,
      detail: describe("Piper", error, baseUrl),
    };
  }
}

function describe(label: string, error: unknown, baseUrl: URL): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/aborted|timeout/i.test(message)) {
    return `${label} accepted the connection but did not answer in ${Math.round(
      providerTimeouts.probe / 1000,
    )}s`;
  }
  if (/HTTP \d+/.test(message)) {
    return `${label} answered ${message} on ${baseUrl.origin}`;
  }
  return `${label} is not answering on ${baseUrl.origin}`;
}

async function probeOllama(
  baseUrl: URL,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<{ probe: ServiceProbe; models: InstalledModel[] }> {
  let latencyMs = 0;

  try {
    let models: InstalledModel[] = [];

    latencyMs = await timeProbe(async () => {
      const response = await fetcher(new URL("api/tags", baseUrl), {
        method: "GET",
        redirect: "error",
        signal: withTimeout(undefined, timeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      models = await readInstalledModels(response, fetcher, baseUrl, timeoutMs);
    });

    return {
      probe: {
        service: "ollama",
        reachable: true,
        latencyMs,
        detail: models.length
          ? `${models.length} model${models.length === 1 ? "" : "s"} on ${baseUrl.origin}`
          : `answering on ${baseUrl.origin} with no models pulled`,
      },
      models,
    };
  } catch (error) {
    return {
      probe: {
        service: "ollama",
        reachable: false,
        latencyMs,
        detail: describe("Ollama", error, baseUrl),
      },
      models: [],
    };
  }
}

/**
 * Probe one local service without asking for the whole inventory. The router
 * uses this as a health check before a component call, so a stopped service is
 * skipped instead of paying its full timeout.
 */
export async function probeLocalService(
  service: ServiceName,
  options: ServiceUrlsOptions & {
    fetcher?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<ServiceProbe> {
  const urls = serviceUrls(options);
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? providerTimeouts.probe;
  if (service === "ollama") {
    return (await probeOllama(urls.ollama, fetcher, timeoutMs)).probe;
  }
  if (service === "whisper") {
    return probeWhisper(urls.whisper, fetcher, timeoutMs);
  }
  return probePiper(urls.piper, fetcher, timeoutMs);
}

/**
 * The inventory, with the per-model metadata `api/show` already returns.
 *
 * `api/show` is asked once per model, in parallel, exactly as the picker
 * already does. It is the same round trip either way — this just keeps the
 * parameter size and family that selection needs instead of discarding them.
 *
 * A model whose `api/show` fails is still listed. An older Ollama without that
 * endpoint must not make every installed model disappear, so unknown
 * metadata ranks as "unknown" rather than as a reason to exclude.
 */
async function readInstalledModels(
  tags: Response,
  fetcher: typeof fetch,
  baseUrl: URL,
  timeoutMs: number,
): Promise<InstalledModel[]> {
  const body: unknown = await tags.json();
  const entries = Array.isArray(body) ? [] : (body as { models?: unknown }).models;
  if (!Array.isArray(entries)) return [];

  const candidates = entries.flatMap((entry): InstalledModel[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const record = entry as Record<string, unknown>;
    if (typeof record.name !== "string") return [];

    // A non-null remote_host is an Ollama Cloud model. Listing it would offer
    // to send the transcript off this device, which nothing else here does.
    if (record.remote_host !== null && record.remote_host !== undefined) return [];

    return [
      {
        name: record.name,
        sizeBytes: typeof record.size === "number" ? record.size : 0,
        parameterSize: "",
        family: "",
        capabilities: [],
      },
    ];
  });

  const detailed = await Promise.all(
    candidates.map((model) => describeModel(model, fetcher, baseUrl, timeoutMs)),
  );

  return detailed;
}

async function describeModel(
  model: InstalledModel,
  fetcher: typeof fetch,
  baseUrl: URL,
  timeoutMs: number,
): Promise<InstalledModel> {
  try {
    const response = await fetcher(new URL("api/show", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: model.name }),
      redirect: "error",
      signal: withTimeout(undefined, timeoutMs),
    });
    if (!response.ok) return model;

    const shown = await response.json();
    if (typeof shown !== "object" || shown === null) return model;
    const record = shown as Record<string, unknown>;
    const details =
      typeof record.details === "object" && record.details !== null
        ? (record.details as Record<string, unknown>)
        : {};

    return {
      ...model,
      family: typeof details.family === "string" ? details.family : "",
      parameterSize:
        typeof details.parameter_size === "string" ? details.parameter_size : "",
      capabilities: Array.isArray(record.capabilities)
        ? record.capabilities.filter((c): c is string => typeof c === "string")
        : [],
    };
  } catch {
    return model;
  }
}

/* ── Ranking ────────────────────────────────────────────────────────────── */

/** Parameters we can parse out of a name like "llama3.1:8b" or "qwen2.5-coder:7b". */
function parseParameterCount(model: InstalledModel): number | null {
  if (model.parameterSize) {
    const match = model.parameterSize.match(/([\d.]+)\s*([bm])/i);
    if (match) {
      const value = Number(match[1]);
      if (Number.isFinite(value)) {
        return match[2].toLowerCase() === "m" ? value / 1000 : value;
      }
    }
  }

  const fromName = model.name.match(/(?:^|[:\-/])([\d.]+)\s*b(?:\b|$)/i);
  if (fromName) {
    const value = Number(fromName[1]);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * How much working memory a model may take. Ollama quantises by default, so a
 * parameter count maps to roughly this many bytes per parameter at q4.
 */
const bytesPerParameter = 0.7;

/**
 * Memory the model needs beyond the OS and the rest of the machine.
 *
 * Deliberately a fraction of free memory, not all of it: the interview runs
 * beside a desktop, a browser and whisper.cpp, and a model that evicts the OS
 * is worse than a smaller model.
 */
const memoryHeadroom = 0.6;

/**
 * The OS, Electron, whisper.cpp, and Piper need room before a model.
 *
 * Free physical memory is a poor sole signal on Windows: the OS uses RAM for
 * cache, and Ollama's already-loaded model counts as used memory, so a model
 * can be rejected because it is running. Total memory minus this reserve is a
 * stable ceiling; the free-memory fraction above stays as a lower bound for a
 * machine that is genuinely full.
 */
function reserveForOs(totalMemoryBytes: number): number {
  return Math.min(
    6 * 1024 ** 3,
    Math.max(2 * 1024 ** 3, totalMemoryBytes * 0.35),
  );
}

/** Below this the model is too weak to hold the JSON the interviewer must emit. */
const minimumParameters = 3;

/** Above this, latency on CPU-only hardware outweighs the quality gain. */
const comfortableParameters = 14;

/**
 * Families that reliably follow the strict JSON contract the interviewer and
 * scorer depend on. This is a bias toward a default, never an exclusion: an
 * unknown family is ranked, not dropped.
 */
const structuredFamilies = new Set([
  "qwen2",
  "qwen3",
  "llama",
  "mistral",
  "mixtral",
  "gemma",
  "gemma2",
  "phi3",
  "command-r",
]);

export function rankModels(
  models: InstalledModel[],
  device: DeviceProfile,
): RankedModel[] {
  // Free RAM alone rejects a model Ollama already has resident: the model is
  // counted as used memory, so a working model looks like it will not fit.
  // Use total RAM minus a reserve as the ceiling, and keep the free-RAM
  // fraction as a lower bound for a machine that is genuinely full.
  const reserve = reserveForOs(device.totalMemoryBytes);
  const availableForModels = Math.max(
    Math.max(0, device.freeMemoryBytes) * memoryHeadroom,
    Math.max(0, device.totalMemoryBytes - reserve),
  );
  const memoryKnown = device.freeMemoryBytes > 0;

  const ranked = models.map((model): RankedModel => {
    const parameters = parseParameterCount(model);

    // Capability: only models that can complete can hold the conversation.
    // An empty list means the daemon did not say, which is not a reason to
    // drop the model — the existing picker already fails open here.
    if (model.capabilities.length && !model.capabilities.includes("completion")) {
      return {
        model,
        score: -1,
        usable: false,
        reason: "not a text model, so it cannot answer questions",
      };
    }

    const name = model.name.toLowerCase();

    // Memory. Ollama reports on-disk size, which for a quantised model is a
    // good proxy for what it will hold resident.
    const footprint = model.sizeBytes || (parameters ?? 0) * 1e9 * bytesPerParameter;
    if (memoryKnown && availableForModels > 0 && footprint > availableForModels) {
      return {
        model,
        score: -1,
        usable: false,
        reason: `needs about ${formatBytes(footprint)} but only ${formatBytes(
          availableForModels,
        )} is available after the OS reserve`,
      };
    }

    if (parameters !== null && parameters < minimumParameters) {
      return {
        model,
        score: -1,
        usable: false,
        reason: `too small (${parameters}B) to keep the interview on track`,
      };
    }

    let score = 50;
    const notes: string[] = [];

    if (parameters !== null) {
      if (parameters <= comfortableParameters) {
        // Closer to the ceiling is better: a 13B keeps its reasoning, an 8B
        // answers faster. Scoring the whole band keeps both above a 3B.
        score += (parameters - minimumParameters) * 2;
        notes.push(`${parameters}B fits this device`);
      } else {
        const over = parameters - comfortableParameters;
        score -= Math.min(30, over * 1.5);
        notes.push(`${parameters}B will be slow on CPU`);
      }
    } else {
      notes.push("size not reported");
    }

    const family = model.family.toLowerCase();
    const isBase = /(^|[:\-/])base($|[:\-/])/.test(name);

    // A base model is a continued-pretraining checkpoint, not something that
    // follows an instruction. It must not collect the family's JSON-reliability
    // bonus just for sharing the family name with its instruct sibling.
    if (isBase) {
      score -= 15;
      notes.push("base model, not instruction-tuned");
    } else if (structuredFamilies.has(family)) {
      score += 10;
      notes.push(`${family} is reliable at strict JSON`);
    } else if (/instruct|chat|-it\b/.test(name)) {
      score += 5;
      notes.push("instruction-tuned");
    }

    return {
      model,
      score,
      usable: true,
      reason: notes.join("; ") || "no preference matched",
    };
  });

  // Name is the tie-break so the same machine always picks the same model.
  // Without it, Ollama's ordering would decide, and that can change between
  // restarts.
  return ranked.sort((a, b) => {
    if (a.usable !== b.usable) return a.usable ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.model.name.localeCompare(b.model.name);
  });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "an unknown amount of";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

/* ── The whole picture ──────────────────────────────────────────────────── */

/**
 * One pass over the three services, and a recommendation built only from what
 * answered.
 *
 * `ready` means the interview can run end to end: a model for the questions
 * and speech recognition for the answers. Speech *output* is deliberately not
 * required — the app already falls back to captions.
 */
export async function detectLocalStack(
  options: ProbeOptions,
): Promise<LocalStackReport> {  const urls = serviceUrls(options);
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? providerTimeouts.probe;

  const [ollama, whisper, piper] = await Promise.all([
    probeOllama(urls.ollama, fetcher, timeoutMs),
    probeWhisper(urls.whisper, fetcher, timeoutMs),
    probePiper(urls.piper, fetcher, timeoutMs),
  ]);

  const ranked = rankModels(ollama.models, options.device);
  const recommended = ranked.find((entry) => entry.usable)?.model.name ?? null;

  return {
    device: options.device,
    // Ollama is the only probe that also carries an inventory; the other two
    // return the probe itself.
    services: [ollama.probe, whisper, piper],
    models: ollama.models,
    ranked,
    recommendedModel: recommended,
    ready: ollama.probe.reachable && recommended !== null && whisper.reachable,
  };
}