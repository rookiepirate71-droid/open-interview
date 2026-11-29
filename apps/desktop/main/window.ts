import { app, BrowserWindow, dialog, session } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SenderPolicy } from "./ipc/sender";
import { contentSecurityPolicy } from "./csp";
import { appProtocolOrigin } from "./appProtocol";
import type { WindowBounds } from "./windowState";

/** Vite's dev server URL, present only when running `electron-vite dev`. */
export const rendererWindowUrl = process.env.ELECTRON_RENDERER_URL;

export type RendererTarget = {
  preloadPath: string;
  rendererPath: string;
  rendererDirectory: string;
  /** The only document the window may navigate to. */
  allowedNavigation: string;
};

/**
 * Resolve the built files from the main bundle's own location. In development
 * the bundle is `<root>/out/main/index.js`; in a packaged build it is
 * `<app.asar>/out/main/index.js`. Both put the preload and renderer beside it,
 * so this one rule covers both and the window and IPC policy always agree.
 */
export function rendererTarget(): RendererTarget {
  const outputDirectory = fileURLToPath(new URL(".", import.meta.url));
  const preloadPath = join(outputDirectory, "../preload/index.js");
  const rendererDirectory = join(outputDirectory, "../renderer");
  const rendererPath = join(rendererDirectory, "index.html");
  const allowedNavigation =
    rendererWindowUrl ?? `${appProtocolOrigin}/index.html`;
  return {
    preloadPath,
    rendererPath,
    rendererDirectory,
    allowedNavigation,
  };
}

/** Vite serves on one hostname and the app on the other; accept either. */
export function allowedOriginsFor(url: string): string[] {
  const origin = new URL(url).origin;
  const alternate = new URL(url);
  alternate.hostname =
    alternate.hostname === "localhost" ? "127.0.0.1" : "localhost";
  return [origin, alternate.origin];
}

/**
 * In dev the renderer is served over loopback HTTP; in a packaged build it is
 * served over `app://`. Only that document may call IPC.
 */
export function senderPolicyFor(target: RendererTarget): SenderPolicy {
  if (rendererWindowUrl) {
    return { allowedOrigins: allowedOriginsFor(rendererWindowUrl) };
  }
  return { allowedOrigins: [], allowedDocumentUrl: target.allowedNavigation };
}

export function isAllowedNavigation(
  target: RendererTarget,
  url: string,
  rendererUrl: string | null | undefined = rendererWindowUrl,
): boolean {
  if (rendererUrl) {
    try {
      return allowedOriginsFor(rendererUrl).includes(new URL(url).origin);
    } catch {
      return false;
    }
  }
  return url === target.allowedNavigation || url.startsWith(`${target.allowedNavigation}#`);
}

/** Reload for crashes a new renderer can recover from, including a killed renderer. */
export function shouldReloadAfterCrash(reason: string): boolean {
  return (
    reason === "crashed" ||
    reason === "oom" ||
    reason === "abnormal-exit" ||
    reason === "killed"
  );
}

export function installContentSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [contentSecurityPolicy(rendererWindowUrl)],
      },
    });
  });
}

