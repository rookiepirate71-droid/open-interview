#!/usr/bin/env node
/**
 * Verifies Open Interview website SEO, structured data, accessibility, and local asset links.
 * Invoked by root `pnpm verify:seo` (`node site/scripts/verify-seo.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, "..");

const errors = [];

function checkHtml(fileName, { requireJsonLd = false } = {}) {
  const fullPath = path.join(siteRoot, fileName);
  if (!existsSync(fullPath)) {
    errors.push(`Missing HTML file: ${fileName}`);
    return;
  }
  const html = readFileSync(fullPath, "utf8");
  if (!/<title>[^<]+<\/title>/i.test(html)) errors.push(`${fileName}: missing <title>`);
  if (!/<meta\s+name="description"\s+content="[^"]+"/i.test(html)) {
    errors.push(`${fileName}: missing meta description`);
  }
  if (!/<h1[\s>]/i.test(html)) errors.push(`${fileName}: missing <h1>`);

  // Ensure every <img> carries non-empty alt text
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt="[^"]+"/i.test(m[0])) {
      errors.push(`${fileName}: <img> missing alt text: ${m[0].slice(0, 80)}`);
    }
  }

  // Verify every local ./ asset reference exists on disk
  for (const m of html.matchAll(/(?:href|src)="(\.\/[^"#?]+)"/gi)) {
    const rel = m[1];
    const target = path.resolve(siteRoot, rel);
    if (!existsSync(target)) {
      errors.push(`${fileName}: broken local asset reference ${rel}`);
    }
  }

  if (requireJsonLd) {
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
    if (!ldMatch) {
      errors.push(`${fileName}: missing JSON-LD structured data`);
    } else {
      try {
        const parsed = JSON.parse(ldMatch[1]);
        const types = (parsed["@graph"] || []).map((n) => n["@type"]);
        if (!types.includes("SoftwareApplication")) {
          errors.push(`${fileName}: JSON-LD missing SoftwareApplication`);
        }
        if (!types.includes("FAQPage")) {
          errors.push(`${fileName}: JSON-LD missing FAQPage`);
        }
      } catch (err) {
        errors.push(`${fileName}: invalid JSON-LD (${err.message})`);
      }
    }
  }
}

checkHtml("index.html", { requireJsonLd: true });
checkHtml("demo.html");

// Validate all 6 headless Blender 3D stills + 6 360-degree turntables referenced in src/fluid-cards.js
const fluidJs = readFileSync(path.join(siteRoot, "src", "fluid-cards.js"), "utf8");
const modelMatches = [...fluidJs.matchAll(/(?:stillSrc|turntableSrc):\s*"(\.\/public\/3d\/[^"]+)"/g)];
if (modelMatches.length !== 12) {
  errors.push(`Expected 12 Blender 3D assets (6 stills + 6 turntables) in src/fluid-cards.js, found ${modelMatches.length}`);
}
for (const m of modelMatches) {
  const target = path.resolve(siteRoot, m[1]);
  if (!existsSync(target)) {
    errors.push(`src/fluid-cards.js: missing Blender 3D asset ${m[1]}`);
  }
}

if (errors.length > 0) {
  console.error("SEO / Asset verification FAILED:\n - " + errors.join("\n - "));
  process.exit(1);
}

console.log(
  `SEO & asset verification PASSED (index.html + demo.html + JSON-LD + ${modelMatches.length} Blender 3D assets).`
);
