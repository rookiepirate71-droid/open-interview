import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "./csp";

describe("contentSecurityPolicy", () => {
  it("blocks framing and form submission in production", () => {
    const policy = contentSecurityPolicy();

    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).not.toContain("ws://");
  });

  it("allows the Vite WebSocket only in development", () => {
    const policy = contentSecurityPolicy("http://127.0.0.1:5173");

    expect(policy).toContain("ws://127.0.0.1:5173");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
  });
});
