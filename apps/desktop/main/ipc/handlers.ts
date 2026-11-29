import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { release } from "node:os";
import { app, powerMonitor, powerSaveBlocker, shell } from "electron";
import { detectLocalStack } from "../../../../packages/providers/src/detect";
import { benchmarkOllama } from "../../../../packages/providers/src/benchmark";
import { benchmarkAll } from "../../../../packages/providers/src/benchmarkAll";
import { listLocalOllamaModels, createLocalScorer } from "../../../../packages/providers/src/localProviders";
import type { LocalStackReport } from "../../../../packages/providers/src/detect";
import type {
  ExtractionRequest,
  ExtractionView,
  JobClassification,
  ExtractionProgressUpdate,
  ProviderProfileView,
  ProviderTestResult,
  SessionPage,
  SpokenReply,
  StoredSession,
  MicrophoneAccess,
  LiveSessionSnapshot,
  BenchmarkResult,
  FullBenchmark,
  ModelDownloadProgress,
  ModelStorageView,
  WorkspaceSummary,
} from "../../../../packages/shared/src/desktopApi";
import type {
  RubricSummary,
  RubricVersionRecord,
} from "../../../../packages/shared/src/persistence";
import {
  extractDocumentText,
  nodeInflator,
} from "../../../../packages/shared/src/documentText";
import { validateClientSessionMetrics } from "../../../../packages/shared/src/sessionMetrics";
import {
  dataSchemaVersion,
  protocolVersion,
  type VersionContract,
} from "../../../../packages/shared/src/versioning";
import type { WebContents } from "electron";
import type { AppComposition } from "../composition";
import { readDeviceProfile } from "../deviceProfile";
import { formatDiagnostics } from "../diagnostics";
import { createInterviewPowerBlocker } from "../interviewPowerBlocker";
import { readProcessMemory } from "../memoryMonitor";
import { validateKey, validateProviderProfile } from "../providerValidation";
import { systemProxyFetch } from "../systemFetch";
import { probeProvider } from "../providerProbe";
import {
  showMessageBoxFor,
  showOpenDialogFor,
  showSaveDialogFor,
} from "../dialogs";
import { requireObject, validateSaveRubricInput } from "./validation";

type DialogEvent = { sender: WebContents };

/**
 * The validated surface behind IPC registration and the browser test server.
 * Every method accepts `unknown` where the renderer is the source, so input
 * validation stays next to the operation it protects.
 */
export type DesktopHandlers = {
  listModels(): Promise<string[]>;
  detectStack(): Promise<LocalStackReport>;
  getWorkspace(): Promise<WorkspaceSummary>;
  getMicrophoneAccess(): Promise<MicrophoneAccess>;
  getLiveSession(): Promise<LiveSessionSnapshot>;
  benchmark(model: unknown): Promise<BenchmarkResult>;
  benchmarkAll(model: unknown): Promise<FullBenchmark>;
  repeatQuestion(): Promise<SpokenReply>;
  requestHumanSupport(sessionId: unknown): Promise<boolean>;
  listModelAssets(): Promise<ModelStorageView>;
  downloadModel(
    id: unknown,
    onProgress?: (progress: ModelDownloadProgress) => void,
  ): Promise<ModelStorageView>;
  removeModel(id: unknown): Promise<ModelStorageView>;
  classify(text: unknown): Promise<JobClassification>;
  extract(
    request: unknown,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: ExtractionProgressUpdate) => void;
    },
  ): Promise<ExtractionView>;
  listRubrics(): Promise<RubricSummary[]>;
  getRubric(versionId: unknown): Promise<RubricVersionRecord | null>;
  saveRubric(input: unknown): Promise<RubricVersionRecord>;
  approveRubric(versionId: unknown): Promise<RubricVersionRecord>;
  startSession(
    model: unknown,
    rubricVersionId?: unknown,
    practice?: unknown,
    brainProviderId?: unknown,
    candidateBrief?: unknown,
    answerMode?: unknown,
  ): Promise<SpokenReply>;
  submitAudio(audio: unknown): Promise<SpokenReply>;
  submitText(text: unknown): Promise<SpokenReply>;
  requestEndConfirmation(): Promise<SpokenReply>;
  endSession(options?: unknown): Promise<void>;
  listSessions(options?: unknown): Promise<SessionPage>;
  getSession(id: unknown): Promise<StoredSession | null>;
  rescoreSession(id: unknown, model: unknown): Promise<StoredSession>;
  deleteSession(id: unknown): Promise<void>;
  saveReport(event: DialogEvent, input: unknown): Promise<string | null>;
  getStorageUsage(): Promise<{
    entries: Array<{ label: string; bytes: number }>;
    totalBytes: number;
  }>;
  purgeAll(event: DialogEvent): Promise<boolean>;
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
  getVersionContract(): Promise<VersionContract>;
  readJobDescription(
    event: DialogEvent,
  ): Promise<{ filename: string; text: string } | null>;
  listProviders(): Promise<ProviderProfileView[]>;
  keychainAvailable(): Promise<boolean>;
  saveProvider(input: unknown): Promise<ProviderProfileView>;
  removeProvider(id: unknown): Promise<void>;
  testProvider(id: unknown): Promise<ProviderTestResult>;
  probeProviderDraft(input: unknown): Promise<ProviderTestResult>;
};

