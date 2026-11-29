#!/usr/bin/env node
/**
 * Fail if a production build emitted source maps.
 *
 * The app has no error tracker, so source maps must not be generated, served,
 * or uploaded. This checks the build output rather than trusting a config flag.
 */

import { readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const output = path.join(root, "out");

async function mapsUnder(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const maps = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      maps.push(...(await mapsUnder(full)));
    } else if (entry.isFile() && entry.name.endsWith(".map")) {
      maps.push(path.relative(root, full));
    }
  }
  return maps;
}

const maps = await mapsUnder(output);
if (maps.length === 0) {
  console.log("PASS  no source maps in out/");
  process.exit(0);
}

for (const map of maps) console.log(`FAIL  source map shipped: ${map}`);
process.exit(1);
