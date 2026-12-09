#!/usr/bin/env node
/**
 * Builds open-interview/site into open-interview/site/dist with SHA-256 asset manifest.
 */
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, "..");
const distDir = path.join(siteRoot, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

for (const entry of ["index.html", "demo.html", "src", "public"]) {
  cpSync(path.join(siteRoot, entry), path.join(distDir, entry), { recursive: true });
}

const assets = [
  "public/3d/card-01-rune-desktop.png",
  "public/3d/card-02-duplex-voice.png",
  "public/3d/card-03-evidence-rubric.png",
  "public/3d/card-04-vault-privacy.png",
  "public/3d/card-05-six-modes.png",
  "public/3d/card-06-ivy-vision.png",
  "public/rune-ui-obsidian.png",
  "public/rune-ui-parchment.png",
];

const manifest = {
  version: "0.2.0",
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
console.log(`Built open-interview/site/dist (${assets.length} verified image assets).`);
