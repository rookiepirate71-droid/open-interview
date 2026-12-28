/**
 * One JSON Schema for the IPC contract.
 *
 * The preload script and the main process both import this document, so a
 * channel cannot be added to `ipcChannels.ts` without a request and response
 * schema. `guard` validates every request before the handler runs and every
 * response before it crosses the boundary; malformed or unknown payloads are
 * rejected instead of reaching a handler.
 *
 * The dialect is a deliberately small JSON Schema subset: object/array/string/
 * number/integer/boolean/null, `required`, `properties`,
 * `additionalProperties`, `items`, `prefixItems`, `enum`, `const`, `nullable`,
 * and the numeric/string bounds. Keeping the subset small means the validator
 * is auditable and has no dependency of its own.
 */

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  minItems?: number;
  maxItems?: number;
  enum?: unknown[];
  const?: unknown;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  nullable?: boolean;
  description?: string;
};

export type IpcContract = {
  request: JsonSchema;
  response: JsonSchema;
};

const anySchema: JsonSchema = {};
const stringSchema: JsonSchema = { type: "string" };
const nonEmptyString: JsonSchema = { type: "string", minLength: 1 };
const duplexSessionId: JsonSchema = { type: "string", minLength: 1, maxLength: 256 };
const numberSchema: JsonSchema = { type: "number" };
const integerSchema: JsonSchema = { type: "integer" };
const booleanSchema: JsonSchema = { type: "boolean" };
const stringArray: JsonSchema = { type: "array", items: stringSchema };
const nullable = (schema: JsonSchema): JsonSchema => ({ ...schema, nullable: true });

const object = (
  properties: Record<string, JsonSchema>,
  required: string[] = Object.keys(properties),
  additionalProperties: boolean | JsonSchema = false,
): JsonSchema => ({
  type: "object",
  properties,
  required,
  additionalProperties,
});

const tuple = (...items: JsonSchema[]): JsonSchema => ({
  type: "array",
  prefixItems: items,
  minItems: items.length,
  maxItems: items.length,
});

const optionalArgs = (...items: JsonSchema[]): JsonSchema => ({
  type: "array",
  prefixItems: items,
  minItems: 0,
  maxItems: items.length,
});

const requiredFirst = (...items: JsonSchema[]): JsonSchema => ({
  ...optionalArgs(...items),
  minItems: 1,
});

const arrayOf = (items: JsonSchema): JsonSchema => ({ type: "array", items });

const transcriptLine = object({
  role: { type: "string", enum: ["interviewer", "candidate"] },
  text: stringSchema,
});

const routeAudit = object({
  role: { type: "string", enum: ["stt", "llm", "tts"] },
  providerId: nonEmptyString,
  location: { type: "string", enum: ["local", "cloud"] },
  model: stringSchema,
  engine: stringSchema,
  parameters: { type: "object", additionalProperties: true },
  seed: integerSchema,
  durationMs: numberSchema,
  outcome: { type: "string", enum: ["ok", "degraded", "failed"] },
}, ["role", "providerId", "location", "durationMs", "outcome"], true);

const clientMetrics = object({
  audioLevelPeak: { type: "number", minimum: 0, maximum: 100 },
  audioLevelAverage: { type: "number", minimum: 0, maximum: 100 },
  deviceChanges: { type: "integer", minimum: 0 },
  reconnects: { type: "integer", minimum: 0 },
  droppedTurns: { type: "integer", minimum: 0 },
  turnCount: { type: "integer", minimum: 0 },
  turnLatencyP50Ms: { type: "number", minimum: 0 },
  turnLatencyP95Ms: { type: "number", minimum: 0 },
}, [
  "audioLevelPeak",
  "audioLevelAverage",
  "deviceChanges",
  "reconnects",
  "droppedTurns",
  "turnCount",
]);

const spokenReply = object({
  reply: stringSchema,
  audio: anySchema,
  transcript: nullable(stringSchema),
  endAfterPlayback: nullable(booleanSchema),
  report: nullable({ type: "object", additionalProperties: true }),
}, ["reply", "audio"], true);

const rubricVersion = object({
  id: nonEmptyString,
  rubricId: nonEmptyString,
  version: { type: "integer", minimum: 1 },
  rubric: { type: "object", additionalProperties: true },
  sources: { type: "array", items: { type: "object", additionalProperties: true } },
  sourceText: stringSchema,
  sourceHash: stringSchema,
  approved: booleanSchema,
  createdAt: numberSchema,
  issues: stringArray,
}, ["id", "rubricId", "version", "rubric", "sources", "approved", "createdAt", "issues"], true);

