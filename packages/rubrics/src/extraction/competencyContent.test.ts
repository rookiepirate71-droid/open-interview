import { describe, expect, it } from "vitest";
import type { CompetencyCandidate, ExtractionIssue } from "../../../shared/src/extraction";
import type { ExtractionModel } from "../extractRubric";
import { toCompetency, writeCompetencyContent } from "./competencyContent";

const candidate: CompetencyCandidate = {
  id: "debugging",
  name: "Debugging",
  required: true,
  sourceSpan: "debug production issues",
  inferred: false,
};

function response(overrides: Record<string, unknown> = {}) {
  return {
    signals: ["reads logs", "forms a hypothesis", "checks the fix"],
    questions: [
      { text: "Tell me about a bug." },
      { text: "How did you verify the fix?", followups: ["What did you measure?"] },
    ],
    anchors: {
      "1": "one",
      "2": "two",
      "3": "three",
      "4": "four",
      "5": "five",
    },
    ...overrides,
  };
}

function model(responses: unknown[]): ExtractionModel {
  let index = 0;
  return {
    async generate() {
      return responses[index++];
    },
  };
}

describe("toCompetency", () => {
  it("accepts a complete response and preserves provenance", () => {
    const competency = toCompetency(
      candidate,
      response({ red_flags: ["blames others"] }),
    );

    expect(competency).toMatchObject({
      id: "debugging",
      name: "Debugging",
      weight: 0,
      required: true,
      source_span: "debug production issues",
      red_flags: ["blames others"],
    });
    expect(competency?.questions).toEqual([
      { text: "Tell me about a bug." },
      { text: "How did you verify the fix?", followups: ["What did you measure?"] },
    ]);
  });

  it("drops invalid questions before the 2-3 count check", () => {
    const competency = toCompetency(
      candidate,
      response({
        questions: [
          { text: "q1" },
          { text: "" },
          { text: "q2" },
          { text: "q3" },
        ],
      }),
    );

    expect(competency?.questions.map((question) => question.text)).toEqual([
      "q1",
      "q2",
      "q3",
    ]);
  });

  it("rejects four valid questions", () => {
    expect(
      toCompetency(
        candidate,
        response({
          questions: [{ text: "q1" }, { text: "q2" }, { text: "q3" }, { text: "q4" }],
        }),
      ),
    ).toBeUndefined();
  });

  it("rejects anchors that are blank or duplicate case-insensitively", () => {
    expect(
      toCompetency(
        candidate,
        response({
          anchors: { "1": "one", "2": "ONE", "3": "three", "4": "four", "5": "five" },
        }),
      ),
    ).toBeUndefined();
    expect(
      toCompetency(
        candidate,
        response({
          anchors: { "1": "one", "2": "", "3": "three", "4": "four", "5": "five" },
        }),
      ),
    ).toBeUndefined();
  });

  it("omits red_flags when more than three are returned", () => {
    const competency = toCompetency(
      candidate,
      response({ red_flags: ["a", "b", "c", "d"] }),
    );

    expect(competency).toBeDefined();
    expect(competency?.red_flags).toBeUndefined();
  });

  it("rejects a non-object response", () => {
    expect(toCompetency(candidate, null)).toBeUndefined();
    expect(toCompetency(candidate, "text")).toBeUndefined();
  });
});

describe("writeCompetencyContent", () => {
  it("returns the first usable response but keeps the failed attempt in the issue list", async () => {
    const issues: ExtractionIssue[] = [];
    const competency = await writeCompetencyContent(
      candidate,
      "Backend Engineer",
      "senior",
      model([{ signals: [] }, response()]),
      issues,
    );

    expect(competency?.name).toBe("Debugging");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "content", competencyId: "debugging" });
    expect(issues[0].message).toContain("attempt 1 of 2");
  });

  it("returns undefined after two unusable responses", async () => {
    const issues: ExtractionIssue[] = [];
    const competency = await writeCompetencyContent(
      candidate,
      "Backend Engineer",
      "senior",
      model([{}, {}]),
      issues,
    );

    expect(competency).toBeUndefined();
    expect(issues).toHaveLength(2);
  });
});
