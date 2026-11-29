import { createServer, type IncomingMessage, type Server } from "node:http";
import type {
  ExtractionRequest,
  ExtractionView,
  JobClassification,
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
import type { LocalStackReport } from "../../../packages/providers/src/detect";

type DevTestHandlers = {
  listModels(): Promise<string[]>;
  detectStack(): Promise<LocalStackReport>;
  getWorkspace(): Promise<WorkspaceSummary>;
  classify(text: string): Promise<JobClassification>;
  extract(
    request: ExtractionRequest,
    options?: { signal?: AbortSignal },
  ): Promise<ExtractionView>;
  listRubrics(): Promise<RubricSummary[]>;
  getRubric(versionId: string): Promise<RubricVersionRecord | null>;
  saveRubric(input: SaveRubricInput): Promise<RubricVersionRecord>;
  approveRubric(versionId: string): Promise<RubricVersionRecord>;
  startSession(
    model: string,
    rubricVersionId?: string,
    practice?: boolean,
    brainProviderId?: string,
  ): Promise<SpokenReply>;
  submitAudio(audio: Uint8Array): Promise<SpokenReply>;
  submitText(text: string): Promise<SpokenReply>;
  requestEndConfirmation(): Promise<SpokenReply>;
  endSession(options?: unknown): Promise<void>;
  listSessions(options?: {
    limit?: number;
    offset?: number;
  }): Promise<SessionPage>;
  getSession(id: string): Promise<StoredSession | null>;
  deleteSession(id: string): Promise<void>;
};

type DevTestServerOptions = {
  allowedOrigins: string[];
  handlers: DevTestHandlers;
};

class RequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

function writeJson(
  response: import("node:http").ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const contentLength = Number(request.headers["content-length"] ?? 0);
  if (contentLength > maxBytes) {
    throw new RequestError("Request body exceeds the local size limit", 413);
  }

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > maxBytes) {
      throw new RequestError("Request body exceeds the local size limit", 413);
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, length);
}

function encodeReply(reply: SpokenReply) {
  const encoded = {
    reply: reply.reply,
    audioBase64: Buffer.from(reply.audio).toString("base64"),
    ...(reply.transcript === undefined ? {} : { transcript: reply.transcript }),
  };
  return {
    ...encoded,
    ...(reply.endAfterPlayback ? { endAfterPlayback: true } : {}),
    ...(reply.report ? { report: reply.report } : {}),
  };
}

async function readJsonBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new RequestError("Expected a JSON request body", 415);
  }
  try {
    return JSON.parse((await readBody(request, maxBytes)).toString("utf8"));
  } catch (error) {
    if (error instanceof RequestError) {
      throw error;
    }
    throw new RequestError("Invalid JSON request body", 400);
  }
}

function requireObjectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RequestError("Expected a JSON object", 400);
  }
  return body as Record<string, unknown>;
}

