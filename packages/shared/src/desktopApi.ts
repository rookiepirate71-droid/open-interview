import type { ProfileSelection } from "./profile";
import type { InterviewReport } from "./report";
import type { SessionRouteAudit } from "./persistence";
import type { ClientSessionMetrics } from "./sessionMetrics";
import type { VersionContract } from "./versioning";
import type { ProviderProfile } from "./providerChain";
import type {
  RubricSummary,
  RubricVersionRecord,
} from "./persistence";
import type { Seniority, SeniorityBand } from "./seniority";
import type {
  ExtractionIssue,
  ExtractionProgress,
  ExtractionProgressUpdate,
} from "./extraction";
import type { LocalStackReport } from "../../providers/src/detect";
import type { BenchmarkResult } from "../../providers/src/benchmark";
import type { FullBenchmark } from "../../providers/src/benchmarkAll";
import type {
  ModelAssetView,
  ModelDownloadProgress,
  ModelStorageView,
} from "../../providers/src/modelManifest";

export type {
  BenchmarkResult,
  FullBenchmark,
  ModelAssetView,
  ModelStorageView,
  ModelDownloadProgress,
};

/** A provider as the renderer may see it: never the key itself (24.2). */
export type ProviderProfileInput = Omit<ProviderProfile, "keyRef">;
export type ProviderProfileView = ProviderProfileInput & {
  hasKey: boolean;
};

/** The result of the cheap key/model probe shown before a provider is saved. */
export type ProviderTestResult = {
  reachable: boolean;
  /** True when the provider accepted the key, or no key is needed. */
  authenticated?: boolean;
  latencyMs: number;
  message: string;
  /** Model ids discovered from the provider's model list. */
  models?: string[];
  /** Speech scopes confirmed by the cheap Gnani request. */
  roles?: { llm?: boolean; stt?: boolean; tts?: boolean };
  suggestedModel?: string;
};

/**
 * Which model runs the reasoning stages. A local brain is an installed Ollama
 * model; a provider brain is a configured OpenAI-compatible provider. The
 * provider's `models.interviewer` is used for the opening and replies, and
 * `models.evaluator` (falling back to interviewer) for scoring.
 */
export type InterviewBrain =
  | { kind: "local"; model: string }
  | { kind: "provider"; providerId: string; fallbackModel?: string };

/**
 * How the candidate answers. A text interview never synthesizes speech: its
 * replies are the transcript line and the caption, so a machine with no audio
 * output (and no speech engine installed) can run one. The mode is fixed when
 * the session starts; a mid-session switch is a separate product decision.
 */
export type AnswerMode = "voice" | "text";

export type DuplexPreviewIdentity = { sessionId: string; turnId: number; version: number };
export type DuplexPreviewStart = DuplexPreviewIdentity & { sampleRateHz: number; frameSize: number };
export type DuplexPreviewChunk = DuplexPreviewIdentity & { pcm: Float32Array; expiresAt: number; expiresAtMs: number };
export type DuplexPreviewEvent =
  | { type: "clear" | "failure"; sessionId: string }
  | (DuplexPreviewChunk & { type: "audio"; deliveryId: number });

export type SpokenReply = {
  reply: string;
  audio: Uint8Array;
  /** What the candidate actually said, so the transcript view is not a guess. */
  transcript?: string;
  endAfterPlayback?: boolean;
  report?: InterviewReport;
};

/** The OS privacy decision for the microphone, when the platform exposes one. */
export type MicrophoneAccess =
  | "granted"
  | "denied"
  | "not-determined"
  | "restricted"
  | "unknown";

/** A completed interview as stored on disk: the report, transcript and what produced it. */
export type StoredSession = {
  id: string;
  rubricVersionId?: string;
  model: string;
  /** True for a practice run, which is shown but never saved. */
  practice?: boolean;
  startedAt: number;
  endedAt: number;
  role: string;
  overall?: number;
  hasReport: boolean;
  turnCount: number;
  /** Full transcript, fetched on demand for a single session; omitted from
   * library listings so the whole history is not held in memory at once. */
  transcript?: Array<{ role: "interviewer" | "candidate"; text: string }>;
  /** Which provider and model handled each stage, for a privacy audit. */
  routeAudit?: SessionRouteAudit[];
  /** Client-side audio/turn metrics, when the session recorded them. */
  metrics?: ClientSessionMetrics;
  report?: InterviewReport;
};

