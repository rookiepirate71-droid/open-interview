import { describe, expect, it } from "vitest";
import { resolveFeatureFlags } from "./featureFlags";

describe("resolveFeatureFlags", () => {
  it("uses the local-first defaults", () => {
    expect(resolveFeatureFlags(undefined, "win32")).toEqual({
      practiceMode: true,
      cloudProviders: false,
      micTest: true,
      bargeIn: true,
    });
  });

  it("applies a boolean override", () => {
    expect(
      resolveFeatureFlags({ practiceMode: false }, "win32").practiceMode,
    ).toBe(false);
  });

  it("honours a per-platform kill switch", () => {
    const config = {
      cloudProviders: { enabled: true, platforms: ["darwin"] },
    };
    expect(resolveFeatureFlags(config, "win32").cloudProviders).toBe(false);
    expect(resolveFeatureFlags(config, "darwin").cloudProviders).toBe(true);
  });

  it("ignores an unknown flag", () => {
    expect(
      resolveFeatureFlags({ unknown: true } as never, "win32"),
    ).toEqual(resolveFeatureFlags(undefined, "win32"));
  });
});
