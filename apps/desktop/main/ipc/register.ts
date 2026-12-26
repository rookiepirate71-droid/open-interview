import { ipcMain } from "electron";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { ExtractionProgress } from "../../../../packages/shared/src/desktopApi";
import type { IpcChannel } from "../../../../packages/shared/src/ipcChannels";
import type { IpcEventChannel } from "../../../../packages/shared/src/ipcChannels";
import type { DesktopHandlers } from "./handlers";
import { guard } from "./guard";
import { assertTrustedSender, type SenderPolicy } from "./sender";
import type { createExperimentalDuplexGateway } from "../experimentalDuplexGateway";

type DialogEvent = { sender: Electron.WebContents };

/**
 * The one place channel names meet handler methods. Every listener is wrapped
 * in `guard`, so no handler can run for a sender the window would not load.
 *
 * Channel strings are written literally on purpose: static analyzers can pair
 * them with the preload's `invoke` calls, and `satisfies` keeps each literal in
 * lockstep with the shared channel manifest at compile time.
 */
export function registerIpcHandlers(
  handlers: DesktopHandlers,
  policy: SenderPolicy,
  gateway?: ReturnType<typeof createExperimentalDuplexGateway>,
): void {
  const extractionControllers = new WeakMap<
    WebContents,
    Map<string, AbortController>
  >();

  ipcMain.handle(
    "voice:list-models" satisfies IpcChannel<"voice", "listModels">,
    guard(policy, "voice:list-models", () => handlers.listModels()),
  );
  ipcMain.handle(
    "voice:detect-stack" satisfies IpcChannel<"voice", "detectStack">,
    guard(policy, "voice:detect-stack", () => handlers.detectStack()),
  );
  ipcMain.handle(
    "voice:workspace" satisfies IpcChannel<"voice", "workspace">,
    guard(policy, "voice:workspace", () => handlers.getWorkspace()),
  );
  ipcMain.handle(
    "voice:mic-access" satisfies IpcChannel<"voice", "micAccess">,
    guard(policy, "voice:mic-access", () => handlers.getMicrophoneAccess()),
  );
  ipcMain.handle(
    "voice:live-session" satisfies IpcChannel<"voice", "liveSession">,
    guard(policy, "voice:live-session", () => handlers.getLiveSession()),
  );
  ipcMain.handle(
    "voice:benchmark" satisfies IpcChannel<"voice", "benchmark">,
    guard(policy, "voice:benchmark", (_event, model) =>
      handlers.benchmark(model),
    ),
  );
  ipcMain.handle(
    "voice:benchmark-all" satisfies IpcChannel<"voice", "benchmarkAll">,
    guard(policy, "voice:benchmark-all", (_event, model) =>
      handlers.benchmarkAll(model),
    ),
  );
  ipcMain.handle(
    "voice:repeat" satisfies IpcChannel<"voice", "repeatQuestion">,
    guard(policy, "voice:repeat", () => handlers.repeatQuestion()),
  );
  ipcMain.handle(
    "support:human" satisfies IpcChannel<"support", "human">,
    guard(policy, "support:human", (_event, sessionId) =>
      handlers.requestHumanSupport(sessionId),
    ),
  );
  ipcMain.handle(
    "support:memory" satisfies IpcChannel<"support", "memory">,
    guard(policy, "support:memory", () => handlers.getMemoryUsage()),
  );
  ipcMain.handle(
    "support:power" satisfies IpcChannel<"support", "power">,
    guard(policy, "support:power", () => handlers.getPowerStatus()),
  );
  ipcMain.handle(
    "support:version" satisfies IpcChannel<"support", "version">,
    guard(policy, "support:version", () => handlers.getVersionContract()),
  );

  ipcMain.handle(
    "models:assets" satisfies IpcChannel<"models", "listModelAssets">,
    guard(policy, "models:assets", () => handlers.listModelAssets()),
  );
  ipcMain.handle(
    "models:download" satisfies IpcChannel<"models", "downloadModel">,
    guard(policy, "models:download", (event, id) => {
      const sender = (event as IpcMainInvokeEvent).sender;
      return handlers.downloadModel(id, (progress) => {
        if (sender.isDestroyed()) return;
        sender.send(
          "models:download-progress" satisfies IpcEventChannel,
          progress,
        );
      });
    }),
  );
  ipcMain.handle(
    "models:remove" satisfies IpcChannel<"models", "removeModel">,
    guard(policy, "models:remove", (_event, id) => handlers.removeModel(id)),
  );

  ipcMain.handle(
    "rubric:classify" satisfies IpcChannel<"rubric", "classify">,
    guard(policy, "rubric:classify", (_event, text) => handlers.classify(text)),
  );
  ipcMain.handle(
    "rubric:extract" satisfies IpcChannel<"rubric", "extract">,
    guard(policy, "rubric:extract", async (rawEvent, request, rawRequestId) => {
      const event = rawEvent as IpcMainInvokeEvent;
      if (
        typeof rawRequestId !== "string" ||
        rawRequestId.trim().length === 0 ||
        rawRequestId.length > 128
      ) {
        throw new Error("That extraction request id is not valid");
      }

      const requestId = rawRequestId;
      const sender = event.sender;
      const active = extractionControllers.get(sender) ?? new Map();
      if (active.has(requestId)) {
        throw new Error("That extraction request is already running");
      }
      const controller = new AbortController();
      active.set(requestId, controller);
      extractionControllers.set(sender, active);

      try {
        return await handlers.extract(request, {
          signal: controller.signal,
          onProgress: (update) => {
            if (controller.signal.aborted || sender.isDestroyed()) return;
            const progress: ExtractionProgress = { ...update, requestId };
            sender.send(
              "rubric:extract-progress" satisfies IpcEventChannel,
              progress,
            );
          },
        });
      } finally {
        active.delete(requestId);
        if (active.size === 0) extractionControllers.delete(sender);
      }
    }),
  );
  ipcMain.handle(
    "rubric:extract-cancel" satisfies IpcChannel<"rubric", "extractCancel">,
    guard(policy, "rubric:extract-cancel", (rawEvent, rawRequestId) => {
      if (typeof rawRequestId !== "string" || rawRequestId.length > 128) {
        return false;
      }
      const sender = (rawEvent as IpcMainInvokeEvent).sender;
      const controller = extractionControllers.get(sender)?.get(rawRequestId);
      if (!controller || controller.signal.aborted) return false;
      controller.abort(new DOMException("Rubric extraction cancelled", "AbortError"));
      return true;
    }),
  );
  ipcMain.handle(
    "rubric:list" satisfies IpcChannel<"rubric", "list">,
    guard(policy, "rubric:list", () => handlers.listRubrics()),
  );
  ipcMain.handle(
    "rubric:get" satisfies IpcChannel<"rubric", "get">,
    guard(policy, "rubric:get", (_event, versionId) =>
      handlers.getRubric(versionId),
    ),
  );
  ipcMain.handle(
    "rubric:save" satisfies IpcChannel<"rubric", "save">,
    guard(policy, "rubric:save", (_event, input) =>
      handlers.saveRubric(input),
    ),
  );
  ipcMain.handle(
    "rubric:approve" satisfies IpcChannel<"rubric", "approve">,
    guard(policy, "rubric:approve", (_event, versionId) =>
      handlers.approveRubric(versionId),
    ),
  );

  const duplexDestroyListeners = new WeakMap<WebContents, () => void>();
  ipcMain.handle(
    "duplex:available" satisfies IpcChannel<"duplex", "available">,
    guard(policy, "duplex:available", () => gateway?.available() ?? false),
  );
  ipcMain.handle(
    "duplex:start" satisfies IpcChannel<"duplex", "start">,
    guard(policy, "duplex:start", async (rawEvent, rubricVersionId, consent) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      if (gateway.isActive()) throw new Error("Another duplex preview is active");
      const sender = (rawEvent as IpcMainInvokeEvent).sender;
      if (sender.isDestroyed()) throw new Error("Preview window is closed");
      const onDestroy = () => { gateway.close(sender); };
      sender.once("destroyed", onDestroy);
      duplexDestroyListeners.set(sender, onDestroy);
      try {
        return await gateway.start(sender, rubricVersionId as string, consent as boolean, (event) => {
          if (event.type === "audio") {
            const invocation = rawEvent as IpcMainInvokeEvent;
            assertTrustedSender(invocation, policy, "duplex:event");
            invocation.senderFrame!.send("duplex:event" satisfies IpcEventChannel, event);
          } else if (!sender.isDestroyed()) {
            sender.send("duplex:event" satisfies IpcEventChannel, event);
          }
          if (event.type === "failure") {
            sender.removeListener("destroyed", onDestroy);
            duplexDestroyListeners.delete(sender);
          }
        });
      } catch (error) {
        sender.removeListener("destroyed", onDestroy);
        duplexDestroyListeners.delete(sender);
        throw error;
      }
    }),
  );
  ipcMain.handle(
    "duplex:frame" satisfies IpcChannel<"duplex", "frame">,
    guard(policy, "duplex:frame", (event, sessionId, frame) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      return gateway.frame((event as IpcMainInvokeEvent).sender, sessionId as string, frame);
    }),
  );
  ipcMain.handle(
    "duplex:subscribe-output" satisfies IpcChannel<"duplex", "subscribeOutput">,
    guard(policy, "duplex:subscribe-output", (event, sessionId) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      return gateway.subscribeOutput((event as IpcMainInvokeEvent).sender, sessionId as string);
    }),
  );
  ipcMain.handle(
    "duplex:ack-output" satisfies IpcChannel<"duplex", "ackOutput">,
    guard(policy, "duplex:ack-output", (event, sessionId, deliveryId) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      return gateway.acknowledgeOutput((event as IpcMainInvokeEvent).sender, sessionId as string, deliveryId as number);
    }),
  );
  ipcMain.handle(
    "duplex:interrupt" satisfies IpcChannel<"duplex", "interrupt">,
    guard(policy, "duplex:interrupt", (event, sessionId) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      return gateway.interrupt((event as IpcMainInvokeEvent).sender, sessionId as string);
    }),
  );
  ipcMain.handle(
    "duplex:resume" satisfies IpcChannel<"duplex", "resume">,
    guard(policy, "duplex:resume", (event, sessionId) => {
      if (!gateway) throw new Error("Developer duplex preview is unavailable");
      return gateway.resume((event as IpcMainInvokeEvent).sender, sessionId as string);
    }),
  );
  ipcMain.handle(
    "duplex:close" satisfies IpcChannel<"duplex", "close">,
    guard(policy, "duplex:close", (event, sessionId) => {
      if (!gateway) return false;
      const sender = (event as IpcMainInvokeEvent).sender;
      const closed = gateway.close(sender, sessionId as string | undefined);
      if (closed) {
        const listener = duplexDestroyListeners.get(sender);
        if (listener) sender.removeListener("destroyed", listener);
        duplexDestroyListeners.delete(sender);
      }
      return closed;
    }),
  );

  ipcMain.handle(
    "voice:start" satisfies IpcChannel<"voice", "start">,
    guard(policy, "voice:start", (_event, model, rubricVersionId, practice, brainProviderId, candidateBrief) => {
      if (gateway?.isActive()) throw new Error("End the duplex preview before starting an interview");
      return handlers.startSession(model, rubricVersionId, practice, brainProviderId, candidateBrief);
    }),
  );
  ipcMain.handle(
    "voice:submit" satisfies IpcChannel<"voice", "submit">,
    guard(policy, "voice:submit", (_event, audio) =>
      handlers.submitAudio(audio),
    ),
  );
  ipcMain.handle(
    "voice:submit-text" satisfies IpcChannel<"voice", "submitText">,
    guard(policy, "voice:submit-text", (_event, text) =>
      handlers.submitText(text),
    ),
  );
  ipcMain.handle(
    "voice:request-end" satisfies IpcChannel<"voice", "requestEnd">,
    guard(policy, "voice:request-end", () =>
      handlers.requestEndConfirmation(),
    ),
  );
  ipcMain.handle(
    "voice:end" satisfies IpcChannel<"voice", "end">,
    guard(policy, "voice:end", (_event, options) =>
      handlers.endSession(options),
    ),
  );

  ipcMain.handle(
    "sessions:list" satisfies IpcChannel<"sessions", "list">,
    guard(policy, "sessions:list", (_event, options) =>
      handlers.listSessions(options),
    ),
  );
  ipcMain.handle(
    "sessions:get" satisfies IpcChannel<"sessions", "get">,
    guard(policy, "sessions:get", (_event, id) => handlers.getSession(id)),
  );
  ipcMain.handle(
    "sessions:rescore" satisfies IpcChannel<"sessions", "rescore">,
    guard(policy, "sessions:rescore", (_event, id, model) =>
      handlers.rescoreSession(id, model),
    ),
  );
  ipcMain.handle(
    "sessions:delete" satisfies IpcChannel<"sessions", "delete">,
    guard(policy, "sessions:delete", (_event, id) =>
      handlers.deleteSession(id),
    ),
  );

  ipcMain.handle(
    "report:save" satisfies IpcChannel<"report", "save">,
    guard(policy, "report:save", (event, input) =>
      handlers.saveReport(event as DialogEvent, input),
    ),
  );

  ipcMain.handle(
    "storage:usage" satisfies IpcChannel<"storage", "usage">,
    guard(policy, "storage:usage", () => handlers.getStorageUsage()),
  );
  ipcMain.handle(
    "storage:purge" satisfies IpcChannel<"storage", "purge">,
    guard(policy, "storage:purge", (event) =>
      handlers.purgeAll(event as DialogEvent),
    ),
  );
  ipcMain.handle(
    "support:diagnostics" satisfies IpcChannel<"support", "diagnostics">,
    guard(policy, "support:diagnostics", () => handlers.getDiagnostics()),
  );

  ipcMain.handle(
    "jd:read" satisfies IpcChannel<"jd", "read">,
    guard(policy, "jd:read", (event) =>
      handlers.readJobDescription(event as DialogEvent),
    ),
  );

  ipcMain.handle(
    "providers:list" satisfies IpcChannel<"providers", "list">,
    guard(policy, "providers:list", () => handlers.listProviders()),
  );
  ipcMain.handle(
    "providers:keychain" satisfies IpcChannel<"providers", "keychain">,
    guard(policy, "providers:keychain", () => handlers.keychainAvailable()),
  );
  ipcMain.handle(
    "providers:save" satisfies IpcChannel<"providers", "save">,
    guard(policy, "providers:save", (_event, input) =>
      handlers.saveProvider(input),
    ),
  );
  ipcMain.handle(
    "providers:remove" satisfies IpcChannel<"providers", "remove">,
    guard(policy, "providers:remove", (_event, id) =>
      handlers.removeProvider(id),
    ),
  );
  ipcMain.handle(
    "providers:test" satisfies IpcChannel<"providers", "test">,
    guard(policy, "providers:test", (_event, id) => handlers.testProvider(id)),
  );
  ipcMain.handle(
    "providers:probe" satisfies IpcChannel<"providers", "probe">,
    guard(policy, "providers:probe", (_event, input) =>
      handlers.probeProviderDraft(input),
    ),
  );
}