/** One bounded page of the saved-interview library. */
export type SessionPage = {
  sessions: StoredSession[];
  total: number;
  /** Offset for the next page, or null when this was the last page. */
  nextOffset: number | null;
};

/** The in-memory interview, used to resume after a renderer crash or reload. */
export type LiveSessionSnapshot = {
  active: boolean;
  model?: string;
  brain?: InterviewBrain;
  practice?: boolean;
  rubricVersionId?: string;
  transcript: Array<{ role: "interviewer" | "candidate"; text: string }>;
  pendingEndConfirmation: boolean;
  startedAtMs?: number;
};

export type WorkspaceSummary = {
  company?: string;
  supportEmail?: string;
  profiles: Array<{ id: string; name: string; fallback: boolean }>;
  vocabulary: string[];
  defaultDurationMinutes: number;
  localOnly: boolean;
  features: Record<
    "practiceMode" | "cloudProviders" | "micTest" | "bargeIn",
    boolean
  >;
  customProfileIds: string[];
  overriddenProfileIds: string[];
  problems: string[];
};

export type ArchetypeScoreView = {
  profileId: string;
  name: string;
  score: number;
  evidence: string[];
};

export type JobClassification = {
  archetype: ArchetypeScoreView;
  alternatives: ArchetypeScoreView[];
  scores: ArchetypeScoreView[];
  title: string;
  seniority: Seniority;
  confidence: number;
  needsConfirmation: boolean;
};

export type ExtractionRequest = {
  text: string;
  model: string;
  profileId?: string;
  seniorityBand?: SeniorityBand;
  durationMinutes?: number;
  keepBiasFlagged?: string[];
  name?: string;
};

export type ExtractionView = {
  draft: RubricVersionRecord;
  issues: ExtractionIssue[];
  dropped: Array<{ name: string; reason: string }>;
  classification: JobClassification;
  seniority: Seniority;
  plan: {
    rounds: Array<{ id: string; minutes: number; style: string }>;
    minutes: number;
    followupsPerCompetency: number;
    seedDifficulty: string;
    notes: string[];
  };
};

export type { ExtractionProgress, ExtractionProgressUpdate };

export type SaveRubricInput = {
  versionId?: string;
  name: string;
  rubric: RubricVersionRecord["rubric"];
  sources: RubricVersionRecord["sources"];
  sourceText?: string;
  selection?: ProfileSelection;
};

