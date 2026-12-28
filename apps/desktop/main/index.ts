import { app, BrowserWindow, dialog, screen } from "electron";
import type { Server } from "node:http";
import { join } from "node:path";
import { IPC_EVENT_CHANNELS } from "../../../packages/shared/src/ipcChannels";
import { registerAppProtocol, registerAppScheme } from "./appProtocol";
import { composeApp } from "./composition";
import { deepLinkFromArgv, parseDeepLink, registerDeepLinkProtocol } from "./deepLink";
import { startDevTestServer } from "./devServer";
import { createHandlers } from "./ipc/handlers";
import { createExperimentalDuplexGateway } from "./experimentalDuplexGateway";
import { createExperimentalDuplexSession } from "./experimentalDuplexSession";
import { createExperimentalDuplexTransport } from "./experimentalDuplexTransport";
import { loadDeveloperDuplexAsr } from "./experimentalDuplexConfig";
import { registerIpcHandlers } from "./ipc/register";
import { createMemoryMonitor } from "./memoryMonitor";
import { readWindowBounds, saveWindowBounds, type WindowBounds } from "./windowState";
import {
  clearGpuCrashRecord,
  readGpuCrashRecord,
  recordGpuCrash,
  shouldEnterSafeMode,
} from "./gpuSafeMode";
import { installMainProcessCrashGuard } from "./crashGuard";
import { installPermissionHandler } from "./permissions";
import { createWindow, installContentSecurityPolicy, rendererTarget, senderPolicyFor } from "./window";
import type { RendererTarget } from "./window";

let devTestServer: Server | undefined;
let mainWindow: BrowserWindow | undefined;
let services: Awaited<ReturnType<typeof composeApp>> | undefined;
const pendingDeepLinks: string[] = [];
let windowBounds: WindowBounds | undefined;
const memoryMonitor = createMemoryMonitor({
  getMetrics: () => app.getAppMetrics(),
});

const gpuCrashRecord = await readGpuCrashRecord(app.getPath("userData")).catch(
  () => undefined,
);
const gpuSafeMode = shouldEnterSafeMode(gpuCrashRecord, Date.now());
if (gpuSafeMode) {
  console.warn("GPU crash loop detected; starting with hardware acceleration disabled");
  app.disableHardwareAcceleration();
}

// The packaged renderer is served from app://, so the scheme must be
// registered before the app is ready.
registerAppScheme();

/**
 * Chromium defaults assume a browser that is always online and always
 * foregrounded. This app is the opposite: one local window, one local model.
 * The switches below remove background services that cost memory and, in the
 * occlusion case, can leave a window unpainted on virtual desktops.
 */
app.commandLine.appendSwitch(
  "disable-features",
  "CalculateNativeWinOcclusion,MediaRouter,OptimizationHints",
);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-default-apps");
app.commandLine.appendSwitch("disable-extensions");
app.commandLine.appendSwitch("disable-sync");
app.commandLine.appendSwitch("no-first-run");

// Development runs beside Vite and HMR; the extra GPU process is pure overhead
// for this UI. Packaged builds keep hardware acceleration for smooth scrolling.
if (!app.isPackaged) {
  app.disableHardwareAcceleration();
}

app.setName("Open Interview");
app.setAppUserModelId("dev.openinterview.app");
// The directory predates the product name. Keep it so existing interviews,
// rubrics and the consent choice survive the shell rewrite; only the Chromium
// caches inside it are disposable. Tests can point at a throwaway directory.
app.setPath(
  "userData",
  process.env.OPEN_INTERVIEW_USER_DATA?.trim() ||
    join(app.getPath("appData"), "local-voice-interview-core"),
);

function focusExistingWindow(): void {
  const [window] = BrowserWindow.getAllWindows();
  if (!window || window.isDestroyed()) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
}

/**
 * Handle a deep link only after parsing it and asking the user. Unknown or
 * malformed links are ignored: they never focus, open, or run anything.
 */
async function handleDeepLink(raw: string): Promise<void> {
  const action = parseDeepLink(raw);
  if (!action) {
    console.warn("deep link rejected");
    return;
  }

  if (!services || !mainWindow || mainWindow.isDestroyed()) {
    pendingDeepLinks.push(raw);
    return;
  }

  let session;
  try {
    session = await services.sessionService.get(action.sessionId);
  } catch {
    await dialog.showMessageBox(mainWindow, {
      type: "error",
      message: "That saved interview could not be read.",
    });
    return;
  }

  if (!session) {
    await dialog.showMessageBox(mainWindow, {
      type: "warning",
      message: "That saved interview was not found on this device.",
    });
    return;
  }

  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "question",
    buttons: ["Open interview", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: "Open a saved interview?",
    detail:
      "This link asks Open Interview to open a saved interview. " +
      "Nothing runs until you choose Open interview.",
  });
  if (response !== 0 || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  focusExistingWindow();
  mainWindow.webContents.send(
    IPC_EVENT_CHANNELS.deepLinkOpenSession,
    action.sessionId,
  );
}

