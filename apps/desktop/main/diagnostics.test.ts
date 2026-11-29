import { describe, expect, it } from "vitest";
import { formatDiagnostics } from "./diagnostics";

describe("formatDiagnostics", () => {
  it("includes versions and OS but no user data", () => {
    const text = formatDiagnostics({
      appVersion: "0.1.1",
      electron: "44.7.0",
      chromium: "142.0.0.0",
      node: "24.0.0",
      platform: "win32",
      arch: "x64",
      release: "10.0.26100",
    });

    expect(text).toContain("Open Interview 0.1.1");
    expect(text).toContain("Electron 44.7.0");
    expect(text).toContain("OS win32 x64");
    expect(text).not.toMatch(/transcript|rubric|key|token|C:\\/i);
  });
});
