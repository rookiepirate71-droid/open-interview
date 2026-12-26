#!/usr/bin/env node
/**
 * Builds open-interview/site into open-interview/site/dist with SHA-256 asset manifest.
 */
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, "..");
const distDir = path.join(siteRoot, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

for (const entry of ["index.html", "desktop.html", "demo.html", "src", "public"]) {
  cpSync(path.join(siteRoot, entry), path.join(distDir, entry), { recursive: true });
}

const assets = readdirSync(distDir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => path.relative(distDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();

const manifest = {
  version: "0.2.0",
  palette: {
    "DR 09-A": "#F3EEE2",
    "DR 09-B": "#121212",
    dot_screen: ["#F3EFE8", "#EBE2D4", "#3A3A3A", "#252525", "#1A1A1A"],
  },
  built_at: new Date().toISOString(),
  assets: {},
};

for (const rel of assets) {
  const full = path.join(distDir, rel);
  const buf = readFileSync(full);
  manifest.assets[rel] = {
    bytes: buf.length,
    sha256: createHash("sha256").update(buf).digest("hex"),
  };
}

writeFileSync(path.join(distDir, "build-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Built open-interview/site/dist (${assets.length} verified files).`);