export type DesktopApi = {
  listModels(): Promise<string[]>;
  /**
   * What this device can run: the three local services, the models installed,
   * and which one the app would pick. Never rejects — services being down is a
   * state to report, not an error.
   */
  detectStack(): Promise<LocalStackReport>;
  getWorkspace(): Promise<WorkspaceSummary>;
  /** The OS privacy decision for the microphone, when the platform exposes one. */
  getMicrophoneAccess(): Promise<MicrophoneAccess>;
  /** The live interview, so a reloaded renderer can resume it. */
  getLiveSession(): Promise<LiveSessionSnapshot>;
  /** A tiny local-model round trip with measured first-token and total time. */
  benchmark(model: string): Promise<BenchmarkResult>;
  /** Repeat the last interviewer question, synthesized again. */
  repeatQuestion(): Promise<SpokenReply>;
  /** Open a mail client addressed to the workspace support contact. */
  requestHumanSupport(sessionId?: string): Promise<boolean>;
  /** STT, LLM, TTS, and a synthetic turn with a combined verdict. */
  benchmarkAll(model: string): Promise<FullBenchmark>;
  /** Downloadable model assets, installed state, and free disk. */
  listModelAssets(): Promise<ModelStorageView>;
  /** Download or resume one asset, with progress events. */
  downloadModel(
    id: string,
    onProgress?: (progress: ModelDownloadProgress) => void,
  ): Promise<ModelStorageView>;
  /** Remove one asset and its partial file. */
  removeModel(id: string): Promise<ModelStorageView>;
  classify(text: string): Promise<JobClassification>;
  extract(
    request: ExtractionRequest,
    requestId: string,
    onProgress: (progress: ExtractionProgress) => void,
  ): Promise<ExtractionView>;
  cancelExtraction(requestId: string): Promise<boolean>;
  listRubrics(): Promise<RubricSummary[]>;
  getRubric(versionId: string): Promise<RubricVersionRecord | null>;
  saveRubric(input: SaveRubricInput): Promise<RubricVersionRecord>;
  approveRubric(versionId: string): Promise<RubricVersionRecord>;
  startSession(
    model: string,
    rubricVersionId?: string,
    practice?: boolean,
    brainProviderId?: string,
    candidateBrief?: string,
    answerMode?: AnswerMode,
  ): Promise<SpokenReply>;
  /** Developer-only preview; requires per-run consent and a trusted ASR plugin. */
  duplexAvailable?(): Promise<boolean>;
  startExperimentalDuplex?(rubricVersionId: string, consent: boolean): Promise<DuplexPreviewStart>;
  duplexFrame?(sessionId: string, frame: Float32Array): Promise<DuplexPreviewChunk | null>;
  /** Select push output for this session; duplexFrame then returns null. */
  duplexSubscribeOutput?(sessionId: string): Promise<boolean>;
  /** Acknowledge consumption or intentional discard, not audible playback. */
  duplexAckOutput?(sessionId: string, deliveryId: number): Promise<boolean>;
  duplexInterrupt?(sessionId: string): Promise<DuplexPreviewIdentity>;
  duplexResume?(sessionId: string): Promise<DuplexPreviewIdentity>;
  duplexClose?(sessionId?: string): Promise<boolean>;
  onDuplexEvent?(listener: (event: DuplexPreviewEvent) => void): () => void;
  submitAudio(audio: Uint8Array): Promise<SpokenReply>;
  submitText(text: string): Promise<SpokenReply>;
  requestEndConfirmation(): Promise<SpokenReply>;
  endSession(options?: {
    clearTranscript?: boolean;
    metrics?: ClientSessionMetrics;
  }): Promise<void>;
  listSessions(options?: {
    limit?: number;
    offset?: number;
  }): Promise<SessionPage>;
  getSession(id: string): Promise<StoredSession | null>;
  rescoreSession(id: string, model: string): Promise<StoredSession>;
  deleteSession(id: string): Promise<void>;
  /**
   * Subscribe to a deep link the user already confirmed. The main process
   * validates the link and asks before sending this event. Returns an
   * unsubscribe function.
   */
  onOpenSession(listener: (sessionId: string) => void): () => void;
  /** Prompt for a path and write the report export there. Resolves to the path, or null if cancelled. */
  saveReportExport(input: {
    filename: string;
    content: string;
  }): Promise<string | null>;
  getStorageUsage(): Promise<{
    entries: Array<{ label: string; bytes: number }>;
    totalBytes: number;
  }>;
  /** Delete every saved session and rubric. Returns false when the user cancelled. */
  purgeAll(): Promise<boolean>;
  /** Version and OS details for a support report; never transcript or keys. */
  getDiagnostics(): Promise<string>;
  getMemoryUsage(): Promise<{
    atMs: number;
    totalBytes: number;
    processes: Array<{
      pid: number;
      type: string;
      workingSetBytes: number;
      peakWorkingSetBytes: number;
    }>;
  }>;
  getPowerStatus(): Promise<{ onBattery: boolean }>;
  /** App, protocol, and data-schema versions for a compatibility check. */
  getVersionContract(): Promise<VersionContract>;
  /** Prompt for a job description file and return its text, or null if cancelled. */
  readJobDescriptionFile(): Promise<{
    filename: string;
    text: string;
  } | null>;
  /** Lists configured providers. A key is never returned: only whether one exists. */
  listProviders(): Promise<ProviderProfileView[]>;
  /** Adds or updates a provider. Pass `key` to store one in the OS keychain. */
  saveProvider(input: {
    profile: ProviderProfileInput;
    key?: string;
  }): Promise<ProviderProfileView>;
  /** Removes a provider and its stored key. */
  removeProvider(id: string): Promise<void>;
  /** True when the OS keychain can store a key on this device. */
  keychainAvailable(): Promise<boolean>;
  /** Runs a cheap test call and reports whether the provider answers. */
  testProvider(id: string): Promise<ProviderTestResult>;
  /** Checks a draft key before it is saved, and lists models or speech scopes. */
  probeProvider(input: {
    profile: ProviderProfileInput;
    key?: string;
  }): Promise<ProviderTestResult>;
};

export type { RubricSummary, RubricVersionRecord };
