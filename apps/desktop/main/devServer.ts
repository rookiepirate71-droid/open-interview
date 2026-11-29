import { app } from "electron";
import type { Server } from "node:http";
import { createDevTestServer } from "./devTestServer";
import type { DesktopHandlers } from "./ipc/handlers";
import { allowedOriginsFor, rendererWindowUrl } from "./window";

const devTestPort = 4174;

/**
 * The browser test view is a dev-only convenience: it exposes the same handler
 * methods over loopback HTTP so the renderer can be exercised without Electron.
 * A packaged build never starts it.
 */
export async function startDevTestServer(
  handlers: DesktopHandlers,
): Promise<Server | undefined> {
  if (app.isPackaged || !rendererWindowUrl) {
    return undefined;
  }

  const server = createDevTestServer({
    allowedOrigins: allowedOriginsFor(rendererWindowUrl),
    handlers,
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(devTestPort, "127.0.0.1", resolve);
  });
  return server;
}
