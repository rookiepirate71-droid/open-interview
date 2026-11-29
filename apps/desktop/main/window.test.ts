import { describe, expect, it } from "vitest";
import {
  isAllowedNavigation,
  shouldReloadAfterCrash,
  type RendererTarget,
} from "./window";

const packagedTarget: RendererTarget = {
  preloadPath: "C:\\app\\out\\preload\\index.js",
  rendererPath: "C:\\app\\out\\renderer\\index.html",
  rendererDirectory: "C:\\app\\out\\renderer",
  allowedNavigation: "app://bundle/index.html",
};

describe("isAllowedNavigation", () => {
  it("allows only the packaged document and its hash routes", () => {
    expect(isAllowedNavigation(packagedTarget, "app://bundle/index.html", null)).toBe(true);
    expect(isAllowedNavigation(packagedTarget, "app://bundle/index.html#/report", null)).toBe(true);
    expect(isAllowedNavigation(packagedTarget, "app://bundle/other.html", null)).toBe(false);
    expect(isAllowedNavigation(packagedTarget, "app://bundle/index.html.evil", null)).toBe(false);
    expect(isAllowedNavigation(packagedTarget, "app://evil/index.html", null)).toBe(false);
    expect(isAllowedNavigation(packagedTarget, "https://example.com", null)).toBe(false);
  });

  it("allows both loopback origins in development and rejects everything else", () => {
    const devUrl = "http://localhost:5173";
    expect(isAllowedNavigation(packagedTarget, "http://localhost:5173/", devUrl)).toBe(true);
    expect(isAllowedNavigation(packagedTarget, "http://127.0.0.1:5173/interview", devUrl)).toBe(true);
    expect(isAllowedNavigation(packagedTarget, "https://localhost:5173/", devUrl)).toBe(false);
    expect(isAllowedNavigation(packagedTarget, "http://localhost:5174/", devUrl)).toBe(false);
    expect(isAllowedNavigation(packagedTarget, "not a url", devUrl)).toBe(false);
  });
});

describe("shouldReloadAfterCrash", () => {
  it("reloads a crashed, out-of-memory, abnormal, or killed renderer", () => {
    expect(shouldReloadAfterCrash("crashed")).toBe(true);
    expect(shouldReloadAfterCrash("oom")).toBe(true);
    expect(shouldReloadAfterCrash("abnormal-exit")).toBe(true);
    expect(shouldReloadAfterCrash("killed")).toBe(true);
  });

  it("does not reload a clean exit or an unrecoverable launch", () => {
    expect(shouldReloadAfterCrash("clean-exit")).toBe(false);
    expect(shouldReloadAfterCrash("launch-failed")).toBe(false);
    expect(shouldReloadAfterCrash("integrity-failure")).toBe(false);
  });
});
