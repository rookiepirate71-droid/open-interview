import {
  type ProviderFamily,
  type ProviderProfile,
  type StructuredOutput,
} from "../../../packages/shared/src/providerChain";

/**
 * Validation for a provider profile arriving over IPC (blueprint 24.1).
 *
 * The renderer is untrusted, so a profile is checked field by field before it
 * reaches the keychain or the store. A profile that fails is rejected with the
 * reason rather than partially stored, because a half-valid provider is worse
 * than none: it would be tried, fail, and be reported as a provider outage.
 */

const providerFamilies: ProviderFamily[] = [
  "openai-compat",
  "anthropic",
  "gemini",
  "azure-openai",
  "bedrock",
  "ollama",
  "speech",
  "sarvam",
  "realtime",
];

const structuredOutputs: StructuredOutput[] = ["schema", "json_mode", "none"];

/** The longest any one text field may be, so a profile cannot flood the store. */
const fieldLimits = {
  id: 64,
  label: 120,
  baseUrl: 2_048,
  model: 200,
} as const;

/** The longest a key may be, so an accidental paste of a whole file is refused. */
export const maxKeyCharacters = 8_192;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= limit ? trimmed : undefined;
}

function optionalModel(value: unknown): string | undefined {
  const text = boundedString(value, fieldLimits.model);
  return text;
}

/**
 * Validates an unknown payload into a ProviderProfile, or throws naming the
 * first field that is wrong.
 */
export function validateProviderProfile(input: unknown): ProviderProfile {
  if (!isRecord(input)) {
    throw new Error("A provider must be an object");
  }

  const id = boundedString(input.id, fieldLimits.id);
  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error(
      "A provider id must use lowercase letters, digits and hyphens, and start with a letter or digit",
    );
  }

  const family = input.family;
  if (typeof family !== "string" || !providerFamilies.includes(family as ProviderFamily)) {
    throw new Error(`A provider family must be one of: ${providerFamilies.join(", ")}`);
  }

  const label = boundedString(input.label, fieldLimits.label) ?? id;

  const baseUrl = boundedString(input.baseUrl, fieldLimits.baseUrl);
  if (!baseUrl) {
    throw new Error("A provider needs a base URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("The provider base URL is not a valid URL");
  }
  // Credentials in a URL leak into logs, error messages and redirect handling,
  // so they are refused outright rather than being carried into a header.
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("The provider base URL must not contain a username or password");
  }
  // A key travels in a header, so only https may carry one. A local backend on
  // loopback is the documented exception and needs no key at all.
  const isLoopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error(
      "A provider that sends a key must use https; only a loopback local backend may use http",
    );
  }

  const capabilities = input.capabilities;
  if (!isRecord(capabilities)) {
    throw new Error("A provider needs its capabilities");
  }
  const structuredOutput = capabilities.structuredOutput;
  if (
    typeof structuredOutput !== "string" ||
    !structuredOutputs.includes(structuredOutput as StructuredOutput)
  ) {
    throw new Error(`structuredOutput must be one of: ${structuredOutputs.join(", ")}`);
  }
  if (typeof capabilities.streaming !== "boolean") {
    throw new Error("streaming must be true or false");
  }
  for (const flag of ["llm", "stt", "tts", "s2s"] as const) {
    const value = capabilities[flag];
    if (value !== undefined && typeof value !== "boolean") {
      throw new Error(`${flag} must be true or false when present`);
    }
  }

  const models = isRecord(input.models) ? input.models : {};
  for (const slot of ["interviewer", "evaluator", "stt", "tts"] as const) {
    const value = models[slot];
    if (value !== undefined && optionalModel(value) === undefined) {
      throw new Error(`The ${slot} model must be a short name when present`);
    }
  }

  if (typeof input.dataLeavesDevice !== "boolean") {
    throw new Error("dataLeavesDevice must be true or false");
  }

  return {
    id,
    family: family as ProviderFamily,
    label,
    baseUrl: parsed.toString(),
    capabilities: {
      ...(typeof capabilities.llm === "boolean" ? { llm: capabilities.llm } : {}),
      ...(typeof capabilities.stt === "boolean" ? { stt: capabilities.stt } : {}),
      ...(typeof capabilities.tts === "boolean" ? { tts: capabilities.tts } : {}),
      ...(typeof capabilities.s2s === "boolean" ? { s2s: capabilities.s2s } : {}),
      structuredOutput: structuredOutput as StructuredOutput,
      streaming: capabilities.streaming,
    },
    models: {
      ...(optionalModel(models.interviewer) ? { interviewer: optionalModel(models.interviewer) } : {}),
      ...(optionalModel(models.evaluator) ? { evaluator: optionalModel(models.evaluator) } : {}),
      ...(optionalModel(models.stt) ? { stt: optionalModel(models.stt) } : {}),
      ...(optionalModel(models.tts) ? { tts: optionalModel(models.tts) } : {}),
    },
    dataLeavesDevice: input.dataLeavesDevice,
  };
}

/** Validates a key arriving over IPC, so an unbounded paste is refused. */
export function validateKey(input: unknown): string | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }
  if (typeof input !== "string") {
    throw new Error("A key must be text");
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.length > maxKeyCharacters) {
    throw new Error(
      `A key must be at most ${maxKeyCharacters} characters; paste the key itself, not a file`,
    );
  }
  return trimmed;
}
