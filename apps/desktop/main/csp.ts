/**
 * The renderer's Content Security Policy.
 *
 * `frame-ancestors` and `form-action` only work as response headers, so the
 * main process installs this policy on the renderer session as well as keeping
 * the meta tag in `index.html`. The dev WebSocket origins are included only
 * when Vite is actually serving the renderer.
 */
export function contentSecurityPolicy(devRendererUrl?: string): string {
  const connectSources = devRendererUrl
    ? "'self' http://127.0.0.1:5173 ws://127.0.0.1:5173 http://localhost:5173 ws://localhost:5173"
    : "'self'";

  return [
    "default-src 'self'",
    "script-src 'self' blob:",
    "worker-src 'self' blob:",
    "style-src 'self'",
    `connect-src ${connectSources}`,
    "media-src blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}