const launchDeepLink = deepLinkFromArgv(process.argv);
if (launchDeepLink) {
  pendingDeepLinks.push(launchDeepLink);
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  // Expose the accessibility tree to Narrator, NVDA, and VoiceOver. This is the
  // OS accessibility API; the app does not implement its own screen reader.
  if (process.platform === "win32" || process.platform === "darwin") {
    app.setAccessibilitySupportEnabled(true);
  }
  installContentSecurityPolicy();
  memoryMonitor.start();
  app.on("will-quit", () => memoryMonitor.stop());
  windowBounds = await readWindowBounds(
    app.getPath("userData"),
    screen.getAllDisplays(),
  );

  const servicesReady = await composeApp(app.getPath("userData"));
  services = servicesReady;
  const handlers = createHandlers(servicesReady);
  const target = rendererTarget();

  registerAppProtocol(target.rendererDirectory);
  const duplexGateway = createExperimentalDuplexGateway({
    enabled: !app.isPackaged && process.env.OPEN_INTERVIEW_DEV_DUPLEX === "1",
    loadAsrFactory: () => loadDeveloperDuplexAsr(process.env.OPEN_INTERVIEW_DEV_DUPLEX_ASR),
    loadRubric: (versionId) => handlers.getRubric(versionId),
    sequentialActive: async () => servicesReady.interview.turnInProgress() || (await handlers.getLiveSession()).active,
    createSession: createExperimentalDuplexSession,
    createTransport: createExperimentalDuplexTransport,
    openSocket: (url) => new WebSocket(url),
    serverUrl: "ws://127.0.0.1:8081/ws",
  });
  registerIpcHandlers(handlers, senderPolicyFor(target), duplexGateway);
  installPermissionHandler();
  registerDeepLinkProtocol();
  devTestServer = await startDevTestServer(handlers);
  openMainWindow(target);
  setTimeout(() => {
    void clearGpuCrashRecord(app.getPath("userData"));
  }, 60_000);

  for (const link of pendingDeepLinks.splice(0)) {
    void handleDeepLink(link);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      openMainWindow(target);
    } else {
      focusExistingWindow();
    }
  });
}

function openMainWindow(target: RendererTarget): void {
  const window = createWindow(target, windowBounds);
  mainWindow = window;
  let lastBounds: WindowBounds | undefined;
  window.on("close", () => {
    if (!window.isDestroyed()) {
      lastBounds = window.getNormalBounds();
    }
  });
  window.once("closed", () => {
    if (lastBounds) {
      windowBounds = lastBounds;
      void saveWindowBounds(app.getPath("userData"), lastBounds);
    }
    mainWindow = undefined;
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

installMainProcessCrashGuard({
  relaunch: () => app.relaunch(),
  exit: (code) => app.exit(code),
  showError: (message) =>
    dialog.showErrorBox("Open Interview crashed", message),
  log: (message) => console.error(message),
});

if (!hasSingleInstanceLock) {
  // A second launch should bring the existing interview forward, not create a
  // second Electron tree with its own GPU, renderer and model connections.
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const link = deepLinkFromArgv(argv);
    if (link) {
      void handleDeepLink(link);
    }
    focusExistingWindow();
  });

  // macOS delivers protocol links as an event, sometimes before the app is
  // ready. `handleDeepLink` queues until the window and services exist.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    void handleDeepLink(url);
  });

  bootstrap().catch((error: unknown) => {
    console.error("Open Interview could not start:", error);
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    dialog.showErrorBox("Open Interview could not start", message);
    app.quit();
  });
}

app.on("child-process-gone", (_event, details) => {
  console.error("child process gone", details);
  if (details.type !== "GPU" || details.reason === "clean-exit" || gpuSafeMode) {
    return;
  }
  void recordGpuCrash(app.getPath("userData"))
    .then((record) => {
      if (!shouldEnterSafeMode(record, Date.now())) return;
      console.error(
        "GPU crashed repeatedly; relaunching with hardware acceleration disabled",
      );
      app.relaunch();
      app.exit(0);
    })
    .catch(() => undefined);
});

app.on("before-quit", () => {
  devTestServer?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

export { allowedOriginsFor } from "./window";
