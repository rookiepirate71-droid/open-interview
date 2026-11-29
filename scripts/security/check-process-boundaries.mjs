#!/usr/bin/env node
/**
 * Enforce the process boundary:
 * - the main process must not import renderer code
 * - the production renderer must not import Node or Electron directly
 *
 * The preload is the only renderer-side file allowed to import Electron.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();

async function filesUnder(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(full)));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

function importSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /from\s+["']([^"']+)["']/g,
    /import\s*\(\s*["']([^"']+)["']\s*\)/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

const findings = [];

for (const file of await filesUnder(path.join(root, "apps", "desktop", "main"))) {
  const source = await readFile(file, "utf8");
  for (const specifier of importSpecifiers(source)) {
    if (specifier.includes("apps/desktop/renderer")) {
      findings.push(`${path.relative(root, file)} imports renderer code: ${specifier}`);
    }
  }
}

for (const file of await filesUnder(
  path.join(root, "apps", "desktop", "renderer", "src"),
)) {
  const source = await readFile(file, "utf8");
  for (const specifier of importSpecifiers(source)) {
    if (
      specifier.startsWith("node:") ||
      specifier === "electron" ||
      specifier.startsWith("electron/")
    ) {
      findings.push(
        `${path.relative(root, file)} imports privileged module: ${specifier}`,
      );
    }
  }
}

if (findings.length === 0) {
  console.log("PASS  main/renderer/preload process boundary is intact");
  process.exit(0);
}

for (const finding of findings) console.log(`FAIL  ${finding}`);
process.exit(1);
