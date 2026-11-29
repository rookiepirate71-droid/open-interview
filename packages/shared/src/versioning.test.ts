import { describe, expect, it } from "vitest";
import {
  checkCompatibility,
  compareSemver,
  currentVersionContract,
  parseSemver,
} from "./versioning";

describe("parseSemver", () => {
  it("accepts a plain or prerelease version and rejects junk", () => {
    expect(parseSemver("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseSemver("0.1.1-beta.1")).toEqual({ major: 0, minor: 1, patch: 1 });
    expect(parseSemver("1.2")).toBeUndefined();
    expect(parseSemver("v1.2.3")).toBeUndefined();
  });
});

describe("compareSemver", () => {
  it("orders major, minor, then patch", () => {
    expect(compareSemver("1.2.3", "1.2.3")).toBe(0);
    expect(compareSemver("1.2.3", "1.3.0")).toBeLessThan(0);
    expect(compareSemver("2.0.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareSemver("nope", "1.0.0")).toBeUndefined();
  });
});

describe("checkCompatibility", () => {
  it("accepts a peer on the same protocol and schema", () => {
    expect(checkCompatibility(currentVersionContract)).toEqual({
      compatible: true,
    });
  });

  it("rejects a protocol or schema mismatch", () => {
    expect(
      checkCompatibility({ ...currentVersionContract, protocolVersion: 2 }),
    ).toMatchObject({ compatible: false });
    expect(
      checkCompatibility({ ...currentVersionContract, dataSchemaVersion: 2 }),
    ).toMatchObject({ compatible: false });
  });

  it("rejects an older or non-semver app version", () => {
    expect(
      checkCompatibility({ ...currentVersionContract, appVersion: "0.0.9" }),
    ).toMatchObject({ compatible: false });
    expect(
      checkCompatibility({ ...currentVersionContract, appVersion: "dev" }),
    ).toMatchObject({ compatible: false });
  });
});
