import { describe, expect, it } from "vitest";
import type { Competency } from "../../../../../../packages/shared/src/rubric";
import {
  canAddCompetency,
  fromDraft,
  toDraft,
  toggleDropped,
} from "./competencyDraft";
import { backendEngineerRubric } from "../../../../../../packages/rubrics/src/templates/backendEngineer";

const competency: Competency = {
  id: "debugging",
  name: "Debugging",
  weight: 33,
  required: true,
  inferred: false,
  red_flags: ["blames others"],
  source_span: "debug production issues",
  signals: ["reads logs", "forms a hypothesis", "checks the fix"],
  questions: [
    { text: "Tell me about a bug.", followups: ["What did you measure?"] },
    { text: "How did you verify the fix?" },
  ],
  anchors: {
    "1": "a",
    "2": "b",
    "3": "c",
    "4": "d",
    "5": "e",
  },
};

describe("toDraft", () => {
  it("maps a competency into editable text", () => {
    expect(toDraft(competency)).toEqual({
      name: "Debugging",
      weight: "33",
      signals: "reads logs\nforms a hypothesis\nchecks the fix",
      questions: "Tell me about a bug.\nHow did you verify the fix?",
      followups: "What did you measure?",
      followupCounts: [1, 0],
      anchors: { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e" },
    });
  });
});

describe("fromDraft", () => {
  it("round-trips a fully populated competency", () => {
    expect(fromDraft(competency, toDraft(competency))).toEqual(competency);
  });

  it("normalizes name, weight, lines, and anchors", () => {
    const next = fromDraft(competency, {
      ...toDraft(competency),
      name: "  New name  ",
      weight: "abc",
      signals: " one \n\n two \n",
      anchors: { "1": " x ", "2": "y", "3": "z", "4": "w", "5": "v " },
    });

    expect(next.name).toBe("New name");
    expect(next.weight).toBe(33);
    expect(next.signals).toEqual(["one", "two"]);
    expect(next.anchors["1"]).toBe("x");
    expect(next.anchors["5"]).toBe("v");
  });

  it("treats an empty weight as zero, matching Number('')", () => {
    expect(fromDraft(competency, { ...toDraft(competency), weight: "" }).weight).toBe(0);
  });

  it("falls back to the old name when the new one is blank", () => {
    expect(fromDraft(competency, { ...toDraft(competency), name: "   " }).name).toBe(
      "Debugging",
    );
  });

  it("assigns follow-ups by the cursor and attaches leftovers to the last question", () => {
    const next = fromDraft(competency, {
      ...toDraft(competency),
      questions: "q1\nq2\nq3",
      followups: "f1\nf2\nf3",
      followupCounts: [1, 1, 0],
    });

    expect(next.questions).toEqual([
      { text: "q1", followups: ["f1"] },
      { text: "q2", followups: ["f2"] },
      { text: "q3", followups: ["f3"] },
    ]);
  });

  it("does not crash when counts exceed the available follow-up lines", () => {
    const next = fromDraft(competency, {
      ...toDraft(competency),
      questions: "q1\nq2",
      followups: "f1",
      followupCounts: [2, 2],
    });

    expect(next.questions).toEqual([
      { text: "q1", followups: ["f1"] },
      { text: "q2" },
    ]);
  });
});

describe("toggleDropped", () => {
  it("adds and removes an id", () => {
    expect(toggleDropped([], "a")).toEqual(["a"]);
    expect(toggleDropped(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("canAddCompetency", () => {
  it("allows up to eight kept competencies", () => {
    const rubric = {
      ...backendEngineerRubric,
      competencies: Array.from({ length: 8 }, (_, index) => ({
        ...backendEngineerRubric.competencies[0],
        id: `competency-${index}`,
      })),
    };
    expect(canAddCompetency(rubric, [])).toBe(false);
    expect(canAddCompetency(rubric, [rubric.competencies[0].id])).toBe(true);
  });
});
