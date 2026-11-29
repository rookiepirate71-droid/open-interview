import { net, protocol } from "electron";
import { normalize, join, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** The only origin the packaged renderer is served from. */
export const appProtocolOrigin = "app://bundle";

/**
 * Register the scheme before the app is ready. A standard, secure scheme gets
 * a real origin, so the IPC sender policy can name it and the CSP treats it
 * like the shipped document rather than an opaque file URL.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "app",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
}

/**
 * Map an `app://bundle/...` request to a file inside the renderer directory.
 * Returns null for every other host, scheme, method, or path that escapes the
 * directory. This is the security boundary for the custom protocol.
 */
export function resolveAppAsset(root: string, requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }

  if (url.protocol !== "app:" || url.host !== "bundle") return null;
  if (url.username || url.password || url.port) return null;

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  if (pathname === "" || pathname === "/") pathname = "/index.html";

  const normalizedRoot = normalize(root);
  const candidate = normalize(join(normalizedRoot, pathname));
  if (
    candidate !== normalizedRoot &&
    !candidate.startsWith(`${normalizedRoot}${sep}`)
  ) {
    return null;
  }
  return candidate;
}

/** Serve the built renderer over `app://bundle` instead of `file://`. */
export function registerAppProtocol(rendererDirectory: string): void {
  protocol.handle("app", async (request) => {
    if (request.method !== "GET") {
      return new Response("Method not allowed", { status: 405 });
    }

    const filePath = resolveAppAsset(rendererDirectory, request.url);
    if (!filePath) {
      return new Response("Not found", { status: 404 });
    }

    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}