function requireNonEmptyString(value: unknown, message: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(message);
  }
  return value;
}

export function createHandlers(services: AppComposition): DesktopHandlers {
  const {
    providerOptions,
    rubricService,
    sessionService,
    providerStore,
    modelStore,
    storage,
    interview,
    refreshProviders,
  } = services;

  const powerBlocker = createInterviewPowerBlocker(powerSaveBlocker);

  return {
    listModels: () => listLocalOllamaModels(providerOptions),

    /**
     * Everything this device can run, and which one it should run.
     *
     * Separate from `listModels` because that one answers "what is installed"
     * for the picker, while this answers "is this device ready, and why not if
     * it isn't" - including speech recognition and speech output, which the
     * picker knows nothing about.
     *
     * Never throws: detection runs at startup, and a stack of local services
     * that are simply not running is a normal state to report, not an error.
     */
    detectStack: async () => {
      try {
        return await detectLocalStack({
          ...providerOptions,
          device: await readDeviceProfile(),
        });
      } catch (error) {
        // A malformed service URL is the one case worth surfacing, and it is a
        // configuration problem rather than a missing service.
        return {
          device: await readDeviceProfile(),
          services: [],
          models: [],
          ranked: [],
          recommendedModel: null,
          ready: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },

    getWorkspace: async () => rubricService.workspaceSummary(),

    getMicrophoneAccess: async (): Promise<MicrophoneAccess> => {
      try {
        const { systemPreferences } = await import("electron");
        return systemPreferences.getMediaAccessStatus("microphone");
      } catch {
        // Older Windows versions and unsupported platforms have no status.
        return "unknown";
      }
    },

    getLiveSession: async (): Promise<LiveSessionSnapshot> => {
      const snapshot = services.interview.snapshot();
      return {
        active: snapshot.active,
        ...(snapshot.model ? { model: snapshot.model } : {}),
        ...(snapshot.practice ? { practice: true } : {}),
        ...(snapshot.rubricVersionId
          ? { rubricVersionId: snapshot.rubricVersionId }
          : {}),
        transcript: snapshot.transcript.map((message) => ({
          role: message.role,
          text: message.content,
        })),
        pendingEndConfirmation: snapshot.pendingEndConfirmation,
        ...(snapshot.startedAtMs ? { startedAtMs: snapshot.startedAtMs } : {}),
      };
    },

    benchmark: async (model) => {
      const name = requireNonEmptyString(model, "Choose a model first");
      return benchmarkOllama({
        model: name,
        ...(providerOptions.ollamaUrl
          ? { baseUrl: providerOptions.ollamaUrl }
          : {}),
      });
    },

    benchmarkAll: async (model) => {
      const name = requireNonEmptyString(model, "Choose a model first");
      return benchmarkAll({
        model: name,
        ...providerOptions,
      });
    },

    repeatQuestion: () => interview.repeatLastQuestion(),

    requestHumanSupport: async (sessionId) => {
      const email = services.workspace.supportEmail;
      if (!email) {
        throw new Error(
          "This workspace has no support contact configured. Ask your administrator.",
        );
      }
      const id = typeof sessionId === "string" && sessionId.trim() ? sessionId : "live";
      const subject = encodeURIComponent("Interview support request");
      const body = encodeURIComponent(
        `Please help with my interview.\n\nSession: ${id}\nApp version: ${app.getVersion()}\nPlatform: ${process.platform}`,
      );
      await shell.openExternal(`mailto:${email}?subject=${subject}&body=${body}`);
      return true;
    },

    listModelAssets: () => modelStore.list(),

    downloadModel: async (id, onProgress) => {
      const assetId = requireNonEmptyString(id, "Choose a model to download");
      await modelStore.download(assetId, { onProgress });
      return modelStore.list();
    },

    removeModel: async (id) => {
      const assetId = requireNonEmptyString(id, "Choose a model to remove");
      return modelStore.remove(assetId);
    },

    classify: async (text) => {
      if (typeof text !== "string" || !text.trim()) {
        throw new Error("Paste a job description first");
      }
      return rubricService.classify(text);
    },

    extract: (request, options) => {
      const input = requireObject(request, "That extraction request is not valid");
      if (typeof input.text !== "string" || typeof input.model !== "string") {
        throw new Error("That extraction request is not valid");
      }
      return rubricService.extract(input as unknown as ExtractionRequest, options);
    },

    listRubrics: () => rubricService.listRubrics(),

    getRubric: (versionId) => {
      if (typeof versionId !== "string" || !versionId) {
        throw new Error("That rubric reference is not valid");
      }
      return rubricService.getRubric(versionId);
    },

    saveRubric: (input) =>
      rubricService.saveRubric(validateSaveRubricInput(input)),

    approveRubric: (versionId) => {
      if (typeof versionId !== "string" || !versionId) {
        throw new Error("That rubric reference is not valid");
      }
      return rubricService.approveRubric(versionId);
    },

    startSession: async (
      model,
      rubricVersionId,
      practice,
      brainProviderId,
      candidateBrief,
      answerMode,
    ) => {
      const reply = await interview.startSession(model, rubricVersionId, {
        practice: practice === true,
        ...(typeof brainProviderId === "string" && brainProviderId.trim()
          ? { brainProviderId: brainProviderId.trim() }
          : {}),
        ...(typeof candidateBrief === "string" && candidateBrief.trim()
          ? { candidateBrief: candidateBrief.trim() }
          : {}),
        ...(answerMode === "text" || answerMode === "voice" ? { answerMode } : {}),
      });
      powerBlocker.start();
      return reply;
    },

    submitAudio: (audio) => interview.submitAudio(audio),

    submitText: (text) => interview.submitText(text),

    requestEndConfirmation: () => interview.requestEndConfirmation(),

    endSession: async (options) => {
      const clearTranscript =
        typeof options === "object" &&
        options !== null &&
        (options as { clearTranscript?: unknown }).clearTranscript === true;
      const metricsInput =
        typeof options === "object" && options !== null
          ? (options as { metrics?: unknown }).metrics
          : undefined;
      const metrics = validateClientSessionMetrics(metricsInput);
      if (metricsInput !== undefined && metrics === undefined) {
        // Diagnostics must never be load-bearing: a payload the runtime rules
        // refuse is dropped so the interview still ends and is saved, and this
        // line is the only trace it leaves. Content-free by design — no field
        // values, nothing candidate-shaped. The report hides a missing metrics
        // block, so without this line a shape regression is invisible.
        console.warn("session metrics rejected");
      }
      try {
        await interview.endSession({
          clearTranscript,
          ...(metrics ? { metrics } : {}),
        });
      } finally {
        powerBlocker.stop();
      }
    },

    listSessions: (options) => {
      const page =
        typeof options === "object" && options !== null
          ? (options as { limit?: unknown; offset?: unknown })
          : {};
      return sessionService.list({
        ...(typeof page.limit === "number" ? { limit: page.limit } : {}),
        ...(typeof page.offset === "number" ? { offset: page.offset } : {}),
      });
    },

    getSession: (id) => {
      if (typeof id !== "string") {
        throw new Error("A session id is required");
      }
      return sessionService.get(id);
    },

    rescoreSession: async (id, model) => {
      const sessionId = requireNonEmptyString(id, "Choose an interview");
      const name = requireNonEmptyString(model, "Choose a model first");
      return sessionService.rescore(
        sessionId,
        name,
        createLocalScorer({ model: name, ...providerOptions }),
      );
    },

    deleteSession: (id) => {
      if (typeof id !== "string") {
        throw new Error("A session id is required");
      }
      return sessionService.remove(id);
    },

    saveReport: async (event, input) => {
      const body = requireObject(
        input,
        "A filename and content are required to save a report",
      );
      const filename = body.filename;
      const content = body.content;
      if (typeof filename !== "string" || typeof content !== "string") {
        throw new Error("A filename and content are required to save a report");
      }
      const result = await showSaveDialogFor(event, {
        defaultPath: filename,
        filters: filename.endsWith(".json")
          ? [{ name: "JSON", extensions: ["json"] }]
          : [{ name: "Markdown", extensions: ["md"] }],
      });
      if (result.canceled || !result.filePath) {
        return null;
      }
      await writeFile(result.filePath, content, "utf8");
      return result.filePath;
    },

    getStorageUsage: () => storage.usage(),

    purgeAll: async (event) => {
      // Purging deletes every saved session and rubric, so it is confirmed in a
      // native dialog rather than from the renderer alone.
      const choice = await showMessageBoxFor(event, {
        type: "warning",
        buttons: ["Delete everything", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        message: "Delete all saved interviews and rubrics?",
        detail:
          "This removes every saved session, transcript, report and rubric from this device. It cannot be undone.",
      });
      if (choice.response !== 0) {
        return false;
      }
      await storage.purgeAll();
      return true;
    },

    getDiagnostics: async () =>
      formatDiagnostics({
        appVersion: app.getVersion(),
        electron: process.versions.electron ?? "unknown",
        chromium: process.versions.chrome ?? "unknown",
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        release: release(),
      }),

    getMemoryUsage: async () => readProcessMemory(app.getAppMetrics()),

    getPowerStatus: async () => ({
      onBattery: powerMonitor.isOnBatteryPower(),
    }),

    getVersionContract: async () => ({
      appVersion: app.getVersion(),
      protocolVersion,
      dataSchemaVersion,
    }),

    readJobDescription: async (event) => {
      const result = await showOpenDialogFor(event, {
        properties: ["openFile"],
        filters: [
          {
            name: "Documents",
            extensions: ["pdf", "docx", "md", "markdown", "txt"],
          },
        ],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      const path = result.filePaths[0];
      const bytes = await readFile(path);
      // Extraction is pure, so the failure message is a plain one the renderer
      // can show directly beside the paste box.
      const extracted = await extractDocumentText(
        {
          filename: basename(path),
          bytes: new Uint8Array(bytes),
        },
        nodeInflator,
      );
      return { filename: basename(path), text: extracted.text };
    },

    listProviders: () => providerStore.list(),

    keychainAvailable: async () => {
      // The renderer needs to know whether a key can be stored at all, so it
      // can say so instead of offering a box that would only fail.
      const { safeStorage } = await import("electron");
      return safeStorage.isEncryptionAvailable();
    },

    saveProvider: async (input) => {
      const body = requireObject(
        input,
        "A provider and an optional key are required",
      );
      const profile = validateProviderProfile(body.profile);
      const key = validateKey(body.key);
      const saved = await providerStore.save(profile, key);
      await refreshProviders();
      return saved;
    },

    removeProvider: async (id) => {
      await providerStore.remove(
        requireNonEmptyString(id, "A provider id is required"),
      );
      await refreshProviders();
    },

    testProvider: async (id) => {
      const providerId = requireNonEmptyString(id, "A provider id is required");
      const profile = (await providerStore.list()).find(
        (entry) => entry.id === providerId,
      );
      if (!profile) {
        throw new Error("That provider is not configured");
      }
      // A model list is the cheapest call that proves the URL and the key work,
      // and its round trip is the latency the user sees before committing.
      const key = await providerStore.keyFor(providerId);
      return probeProvider(profile, key, { fetcher: systemProxyFetch });
    },
    probeProviderDraft: async (input) => {
      const body = requireObject(
        input,
        "A provider and an optional key are required",
      );
      const profile = validateProviderProfile(body.profile);
      const key = validateKey(body.key);
      // Nothing is persisted: this is the pre-save key check.
      return probeProvider(profile, key, { fetcher: systemProxyFetch });
    },
  };
}
