import { afterEach, describe, expect, it } from "vitest";
import type { InterviewReport } from "../../../packages/shared/src/report";
import type { ExtractionRequest, ExtractionView } from "../../../packages/shared/src/desktopApi";
import { createDevTestServer } from "./devTestServer";

const allowedOrigin = "http://127.0.0.1:5173";
const servers: Array<ReturnType<typeof createDevTestServer>> = [];

async function startTestServer(
  report?: InterviewReport,
  extractHandler?: (
    request: ExtractionRequest,
    options?: { signal?: AbortSignal },
  ) => Promise<ExtractionView>,
) {
  const calls: string[] = [];
  const endBodies: unknown[] = [];
  const server = createDevTestServer({
    allowedOrigins: [allowedOrigin],
    handlers: {
      async listModels() {
        return ["llama3.2:latest"];
      },
      async detectStack() {
        return {
          device: {
            platform: "win32",
            arch: "x64",
            cpuCores: 8,
            cpuModel: "Test CPU",
            totalMemoryBytes: 16 * 1024 ** 3,
            freeMemoryBytes: 8 * 1024 ** 3,
            avx: "avx2",
            gpu: { status: "unknown" },
          },
          services: [],
          models: [],
          ranked: [],
          recommendedModel: null,
          ready: false,
        };
      },
      async getWorkspace() {
        return {
          profiles: [{ id: "general", name: "General", fallback: true }],
          vocabulary: ["ledger"],
          defaultDurationMinutes: 30,
          localOnly: true,
          features: {
            practiceMode: true,
            cloudProviders: false,
            micTest: true,
            bargeIn: true,
          },
          customProfileIds: [],
          overriddenProfileIds: [],
          problems: [],
        };
      },
      async classify() {
        return {
          archetype: {
            profileId: "general",
            name: "General",
            score: 0,
            evidence: [],
          },
          alternatives: [],
          scores: [],
          title: "Basket Weaver",
          seniority: {
            band: "mid" as const,
            level: "mid" as const,
            title: "Basket Weaver",
            terms: [],
          },
          confidence: 0,
          needsConfirmation: true,
        };
      },
      async extract(request, options) {
        if (extractHandler) return extractHandler(request, options);
        throw new Error("extraction is not available in this test server");
      },
      async listRubrics() {
        return [];
      },
      async getRubric() {
        return null;
      },
      async saveRubric() {
        throw new Error("saving is not available in this test server");
      },
      async approveRubric() {
        throw new Error("approval is not available in this test server");
      },
      async startSession(model) {
        calls.push(`start:${model}`);
        return { reply: "Opening question", audio: new Uint8Array([9, 8, 7]) };
      },
      async submitAudio(audio) {
        calls.push(`submit:${audio.byteLength}`);
        return {
          reply: "Thanks. The interview is ending now.",
          audio: new Uint8Array([6, 5, 4]),
          endAfterPlayback: true,
          ...(report ? { report } : {}),
        };
      },
      async requestEndConfirmation() {
        calls.push("request-end");
        return {
          reply: "Are you sure you want to end the interview?",
          audio: new Uint8Array([3, 2, 1]),
        };
      },
      async submitText(text) {
        calls.push(`submit-text:${text}`);
        return {
          reply: "Thanks. What changed after that?",
          audio: new Uint8Array([2, 4, 6]),
        };
      },
      async endSession(options?: unknown) {
        calls.push("end");
        endBodies.push(options);
      },
      async listSessions() {
        calls.push("sessions");
        return { sessions: [], total: 0, nextOffset: null };
      },
      async getSession(id: string) {
        calls.push(`session:${id}`);
        return null;
      },
      async deleteSession(id: string) {
        calls.push(`delete:${id}`);
      },
    },
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port");
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, calls, endBodies };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

describe("development browser test server", () => {
  it("aborts an in-flight local extraction when the browser disconnects", async () => {
    let markStarted!: (signal: AbortSignal) => void;
    const started = new Promise<AbortSignal>((resolve) => {
      markStarted = resolve;
    });
    const { baseUrl } = await startTestServer(undefined, async (_request, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error("The extraction handler did not receive a signal");
      markStarted(signal);
      return await new Promise<ExtractionView>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const controller = new AbortController();
    const pending = fetch(`${baseUrl}/extract`, {
      method: "POST",
      headers: { origin: allowedOrigin, "content-type": "application/json" },
      body: JSON.stringify({ text: "job description", model: "local-test" }),
      signal: controller.signal,
    });
    const extractionSignal = await started;
    const aborted = new Promise<void>((resolve) => {
      if (extractionSignal.aborted) {
        resolve();
      } else {
        extractionSignal.addEventListener("abort", () => resolve(), { once: true });
      }
    });

    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await aborted;
    expect(extractionSignal.aborted).toBe(true);
  });

  it("serves the saved-interview routes the browser view bootstraps from", async () => {
    // The browser test view reads the session library during bootstrap. A 404
    // here rejects that bootstrap, so models and workspace never load and the
    // view cannot start an interview at all.
    const { baseUrl, calls } = await startTestServer();
    const headers = { origin: allowedOrigin };

    const listed = await fetch(`${baseUrl}/sessions`, { headers });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      sessions: [],
      total: 0,
      nextOffset: null,
    });

    const got = await fetch(`${baseUrl}/sessions/get`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ id: "session-1" }),
    });
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({ session: null });

    const deleted = await fetch(`${baseUrl}/sessions/delete`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ id: "session-1" }),
    });
    expect(deleted.status).toBe(200);

    expect(calls).toContain("sessions");
    expect(calls).toContain("session:session-1");
    expect(calls).toContain("delete:session-1");
  });

  it("rejects a session request with no id rather than guessing", async () => {
    const { baseUrl } = await startTestServer();

    const response = await fetch(`${baseUrl}/sessions/get`, {
      method: "POST",
      headers: { origin: allowedOrigin, "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("session id");
  });

  it("forwards browser voice actions to the local interview handlers", async () => {
    const { baseUrl, calls } = await startTestServer();
    const headers = { origin: allowedOrigin };

    const models = await fetch(`${baseUrl}/models`, { headers });
    expect(await models.json()).toEqual({ models: ["llama3.2:latest"] });

    const started = await fetch(`${baseUrl}/start`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ model: "llama3.2:latest" }),
    });
    expect(await started.json()).toEqual({
      reply: "Opening question",
      audioBase64: "CQgH",
    });

    const submitted = await fetch(`${baseUrl}/submit`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/octet-stream" },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(await submitted.json()).toEqual({
      reply: "Thanks. The interview is ending now.",
      audioBase64: "BgUE",
      endAfterPlayback: true,
    });

    const endPrompt = await fetch(`${baseUrl}/request-end`, {
      method: "POST",
      headers,
    });
    expect(await endPrompt.json()).toEqual({
      reply: "Are you sure you want to end the interview?",
      audioBase64: "AwIB",
    });

    const ended = await fetch(`${baseUrl}/end`, {
      method: "POST",
      headers,
    });
    expect(ended.status).toBe(204);
    expect(calls).toEqual([
      "start:llama3.2:latest",
      "submit:3",
      "request-end",
      "end",
    ]);
  });

  it("forwards the renderer's metrics with the end request", async () => {
    const { baseUrl, endBodies } = await startTestServer();
    const metrics = {
      audioLevelPeak: 0,
      audioLevelAverage: 0,
      deviceChanges: 0,
      reconnects: 0,
      droppedTurns: 0,
      turnCount: 1,
      turnLatencyP50Ms: 240,
      turnLatencyP95Ms: 240,
    };

    const ended = await fetch(`${baseUrl}/end`, {
      method: "POST",
      headers: { origin: allowedOrigin, "content-type": "application/json" },
      body: JSON.stringify({ clearTranscript: false, metrics }),
    });

    expect(ended.status).toBe(204);
    expect(endBodies).toEqual([{ clearTranscript: false, metrics }]);
  });

  it("sends the interview report to the browser test view with the closing reply", async () => {
    const report: InterviewReport = {
      role: "Backend engineer",
      level: "mid",
      overall: 3.4,
      competencies: [
        {
          competencyId: "system-design",
          competencyName: "System design",
          weight: 35,
          covered: false,
          answerCount: 0,
        },
      ],
      uncoveredMustCover: ["system-design"],
      summary: "Here is how the interview went.",
    };
    const { baseUrl } = await startTestServer(report);

    const submitted = await fetch(`${baseUrl}/submit`, {
      method: "POST",
      headers: {
        origin: allowedOrigin,
        "content-type": "application/octet-stream",
      },
      body: new Uint8Array([1, 2, 3]),
    });

    expect(await submitted.json()).toEqual({
      reply: "Thanks. The interview is ending now.",
      audioBase64: "BgUE",
      endAfterPlayback: true,
      report,
    });
  });

  it("accepts a typed answer when speech is not available", async () => {
    const { baseUrl, calls } = await startTestServer();

    const submitted = await fetch(`${baseUrl}/submit-text`, {
      method: "POST",
      headers: { origin: allowedOrigin, "content-type": "application/json" },
      body: JSON.stringify({ text: "We indexed the column" }),
    });

    expect(await submitted.json()).toEqual({
      reply: "Thanks. What changed after that?",
      audioBase64: "AgQG",
    });
    expect(calls).toEqual(["submit-text:We indexed the column"]);
  });

  it("rejects an empty typed answer", async () => {
    const { baseUrl } = await startTestServer();

    const response = await fetch(`${baseUrl}/submit-text`, {
      method: "POST",
      headers: { origin: allowedOrigin, "content-type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });

    expect(response.status).toBe(400);
  });

  it("rejects state-changing requests from other origins", async () => {
    const { baseUrl } = await startTestServer();

    const response = await fetch(`${baseUrl}/end`, {
      method: "POST",
      headers: { origin: "https://example.com" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Browser test requests must come from the local dev app",
    });
  });

  it("rejects reads from other origins too", async () => {
    const { baseUrl } = await startTestServer();

    const response = await fetch(`${baseUrl}/models`, {
      headers: { origin: "https://example.com" },
    });

    expect(response.status).toBe(403);
  });

  it("serves the app's own same-origin reads, which carry no Origin header", async () => {
    const { baseUrl } = await startTestServer();

    // A same-origin GET from the browser app has no Origin header at all, so
    // requiring one would stop the app listing its models and rubrics.
    const response = await fetch(`${baseUrl}/models`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: ["llama3.2:latest"] });
  });
});
