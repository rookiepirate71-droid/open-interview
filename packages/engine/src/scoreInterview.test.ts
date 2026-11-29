import { describe, expect, it } from "vitest";
import type { AnswerRecord } from "../../shared/src/report";
import type { Competency, Rubric, ScoreLevel } from "../../shared/src/rubric";
import {
  InvalidVerdictError,
  scoreInterview,
  validateVerdict,
  type CompetencyJudge,
  type JudgeInput,
} from "./scoreInterview";

function competency(id: string, name: string, weight: number): Competency {
  return {
    id,
    name,
    weight,
    signals: [`${id} signal 1`, `${id} signal 2`, `${id} signal 3`],
    questions: [{ text: `${id} question 1` }, { text: `${id} question 2` }],
    anchors: {
      "1": `${id} anchor 1`,
      "2": `${id} anchor 2`,
      "3": `${id} anchor 3`,
      "4": `${id} anchor 4`,
      "5": `${id} anchor 5`,
    },
  };
}

function fixtureRubric(mustCover: string[] = []): Rubric {
  return {
    $id: "rubric.v1",
    role: "Fixture",
    level: "mid",
    duration_minutes: 20,
    competencies: [
      competency("a", "Problem solving", 60),
      competency("b", "System design", 30),
      competency("c", "Communication", 10),
    ],
    rules: { max_followups_per_competency: 1, must_cover: mustCover },
  };
}

function answer(competencyId: string, text: string): AnswerRecord {
  return { competencyId, question: `${competencyId} question 1`, answer: text };
}

function judgeWith(
  verdicts: Record<string, unknown>,
): CompetencyJudge & { calls: JudgeInput[] } {
  const calls: JudgeInput[] = [];
  return {
    calls,
    async judge(input) {
      calls.push(input);
      return verdicts[input.competency.id] as never;
    },
  };
}