const rubricSummary = object({
  id: nonEmptyString,
  versionId: nonEmptyString,
  name: stringSchema,
  role: stringSchema,
  level: stringSchema,
  seniorityBand: stringSchema,
  profileId: stringSchema,
  approved: booleanSchema,
  updatedAt: numberSchema,
  competencyCount: { type: "integer", minimum: 0 },
}, ["id", "versionId", "name", "role", "level", "approved", "updatedAt", "competencyCount"], true);

const storedSession = object({
  id: nonEmptyString,
  rubricVersionId: stringSchema,
  model: stringSchema,
  practice: booleanSchema,
  startedAt: numberSchema,
  endedAt: numberSchema,
  role: stringSchema,
  overall: numberSchema,
  hasReport: booleanSchema,
  turnCount: { type: "integer", minimum: 0 },
  transcript: arrayOf(transcriptLine),
  routeAudit: arrayOf(routeAudit),
  metrics: clientMetrics,
  report: { type: "object", additionalProperties: true },
}, ["id", "model", "startedAt", "endedAt", "role", "hasReport", "turnCount"], true);

const sessionPage = object({
  sessions: arrayOf(storedSession),
  total: { type: "integer", minimum: 0 },
  nextOffset: nullable({ type: "integer", minimum: 0 }),
}, ["sessions", "total", "nextOffset"]);

const providerProfileView = object({
  id: nonEmptyString,
  family: nonEmptyString,
  label: stringSchema,
  baseUrl: stringSchema,
  capabilities: { type: "object", additionalProperties: true },
  models: { type: "object", additionalProperties: true },
  dataLeavesDevice: booleanSchema,
  hasKey: booleanSchema,
}, ["id", "family", "label", "baseUrl", "capabilities", "models", "dataLeavesDevice", "hasKey"], true);

const serviceProbe = object({
  service: { type: "string", enum: ["ollama", "whisper", "piper"] },
  reachable: booleanSchema,
  latencyMs: numberSchema,
  detail: stringSchema,
}, ["service", "reachable", "latencyMs", "detail"], true);

const localStack = object({
  device: { type: "object", additionalProperties: true },
  services: arrayOf(serviceProbe),
  models: arrayOf({ type: "object", additionalProperties: true }),
  ranked: arrayOf({ type: "object", additionalProperties: true }),
  recommendedModel: nullable(stringSchema),
  ready: booleanSchema,
}, ["device", "services", "models", "ranked", "recommendedModel", "ready"], true);

const benchmarkResult = object({
  reachable: booleanSchema,
  model: stringSchema,
  firstTokenMs: numberSchema,
  totalMs: numberSchema,
  bytes: numberSchema,
  message: stringSchema,
}, ["reachable", "model", "totalMs", "bytes", "message"], true);

const stageProbe = object({
  reachable: booleanSchema,
  latencyMs: numberSchema,
  firstByteMs: numberSchema,
  detail: stringSchema,
}, ["reachable", "latencyMs", "detail"], true);

const fullBenchmark = object({
  startedAt: numberSchema,
  model: stringSchema,
  stt: stageProbe,
  llm: stageProbe,
  tts: stageProbe,
  turn: object({
    reachable: booleanSchema,
    totalMs: numberSchema,
    sttMs: numberSchema,
    llmMs: numberSchema,
    ttsMs: numberSchema,
    transcript: stringSchema,
    reply: stringSchema,
    verdict: { type: "string", enum: ["fast", "usable", "slow", "unavailable"] },
    detail: stringSchema,
  }, ["reachable", "totalMs", "verdict", "detail"], true),
}, ["startedAt", "model", "stt", "llm", "tts", "turn"], true);

const modelStorage = object({
  rootDir: stringSchema,
  installedBytes: { type: "integer", minimum: 0 },
  freeBytes: { type: "integer", minimum: 0 },
  assets: arrayOf({ type: "object", additionalProperties: true }),
}, ["rootDir", "installedBytes", "freeBytes", "assets"], true);

const workspaceSummary = object({
  company: stringSchema,
  supportEmail: stringSchema,
  profiles: arrayOf({ type: "object", additionalProperties: true }),
  vocabulary: stringArray,
  defaultDurationMinutes: { type: "integer", minimum: 1 },
  localOnly: booleanSchema,
  features: { type: "object", additionalProperties: true },
  customProfileIds: stringArray,
  overriddenProfileIds: stringArray,
  problems: stringArray,
}, ["profiles", "vocabulary", "defaultDurationMinutes", "localOnly", "features", "customProfileIds", "overriddenProfileIds", "problems"], true);

