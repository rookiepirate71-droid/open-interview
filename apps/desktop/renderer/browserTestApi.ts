import type {
  DesktopApi,
  ExtractionProgress,
  ExtractionRequest,
  ExtractionView,
  JobClassification,
  ModelDownloadProgress,
  ModelStorageView,
  SaveRubricInput,
  SessionPage,
  SpokenReply,
  StoredSession,
  WorkspaceSummary,
} from "../../../packages/shared/src/desktopApi";
import type {
  RubricSummary,
  RubricVersionRecord,
} from "../../../packages/shared/src/persistence";
import type { InterviewReport } from "../../../packages/shared/src/report";
import type { LocalStackReport } from "../../../packages/providers/src/detect";
import {
  browserInflator,
  extractDocumentText,
} from "../../../packages/shared/src/documentText";

type Fetcher = typeof fetch;

type ApiReply = {
  reply: string;
  audioBase64: string;
  transcript?: string;
  endAfterPlayback?: boolean;
  report?: unknown;
};

async function readJson<T>(
  fetcher: Fetcher,
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetcher(url, init);
  const body: unknown = await response.json();

  if (!response.ok) {
    const error =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `Local test server returned HTTP ${response.status}`;
    throw new Error(error);
  }
  return body as T;
}

function decodeAudio(value: string): Uint8Array {
  const decoded = atob(value);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index);
  }
  return bytes;
}

function spokenReport(value: unknown): InterviewReport {
  if (
    typeof value !== "object" ||
    value === null ||
    !("competencies" in value) ||
    !Array.isArray(value.competencies) ||
    !("summary" in value) ||
    typeof value.summary !== "string"
  ) {
    throw new Error("Local test server returned an invalid report");
  }
  return value as InterviewReport;
}

function spokenReply(reply: ApiReply): SpokenReply {
  if (
    typeof reply.reply !== "string" ||
    typeof reply.audioBase64 !== "string"
  ) {
    throw new Error("Local test server returned an invalid audio response");
  }

  const spokenReply: SpokenReply = {
    reply: reply.reply,
    audio: decodeAudio(reply.audioBase64),
  };
  if (reply.endAfterPlayback) {
    spokenReply.endAfterPlayback = true;
  }
  if (typeof reply.transcript === "string") {
    spokenReply.transcript = reply.transcript;
  }
  if (reply.report !== undefined) {
    spokenReply.report = spokenReport(reply.report);
  }
  return spokenReply;
}

