import { describe, expect, it } from "vitest";
import { currentTimeZone, formatDateTime } from "./format";

describe("formatDateTime", () => {
  it("formats in an explicit time zone", () => {
    const timestamp = Date.UTC(2026, 10, 2, 12, 30);
    expect(
      formatDateTime(timestamp, { locale: "en-US", timeZone: "UTC" }),
    ).toContain("2026");
    expect(
      formatDateTime(timestamp, { locale: "en-US", timeZone: "UTC" }),
    ).toContain("12:30");
  });

  it("falls back to ISO for an invalid date and an unknown zone", () => {
    expect(formatDateTime(Number.NaN)).toBe("unknown");
    expect(
      formatDateTime(Date.UTC(2026, 10, 2, 12, 30), {
        timeZone: "Not/AZone",
      }),
    ).toContain("2026-11-02T12:30:00.000Z");
  });
});

describe("currentTimeZone", () => {
  it("returns a non-empty zone name", () => {
    expect(currentTimeZone().length).toBeGreaterThan(0);
  });
});
