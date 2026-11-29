import { describe, expect, it } from "vitest";
import { roundSteps } from "./roundPlan";

const rounds = [
  { id: "warmup", minutes: 5, style: "warmup" },
  { id: "core", minutes: 15, style: "core" },
  { id: "close", minutes: 10, style: "close" },
];

describe("roundSteps", () => {
  it("marks every round upcoming before the interview starts", () => {
    expect(roundSteps(rounds, -1).map((step) => step.state)).toEqual([
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  it("assigns boundaries to the next round", () => {
    expect(roundSteps(rounds, 0).map((step) => step.state)).toEqual([
      "current",
      "upcoming",
      "upcoming",
    ]);
    expect(roundSteps(rounds, 5).map((step) => step.state)).toEqual([
      "done",
      "current",
      "upcoming",
    ]);
    expect(roundSteps(rounds, 20).map((step) => step.state)).toEqual([
      "done",
      "done",
      "current",
    ]);
    expect(roundSteps(rounds, 30).map((step) => step.state)).toEqual([
      "done",
      "done",
      "done",
    ]);
  });

  it("skips zero-minute rounds without advancing the cursor", () => {
    const steps = roundSteps(
      [
        { id: "skip", minutes: 0, style: "skip" },
        { id: "first", minutes: 5, style: "first" },
      ],
      0,
    );

    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ id: "first", startMinute: 0, state: "current" });
  });

  it("accumulates start minutes over kept rounds only", () => {
    expect(roundSteps(rounds, 0).map((step) => step.startMinute)).toEqual([
      0, 5, 20,
    ]);
  });
});