export function createBrowserTestApi(
  fetcher: Fetcher = fetch,
  baseUrl = "/__test_api",
): DesktopApi {
  const extractionControllers = new Map<string, AbortController>();
  const postJson = async <T>(
    path: string,
    body: unknown,
    init: RequestInit = {},
  ): Promise<T> =>
    readJson<T>(fetcher, `${baseUrl}${path}`, {
      ...init,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  return {
    async listModels() {
      const body = await readJson<{ models: string[] }>(
        fetcher,
        `${baseUrl}/models`,
      );
      if (!Array.isArray(body.models)) {
        throw new Error("Local test server returned an invalid model list");
      }
      return body.models;
    },
    async detectStack() {
      return readJson<LocalStackReport>(fetcher, `${baseUrl}/detect-stack`);
    },
    async getWorkspace() {
      return readJson<WorkspaceSummary>(fetcher, `${baseUrl}/workspace`);
    },
    async getMicrophoneAccess() {
      return "granted" as const;
    },
    async getLiveSession() {
      return {
        active: false,
        transcript: [],
        pendingEndConfirmation: false,
      };
    },
    async benchmark(model) {
      return {
        reachable: false,
        model,
        totalMs: 0,
        bytes: 0,
        message: "The browser test has no local model.",
      };
    },
    async benchmarkAll(model) {
      return {
        startedAt: Date.now(),
        model,
        stt: { reachable: false, latencyMs: 0, detail: "No local Whisper." },
        llm: { reachable: false, latencyMs: 0, detail: "No local Ollama." },
        tts: { reachable: false, latencyMs: 0, detail: "No local Piper." },
        turn: {
          reachable: false,
          totalMs: 0,
          verdict: "unavailable",
          detail: "The browser test has no local services.",
        },
      };
    },
    async repeatQuestion() {
      return { reply: "", audio: new Uint8Array() };
    },
    async requestHumanSupport() {
      return false;
    },
    async getMemoryUsage() {
      return { atMs: Date.now(), totalBytes: 0, processes: [] };
    },
    async getPowerStatus() {
      return { onBattery: false };
    },
    async getVersionContract() {
      return {
        appVersion: "browser-test",
        protocolVersion: 1,
        dataSchemaVersion: 1,
      };
    },
    async listModelAssets(): Promise<ModelStorageView> {
      return {
        rootDir: "browser-test",
        installedBytes: 0,
        freeBytes: 0,
        assets: [],
      };
    },
    async downloadModel(
      _id: string,
      _onProgress?: (progress: ModelDownloadProgress) => void,
    ): Promise<ModelStorageView> {
      return this.listModelAssets();
    },
    async removeModel(): Promise<ModelStorageView> {
      return this.listModelAssets();
    },
    async classify(text) {
      return postJson<JobClassification>("/classify", { text });
    },
    async extract(
      request: ExtractionRequest,
      requestId: string,
      onProgress: (progress: ExtractionProgress) => void,
    ) {
      const controller = new AbortController();
      if (extractionControllers.has(requestId)) {
        throw new Error("That rubric build is already running");
      }
      extractionControllers.set(requestId, controller);
      onProgress({
        requestId,
        phase: "finding-competencies",
        completed: 0,
        total: 0,
        state: "waiting",
      });
      try {
        return await postJson<ExtractionView>(
          "/extract",
          { ...request, requestId },
          { signal: controller.signal },
        );
      } finally {
        extractionControllers.delete(requestId);
      }
    },
    async cancelExtraction(requestId: string) {
      const controller = extractionControllers.get(requestId);
      if (!controller || controller.signal.aborted) return false;
      controller.abort(new DOMException("Rubric extraction cancelled", "AbortError"));
      return true;
    },
    async listRubrics() {
      const body = await readJson<{ rubrics: RubricSummary[] }>(
        fetcher,
        `${baseUrl}/rubrics`,
      );
      if (!Array.isArray(body.rubrics)) {
        throw new Error("Local test server returned an invalid rubric list");
      }
      return body.rubrics;
    },
    async getRubric(versionId) {
      const body = await postJson<{ rubric: RubricVersionRecord | null }>(
        "/rubrics/get",
        { versionId },
      );
      return body.rubric;
    },
    async saveRubric(input: SaveRubricInput) {
      return postJson<RubricVersionRecord>("/rubrics/save", input);
    },
    async approveRubric(versionId) {
      return postJson<RubricVersionRecord>("/rubrics/approve", { versionId });
    },
    async startSession(
      model,
      rubricVersionId,
      practice,
      brainProviderId,
      candidateBrief,
    ) {
      return spokenReply(
        await postJson<ApiReply>("/start", {
          model,
          ...(rubricVersionId ? { rubricVersionId } : {}),
          ...(practice ? { practice: true } : {}),
          ...(brainProviderId ? { brainProviderId } : {}),
          ...(candidateBrief ? { candidateBrief } : {}),
        }),
      );
    },
    async submitAudio(audio) {
      const bodyBytes = new Uint8Array(audio.length);
      bodyBytes.set(audio);
      return spokenReply(
        await readJson<ApiReply>(fetcher, `${baseUrl}/submit`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: bodyBytes.buffer,
        }),
      );
    },
    async submitText(text) {
      return spokenReply(
        await postJson<ApiReply>("/submit-text", { text }),
      );
    },
    async requestEndConfirmation() {
      return spokenReply(
        await readJson<ApiReply>(fetcher, `${baseUrl}/request-end`, {
          method: "POST",
        }),
      );
    },
    async endSession(options?: {
      clearTranscript?: boolean;
      metrics?: unknown;
    }) {
      const response = await fetcher(`${baseUrl}/end`, {
        method: "POST",
        ...(options === undefined
          ? {}
          : {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(options),
            }),
      });
      if (!response.ok) {
        const body: unknown = await response.json();
        const error =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : `Local test server returned HTTP ${response.status}`;
        throw new Error(error);
      }
    },
    async listSessions(options) {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) {
        params.set("limit", String(options.limit));
      }
      if (options?.offset !== undefined) {
        params.set("offset", String(options.offset));
      }
      const query = params.toString();
      const body = await readJson<SessionPage>(
        fetcher,
        `${baseUrl}/sessions${query ? `?${query}` : ""}`,
      );
      if (!Array.isArray(body.sessions)) {
        throw new Error("Local test server returned an invalid session list");
      }
      return body;
    },
    async getSession(id) {
      const body = await postJson<{ session: StoredSession | null }>(
        "/sessions/get",
        { id },
      );
      return body.session;
    },
    async rescoreSession(id, model) {
      const body = await postJson<{ session: StoredSession }>(
        "/sessions/rescore",
        { id, model },
      );
      return body.session;
    },
    async deleteSession(id) {
      await postJson<unknown>("/sessions/delete", { id });
    },
    onOpenSession() {
      // The browser test harness has no OS protocol handler.
      return () => {};
    },
    async saveReportExport(input) {
      // There is no native save dialog in a browser, so the export is offered
      // as a download. The renderer still gets a path-like string back.
      const blob = new Blob([input.content], {
        type: input.filename.endsWith(".json")
          ? "application/json"
          : "text/markdown",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = input.filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      return input.filename;
    },
    async getStorageUsage() {
      // A browser test has no real data directory, so the usage is reported as
      // zero. The UI still renders and the controls stay reachable.
      return { entries: [], totalBytes: 0 };
    },
    async purgeAll() {
      // No data directory exists in a browser test, so nothing is ever deleted.
      return false;
    },
    async getDiagnostics() {
      return "Open Interview test build\nElectron test\nChromium test\nNode test\nOS test";
    },
    async listProviders() {
      // A browser has no OS keychain, so no cloud provider can hold a key and
      // the list is honestly empty rather than showing a provider that would
      // fail the moment it was used.
      return [];
    },
    async saveProvider() {
      throw new Error(
        "A cloud provider needs the OS keychain, which only the desktop app has.",
      );
    },
    async removeProvider() {
      // Nothing is stored, so there is nothing to remove.
    },
    async keychainAvailable() {
      return false;
    },
    async testProvider() {
      return {
        reachable: false,
        latencyMs: 0,
        message: "Provider keys are only available in the desktop app.",
      };
    },
    async probeProvider() {
      return {
        reachable: false,
        latencyMs: 0,
        message: "Provider keys are only available in the desktop app.",
      };
    },
    async readJobDescriptionFile() {
      // No native file dialog exists in a browser, so a hidden input stands in
      // for one. The picked file is read with the same extractor the main
      // process uses, so both paths accept exactly the same documents.
      return new Promise((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".pdf,.docx,.md,.markdown,.txt";
        input.style.display = "none";
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          input.remove();
          if (!file) {
            resolve(null);
            return;
          }
          const reader = new FileReader();
          reader.addEventListener("error", () =>
            reject(new Error("That file could not be read.")),
          );
          reader.addEventListener("load", () => {
            // The listener is synchronous, so the reading runs in a detached
            // async function; its result is settled through the outer promise.
            void (async () => {
              try {
                const bytes = new Uint8Array(reader.result as ArrayBuffer);
                const extracted = await extractDocumentText(
                  {
                    filename: file.name,
                    bytes,
                  },
                  browserInflator,
                );
                resolve({ filename: file.name, text: extracted.text });
              } catch (error) {
                reject(
                  error instanceof Error
                    ? error
                    : new Error("That file could not be read."),
                );
              }
            })();
          });
          reader.readAsArrayBuffer(file);
        });
        document.body.append(input);
        input.click();
      });
    },
  };
}
