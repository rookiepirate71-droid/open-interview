import { describe, expect, it } from "vitest";
import type { Competency, Rubric } from "../../shared/src/rubric";
import {
  applyDirective,
  createFlowState,
  declineEnd,
  nextDirective,
  openingDirective,
  skipCurrentCompetency,
} from "./interviewFlow";

function competency(id: string, weight: number): Competency {
  return {
    id,
    name: id,
    weight,
    signals: [`${id} signal 1`, `${id} signal 2`, `${id} signal 3`],
    questions: [{ text: `${id} question 1` }, { text: `${id} question 2` }],
    anchors: { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e" },
  };
}

function fixtureRubric(mustCover: string[] = []): Rubric {
  return {
    $id: "rubric.v1",
    role: "Fixture",
    level: "mid",
    duration_minutes: 20,
    competencies: [competency("a", 50), competency("b", 30), competency("c", 20)],
    rules: { max_followups_per_competency: 1, must_cover: mustCover },
  };
}

const minute = 60_000;

function afterOpening(rubric: Rubric) {
  return applyDirective(createFlowState(), openingDirective(rubric));
}

function afterProject(rubric: Rubric) {
  const state = afterOpening(rubric);
  return applyDirective(state, nextDirective(rubric, state, 0));
}

describe("interview flow policy", () => {
  it("opens with an introduction and the candidate's proudest project", () => {
    expect(openingDirective(fixtureRubric())).toEqual({
      type: "introduction",
      questionSeed:
        "To start, introduce yourself and walk me through the project you are most proud of.",
    });
  });

  it("asks a project deep-dive before the first competency", () => {
    const rubric = fixtureRubric();
    expect(nextDirective(rubric, afterOpening(rubric), 0)).toEqual({
      type: "project_probe",
      questionSeed:
        "the project the candidate just named, their specific role, the key decision, and the outcome",
    });
  });

  it("moves to the highest-weight competency only after the project", () => {
    const rubric = fixtureRubric();
    expect(nextDirective(rubric, afterProject(rubric), 0)).toEqual({
      type: "transition",
      competencyId: "a",
      questionSeed: "a",
    });
  });

  it("uses the competency name, never a pre-written question, as the topic", () => {
    const rubric = fixtureRubric();
    const state = applyDirective(
      afterProject(rubric),
      nextDirective(rubric, afterProject(rubric), 0),
    );

    expect(nextDirective(rubric, state, 0)).toEqual({
      type: "probe",
      competencyId: "a",
      questionSeed: "a",
    });
  });

  it("moves to the highest-weight uncovered competency once the follow-up cap is reached", () => {
    const rubric = fixtureRubric();
    let state = applyDirective(
      afterProject(rubric),
      nextDirective(rubric, afterProject(rubric), 0),
    );
    state = applyDirective(state, nextDirective(rubric, state, 0));

    expect(nextDirective(rubric, state, 0)).toEqual({
      type: "transition",
      competencyId: "b",
      questionSeed: "b",
    });
  });

  it("covers a must-cover competency before probing the current one", () => {
    const rubric = fixtureRubric(["c"]);
    expect(nextDirective(rubric, afterProject(rubric), 0)).toEqual({
      type: "transition",
      competencyId: "c",
      questionSeed: "c",
    });
  });

  it("does not advance the plan when a clarification re-asks the question", () => {
    const rubric = fixtureRubric();
    let state = afterProject(rubric);
    state = applyDirective(state, nextDirective(rubric, state, 0));
    const clarified = applyDirective(state, {
      type: "clarify",
      competencyId: "a",
      questionSeed: "a",
      reframeAttempt: 1,
    });

    expect(clarified).toEqual(state);
    expect(nextDirective(rubric, clarified, 0)).toEqual({
      type: "probe",
      competencyId: "a",
      questionSeed: "a",
    });
  });

  it("moves to the next competency when the current one is skipped", () => {
    const rubric = fixtureRubric();
    let state = afterProject(rubric);
    state = applyDirective(state, nextDirective(rubric, state, 0));
    const skipped = skipCurrentCompetency(state, rubric);

    expect(nextDirective(rubric, skipped, 0)).toEqual({
      type: "transition",
      competencyId: "b",
      questionSeed: "b",
    });
  });

  it("walks every competency with one probe each, then offers to wrap up", () => {
    const rubric = fixtureRubric();
    let state = afterProject(rubric);
    for (let turn = 0; turn < 8; turn += 1) {
      state = applyDirective(state, nextDirective(rubric, state, 0));
    }

    expect(nextDirective(rubric, state, 0)).toEqual({ type: "wrap_up" });
  });

  it("offers to wrap up when remaining time is under the wrap-up threshold", () => {
    const rubric = fixtureRubric();
    expect(nextDirective(rubric, afterProject(rubric), 19 * minute).type).toBe(
      "wrap_up",
    );
  });

  it("keeps interviewing while more than the wrap-up threshold remains", () => {
    const rubric = fixtureRubric();
    expect(nextDirective(rubric, afterProject(rubric), 18 * minute).type).toBe(
      "transition",
    );
  });

  it("never offers to end again after the candidate declines, and probes the current topic", () => {
    const rubric = fixtureRubric();
    let state = afterProject(rubric);
    for (let turn = 0; turn < 8; turn += 1) {
      state = applyDirective(state, nextDirective(rubric, state, 0));
    }
    state = declineEnd(state);

    expect(nextDirective(rubric, state, 0)).toEqual({
      type: "probe",
      competencyId: "c",
      questionSeed: "c",
    });
    expect(nextDirective(rubric, state, 19 * minute).type).toBe("probe");
  });
});