export function createWindow(
  target: RendererTarget = rendererTarget(),
  bounds?: WindowBounds,
): BrowserWindow {
  const window = new BrowserWindow({
    width: bounds?.width ?? 1080,
    height: bounds?.height ?? 760,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 720,
    minHeight: 620,
    show: false,
    title: "Open Interview",
    backgroundColor: "#0b0c0e",
    webPreferences: {
      preload: target.preloadPath,
      autoplayPolicy: "no-user-gesture-required",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      // The app never checks spelling; leaving the service on costs a renderer
      // process and a dictionary download in the background.
      spellcheck: false,
      backgroundThrottling: true,
    },
  });

  // `ready-to-show` is the normal path. The timer is a safety net for the rare
  // machine where the compositor never emits it: a visible window that can be
  // reloaded is better than a process the user cannot see.
  const showTimer = setTimeout(() => {
    if (!window.isDestroyed() && !window.isVisible()) {
      window.show();
    }
  }, 3000);
  window.once("ready-to-show", () => {
    clearTimeout(showTimer);
    window.show();
  });
  window.once("closed", () => clearTimeout(showTimer));

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  // `--smoke-test` is used by CI to prove the packaged renderer loads over
  // app:// and the preload bridge exists. It exits as soon as the main frame
  // finishes loading, or fails loudly on a load/preload/renderer error.
  if (process.argv.includes("--smoke-test")) {
    const smokeTimer = setTimeout(() => {
      console.error("SMOKE_TIMEOUT");
      app.exit(1);
    }, 30_000);
    window.webContents.once("did-finish-load", () => {
      void window.webContents
        .executeJavaScript(
          "({ origin: window.location.origin, bridge: typeof window.openChakra === 'object' })",
          true,
        )
        .then((result: { origin?: unknown; bridge?: unknown } | null) => {
          if (result?.origin !== "app://bundle" || result.bridge !== true) {
            clearTimeout(smokeTimer);
            console.error("SMOKE_ASSERT_FAILED", JSON.stringify(result));
            app.exit(1);
            return;
          }
          clearTimeout(smokeTimer);
          console.log(`SMOKE_OK ${result.origin} bridge=${result.bridge}`);
          app.exit(0);
        })
        .catch((error: unknown) => {
          clearTimeout(smokeTimer);
          console.error("SMOKE_ASSERT_ERROR", error);
          app.exit(1);
        });
    });
    window.webContents.once("preload-error", (_event, preloadPath, error) => {
      clearTimeout(smokeTimer);
      console.error("SMOKE_PRELOAD_ERROR", preloadPath, error);
      app.exit(1);
    });
    window.webContents.once("render-process-gone", (_event, details) => {
      clearTimeout(smokeTimer);
      console.error("SMOKE_RENDER_GONE", details);
      app.exit(1);
    });
    window.webContents.once(
      "did-fail-load",
      (_event, code, description, url, isMainFrame) => {
        if (!isMainFrame) return;
        clearTimeout(smokeTimer);
        console.error("SMOKE_LOAD_FAILED", code, description, url);
        app.exit(1);
      },
    );
  }

  window.webContents.on("will-navigate", (event, navigationTarget) => {
    if (!isAllowedNavigation(target, navigationTarget)) {
      event.preventDefault();
    }
  });

  let reloaded = false;
  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    console.error("renderer did-fail-load", { code, description, url, isMainFrame });
    if (isMainFrame && !reloaded && code !== -3) {
      reloaded = true;
      setTimeout(() => {
        if (!window.isDestroyed()) {
          // Retry the same document. Falling back to file:// would abandon
          // the custom protocol and load a bundle the IPC policy rejects.
          void window.loadURL(target.allowedNavigation);
        }
      }, 250);
    }
  });
  window.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error("renderer preload-error", preloadPath, error);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.error("renderer process gone", details);
    if (window.isDestroyed() || !shouldReloadAfterCrash(details.reason)) {
      return;
    }
    // The main process still owns the live session; the reloaded renderer
    // asks for its snapshot and resumes the microphone.
    setTimeout(() => {
      if (!window.isDestroyed()) {
        void window.loadURL(target.allowedNavigation);
      }
    }, 500);
  });
  window.on("unresponsive", () => {
    console.error("window became unresponsive");
    if (window.isDestroyed()) {
      return;
    }
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      buttons: ["Wait", "Reload"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: "The interview window is not responding.",
      detail:
        "Reloading keeps the live interview in the main process and resumes it in a new window.",
    });
    if (choice === 1) {
      window.webContents.forcefullyCrashRenderer();
    }
  });

  if (!app.isPackaged && rendererWindowUrl) {
    void window.loadURL(rendererWindowUrl);
  } else {
    void window.loadURL(target.allowedNavigation);
  }

  return window;
}
