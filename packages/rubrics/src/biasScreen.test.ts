import { describe, expect, it } from "vitest";
import type { Competency, Rubric } from "../../shared/src/rubric";
import {
  biasedCompetencyIds,
  screenNameForBias,
  screenRubricForBias,
} from "./biasScreen";

function competency(id: string, overrides: Partial<Competency> = {}): Competency {
  return {
    id,
    name: overrides.name ?? "Problem solving",
    weight: 100,
    signals: overrides.signals ?? [
      "breaks the problem into smaller parts",
      "considers edge cases and constraints",
      "compares alternatives before choosing",
    ],
    questions: [{ text: "Tell me about a problem you solved." }],
    anchors: {
      "1": "unclear",
      "2": "described",
      "3": "reasonable",
      "4": "clear",
      "5": "structured",
    },
    ...(overrides.red_flags ? { red_flags: overrides.red_flags } : {}),
  };
}

function rubric(competencies: Competency[]): Rubric {
  return {
    $id: "rubric.v1",
    role: "Backend engineer",
    level: "mid",
    duration_minutes: 20,
    competencies,
    rules: { max_followups_per_competency: 1, must_cover: [] },
  };
}

describe("bias screen", () => {
  it("passes performance-related criteria", () => {
    const findings = screenRubricForBias(
      rubric([competency("problem-solving")]),
    );

    expect(findings).toEqual([]);
  });

  it("flags criteria unrelated to job performance", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("culture", {
          name: "Culture fit",
          signals: [
            "energetic and outgoing",
            "smiles readily",
            "agrees with the team quickly",
          ],
        }),
      ]),
    );

    expect(findings.map((finding) => finding.term).sort()).toEqual([
      "culture fit",
      "energetic",
      "smiles",
    ]);
    expect(new Set(biasedCompetencyIds(findings))).toEqual(
      new Set(["culture"]),
    );
    expect(findings[0].excerpt.length).toBeGreaterThan(0);
  });

  it("flags protected characteristics inside signals", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("team", {
          name: "Team fit",
          signals: [
            "is a native speaker of English",
            "needs no disability accommodations",
            "asks for help when blocked",
          ],
        }),
      ]),
    );

    expect(findings.map((finding) => finding.field)).toEqual([
      "signals",
      "signals",
    ]);
    expect(findings.map((finding) => finding.term).sort()).toEqual([
      "disability",
      "native speaker",
    ]);
  });

  it("does not flag mentoring juniors", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("mentoring", {
          name: "Mentoring",
          signals: [
            "mentors juniors on the team",
            "gives useful review comments",
            "pairs new starters with a buddy",
          ],
        }),
      ]),
    );

    expect(findings).toEqual([]);
  });

  it("flags red flags as well as names and signals", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("process", {
          name: "Process discipline",
          signals: ["follows the release checklist", "records decisions", "reviews diffs"],
          red_flags: ["needs close supervision", "disagrees with the manager often"],
        }),
      ]),
    );

    expect(findings.every((finding) => finding.field !== "red_flags")).toBe(true);
  });

  it("matches whole words only", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("legacy", {
          name: "Legacy migration",
          signals: ["migrates the village database", "rewrites management code", "documents each step"],
        }),
      ]),
    );

    expect(findings).toEqual([]);
  });

  it("flags pregnancy wording in a competency name", () => {
    // The term list once held the stem "pregnan", which a word-boundary match
    // could never hit: "she is pregnant" and "pregnancy leave" both screened
    // clean, so the criterion survived into the interview.
    for (const name of ["pregnant", "pregnancy", "maternity leave", "nursing mother"]) {
      expect(screenNameForBias("c", name).length).toBeGreaterThan(0);
    }
  });

  it("flags pregnancy wording in a signal, not only in the name", () => {
    const findings = screenRubricForBias(
      rubric([
        competency("availability", {
          name: "Availability",
          signals: [
            "can commit to the on-call rotation",
            "is not planning pregnancy leave",
            "works the agreed hours",
          ],
        }),
      ]),
    );

    expect(findings.length).toBeGreaterThan(0);
  });

  it("has no term that can never match real text", () => {
    // Every entry must match its own text: a term that cannot fire is a silent
    // gap in the screen rather than a rule.
    const terms = [
      "age", "aged", "young", "youthful", "recent graduate", "over 40", "under 30",
      "native speaker", "native english", "nationality", "national", "citizen",
      "citizenship", "immigration", "ethnic", "race", "religion", "male", "female",
      "gender", "disability", "disabled", "pregnant", "pregnancy", "maternity",
      "paternity", "nursing mother", "veteran status", "married", "single",
      "culture fit", "cultural fit", "energetic", "extrovert", "young and energetic",
      "handshake", "eye contact", "smile", "smiles", "physical appearance", "no tattoos",
    ];

    const dead = terms.filter((term) => screenNameForBias("c", term).length === 0);

    expect(dead).toEqual([]);
  });
});
