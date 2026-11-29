import { describe, expect, it } from "vitest";
import type { CompetencyScore } from "../../shared/src/report";
import type { Competency, Rubric } from "../../shared/src/rubric";
import {
  buildSummary,
  findUncoveredMustCover,
  weightedOverall,
} from "./reportSummary";

function competency(id: string, name: string): Competency {
  return {
    id,
    name,
    weight: 1,
    signals: [],
    questions: [],
    anchors: { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e" },
  };
}

function rubric(competencies: Competency[], mustCover: string[]): Rubric {
  return {
    $id: "rubric.v1",
    role: "Backend Engineer",
    level: "senior",
    duration_minutes: 30,
    competencies,
    rules: { max_followups_per_competency: 1, must_cover: mustCover },
  };
}

function score(overrides: Partial<CompetencyScore> = {}): CompetencyScore {
  return {
    competencyId: "a",
    competencyName: "A",
    weight: 1,
    covered: true,
    answerCount: 1,
    verdict: { level: "3", evidence: ["x"], rationale: "r" },
    ...overrides,
  };
}

describe("weightedOverall", () => {
  it("returns undefined when covered weights sum to zero", () => {
    expect(
      weightedOverall([
        score({ weight: 0, verdict: { level: "5", evidence: ["x"], rationale: "r" } }),
        score({ weight: 0, verdict: { level: "1", evidence: ["x"], rationale: "r" } }),
      ]),
    ).toBeUndefined();
  });

  it("weights covered competencies and ignores uncovered weight", () => {
    expect(
      weightedOverall([
        score({ weight: 60, verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
        score({ weight: 10, verdict: { level: "1", evidence: ["x"], rationale: "r" } }),
        score({ weight: 999, covered: false, verdict: undefined }),
      ]),
    ).toBe(3.6);
  });

  it("rounds to one decimal place", () => {
    expect(
      weightedOverall([
        score({ verdict: { level: "3", evidence: ["x"], rationale: "r" } }),
        score({ verdict: { level: "3", evidence: ["x"], rationale: "r" } }),
        score({ verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
      ]),
    ).toBe(3.3);
  });
});

describe("buildSummary", () => {
  it("omits the overall clause when no score is available", () => {
    const r = rubric([competency("a", "Problem solving"), competency("b", "Communication")], []);
    const scores = [
      score({ competencyId: "a", competencyName: "Problem solving", verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
      score({ competencyId: "b", competencyName: "Communication", covered: false, verdict: undefined, answerCount: 0 }),
    ];

    expect(buildSummary(r, scores, undefined, [])).toBe(
      "Here is how the interview went. 1 of 2 competencies were covered. Problem solving scored 4 out of 5.",
    );
  });

  it("joins two uncovered names with 'and'", () => {
    const r = rubric(
      [competency("a", "Alpha"), competency("b", "Beta"), competency("c", "Gamma")],
      [],
    );
    const scores = [
      score({ competencyId: "a", competencyName: "Alpha", verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
      score({ competencyId: "b", competencyName: "Beta", covered: false, verdict: undefined, answerCount: 0 }),
      score({ competencyId: "c", competencyName: "Gamma", covered: false, verdict: undefined, answerCount: 0 }),
    ];

    expect(buildSummary(r, scores, 4, ["b", "c"])).toContain(
      "Beta and Gamma were not covered, so they are not scored.",
    );
  });

  it("uses an Oxford comma for three uncovered names", () => {
    const r = rubric(
      [
        competency("a", "Alpha"),
        competency("b", "Beta"),
        competency("c", "Gamma"),
        competency("d", "Delta"),
      ],
      [],
    );
    const scores = [
      score({ competencyId: "a", competencyName: "Alpha", verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
      score({ competencyId: "b", competencyName: "Beta", covered: false, verdict: undefined, answerCount: 0 }),
      score({ competencyId: "c", competencyName: "Gamma", covered: false, verdict: undefined, answerCount: 0 }),
      score({ competencyId: "d", competencyName: "Delta", covered: false, verdict: undefined, answerCount: 0 }),
    ];

    expect(buildSummary(r, scores, 4, ["b", "c", "d"])).toContain(
      "Beta, Gamma, and Delta were not covered, so they are not scored.",
    );
  });

  it("uses singular agreement for one uncovered name", () => {
    const r = rubric([competency("a", "Alpha"), competency("b", "Beta")], []);
    const scores = [
      score({ competencyId: "a", competencyName: "Alpha", verdict: { level: "4", evidence: ["x"], rationale: "r" } }),
      score({ competencyId: "b", competencyName: "Beta", covered: false, verdict: undefined, answerCount: 0 }),
    ];

    expect(buildSummary(r, scores, 4, ["b"])).toContain(
      "Beta was not covered, so it is not scored.",
    );
  });

  it("reports an incomplete interview when nothing could be scored", () => {
    const r = rubric([competency("a", "Alpha")], []);
    expect(
      buildSummary(r, [score({ covered: false, verdict: undefined, answerCount: 1 })], undefined, []),
    ).toMatch(/incomplete/);
    expect(
      buildSummary(r, [score({ covered: false, verdict: undefined, answerCount: 0 })], undefined, []),
    ).toMatch(/nothing to score/);
  });
});

describe("findUncoveredMustCover", () => {
  it("excludes a competency that was asked but could not be scored", () => {
    const r = rubric([competency("a", "Alpha"), competency("b", "Beta")], ["a", "b"]);
    const scores = [
      score({ competencyId: "a", answerCount: 1, covered: true }),
      score({ competencyId: "b", answerCount: 2, covered: false, verdict: undefined }),
    ];

    expect(findUncoveredMustCover(r, scores)).toEqual([]);
  });

  it("keeps a must-cover id that is not in the rubric", () => {
    const r = rubric([competency("a", "Alpha")], ["z"]);
    expect(findUncoveredMustCover(r, [score({ competencyId: "a" })])).toEqual(["z"]);
  });
});
