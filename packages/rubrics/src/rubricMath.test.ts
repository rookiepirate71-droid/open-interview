import { describe, expect, it } from "vitest";
import {
  distributeWeights,
  emptyCompetency,
  estimateDurationMinutes,
  redistributeWeights,
} from "./rubricMath";

describe("distributeWeights", () => {
  it("weights required competencies above preferred ones and totals 100", () => {
    const weights = distributeWeights([
      { id: "a", required: true },
      { id: "b", required: true },
      { id: "c" },
    ]);

    expect(Object.fromEntries(weights)).toEqual({ a: 43, b: 43, c: 14 });
    expect([...weights.values()].reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it("gives a single preferred competency all 100", () => {
    expect(Object.fromEntries(distributeWeights([{ id: "only" }]))).toEqual({
      only: 100,
    });
  });

  it("returns an empty map for no entries", () => {
    expect(distributeWeights([]).size).toBe(0);
  });
});

describe("redistributeWeights", () => {
  it("clamps negative weights to zero", () => {
    expect(
      Object.fromEntries(
        redistributeWeights([
          { id: "a", weight: -5 },
          { id: "b", weight: 10 },
        ]),
      ),
    ).toEqual({ a: 0, b: 100 });
  });

  it("uses a stable tie-break for equal weights", () => {
    expect(
      Object.fromEntries(
        redistributeWeights([
          { id: "a", weight: 1 },
          { id: "b", weight: 1 },
          { id: "c", weight: 1 },
        ]),
      ),
    ).toEqual({ a: 34, b: 33, c: 33 });
  });

  it("keeps all-zero weights at zero rather than dropping them", () => {
    expect(
      Object.fromEntries(
        redistributeWeights([
          { id: "a", weight: 0 },
          { id: "b", weight: 0 },
        ]),
      ),
    ).toEqual({ a: 0, b: 0 });
  });

  it("returns an empty map for no entries", () => {
    expect(redistributeWeights([]).size).toBe(0);
  });
});

describe("estimateDurationMinutes", () => {
  it("rounds to one decimal place", () => {
    expect(estimateDurationMinutes(3, 2)).toBe(13.5);
    expect(estimateDurationMinutes(0, 2)).toBe(0);
  });
});

describe("emptyCompetency", () => {
  it("reuses the first free competency id", () => {
    expect(emptyCompetency([]).id).toBe("competency-1");
    expect(emptyCompetency(["competency-1"]).id).toBe("competency-2");
    expect(emptyCompetency(["competency-1", "competency-2"]).id).toBe(
      "competency-3",
    );
  });

  it("is marked inferred and has no source span", () => {
    const competency = emptyCompetency([]);
    expect(competency.inferred).toBe(true);
    expect(competency.source_span).toBeUndefined();
    expect(competency.weight).toBe(0);
  });
});
