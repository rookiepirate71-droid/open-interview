import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * NSIS uninstaller safety.
 *
 * The uninstaller is the only code path in the product that can destroy a
 * candidate's interviews, reports, rubrics and settings. HAG-37 was filed after
 * a verification run pressed Enter on `Delete all Open Interview data?` and
 * lost a profile: the prompt used `MB_YESNO` with no `MB_DEFBUTTON2`, which
 * makes Yes the default button, and it also blocked `uninstaller.exe /S`.
 *
 * This is a structural test, not a behavioural one. It cannot prove what NSIS
 * does at runtime; it pins the three properties that made the incident
 * possible, so removing any of them fails here instead of at a user's profile.
 * The destructive path itself is deliberately never exercised.
 */
const scriptPath = fileURLToPath(
  new URL("../../../build/installer.nsh", import.meta.url),
);

function uninstallMacro(): string[] {
  const source = readFileSync(scriptPath, "utf8");
  const start = source.indexOf("!macro customUnInstall");
  const end = source.indexOf("!macroend", start);
  expect(start, "customUnInstall macro is missing").toBeGreaterThanOrEqual(0);
  expect(end, "customUnInstall macro is not closed").toBeGreaterThan(start);
  return source
    .slice(start, end)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith(";"));
}

describe("uninstaller data prompt", () => {
  const lines = uninstallMacro();

  const indexOf = (predicate: (line: string) => boolean) =>
    lines.findIndex(predicate);
  const deleteIndex = indexOf((line) => line.startsWith('RMDir /r "$APPDATA'));
  const promptIndex = indexOf((line) => line.startsWith("MessageBox"));
  const silentIndex = indexOf((line) => line.startsWith("IfSilent"));

  it("defaults the destructive prompt to No", () => {
    expect(promptIsSafe(lines[promptIndex] ?? "")).toBe(true);
  });

  it("asks before deleting anything", () => {
    expect(deleteIndex).toBeGreaterThan(-1);
    expect(promptIndex).toBeGreaterThan(-1);
    expect(promptIndex).toBeLessThan(deleteIndex);
  });

  it("does not block a silent uninstall on the prompt", () => {
    expect(silentIndex).toBeGreaterThan(-1);
    expect(silentIndex).toBeLessThan(promptIndex);

    // Both the silent path and an answered No must land on a label that is
    // emitted *after* the RMDir, so neither can fall through into the delete.
    const label = /^([A-Za-z_][\w]*):$/.exec(lines[deleteIndex + 1] ?? "");
    expect(label, "expected the data delete to end in a skip label").not.toBeNull();
    expect(lines[silentIndex]).toMatch(/^IfSilent\s+[A-Za-z_][\w]*$/);
    expect(lines[silentIndex]?.split(/\s+/)[1]).toBe(label?.[1]);
    expect(lines[promptIndex]).toMatch(new RegExp(`IDNO\\s+${label?.[1]}$`));
  });
});

function promptIsSafe(line: string): boolean {
  if (!/^MessageBox\b/.test(line)) return false;
  // MB_DEFBUTTON2 is the flag that puts focus on No. MB_DEFBUTTON3/4 would also
  // move the default away from Yes, but no third button exists on MB_YESNO.
  return /\bMB_DEFBUTTON2\b/.test(line) && !/\bMB_DEFBUTTON1\b/.test(line);
}

/**
 * The desktop-shortcut policy, pinned next to the uninstaller because both are
 * installer behaviour that no app-level test can observe.
 *
 * `true` maps to electron-builder's FRESH_INSTALL policy. The template writes
 * `KeepShortcuts=true` on every install, so a later run takes the update branch,
 * and that branch only creates the link when `${ifNot} ${isUpdated}` holds. An
 * install over an existing install therefore never creates a missing desktop
 * shortcut; `"always"` is the only value that emits RECREATE_DESKTOP_SHORTCUT.
 */
describe("desktop shortcut policy", () => {
  const manifest = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../../package.json", import.meta.url)),
      "utf8",
    ),
  ) as { build?: { nsis?: { createDesktopShortcut?: unknown } } };

  it("recreates the shortcut on an update, not only on a fresh install", () => {
    expect(manifest.build?.nsis?.createDesktopShortcut).toBe("always");
  });
});
