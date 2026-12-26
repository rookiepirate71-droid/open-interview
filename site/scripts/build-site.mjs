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

for (const entry of ["index.html", "desktop.html", "demo.html", "src", "public"]) {
  cpSync(path.join(siteRoot, entry), path.join(distDir, entry), { recursive: true });
}

const assets = [
  "public/3d/card-01-rune-desktop.png",
  "public/3d/card-02-duplex-voice.png",
  "public/3d/card-03-evidence-rubric.png",
  "public/3d/card-04-vault-privacy.png",
  "public/3d/card-05-six-modes.png",
  "public/3d/card-06-ivy-vision.png",
  "public/3d/turntable-01-rune-desktop.webp",
  "public/3d/turntable-02-duplex-voice.webp",
  "public/3d/turntable-03-evidence-rubric.webp",
  "public/3d/turntable-04-vault-privacy.webp",
  "public/3d/turntable-05-six-modes.webp",
  "public/3d/turntable-06-ivy-vision.webp",
  "public/rune-ui-obsidian.png",
  "public/rune-ui-parchment.png",
  "public/posters/poster-01-still-honest.png",
  "public/posters/poster-02-duplex-orb.png",
  "public/posters/poster-03-verbatim-cut.png",
];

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
console.log(`Built open-interview/site/dist (${assets.length} verified image assets).`);
