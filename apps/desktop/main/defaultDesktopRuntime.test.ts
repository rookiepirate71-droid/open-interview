import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

describe("default desktop runtime (Rune replaces Electron)", () => {
  it("routes default dev, build, start, and package scripts to Rune desktop while preserving legacy Electron", () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    const scripts = pkg.scripts as Record<string, string>;

    expect(scripts.dev).toBe("node scripts/run-rune-desktop.mjs dev");
    expect(scripts.build).toBe("node scripts/run-rune-desktop.mjs build");
    expect(scripts.start).toBe("node scripts/run-rune-desktop.mjs start");
    expect(scripts.package).toBe("node scripts/run-rune-desktop.mjs package");
    expect(scripts["test:rune"]).toBe("node scripts/run-rune-desktop.mjs test");

    // Legacy Electron scripts remain explicitly preserved under :electron-legacy
    expect(scripts["dev:electron-legacy"]).toContain("electron-vite");
    expect(scripts["build:electron-legacy"]).toContain("electron-vite");
    expect(scripts["package:electron-legacy"]).toContain("electron-builder");
  });

  it("dry-runs run-rune-desktop.mjs cleanly for all lifecycle commands", () => {
    const launcher = path.join(repoRoot, "scripts", "run-rune-desktop.mjs");
    for (const cmd of ["dev", "build", "start", "test", "clippy", "package"]) {
      const out = execFileSync("node", [launcher, "--dry-run", cmd], {
        cwd: repoRoot,
        encoding: "utf8",
      });
      const plan = JSON.parse(out);
      expect(plan.runtime).toBe("rune-desktop");
      expect(plan.command).toBe(cmd);
      expect(plan.dryRun).toBe(true);
      expect(plan.manifestPath).toMatch(/rune-desktop[\\/]Cargo\.toml$/);
    }
  });

  it("keeps forbid(unsafe_code) active in the default Rune desktop workspace manifest", () => {
    const cargoToml = readFileSync(path.join(repoRoot, "rune-desktop", "Cargo.toml"), "utf8");
    expect(cargoToml).toContain('unsafe_code = "forbid"');
    expect(cargoToml).toContain("apps/desktop");
  });
});
