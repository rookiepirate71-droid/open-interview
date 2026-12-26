import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const siteRoot = path.resolve(import.meta.dirname, "..");

describe("Open Interview website (DR 09-A/B, Agent Orb, dither waves, Blender 3D, fofr posters)", () => {
  it("passes scripts/verify-seo.mjs and scripts/build-site.mjs cleanly", () => {
    const seoOut = execFileSync("node", [path.join(siteRoot, "scripts", "verify-seo.mjs")], {
      encoding: "utf8",
    });
    expect(seoOut).toContain("PASSED");

    const buildOut = execFileSync("node", [path.join(siteRoot, "scripts", "build-site.mjs")], {
      encoding: "utf8",
    });
    const manifestPath = path.join(siteRoot, "dist", "build-manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(buildOut).toContain(`${Object.keys(manifest.assets).length} verified files`);
    for (const rel of [
      "index.html", "desktop.html", "demo.html", "src/voice/studio.js", "src/voice/studio.css",
      "src/voice/duplex.js", "public/voice/particles.wasm", "public/voice/crystal.webp",
      "public/voice/signal.mp4", "public/voice/sans.woff2", "public/voice/mark.svg",
      "public/voice/choir.mp4", "public/voice/pitch.mp4", "public/voice/pitch.jpg",
      "public/voice/room-01.jpg", "public/voice/room-02.jpg", "public/voice/room-03.jpg",
    ]) {
      const file = readFileSync(path.join(siteRoot, rel));
      expect(manifest.assets[rel]).toEqual({
        bytes: file.length,
        sha256: createHash("sha256").update(file).digest("hex"),
      });
    }
  });

  it("ships all 6 headless Blender 3D stills, 6 360-degree turntables, 2 Rune UI themes, and 3 fofr archival posters", () => {
    const requiredImages = [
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
    for (const rel of requiredImages) {
      const p = path.join(siteRoot, rel);
      expect(existsSync(p), `Missing image ${rel}`).toBe(true);
      expect(statSync(p).size).toBeGreaterThan(20_000);
    }
  });

  it("enforces DR 09-A/B palette, Rune Dither Fluid Cards with real 3D mounts, fonts, and verified metrics", () => {
    const css = readFileSync(path.join(siteRoot, "src", "styles.css"), "utf8");
    expect(css).toContain("#f3eee2");
    expect(css).toContain("#121212");
    expect(css).toContain("#ebe2d4");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain('"Serotiva"');
    expect(css).toContain('"Mona Sans"');

    const fontsCss = readFileSync(path.join(siteRoot, "src", "fonts.css"), "utf8");
    expect(fontsCss).toContain('font-family: "Serotiva"');

    const fluid = readFileSync(path.join(siteRoot, "src", "fluid-cards.js"), "utf8");
    expect(fluid).toContain("window.RuneCards");
    expect(fluid).toContain("turntable-01-rune-desktop.webp");
    expect(fluid).not.toContain("3D SLOT");

    const orb = readFileSync(path.join(siteRoot, "src", "orb.js"), "utf8");
    expect(orb).toContain("moon");
    expect(orb).toContain("ripple");
    expect(orb).toContain("drape");

    const wave = readFileSync(path.join(siteRoot, "src", "dither-wave.js"), "utf8");
    expect(wave).toContain("initClickDitherWaves");
    expect(wave).toContain("DotScreenLoop");

    const html = readFileSync(path.join(siteRoot, "desktop.html"), "utf8");
    expect(html).toContain("9.84 GiB");
    expect(html).toContain("59.38 ms");
    expect(html).toContain("34 / 34");
    expect(html).toContain("$0.0025");
    expect(html).toContain("v0.2.0-rune");
  });
});
