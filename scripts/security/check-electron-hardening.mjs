#!/usr/bin/env node
/**
 * Repeatable Electron hardening check.
 *
 * This is a source-level gate, not a replacement for Electronegativity or a
 * pen test. It fails when a known P0 control is removed from the source.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();

async function read(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

const [windowSource, cspSource, indexHtml, preload, permissions, mainIndex, providerStore, packageJson, fuses] =
  await Promise.all([
    read("apps/desktop/main/window.ts"),
    read("apps/desktop/main/csp.ts"),
    read("apps/desktop/renderer/index.html"),
    read("apps/desktop/preload/index.ts"),
    read("apps/desktop/main/permissions.ts"),
    read("apps/desktop/main/index.ts"),
    read("apps/desktop/main/providerStore.ts"),
    read("package.json"),
    read("scripts/apply-fuses.mjs"),
  ]);

const checks = [
  ["contextIsolation is enabled", windowSource.includes("contextIsolation: true")],
  ["nodeIntegration is disabled", windowSource.includes("nodeIntegration: false")],
  ["renderer sandbox is enabled", windowSource.includes("sandbox: true")],
  ["DevTools are disabled in packaged builds", windowSource.includes("devTools: !app.isPackaged")],
  ["new windows are denied", windowSource.includes('setWindowOpenHandler(() => ({ action: "deny" }))')],
  ["navigation is checked", windowSource.includes('"will-navigate"')],
  ["CSP is installed on the renderer session", mainIndex.includes("installContentSecurityPolicy()")],
  ["CSP blocks framing", cspSource.includes("frame-ancestors 'none'")],
  ["CSP restricts form actions", cspSource.includes("form-action 'self'")],
  ["CSP blocks plugins", cspSource.includes("object-src 'none'")],
  ["CSP restricts the base URI", cspSource.includes("base-uri 'none'")],
  ["renderer meta CSP blocks framing", indexHtml.includes("frame-ancestors 'none'")],
  ["renderer meta CSP restricts forms", indexHtml.includes("form-action 'self'")],
  ["preload uses contextBridge", preload.includes("contextBridge.exposeInMainWorld")],
  ["preload exposes only the curated desktop API", /contextBridge\.exposeInMainWorld\(\s*["'][^"']+["']\s*,\s*desktopApi\s*\)/.test(preload)],
  ["permission handler exists", permissions.includes("setPermissionRequestHandler")],
  ["permission check handler exists", permissions.includes("setPermissionCheckHandler")],
  ["permission handler allows microphone audio", permissions.includes('mediaTypes.every((type) => type === "audio")') && permissions.includes('details.mediaType === "audio"')],
  ["permission handler does not grant camera", !/video\s*:\s*true|mediaType\s*===\s*["']video["']/.test(permissions)],
  ["single-instance lock exists", mainIndex.includes("requestSingleInstanceLock")],
  ["safeStorage encrypts keys", providerStore.includes("safeStorage.encryptString")],
  ["safeStorage decrypts keys", providerStore.includes("safeStorage.decryptString")],
  ["fuses are applied after packaging", packageJson.includes('"afterPack": "scripts/apply-fuses.mjs"')],
  ["ASAR packaging is enabled", packageJson.includes('"asar": true')],
  ["packaging whitelists only build subtrees", !packageJson.includes('"out/**/*"') && ["out/main/**/*", "out/preload/**/*", "out/renderer/**/*"].every((entry) => packageJson.includes(`"${entry}"`))],
  ["RunAsNode is disabled", fuses.includes("[FuseV1Options.RunAsNode]: false")],
  ["NODE_OPTIONS is disabled", fuses.includes("[FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false")],
  ["CLI inspect is disabled", fuses.includes("[FuseV1Options.EnableNodeCliInspectArguments]: false")],
  ["ASAR integrity is enabled", fuses.includes("[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true")],
  ["only the ASAR app is loaded", fuses.includes("[FuseV1Options.OnlyLoadAppFromAsar]: true")],
  ["no inspect flag in package scripts", !/--inspect|remote-debugging-port/.test(packageJson)],
];

let failed = 0;
for (const [label, passed] of checks) {
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}`);
  if (!passed) failed += 1;
}

console.log(`\nElectron hardening: ${checks.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
