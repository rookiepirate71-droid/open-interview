import { describe, expect, it } from "vitest";
import { deepLinkFromArgv, parseDeepLink, webFallbackUrl } from "./deepLink";

const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

describe("parseDeepLink", () => {  it("accepts the one supported session link", () => {
    expect(parseDeepLink(`openinterview://session/${id}`)).toEqual({
      kind: "session",
      sessionId: id,
    });
  });

  it("rejects another host, scheme, or path", () => {
    expect(parseDeepLink(`openinterview://start/${id}`)).toBeNull();
    expect(parseDeepLink(`https://session/${id}`)).toBeNull();
    expect(parseDeepLink(`openinterview://session/${id}/extra`)).toBeNull();
    expect(parseDeepLink(`openinterview://session/`)).toBeNull();
  });

  it("rejects a non-UUID or a different UUID version", () => {
    expect(parseDeepLink("openinterview://session/../../secret")).toBeNull();
    expect(parseDeepLink("openinterview://session/not-a-uuid")).toBeNull();
    expect(
      parseDeepLink("openinterview://session/3f2504e0-4f89-11d3-9a0c-0305e82c3301"),
    ).toBeNull();
  });

  it("rejects credentials, ports, queries, and fragments", () => {
    expect(
      parseDeepLink(`openinterview://user:pass@session/${id}`),
    ).toBeNull();
    expect(parseDeepLink(`openinterview://session:8080/${id}`)).toBeNull();
    expect(parseDeepLink(`openinterview://session/${id}?run=1`)).toBeNull();
    expect(parseDeepLink(`openinterview://session/${id}#go`)).toBeNull();
  });

  it("rejects empty, oversized, and malformed input", () => {
    expect(parseDeepLink("")).toBeNull();
    expect(parseDeepLink("not a url")).toBeNull();
    expect(parseDeepLink(`openinterview://session/${"a".repeat(3000)}`)).toBeNull();
  });
});

describe("deepLinkFromArgv", () => {
  it("finds the first protocol argument and ignores the rest", () => {
    expect(
      deepLinkFromArgv([
        "Open Interview.exe",
        "--flag",
        `openinterview://session/${id}`,
      ]),
    ).toBe(`openinterview://session/${id}`);
  });

  it("returns undefined when no protocol argument exists", () => {
    expect(deepLinkFromArgv(["Open Interview.exe", "--smoke-test"])).toBeUndefined();
  });
});

describe("webFallbackUrl", () => {
  it("builds an HTTPS fallback only when a base URL is configured", () => {
    expect(webFallbackUrl(id, "https://app.example.test/")).toBe(
      `https://app.example.test/session.html?id=${id}`,
    );
    expect(webFallbackUrl(id, "http://app.example.test/")).toBeUndefined();
    expect(webFallbackUrl("not-a-uuid", "https://app.example.test/")).toBeUndefined();
    expect(webFallbackUrl(id, undefined)).toBeUndefined();
  });
});
