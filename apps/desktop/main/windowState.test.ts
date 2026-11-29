import { describe, expect, it } from "vitest";
import { sanitizeWindowBounds } from "./windowState";

const displays = [
  { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
];

describe("sanitizeWindowBounds", () => {
  it("accepts bounds on a visible display and enforces the minimum size", () => {
    expect(
      sanitizeWindowBounds({ x: 100, y: 100, width: 400, height: 300 }, displays),
    ).toEqual({ x: 100, y: 100, width: 720, height: 620 });
  });

  it("rejects bounds that are off every display", () => {
    expect(
      sanitizeWindowBounds(
        { x: 5000, y: 5000, width: 1080, height: 760 },
        displays,
      ),
    ).toBeUndefined();
  });

  it("rejects missing or non-numeric bounds", () => {
    expect(sanitizeWindowBounds(undefined, displays)).toBeUndefined();
    expect(
      sanitizeWindowBounds({ x: "0", y: 0, width: 800, height: 600 }, displays),
    ).toBeUndefined();
  });
});