describe("interview scoring", () => {
  it("scores every covered competency and weights the overall score", async () => {
    const rubric = fixtureRubric();
    const judge = judgeWith({
      a: { level: "4", evidence: ["split the write path"], rationale: "Named constraints." },
      b: { level: "3", evidence: ["used a queue"], rationale: "Basic design." },
      c: { level: "1", evidence: ["lost my train of thought"], rationale: "Unclear." },
    });

    const report = await scoreInterview({
      rubric,
      answers: [
        answer("a", "I split the write path from the read path."),
        answer("b", "I used a queue between them."),
        answer("c", "I lost my train of thought and repeated myself."),
      ],
      judge,
    });

    expect(report.overall).toBe(3.4);
    expect(report.summary).toBe(
      "Here is how the interview went. 3 of 3 competencies were covered, with an overall score of 3.4 out of 5. Strongest was Problem solving at 4. Weakest was Communication at 1.",
    );
    expect(report.competencies.map((score) => score.verdict?.level)).toEqual([
      "4",
      "3",
      "1",
    ]);
    expect(report.competencies[0]).toMatchObject({
      competencyName: "Problem solving",
      weight: 60,
      covered: true,
      answerCount: 1,
      anchor: "a anchor 4",
    });
  });

  it("records the pinned evaluator model", async () => {
    const report = await scoreInterview({
      rubric: fixtureRubric(),
      answers: [answer("a", "I split the write path from the read path.")],
      judge: judgeWith({
        a: {
          level: "4",
          evidence: ["split the write path"],
          rationale: "Named constraints.",
        },
      }),
      evaluatorModel: "llama3.2:3b",
    });

    expect(report.evaluatorModel).toBe("llama3.2:3b");
  });

  it("gives the judge only the answers for its own competency", async () => {
    const judge = judgeWith({
      a: { level: "3", evidence: ["split the write path"], rationale: "Reasonable." },
      b: { level: "3", evidence: ["used a queue"], rationale: "Reasonable." },
      c: { level: "3", evidence: ["kept it short"], rationale: "Reasonable." },
    });

    await scoreInterview({
      rubric: fixtureRubric(),
      answers: [
        answer("a", "I split the write path from the read path."),
        answer("a", "Then I compared two index options."),
        answer("b", "I used a queue between them."),
        answer("c", "I kept it short for the manager."),
      ],
      judge,
    });

    expect(judge.calls.map((call) => call.competency.id)).toEqual(["a", "b", "c"]);
    expect(judge.calls[0].answers).toHaveLength(2);
    expect(judge.calls[1].answers).toHaveLength(1);
    expect(judge.calls[0].role).toBe("Fixture");
    expect(judge.calls[0].level).toBe("mid");
  });

  it("leaves an unasked competency unscored and names it in the summary", async () => {
    const rubric = fixtureRubric(["b"]);
    const judge = judgeWith({
      a: { level: "5", evidence: ["split the write path"], rationale: "Structured." },
    });

    const report = await scoreInterview({
      rubric,
      answers: [answer("a", "I split the write path from the read path.")],
      judge,
    });

    expect(report.overall).toBe(5);
    expect(report.competencies.map((score) => score.covered)).toEqual([
      true,
      false,
      false,
    ]);
    expect(report.competencies[1]).toMatchObject({
      competencyId: "b",
      competencyName: "System design",
      answerCount: 0,
    });
    expect(report.competencies[1].verdict).toBeUndefined();
    expect(report.uncoveredMustCover).toEqual(["b"]);
    expect(report.summary).toBe(
      "Here is how the interview went. 1 of 3 competencies were covered, with an overall score of 5 out of 5. Problem solving scored 5 out of 5. System design was not covered, so it is not scored.",
    );
    expect(judge.calls).toHaveLength(1);
  });

  it("reports an interview that never reached a competency", async () => {
    const report = await scoreInterview({
      rubric: fixtureRubric(),
      answers: [],
      judge: judgeWith({}),
    });

    expect(report.overall).toBeUndefined();
    expect(report.competencies.every((score) => !score.covered)).toBe(true);
    expect(report.summary).toBe(
      "This interview did not reach any competency, so there is nothing to score.",
    );
  });

  it("marks only the offending competency unscored when a score is out of range", async () => {
    const report = await scoreInterview({
      rubric: fixtureRubric(),
      answers: [
        answer("a", "I split the write path."),
        answer("b", "I used a queue."),
        answer("c", "I kept it short."),
      ],
      judge: judgeWith({
        a: { level: "6", evidence: ["split the write path"], rationale: "Best yet." },
        b: { level: "3", evidence: ["used a queue"], rationale: "Basic design." },
        c: { level: "3", evidence: ["kept it short"], rationale: "Brief." },
      }),
    });

    expect(report.competencies[0]).toMatchObject({
      competencyId: "a",
      covered: false,
      answerCount: 1,
    });
    expect(report.competencies[0].verdict).toBeUndefined();
    expect(report.unscored?.[0].competencyId).toBe("a");
    expect(report.unscored?.[0].reason).toContain("score outside 1 to 5");
    // The rest of the interview is still reportable.
    expect(report.competencies.map((score) => score.covered)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("marks only the offending competency unscored when evidence was never said", async () => {
    const report = await scoreInterview({
      rubric: fixtureRubric(),
      answers: [
        answer("a", "I split the write path."),
        answer("b", "I used a queue."),
      ],
      judge: judgeWith({
        a: {
          level: "5",
          evidence: ["led a team of fifty engineers"],
          rationale: "Deep experience.",
        },
        b: { level: "4", evidence: ["used a queue"], rationale: "Sensible." },
      }),
    });

    expect(report.competencies[0].covered).toBe(false);
    expect(report.unscored?.[0].competencyId).toBe("a");
    expect(report.unscored?.[0].reason).toContain(
      "evidence was not found in the candidate's answers",
    );
    expect(report.competencies[1]).toMatchObject({ covered: true, verdict: { level: "4" } });
  });

  it("marks a competency unscored when the judge cites no answer at all", async () => {
    const report = await scoreInterview({
      rubric: fixtureRubric(),
      answers: [answer("a", "I split the write path.")],
      judge: judgeWith({
        a: { level: "3", evidence: [], rationale: "Fine." },
      }),
    });

    expect(report.competencies[0].covered).toBe(false);
    expect(report.unscored?.[0].reason).toContain(
      "must cite 1 to 3 answers as evidence",
    );
    expect(report.overall).toBeUndefined();
    expect(report.summary).toBe(
      "I was not able to score the answers you gave, so I have no scores to report. Please treat this report as incomplete.",
    );
  });

  it("does not also report a competency it asked about as never covered", async () => {
    const rubric = fixtureRubric(["b"]);
    const report = await scoreInterview({
      rubric,
      answers: [answer("b", "I used a queue between them.")],
      judge: judgeWith({
        b: { level: "5", evidence: ["led a team of fifty"], rationale: "Invented." },
      }),
    });

    // "b" was answered, so it is unscored for a scoring reason, not a coverage
    // reason: reporting it as both would tell the reader two contradictory
    // things about the same competency.
    expect(report.unscored?.map((entry) => entry.competencyId)).toEqual(["b"]);
    expect(report.uncoveredMustCover).toEqual([]);
  });

  it("cleans trailing punctuation from grounded evidence", () => {
    const input: JudgeInput = {
      competency: fixtureRubric().competencies[0],
      answers: [answer("a", "I split the write path.")],
      role: "Fixture",
      level: "mid",
    };

    expect(
      validateVerdict(input, {
        level: "3" as ScoreLevel,
        evidence: ["Split the write path."],
        rationale: "  Reasonable approach.  ",
      }),
    ).toEqual({
      level: "3",
      evidence: ["Split the write path"],
      rationale: "Reasonable approach.",
    });
  });

  it("accepts evidence that matches the answer across punctuation and case", () => {
    const input: JudgeInput = {
      competency: fixtureRubric().competencies[0],
      answers: [answer("a", "I split the write path -- then measured it!")],
      role: "Fixture",
      level: "mid",
    };

    expect(() =>
      validateVerdict(input, {
        level: "3",
        evidence: ["split the write path then measured it"],
        rationale: "Reasonable approach.",
      }),
    ).not.toThrow();
  });

  it("throws a typed error the scorer can retry on", () => {
    expect(() =>
      validateVerdict(
        {
          competency: fixtureRubric().competencies[0],
          answers: [answer("a", "I split the write path.")],
          role: "Fixture",
          level: "mid",
        },
        "not a verdict",
      ),
    ).toThrow(InvalidVerdictError);
  });
});

describe("an answered competency the model could not score", () => {
  const rubric = fixtureRubric();

  it("keeps answerCount above zero, which is what the report reads", async () => {
    const report = await scoreInterview({
      rubric,
      answers: [answer("a", "I split the write path from the read path.")],
      judge: {
        async judge() {
          throw new Error("The operation was aborted due to timeout");
        },
      },
    });

    const scored = report.competencies.find((c) => c.competencyId === "a");

    // `covered` tracks whether the model produced a score, so it stays false.
    // `answerCount` is what distinguishes "never reached" from "could not
    // score" in the exported report, so it must survive a failed judge.
    expect(scored?.covered).toBe(false);
    expect(scored?.answerCount).toBe(1);
    expect(scored?.verdict).toBeUndefined();
    expect(report.uncoveredMustCover).not.toContain("a");
    expect(report.unscored?.map((u) => u.competencyId)).toContain("a");
  });

  it("is left out of the overall score, which needs a verdict", async () => {
    const report = await scoreInterview({
      rubric,
      answers: [answer("a", "I split the write path from the read path.")],
      judge: {
        async judge() {
          throw new Error("The operation was aborted due to timeout");
        },
      },
    });

    expect(report.overall).toBeUndefined();
  });

  it("is still marked as unanswered when nothing was said about it", async () => {
    const report = await scoreInterview({
      rubric,
      answers: [answer("a", "I split the write path from the read path.")],
      judge: {
        async judge(input) {
          return validateVerdict(input, {
            level: "3",
            evidence: ["split the write path then measured it"],
            rationale: "Reasonable approach.",
          });
        },
      },
    });

    const untouched = report.competencies.find((c) => c.competencyId !== "a");
    expect(untouched?.answerCount).toBe(0);
    expect(untouched?.covered).toBe(false);
  });
});