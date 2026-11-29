import { app } from "electron";

export const DEEP_LINK_SCHEME = "openinterview";

/** Saved interviews are created with `randomUUID()`, so only a v4 UUID is valid. */
const sessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type DeepLinkAction = { kind: "session"; sessionId: string };

/**
 * Parse a deep link as untrusted input.
 *
 * Only `openinterview://session/<uuid>` is accepted. Credentials, ports,
 * queries, fragments, extra path segments, and any other host are rejected.
 * Parsing never performs an action; the caller must confirm with the user.
 */
export function parseDeepLink(raw: string): DeepLinkAction | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  if (url.host !== "session") return null;
  if (url.username || url.password || url.port) return null;
  if (url.search || url.hash) return null;

  const sessionId = url.pathname.replace(/^\/+/, "");
  if (!sessionIdPattern.test(sessionId)) return null;
  if (url.pathname !== `/${sessionId}`) return null;

  return { kind: "session", sessionId };
}

/** Find a deep link in a launch or second-instance argument list. */
export function deepLinkFromArgv(
  argv: readonly string[],
): string | undefined {
  return argv.find(
    (argument) =>
      typeof argument === "string" &&
      argument.startsWith(`${DEEP_LINK_SCHEME}://`),
  );
}

/**
 * A web fallback for an invitation that cannot open the desktop app. It is only
 * produced when the deployment configured an HTTPS base URL; this build does
 * not invent one.
 */
export function webFallbackUrl(
  sessionId: string,
  baseUrl = process.env.OPEN_INTERVIEW_WEB_BASE_URL,
): string | undefined {
  if (!sessionIdPattern.test(sessionId) || !baseUrl) return undefined;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:") return undefined;
    // `session.html?id=` works on a static host without a path rewrite. The
    // page also accepts `/session/<id>` when a host provides that rewrite.
    const url = new URL("session.html", base);
    url.searchParams.set("id", sessionId);
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Register the scheme with the OS. Development builds do not take over the
 * user's protocol handler; pass the link as an argument to test it.
 */
export function registerDeepLinkProtocol(): void {
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  }
}
