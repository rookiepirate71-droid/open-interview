import { describe, expect, it } from "vitest";
import {
  assertTrustedSender,
  isTrustedSenderFrame,
  UntrustedSenderError,
} from "./sender";

const devPolicy = {
  allowedOrigins: ["http://127.0.0.1:5173", "http://localhost:5173"],
};

const packagedPolicy = {
  allowedOrigins: [],
  allowedDocumentUrl: "app://bundle/index.html",
};

function frame(url: string, parent: unknown = null) {
  return { url, parent };
}

describe("isTrustedSenderFrame", () => {
  it("accepts the top frame of the dev renderer", () => {
    expect(
      isTrustedSenderFrame(frame("http://127.0.0.1:5173/"), devPolicy),
    ).toBe(true);
    expect(
      isTrustedSenderFrame(frame("http://localhost:5173/#/intake"), devPolicy),
    ).toBe(true);
  });

  it("rejects another loopback port or host", () => {
    expect(
      isTrustedSenderFrame(frame("http://127.0.0.1:5174/"), devPolicy),
    ).toBe(false);
    expect(
      isTrustedSenderFrame(frame("http://evil.example/"), devPolicy),
    ).toBe(false);
  });

  it("accepts the packaged renderer document and its hash routes", () => {
    expect(
      isTrustedSenderFrame(
        frame("app://bundle/index.html"),
        packagedPolicy,
      ),
    ).toBe(true);
    expect(
      isTrustedSenderFrame(
        frame("app://bundle/index.html#/home"),
        packagedPolicy,
      ),
    ).toBe(true);
  });

  it("rejects a different packaged document", () => {
    expect(
      isTrustedSenderFrame(
        frame("app://bundle/other.html"),
        packagedPolicy,
      ),
    ).toBe(false);
  });

  it("rejects a local file even when it is inside the app directory", () => {
    expect(
      isTrustedSenderFrame(
        frame("file:///C:/app/out/renderer/index.html"),
        packagedPolicy,
      ),
    ).toBe(false);
  });

  it("rejects subframes even on the trusted origin", () => {
    expect(
      isTrustedSenderFrame(
        frame("http://127.0.0.1:5173/", {}),
        devPolicy,
      ),
    ).toBe(false);
  });

  it("rejects a missing frame or an unparseable URL", () => {
    expect(isTrustedSenderFrame(null, devPolicy)).toBe(false);
    expect(isTrustedSenderFrame(undefined, devPolicy)).toBe(false);
    expect(isTrustedSenderFrame(frame("not a url"), devPolicy)).toBe(false);
  });

  it("rejects everything when the policy is empty", () => {
    expect(
      isTrustedSenderFrame(frame("http://127.0.0.1:5173/"), {
        allowedOrigins: [],
      }),
    ).toBe(false);
  });
});

describe("assertTrustedSender", () => {
  it("throws a named error that names the channel", () => {
    expect(() =>
      assertTrustedSender(
        { senderFrame: frame("http://evil.example/") },
        devPolicy,
        "voice:start",
      ),
    ).toThrow(UntrustedSenderError);
    expect(() =>
      assertTrustedSender(
        { senderFrame: frame("http://evil.example/") },
        devPolicy,
        "voice:start",
      ),
    ).toThrow(/voice:start/);
  });

  it("passes the trusted frame through", () => {
    expect(() =>
      assertTrustedSender(
        { senderFrame: frame("http://127.0.0.1:5173/") },
        devPolicy,
        "voice:start",
      ),
    ).not.toThrow();
  });

  it("treats a disposed frame as untrusted", () => {
    const event = {
      get senderFrame(): { url: string; parent: unknown } {
        throw new Error("Render frame was disposed");
      },
    };
    expect(() => assertTrustedSender(event, devPolicy, "voice:start")).toThrow(
      UntrustedSenderError,
    );
  });
});
