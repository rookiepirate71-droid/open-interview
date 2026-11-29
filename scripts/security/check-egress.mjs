import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

/**
 * The egress gate: only the system-proxy fetch may reach an external provider.
 * Local providers are loopback-only and are checked separately. If a new main
 * process file starts calling fetch/net.request directly, this fails.
 */
const mainDir = join(process.cwd(), "apps", "desktop", "main");
const allowed = new Set([
  "systemFetch.ts",
  "devServer.ts", // local browser-test server, not an outbound client
  "appProtocol.ts", // net.fetch(pathToFileURL(...)) for app:// local files only
]);
const patterns = [
  /\bnet\.fetch\s*\(/,
  /\bnet\.request\s*\(/,
  /(^|[^.\w])fetch\s*\(/m,
];

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      files.push(full);
    }
  }
  return files;
}

const failures = [];
for (const file of await walk(mainDir)) {
  const name = relative(mainDir, file).replaceAll("\\", "/");
  if (allowed.has(name)) continue;
  const source = await readFile(file, "utf8");
  if (patterns.some((pattern) => pattern.test(source))) {
    failures.push(`${name} calls fetch/net directly; route it through systemFetch.ts`);
  }
}

const localTransport = await readFile(
  join(process.cwd(), "packages", "providers", "src", "localTransport.ts"),
  "utf8",
);
if (!localTransport.includes("loopbackHosts")) {
  failures.push("localTransport.ts no longer enforces loopback hosts");
}

if (failures.length > 0) {
  console.error(`FAIL  egress boundary: ${failures.join("; ")}`);
  process.exit(1);
}

console.log("PASS  egress boundary: external calls only through systemFetch.ts");