const liveSession = object({
  active: booleanSchema,
  model: stringSchema,
  brain: {
    type: "object",
    additionalProperties: false,
    required: ["kind"],
    properties: {
      kind: { type: "string", enum: ["local", "provider"] },
      model: stringSchema,
      providerId: stringSchema,
      fallbackModel: stringSchema,
    },
  },
  practice: booleanSchema,
  rubricVersionId: stringSchema,
  transcript: arrayOf(transcriptLine),
  pendingEndConfirmation: booleanSchema,
  startedAtMs: numberSchema,
}, ["active", "transcript", "pendingEndConfirmation"], true);

const memoryUsage = object({
  atMs: numberSchema,
  totalBytes: { type: "integer", minimum: 0 },
  processes: arrayOf({ type: "object", additionalProperties: true }),
}, ["atMs", "totalBytes", "processes"], true);

const versionContract = object({
  appVersion: nonEmptyString,
  protocolVersion: { type: "integer", minimum: 1 },
  dataSchemaVersion: { type: "integer", minimum: 1 },
}, ["appVersion", "protocolVersion", "dataSchemaVersion"]);

const storageUsage = object({
  entries: arrayOf(object({ label: stringSchema, bytes: numberSchema })),
  totalBytes: numberSchema,
}, ["entries", "totalBytes"]);

const classification = object({
  archetype: { type: "object", additionalProperties: true },
  alternatives: arrayOf({ type: "object", additionalProperties: true }),
  scores: arrayOf({ type: "object", additionalProperties: true }),
  title: stringSchema,
  seniority: { type: "object", additionalProperties: true },
  confidence: numberSchema,
  needsConfirmation: booleanSchema,
}, ["archetype", "alternatives", "scores", "title", "seniority", "confidence", "needsConfirmation"], true);

const extractionView = object({
  draft: rubricVersion,
  issues: arrayOf({ type: "object", additionalProperties: true }),
  dropped: arrayOf({ type: "object", additionalProperties: true }),
  classification,
  seniority: { type: "object", additionalProperties: true },
  plan: { type: "object", additionalProperties: true },
}, ["draft", "issues", "dropped", "classification", "seniority", "plan"], true);

const providerTest = object({
  reachable: booleanSchema,
  authenticated: booleanSchema,
  latencyMs: numberSchema,
  message: stringSchema,
  models: arrayOf(stringSchema),
  roles: object({
    llm: booleanSchema,
    stt: booleanSchema,
    tts: booleanSchema,
  }, []),
  suggestedModel: stringSchema,
}, ["reachable", "latencyMs", "message"]);

const extractionRequest = object({
  text: nonEmptyString,
  model: nonEmptyString,
  profileId: stringSchema,
  seniorityBand: stringSchema,
  durationMinutes: { type: "integer", minimum: 1, maximum: 180 },
  keepBiasFlagged: stringArray,
  name: stringSchema,
}, ["text", "model"]);

const providerSaveInput = object({
  profile: object({
    id: nonEmptyString,
    family: nonEmptyString,
    label: stringSchema,
    baseUrl: stringSchema,
    capabilities: { type: "object", additionalProperties: true },
    models: { type: "object", additionalProperties: true },
    dataLeavesDevice: booleanSchema,
  }, ["id", "family", "label", "baseUrl", "capabilities", "models", "dataLeavesDevice"], true),
  key: nullable(stringSchema),
}, ["profile"], true);

const saveRubricInput = object({
  versionId: stringSchema,
  name: nonEmptyString,
  rubric: { type: "object", additionalProperties: true },
  sources: arrayOf({ type: "object", additionalProperties: true }),
  sourceText: stringSchema,
  selection: { type: "object", additionalProperties: true },
}, ["name", "rubric", "sources"], true);

const reportSaveInput = object({
  filename: nonEmptyString,
  content: stringSchema,
}, ["filename", "content"]);

const sessionListOptions = object({
  limit: { type: "integer", minimum: 1, maximum: 200 },
  offset: { type: "integer", minimum: 0 },
}, [], false);

const endOptions = object({
  clearTranscript: booleanSchema,
  metrics: clientMetrics,
}, [], false);

const noArgs = tuple();

