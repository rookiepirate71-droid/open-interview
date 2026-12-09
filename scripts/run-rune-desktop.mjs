#!/usr/bin/env node
/**
 * Default desktop runtime launcher for Open Interview (Native Rust Rune Desktop).
 *
 * Replaces the legacy Electron launcher (`electron-vite` / `electron-builder`) as the
 * default `dev`, `build`, `start`, `test`, and `package` entrypoint in `package.json`.
 * Legacy Electron remains explicitly accessible via `pnpm *:electron-legacy`.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const runeDir = path.join(repoRoot, "rune-desktop");
const manifestPath = path.join(runeDir, "Cargo.toml");

function buildEnv() {
  const env = { ...process.env };
  const cargoBin = path.join(homedir(), ".cargo", "bin");
  if (existsSync(cargoBin)) {
    const sep = platform() === "win32" ? ";" : ":";
    const curPath = env.PATH || "";
    if (!curPath.split(sep).includes(cargoBin)) {
      env.PATH = `${cargoBin}${sep}${curPath}`;
    }
  }
  if (!env.CARGO_TARGET_DIR) {
    env.CARGO_TARGET_DIR = path.join(homedir(), ".cache", "open-interview-rune-target");
  }
  return env;
}

function resolvePlan(command, extraArgs, env) {
  const pkgArgs = ["--manifest-path", manifestPath, "-p", "open-interview-rune"];
  const binName = platform() === "win32" ? "open-interview-rune.exe" : "open-interview-rune";
  const releaseBin = path.join(env.CARGO_TARGET_DIR, "release", binName);
  const debugBin = path.join(env.CARGO_TARGET_DIR, "debug", binName);

  switch (command) {
    case "dev":
      return {
        runtime: "rune-desktop",
        command,
        executable: "cargo",
        args: ["run", ...pkgArgs, "--", ...extraArgs],
        cwd: runeDir,
      };
    case "build":
      return {
        runtime: "rune-desktop",
        command,
        executable: "cargo",
        args: ["build", "--release", ...pkgArgs, ...extraArgs],
        cwd: runeDir,
      };
    case "start":
      if (existsSync(releaseBin)) {
        return {
          runtime: "rune-desktop",
          command,
          executable: releaseBin,
          args: extraArgs,
          cwd: runeDir,
        };
      }
      if (existsSync(debugBin)) {
        return {
          runtime: "rune-desktop",
          command,
          executable: debugBin,
          args: extraArgs,
          cwd: runeDir,
        };
      }
      return {
        runtime: "rune-desktop",
        command,
        executable: "cargo",
        args: ["run", "--release", ...pkgArgs, "--", ...extraArgs],
        cwd: runeDir,
      };
    case "test":
      return {
        runtime: "rune-desktop",
        command,
        executable: "cargo",
        args: ["test", "--manifest-path", manifestPath, "--workspace", ...extraArgs],
        cwd: runeDir,
      };
    case "clippy":
      return {
        runtime: "rune-desktop",
        command,
        executable: "cargo",
        args: [
          "clippy",
          "--manifest-path",
          manifestPath,
          "--workspace",
          "--all-targets",
          "--",
          "-D",
          "warnings",
          ...extraArgs,
        ],
        cwd: runeDir,
      };
    case "package": {
      if (platform() === "win32") {
        return {
          runtime: "rune-desktop",
          command,
          executable: "pwsh",
          args: [
            "-NoProfile",
            "-File",
            path.join(runeDir, "apps", "desktop", "scripts", "package-windows.ps1"),
            ...extraArgs,
          ],
          cwd: runeDir,
        };
      }
      const scriptName = platform() === "darwin" ? "package-macos.sh" : "package-linux.sh";
      return {
        runtime: "rune-desktop",
        command,
        executable: "bash",
        args: [path.join(runeDir, "apps", "desktop", "scripts", scriptName), ...extraArgs],
        cwd: runeDir,
      };
    }
    default:
      throw new Error(
        `Unsupported rune-desktop command '${command}'. Expected one of: dev, build, start, test, clippy, package.`
      );
  }
}

function main() {
  const argv = process.argv.slice(2);
  let dryRun = false;
  const positional = [];
  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else {
      positional.push(arg);
    }
  }

  const command = positional[0] || "dev";
  const extraArgs = positional.slice(1);
  if (!existsSync(manifestPath)) {
    console.error(`Missing Rune desktop Cargo manifest at ${manifestPath}`);
    process.exit(1);
  }

  const env = buildEnv();
  const plan = resolvePlan(command, extraArgs, env);

  if (dryRun) {
    console.log(JSON.stringify({ ...plan, manifestPath, dryRun: true }, null, 2));
    process.exit(0);
  }

  const result = spawnSync(plan.executable, plan.args, {
    cwd: plan.cwd,
    env,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(
      `Failed to run ${plan.executable} for Open Interview Rune desktop: ${result.error.message}`
    );
    process.exit(1);
  }
  process.exit(result.status ?? 0);
}

main();
