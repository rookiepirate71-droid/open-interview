import { describe, expect, it } from "vitest";
import { resolveAppAsset } from "./appProtocol";

const root = "C:\\app\\out\\renderer";

describe("resolveAppAsset", () => {
  it("maps the document and assets inside the renderer directory", () => {
    expect(resolveAppAsset(root, "app://bundle/index.html")).toBe(
      "C:\\app\\out\\renderer\\index.html",
    );
    expect(resolveAppAsset(root, "app://bundle/")).toBe(
      "C:\\app\\out\\renderer\\index.html",
    );
    expect(resolveAppAsset(root, "app://bundle/assets/index.js")).toBe(
      "C:\\app\\out\\renderer\\assets\\index.js",
    );
  });

  it("decodes a percent-encoded path before checking containment", () => {
    expect(resolveAppAsset(root, "app://bundle/assets/a%20b.js")).toBe(
      "C:\\app\\out\\renderer\\assets\\a b.js",
    );
  });

  it("rejects traversal, including encoded separators", () => {
    // The URL parser removes literal dot segments, so this stays inside.
    expect(resolveAppAsset(root, "app://bundle/../secret.txt")).toBe(
      "C:\\app\\out\\renderer\\secret.txt",
    );
    // An encoded slash survives parsing and becomes a separator afterwards.
    expect(resolveAppAsset(root, "app://bundle/..%2fsecret.txt")).toBeNull();
    expect(resolveAppAsset(root, "app://bundle/%2e%2e%2fsecret.txt")).toBeNull();
  });

  it("rejects another host or scheme", () => {
    expect(resolveAppAsset(root, "app://evil/index.html")).toBeNull();
    expect(resolveAppAsset(root, "file:///C:/app/out/renderer/index.html")).toBeNull();
    expect(resolveAppAsset(root, "https://bundle/index.html")).toBeNull();
  });

  it("rejects credentials, ports, NUL bytes, and malformed escapes", () => {
    expect(resolveAppAsset(root, "app://user:pass@bundle/index.html")).toBeNull();
    expect(resolveAppAsset(root, "app://bundle:8080/index.html")).toBeNull();
    expect(resolveAppAsset(root, "app://bundle/index%00.html")).toBeNull();
    expect(resolveAppAsset(root, "app://bundle/%E0%A4%A")).toBeNull();
    expect(resolveAppAsset(root, "not a url")).toBeNull();
  });
});
