#!/usr/bin/env node
/**
 * Run Electronegativity over the compiled main process and fail on high findings.
 *
 * Electronegativity itself exits 0 even when it reports findings, so this
 * wrapper turns its SARIF output into a real gate. It must run on Node 20:
 * the tool's translation fetch uses a `got` version that crashes on Node 24.
 */

import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const cli = path.join(
  root,
  "node_modules",
  "@doyensec",
  "electronegativity",
  "dist",
  "index.js",
);
const input = path.join(root, "out", "main", "index.js");
// Keep scan output outside out/: electron-builder packages out/**/* into the
// app, and a SARIF report must never ship with the production binary.
const output = path.join(root, "release", "security", "electronegativity.sarif");

if (Number(process.versions.node.split(".")[0]) >= 22) {
  console.error(
    "Electronegativity needs Node 20. Run this script with Node 20 (the CI job pins it).",
  );
  process.exit(1);
}

const electronVersion = JSON.parse(
  await readFile(path.join(root, "node_modules", "electron", "package.json"), "utf8"),
).version;

await rm(output, { force: true });
await mkdir(path.dirname(output), { recursive: true });

const run = spawnSync(
  process.execPath,
  [cli, "-i", input, "-o", output, "-s", "high", "-r", "-e", electronVersion],
  { stdio: "inherit" },
);

if (run.status !== 0) {
  console.error(`Electronegativity exited with ${run.status ?? run.signal}`);
  process.exit(1);
}

const sarif = JSON.parse(await readFile(output, "utf8"));
const results = sarif.runs?.[0]?.results ?? [];
const failures = results.filter((result) => result.level === "error");

for (const failure of failures) {
  const location = failure.locations?.[0]?.physicalLocation;
  const file = location?.artifactLocation?.uri ?? "unknown";
  const line = location?.region?.startLine ?? "?";
  console.log(`FAIL  ${failure.ruleId} ${file}:${line} ${failure.message?.text ?? ""}`);
}

console.log(
  `Electronegativity: ${results.length} finding(s), ${failures.length} high-severity`,
);
process.exit(failures.length === 0 ? 0 : 1);
