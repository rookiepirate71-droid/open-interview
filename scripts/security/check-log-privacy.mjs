#!/usr/bin/env node
/**
 * Reject main-process log calls that name sensitive fields.
 *
 * This is a static policy gate. It does not prove that interpolated values are
 * safe; it prevents the obvious regression of logging transcripts, audio,
 * posting text, candidate data, or provider secrets.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const roots = ["apps/desktop/main", "packages"];
const forbidden = [
  "transcript",
  "audio",
  "sourceText",
  "source_text",
  "posting",
  "candidate",
  "keyRef",
  "apiKey",
  "secret",
  "token",
];

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(full)));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

const findings = [];
for (const relativeRoot of roots) {
  const files = await filesUnder(path.join(root, relativeRoot));
  for (const file of files) {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!line.includes("console.")) return;
      const lower = line.toLowerCase();
      const hit = forbidden.find((term) => lower.includes(term.toLowerCase()));
      if (hit) {
        findings.push(`${path.relative(root, file)}:${index + 1} logs "${hit}"`);
      }
    });
  }
}

if (findings.length === 0) {
  console.log("PASS  no main-process log call names a sensitive field");
  process.exit(0);
}

for (const finding of findings) console.log(`FAIL  ${finding}`);
console.log(`\nLog privacy: ${findings.length} finding(s)`);
process.exit(1);
