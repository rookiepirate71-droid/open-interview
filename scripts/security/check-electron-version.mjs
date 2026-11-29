#!/usr/bin/env node
/**
 * Keep the app on a supported Electron major.
 *
 * Electron ships Chromium security fixes with each release. Staying several
 * majors behind means shipping known browser vulnerabilities. The minimum is
 * reviewed when a new major lands; Dependabot handles patches and minors but
 * deliberately leaves majors for a manual hardening pass.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const minimumMajor = 40;

const electronPackage = JSON.parse(
  await readFile(
    path.join(root, "node_modules", "electron", "package.json"),
    "utf8",
  ),
);
const installedMajor = Number.parseInt(
  String(electronPackage.version).split(".")[0],
  10,
);

const dependabot = await readFile(
  path.join(root, ".github", "dependabot.yml"),
  "utf8",
);
const majorsAreManual =
  dependabot.includes("dependency-name: electron") &&
  dependabot.includes("version-update:semver-major");

const failures = [];
if (!Number.isInteger(installedMajor) || installedMajor < minimumMajor) {
  failures.push(
    `Electron ${electronPackage.version} is older than the supported major ${minimumMajor}`,
  );
}
if (!majorsAreManual) {
  failures.push(
    "Dependabot must leave Electron major updates for a manual hardening pass",
  );
}

if (failures.length === 0) {
  console.log(
    `PASS  Electron ${electronPackage.version} is within the supported range; major updates are manual`,
  );
  process.exit(0);
}

for (const failure of failures) console.log(`FAIL  ${failure}`);
process.exit(1);