export const ipcContracts: Record<string, IpcContract> = {
  "voice:list-models": { request: noArgs, response: arrayOf(stringSchema) },
  "voice:detect-stack": { request: noArgs, response: localStack },
  "voice:workspace": { request: noArgs, response: workspaceSummary },
  "voice:mic-access": {
    request: noArgs,
    response: { type: "string", enum: ["granted", "denied", "not-determined", "restricted", "unknown"] },
  },
  "voice:live-session": { request: noArgs, response: liveSession },
  "voice:benchmark": { request: tuple(nonEmptyString), response: benchmarkResult },
  "voice:benchmark-all": { request: tuple(nonEmptyString), response: fullBenchmark },
  "voice:repeat": { request: noArgs, response: spokenReply },
  "voice:start": {
    request: requiredFirst(
      stringSchema,
      nullable(stringSchema),
      nullable(booleanSchema),
      nullable(stringSchema),
      nullable(stringSchema),
      nullable({ type: "string", enum: ["voice", "text"] }),
    ),
    response: spokenReply,
  },
  "voice:submit": { request: tuple(anySchema), response: spokenReply },
  "voice:submit-text": { request: tuple(nonEmptyString), response: spokenReply },
  "voice:request-end": { request: noArgs, response: spokenReply },
  "voice:end": { request: optionalArgs(nullable(endOptions)), response: { type: "null", nullable: true } },
  "duplex:available": { request: noArgs, response: booleanSchema },
  "duplex:start": { request: tuple({ type: "string", minLength: 1, maxLength: 256 }, { type: "boolean", const: true }), response: object({ sessionId: duplexSessionId, turnId: { type: "integer", minimum: 0 }, version: { type: "integer", minimum: 0 }, sampleRateHz: { type: "integer", minimum: 1 }, frameSize: { type: "integer", minimum: 1 } }) },
  "duplex:frame": { request: tuple(duplexSessionId, anySchema), response: nullable(object({ sessionId: duplexSessionId, turnId: { type: "integer", minimum: 0 }, version: { type: "integer", minimum: 0 }, pcm: anySchema, expiresAt: numberSchema, expiresAtMs: numberSchema })) },
  "duplex:subscribe-output": { request: tuple(duplexSessionId), response: booleanSchema },
  "duplex:ack-output": { request: tuple(duplexSessionId, { type: "integer", minimum: 1 }), response: booleanSchema },
  "duplex:interrupt": { request: tuple(duplexSessionId), response: object({ sessionId: duplexSessionId, turnId: { type: "integer", minimum: 0 }, version: { type: "integer", minimum: 0 } }) },
  "duplex:resume": { request: tuple(duplexSessionId), response: object({ sessionId: duplexSessionId, turnId: { type: "integer", minimum: 0 }, version: { type: "integer", minimum: 0 } }) },
  "duplex:close": { request: optionalArgs(duplexSessionId), response: booleanSchema },

  "models:assets": { request: noArgs, response: modelStorage },
  "models:download": { request: tuple(nonEmptyString), response: modelStorage },
  "models:remove": { request: tuple(nonEmptyString), response: modelStorage },

  "rubric:classify": { request: tuple(nonEmptyString), response: classification },
  "rubric:extract": {
    request: tuple(extractionRequest, nonEmptyString),
    response: extractionView,
  },
  "rubric:extract-cancel": { request: tuple(nonEmptyString), response: booleanSchema },
  "rubric:list": { request: noArgs, response: arrayOf(rubricSummary) },
  "rubric:get": { request: tuple(nonEmptyString), response: nullable(rubricVersion) },
  "rubric:save": { request: tuple(saveRubricInput), response: rubricVersion },
  "rubric:approve": { request: tuple(nonEmptyString), response: rubricVersion },

  "sessions:list": { request: optionalArgs(nullable(sessionListOptions)), response: sessionPage },
  "sessions:get": { request: tuple(nonEmptyString), response: nullable(storedSession) },
  "sessions:rescore": { request: tuple(nonEmptyString, nonEmptyString), response: storedSession },
  "sessions:delete": { request: tuple(nonEmptyString), response: { type: "null", nullable: true } },

  "report:save": { request: tuple(reportSaveInput), response: nullable(stringSchema) },

  "storage:usage": { request: noArgs, response: storageUsage },
  "storage:purge": { request: noArgs, response: booleanSchema },

  "support:human": { request: optionalArgs(nullable(stringSchema)), response: booleanSchema },
  "support:memory": { request: noArgs, response: memoryUsage },
  "support:power": { request: noArgs, response: object({ onBattery: booleanSchema }) },
  "support:version": { request: noArgs, response: versionContract },
  "support:diagnostics": { request: noArgs, response: stringSchema },

  "jd:read": {
    request: noArgs,
    response: nullable(object({ filename: stringSchema, text: stringSchema }, ["filename", "text"])),
  },

  "providers:list": { request: noArgs, response: arrayOf(providerProfileView) },
  "providers:keychain": { request: noArgs, response: booleanSchema },
  "providers:save": { request: tuple(providerSaveInput), response: providerProfileView },
  "providers:remove": { request: tuple(nonEmptyString), response: { type: "null", nullable: true } },
  "providers:test": { request: tuple(nonEmptyString), response: providerTest },
  "providers:probe": { request: tuple(providerSaveInput), response: providerTest },
};

