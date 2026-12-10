import { contextBridge, ipcRenderer } from "electron";
import type { DuplexPreviewEvent, ExtractionProgress, ModelDownloadProgress } from "../../../packages/shared/src/desktopApi";
import type { IpcChannel } from "../../../packages/shared/src/ipcChannels";
import type { IpcEventChannel } from "../../../packages/shared/src/ipcChannels";
import type { DesktopApi } from "../../../packages/shared/src/desktopApi";

/**
 * Channel names are written literally so a static analyzer can pair each
 * `invoke` with its `ipcMain.handle`, and `satisfies` keeps every literal in
 * lockstep with the shared channel manifest at compile time.
 */
const desktopApi: DesktopApi = {
  listModels: () =>
    ipcRenderer.invoke(
      "voice:list-models" satisfies IpcChannel<"voice", "listModels">,
    ),
  detectStack: () =>
    ipcRenderer.invoke(
      "voice:detect-stack" satisfies IpcChannel<"voice", "detectStack">,
    ),
  getWorkspace: () =>
    ipcRenderer.invoke(
      "voice:workspace" satisfies IpcChannel<"voice", "workspace">,
    ),
  getMicrophoneAccess: () =>
    ipcRenderer.invoke(
      "voice:mic-access" satisfies IpcChannel<"voice", "micAccess">,
    ),
  getLiveSession: () =>
    ipcRenderer.invoke(
      "voice:live-session" satisfies IpcChannel<"voice", "liveSession">,
    ),
  benchmark: (model) =>
    ipcRenderer.invoke(
      "voice:benchmark" satisfies IpcChannel<"voice", "benchmark">,
      model,
    ),
  benchmarkAll: (model) =>
    ipcRenderer.invoke(
      "voice:benchmark-all" satisfies IpcChannel<"voice", "benchmarkAll">,
      model,
    ),
  repeatQuestion: () =>
    ipcRenderer.invoke(
      "voice:repeat" satisfies IpcChannel<"voice", "repeatQuestion">,
    ),
  requestHumanSupport: (sessionId) =>
    ipcRenderer.invoke(
      "support:human" satisfies IpcChannel<"support", "human">,
      sessionId,
    ),
  getMemoryUsage: () =>
    ipcRenderer.invoke(
      "support:memory" satisfies IpcChannel<"support", "memory">,
    ),
  getPowerStatus: () =>
    ipcRenderer.invoke(
      "support:power" satisfies IpcChannel<"support", "power">,
    ),
  getVersionContract: () =>
    ipcRenderer.invoke(
      "support:version" satisfies IpcChannel<"support", "version">,
    ),
  listModelAssets: () =>
    ipcRenderer.invoke(
      "models:assets" satisfies IpcChannel<"models", "listModelAssets">,
    ),
  downloadModel: async (id, onProgress) => {
    const channel = "models:download-progress" satisfies IpcEventChannel;
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: ModelDownloadProgress,
    ) => onProgress?.(value);
    ipcRenderer.on(channel, listener);
    try {
      return await ipcRenderer.invoke(
        "models:download" satisfies IpcChannel<"models", "downloadModel">,
        id,
      );
    } finally {
      ipcRenderer.removeListener(channel, listener);
    }
  },
  removeModel: (id) =>
    ipcRenderer.invoke(
      "models:remove" satisfies IpcChannel<"models", "removeModel">,
      id,
    ),
  classify: (text) =>
    ipcRenderer.invoke(
      "rubric:classify" satisfies IpcChannel<"rubric", "classify">,
      text,
    ),
  extract: async (request, requestId, onProgress) => {
    const channel = "rubric:extract-progress" satisfies IpcEventChannel;
    const listener = (_event: Electron.IpcRendererEvent, value: ExtractionProgress) => {
      if (value.requestId === requestId) onProgress(value);
    };
    ipcRenderer.on(channel, listener);
    try {
      return await ipcRenderer.invoke(
        "rubric:extract" satisfies IpcChannel<"rubric", "extract">,
        request,
        requestId,
      );
    } finally {
      ipcRenderer.removeListener(channel, listener);
    }
  },
  cancelExtraction: (requestId) =>
    ipcRenderer.invoke(
      "rubric:extract-cancel" satisfies IpcChannel<"rubric", "extractCancel">,
      requestId,
    ),
  listRubrics: () =>
    ipcRenderer.invoke("rubric:list" satisfies IpcChannel<"rubric", "list">),
  getRubric: (versionId) =>
    ipcRenderer.invoke(
      "rubric:get" satisfies IpcChannel<"rubric", "get">,
      versionId,
    ),
  saveRubric: (input) =>
    ipcRenderer.invoke(
      "rubric:save" satisfies IpcChannel<"rubric", "save">,
      input,
    ),
  approveRubric: (versionId) =>
    ipcRenderer.invoke(
      "rubric:approve" satisfies IpcChannel<"rubric", "approve">,
      versionId,
    ),
  duplexAvailable: () => ipcRenderer.invoke("duplex:available" satisfies IpcChannel<"duplex", "available">),
  startExperimentalDuplex: (rubricVersionId, consent) =>
    ipcRenderer.invoke("duplex:start" satisfies IpcChannel<"duplex", "start">, rubricVersionId, consent),
  duplexFrame: (sessionId, frame) =>
    ipcRenderer.invoke("duplex:frame" satisfies IpcChannel<"duplex", "frame">, sessionId, frame),
  duplexSubscribeOutput: (sessionId) =>
    ipcRenderer.invoke("duplex:subscribe-output" satisfies IpcChannel<"duplex", "subscribeOutput">, sessionId),
  duplexAckOutput: (sessionId, deliveryId) =>
    ipcRenderer.invoke("duplex:ack-output" satisfies IpcChannel<"duplex", "ackOutput">, sessionId, deliveryId),
  duplexInterrupt: (sessionId) =>
    ipcRenderer.invoke("duplex:interrupt" satisfies IpcChannel<"duplex", "interrupt">, sessionId),
  duplexResume: (sessionId) =>
    ipcRenderer.invoke("duplex:resume" satisfies IpcChannel<"duplex", "resume">, sessionId),
  duplexClose: (sessionId) =>
    sessionId === undefined
      ? ipcRenderer.invoke("duplex:close" satisfies IpcChannel<"duplex", "close">)
      : ipcRenderer.invoke("duplex:close" satisfies IpcChannel<"duplex", "close">, sessionId),
  onDuplexEvent: (listener) => {
    const channel = "duplex:event" satisfies IpcEventChannel;
    const handler = (_event: Electron.IpcRendererEvent, value: DuplexPreviewEvent) => {
      if (!value || typeof value.sessionId !== "string") return;
      if (value.type === "clear" || value.type === "failure") listener(value);
      else if (value.type === "audio" && value.pcm instanceof Float32Array &&
               Number.isSafeInteger(value.deliveryId) && value.deliveryId > 0 &&
               Number.isSafeInteger(value.turnId) && value.turnId >= 0 &&
               Number.isSafeInteger(value.version) && value.version >= 0 &&
               Number.isFinite(value.expiresAt) && value.expiresAtMs === value.expiresAt * 1000) listener(value);
    };
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
  startSession: (model, rubricVersionId, practice, brainProviderId, candidateBrief, answerMode) =>
    ipcRenderer.invoke(
      "voice:start" satisfies IpcChannel<"voice", "start">,
      model,
      rubricVersionId,
      practice,
      brainProviderId,
      candidateBrief,
      answerMode,
    ),
  submitAudio: (audio) =>
    ipcRenderer.invoke("voice:submit" satisfies IpcChannel<"voice", "submit">, audio),
  submitText: (text) =>
    ipcRenderer.invoke(
      "voice:submit-text" satisfies IpcChannel<"voice", "submitText">,
      text,
    ),
  requestEndConfirmation: () =>
    ipcRenderer.invoke(
      "voice:request-end" satisfies IpcChannel<"voice", "requestEnd">,
    ),
  endSession: (options) =>
    ipcRenderer.invoke(
      "voice:end" satisfies IpcChannel<"voice", "end">,
      options,
    ),
  listSessions: (options) =>
    ipcRenderer.invoke(
      "sessions:list" satisfies IpcChannel<"sessions", "list">,
      options,
    ),
  getSession: (id) =>
    ipcRenderer.invoke("sessions:get" satisfies IpcChannel<"sessions", "get">, id),
  rescoreSession: (id, model) =>
    ipcRenderer.invoke(
      "sessions:rescore" satisfies IpcChannel<"sessions", "rescore">,
      id,
      model,
    ),
  deleteSession: (id) =>
    ipcRenderer.invoke(
      "sessions:delete" satisfies IpcChannel<"sessions", "delete">,
      id,
    ),
  onOpenSession: (listener) => {
    const channel = "deep-link:open-session" satisfies IpcEventChannel;
    const handler = (
      _event: Electron.IpcRendererEvent,
      sessionId: unknown,
    ) => {
      if (typeof sessionId === "string") listener(sessionId);
    };
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
  saveReportExport: (input) =>
    ipcRenderer.invoke("report:save" satisfies IpcChannel<"report", "save">, input),
  getStorageUsage: () =>
    ipcRenderer.invoke("storage:usage" satisfies IpcChannel<"storage", "usage">),
  purgeAll: () =>
    ipcRenderer.invoke("storage:purge" satisfies IpcChannel<"storage", "purge">),
  getDiagnostics: () =>
    ipcRenderer.invoke(
      "support:diagnostics" satisfies IpcChannel<"support", "diagnostics">,
    ),
  readJobDescriptionFile: () =>
    ipcRenderer.invoke("jd:read" satisfies IpcChannel<"jd", "read">),
  listProviders: () =>
    ipcRenderer.invoke(
      "providers:list" satisfies IpcChannel<"providers", "list">,
    ),
  saveProvider: (input) =>
    ipcRenderer.invoke(
      "providers:save" satisfies IpcChannel<"providers", "save">,
      input,
    ),
  removeProvider: (id) =>
    ipcRenderer.invoke(
      "providers:remove" satisfies IpcChannel<"providers", "remove">,
      id,
    ),
  keychainAvailable: () =>
    ipcRenderer.invoke(
      "providers:keychain" satisfies IpcChannel<"providers", "keychain">,
    ),
  testProvider: (id) =>
    ipcRenderer.invoke(
      "providers:test" satisfies IpcChannel<"providers", "test">,
      id,
    ),
  probeProvider: (input) =>
    ipcRenderer.invoke(
      "providers:probe" satisfies IpcChannel<"providers", "probe">,
      input,
    ),
};

contextBridge.exposeInMainWorld("openChakra", desktopApi);
