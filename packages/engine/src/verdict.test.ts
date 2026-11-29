import { describe, expect, it } from "vitest";
import type { AnswerRecord } from "../../shared/src/report";
import type { Competency } from "../../shared/src/rubric";
import {
  assertEvidenceGrounded,
  InvalidVerdictError,
  normalizeEvidence,
  validateVerdict,
  type JudgeInput,
} from "./verdict";

const competency: Competency = {
  id: "debugging",
  name: "Debugging",
  weight: 40,
  signals: ["reads logs"],
  questions: [],
  anchors: {
    "1": "No evidence",
    "2": "Limited",
    "3": "Adequate",
    "4": "Strong",
    "5": "Exceptional",
  },
};

const answers: AnswerRecord[] = [
  {
    competencyId: "debugging",
    question: "Tell me about a bug.",
    answer: "I split the write path -- then measured it!",
  },
];

const input: JudgeInput = {
  competency,
  answers,
  role: "Backend Engineer",
  level: "senior",
};

describe("normalizeEvidence", () => {
  it("trims phrases and strips trailing punctuation", () => {
    expect(normalizeEvidence(["  Split the write path.  ", "Measured it!"])).toEqual([
      "Split the write path",
      "Measured it",
    ]);
  });

  it.each([[], ["a", "b", "c", "d"], [""], ["ok", 3], "not-an-array"])(
    "rejects invalid evidence %j",
    (raw) => {
      expect(() => normalizeEvidence(raw)).toThrow(InvalidVerdictError);
      expect(() => normalizeEvidence(raw)).toThrow(/must cite 1 to 3/);
    },
  );

  it("lets punctuation-only evidence fail at grounding, not at counting", () => {
    expect(normalizeEvidence(["!!!"])).toEqual([""]);
    expect(() => assertEvidenceGrounded([""], answers)).toThrow(
      /evidence was not found/,
    );
  });
});

describe("assertEvidenceGrounded", () => {
  it("matches case, punctuation, and whitespace after normalization", () => {
    expect(() =>
      assertEvidenceGrounded(
        ["split the write path then measured it"],
        answers,
      ),
    ).not.toThrow();
  });

  it("matches a curly apostrophe against a straight one", () => {
    expect(() =>
      assertEvidenceGrounded(
        ["i don't cache"],
        [
          {
            competencyId: "debugging",
            question: "Tell me about caching.",
            answer: "I don’t cache that path.",
          },
        ],
      ),
    ).not.toThrow();
  });

  it("rejects invented experience", () => {
    expect(() =>
      assertEvidenceGrounded(["led a team of fifty engineers"], answers),
    ).toThrow(/evidence was not found/);
  });
});

describe("validateVerdict", () => {
  it("returns the normalized verdict", () => {
    expect(
      validateVerdict(input, {
        level: "4",
        evidence: ["  split the write path. "],
        rationale: "  Strong anchor: measured the result.  ",
      }),
    ).toEqual({
      level: "4",
      evidence: ["split the write path"],
      rationale: "Strong anchor: measured the result.",
    });
  });

  it("rejects a level outside 1 to 5", () => {
    expect(() =>
      validateVerdict(input, {
        level: "6",
        evidence: ["split the write path"],
        rationale: "x",
      }),
    ).toThrow(/outside 1 to 5/);
  });

  it("rejects a missing rationale", () => {
    expect(() =>
      validateVerdict(input, {
        level: "4",
        evidence: ["split the write path"],
        rationale: "   ",
      }),
    ).toThrow(/no rationale/);
  });

  it("rejects a non-object verdict", () => {
    expect(() => validateVerdict(input, null)).toThrow(/invalid verdict/);
  });
});
