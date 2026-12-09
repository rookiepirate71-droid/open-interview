import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const siteRoot = path.resolve(import.meta.dirname, "..");

describe("Open Interview website (Wrapped 3D show-cards, dither, and verified metrics)", () => {
  it("passes scripts/verify-seo.mjs and scripts/build-site.mjs cleanly", () => {
    const seoOut = execFileSync("node", [path.join(siteRoot, "scripts", "verify-seo.mjs")], {
      encoding: "utf8",
    });
    expect(seoOut).toContain("PASSED");

    const buildOut = execFileSync("node", [path.join(siteRoot, "scripts", "build-site.mjs")], {
      encoding: "utf8",
    });
    expect(buildOut).toContain("8 verified image assets");

    const manifestPath = path.join(siteRoot, "dist", "build-manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(Object.keys(manifest.assets)).toHaveLength(8);
  });

  it("ships all 6 headless Blender Cycles 3D PNG mockups and both compiled Rune UI themes", () => {
    const requiredImages = [
      "public/3d/card-01-rune-desktop.png",
      "public/3d/card-02-duplex-voice.png",
      "public/3d/card-03-evidence-rubric.png",
      "public/3d/card-04-vault-privacy.png",
      "public/3d/card-05-six-modes.png",
      "public/3d/card-06-ivy-vision.png",
      "public/rune-ui-obsidian.png",
      "public/rune-ui-parchment.png",
    ];
    for (const rel of requiredImages) {
      const p = path.join(siteRoot, rel);
      expect(existsSync(p), `Missing image ${rel}`).toBe(true);
      expect(statSync(p).size).toBeGreaterThan(50_000);
    }
  });

  it("includes exact oi-theme obsidian & parchment palettes, Bayer dither engine, and honest verified metrics", () => {
    const css = readFileSync(path.join(siteRoot, "src", "styles.css"), "utf8");
    expect(css).toContain("#131210");
    expect(css).toContain("#f3eee4");
    expect(css).toContain("#d9534f");
    expect(css).toContain("#9e2a2b");

    const dither = readFileSync(path.join(siteRoot, "src", "dither.js"), "utf8");
    expect(dither).toContain("BAYER_4X4");

    const html = readFileSync(path.join(siteRoot, "index.html"), "utf8");
    expect(html).toContain("9.84 GiB");
    expect(html).toContain("59.38 ms");
    expect(html).toContain("34 / 34");
    expect(html).toContain("$0.0025");
    expect(html).toContain("ChaCha20-Poly1305");
    expect(html).toContain("Disabled by default (fail-closed)");
  });
});