function isLocalHostHeader(host: string): boolean {
  const hostname = host.replace(/:\d+$/, "");
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

async function handleRequest(
  request: IncomingMessage,
  response: import("node:http").ServerResponse,
  options: DevTestServerOptions,
): Promise<void> {
  const origin = request.headers.origin;
  // A cross-origin request must name a known origin. A same-origin GET carries
  // no Origin header at all, so demanding one would break the app's own
  // bootstrap reads; the loopback Host check below is what those rely on, and a
  // hostile page still has to send an Origin to reach this port.
  const host = request.headers.host;
  if (
    (origin !== undefined && !options.allowedOrigins.includes(origin)) ||
    (host !== undefined && !isLocalHostHeader(host))
  ) {
    writeJson(response, 403, {
      error: "Browser test requests must come from the local dev app",
    });
    return;
  }

  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const pathname = url.pathname;
  const isPost = request.method === "POST";
  if (request.method === "GET" && pathname === "/models") {
    writeJson(response, 200, { models: await options.handlers.listModels() });
    return;
  }
  if (request.method === "GET" && pathname === "/detect-stack") {
    writeJson(response, 200, await options.handlers.detectStack());
    return;
  }
  if (request.method === "GET" && pathname === "/workspace") {
    writeJson(response, 200, await options.handlers.getWorkspace());
    return;
  }
  if (request.method === "GET" && pathname === "/rubrics") {
    writeJson(response, 200, { rubrics: await options.handlers.listRubrics() });
    return;
  }
  // The browser test view bootstraps the same library the desktop app shows, so
  // it reads and prunes saved interviews over these routes too.
  if (request.method === "GET" && pathname === "/sessions") {
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    writeJson(
      response,
      200,
      await options.handlers.listSessions({
        ...(Number.isFinite(limit) ? { limit } : {}),
        ...(Number.isFinite(offset) ? { offset } : {}),
      }),
    );
    return;
  }
  if (isPost && pathname === "/sessions/get") {
    const body = requireObjectBody(await readJsonBody(request, 256 * 1024));
    if (typeof body.id !== "string") {
      throw new RequestError("Expected a session id", 400);
    }
    writeJson(response, 200, { session: await options.handlers.getSession(body.id) });
    return;
  }
  if (isPost && pathname === "/sessions/delete") {
    const body = requireObjectBody(await readJsonBody(request, 256 * 1024));
    if (typeof body.id !== "string") {
      throw new RequestError("Expected a session id", 400);
    }
    await options.handlers.deleteSession(body.id);
    writeJson(response, 200, { deleted: true });
    return;
  }

  if (isPost && pathname === "/classify") {
    const body = requireObjectBody(await readJsonBody(request, 256 * 1024));
    if (typeof body.text !== "string") {
      throw new RequestError("Expected a job description", 400);
    }
    writeJson(response, 200, await options.handlers.classify(body.text));
    return;
  }

  if (isPost && pathname === "/extract") {
    const body = requireObjectBody(await readJsonBody(request, 512 * 1024));
    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) {
        controller.abort(new DOMException("Browser test request cancelled", "AbortError"));
      }
    };
    response.on("close", onClose);
    try {
      const extraction = await options.handlers.extract(
        body as unknown as ExtractionRequest,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted && !response.destroyed) {
        writeJson(response, 200, extraction);
      }
    } finally {
      response.off("close", onClose);
    }
    return;
  }

  if (isPost && pathname === "/rubrics/save") {
    const body = requireObjectBody(await readJsonBody(request, 512 * 1024));
    writeJson(
      response,
      200,
      await options.handlers.saveRubric(body as unknown as SaveRubricInput),
    );
    return;
  }

  if (isPost && pathname === "/rubrics/get") {
    const body = requireObjectBody(await readJsonBody(request, 4096));
    if (typeof body.versionId !== "string") {
      throw new RequestError("Expected a rubric version", 400);
    }
    writeJson(response, 200, {
      rubric: await options.handlers.getRubric(body.versionId),
    });
    return;
  }

  if (isPost && pathname === "/rubrics/approve") {
    const body = requireObjectBody(await readJsonBody(request, 4096));
    if (typeof body.versionId !== "string") {
      throw new RequestError("Expected a rubric version", 400);
    }
    writeJson(response, 200, await options.handlers.approveRubric(body.versionId));
    return;
  }

  if (isPost && pathname === "/start") {
    const body = requireObjectBody(await readJsonBody(request, 4096));
    if (typeof body.model !== "string") {
      throw new RequestError("Choose a local model", 400);
    }
    writeJson(
      response,
      200,
      encodeReply(
        await options.handlers.startSession(
          body.model,
          typeof body.rubricVersionId === "string"
            ? body.rubricVersionId
            : undefined,
          body.practice === true,
          typeof body.brainProviderId === "string"
            ? body.brainProviderId
            : undefined,
        ),
      ),
    );
    return;
  }

  if (request.method === "POST" && pathname === "/submit") {
    if (
      !request.headers["content-type"]?.startsWith("application/octet-stream")
    ) {
      throw new RequestError("Expected binary WAV audio", 415);
    }
    const body = await readBody(request, 8 * 1024 * 1024);
    writeJson(
      response,
      200,
      encodeReply(
        await options.handlers.submitAudio(new Uint8Array(body)),
      ),
    );
    return;
  }

  if (isPost && pathname === "/submit-text") {
    const body = requireObjectBody(await readJsonBody(request, 64 * 1024));
    if (typeof body.text !== "string" || !body.text.trim()) {
      throw new RequestError("Type an answer first", 400);
    }
    writeJson(response, 200, encodeReply(await options.handlers.submitText(body.text)));
    return;
  }

  if (request.method === "POST" && pathname === "/request-end") {
    writeJson(
      response,
      200,
      encodeReply(await options.handlers.requestEndConfirmation()),
    );
    return;
  }

  if (request.method === "POST" && pathname === "/end") {
    // The renderer sends its metrics with the end request. Forward the object
    // unchanged, exactly like the IPC handler, so the browser harness exercises
    // the same validation the desktop app does.
    const body = request.headers["content-type"]?.startsWith(
      "application/json",
    )
      ? requireObjectBody(await readJsonBody(request, 64 * 1024))
      : undefined;
    await options.handlers.endSession(body);
    response.writeHead(204);
    response.end();
    return;
  }

  writeJson(response, 404, { error: "Local test route not found" });
}

export function createDevTestServer(
  options: DevTestServerOptions,
): Server {
  return createServer((request, response) => {
    void handleRequest(request, response, options).catch((error: unknown) => {
      if (response.destroyed || response.writableEnded) {
        return;
      }
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const requestError =
        error instanceof RequestError ? error : undefined;
      // A deliberate RequestError message is written for the candidate; any
      // other error could carry an absolute path or a stack, so only the fact
      // of failure crosses the port.
      writeJson(response, requestError?.statusCode ?? 502, {
        error: requestError
          ? requestError.message
          : "The local voice service failed",
      });
    });
  });
}