export type IpcSchemaValidation =
  | { ok: true }
  | { ok: false; errors: string[] };

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null || value === undefined;
    default:
      return true;
  }
}

function validate(
  schema: JsonSchema,
  value: unknown,
  path: string,
): string[] {
  const errors: string[] = [];
  if (schema.nullable && (value === null || value === undefined)) return errors;
  if (schema.const !== undefined && !Object.is(value, schema.const)) {
    errors.push(`${path} must equal ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.some((entry) => Object.is(entry, value))) {
    errors.push(`${path} must be one of ${schema.enum.map((entry) => JSON.stringify(entry)).join(", ")}`);
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => typeMatches(type, value))) {
      errors.push(`${path} must be ${types.join(" or ")}`);
      return errors;
    }
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path} must have at least ${schema.minLength} characters`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path} must have at most ${schema.maxLength} characters`);
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path} must be at least ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path} must be at most ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path} must have at least ${schema.minItems} items`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path} must have at most ${schema.maxItems} items`);
    }
    if (schema.prefixItems) {
      for (let index = 0; index < Math.min(schema.prefixItems.length, value.length); index += 1) {
        errors.push(...validate(schema.prefixItems[index], value[index], `${path}[${index}]`));
      }
    }
    if (schema.items) {
      const start = schema.prefixItems?.length ?? 0;
      for (let index = start; index < value.length; index += 1) {
        errors.push(...validate(schema.items, value[index], `${path}[${index}]`));
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (
        record[key] === undefined &&
        schema.properties?.[key]?.nullable !== true
      ) {
        errors.push(`${path}.${key} is required`);
      }
    }
    for (const [key, propertySchema] of Object.entries(schema.properties ?? {})) {
      if (record[key] !== undefined) {
        errors.push(...validate(propertySchema, record[key], `${path}.${key}`));
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in (schema.properties ?? {}))) {
          errors.push(`${path}.${key} is not allowed`);
        }
      }
    } else if (typeof schema.additionalProperties === "object") {
      for (const key of Object.keys(record)) {
        if (!(key in (schema.properties ?? {}))) {
          errors.push(...validate(schema.additionalProperties, record[key], `${path}.${key}`));
        }
      }
    }
  }

  return errors;
}

export function validateIpcRequest(
  channel: string,
  args: unknown[],
): IpcSchemaValidation {
  const contract = ipcContracts[channel];
  if (!contract) {
    return { ok: false, errors: [`unknown IPC channel "${channel}"`] };
  }
  const errors = validate(contract.request, args, "$args");
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function validateIpcResponse(
  channel: string,
  value: unknown,
): IpcSchemaValidation {
  const contract = ipcContracts[channel];
  if (!contract) {
    return { ok: false, errors: [`unknown IPC channel "${channel}"`] };
  }
  const errors = validate(contract.response, value, "$response");
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * A minimal valid example for a schema. The register test uses it to prove that
 * every channel is reachable with a payload the schema accepts.
 */
export function exampleFromSchema(schema: JsonSchema): unknown {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum && schema.enum.length > 0) return schema.enum[0];
  if (schema.nullable) return undefined;
  if (schema.prefixItems) {
    return schema.prefixItems.map((item) => exampleFromSchema(item));
  }
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case "object": {
      const result: Record<string, unknown> = {};
      for (const key of schema.required ?? []) {
        const property = schema.properties?.[key];
        if (property) result[key] = exampleFromSchema(property);
      }
      return result;
    }
    case "array":
      return schema.items ? [] : [];
    case "string":
      return "x".repeat(schema.minLength ?? 1);
    case "number":
    case "integer":
      return schema.minimum ?? 0;
    case "boolean":
      return true;
    case "null":
      return null;
    default:
      return {};
  }
}

export function exampleIpcRequest(channel: string): unknown[] {
  const contract = ipcContracts[channel];
  if (!contract) throw new Error(`unknown IPC channel "${channel}"`);
  return exampleFromSchema(contract.request) as unknown[];
}

export function exampleIpcResponse(channel: string): unknown {
  const contract = ipcContracts[channel];
  if (!contract) throw new Error(`unknown IPC channel "${channel}"`);
  return exampleFromSchema(contract.response);
}
