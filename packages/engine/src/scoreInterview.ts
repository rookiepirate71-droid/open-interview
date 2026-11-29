import type {
  AnswerRecord,
  CompetencyScore,
  CompetencyVerdict,
  InterviewReport,
} from "../../shared/src/report";
import type { Rubric } from "../../shared/src/rubric";
import {
  buildSummary,
  findUncoveredMustCover,
  weightedOverall,
} from "./reportSummary";
import {
  validateVerdict,
  type CompetencyJudge,
  type JudgeInput,
} from "./verdict";

export {
  InvalidVerdictError,
  validateVerdict,
  type CompetencyJudge,
  type JudgeInput,
} from "./verdict";
export type { ScoredCompetency } from "./reportSummary";

type ScoreInterviewInput = {
  rubric: Rubric;
  answers: AnswerRecord[];
  judge: CompetencyJudge;
  /** Identifies the rubric version so the report can be audited. */
  rubricVersionId?: string;
  /** The pinned evaluator model, recorded so scores can be audited. */
  evaluatorModel?: string;
  signal?: AbortSignal;
};

export async function scoreInterview({
  rubric,
  answers,
  judge,
  rubricVersionId,
  evaluatorModel,
  signal,
}: ScoreInterviewInput): Promise<InterviewReport> {
  const scores: CompetencyScore[] = [];
  const unscored: Array<{ competencyId: string; reason: string }> = [];

  for (const competency of rubric.competencies) {
    const competencyAnswers = answers.filter(
      (record) => record.competencyId === competency.id,
    );
    const base = {
      competencyId: competency.id,
      competencyName: competency.name,
      weight: competency.weight,
      answerCount: competencyAnswers.length,
    };

    if (competencyAnswers.length === 0) {
      scores.push({ ...base, covered: false });
      continue;
    }

    const input: JudgeInput = {
      competency,
      answers: competencyAnswers,
      role: rubric.role,
      level: rubric.level,
    };

    let verdict: CompetencyVerdict;
    try {
      verdict = validateVerdict(input, await judge.judge(input, { signal }));
    } catch (error) {
      // One competency the model could not score must not discard the report:
      // it is reported as not covered, and the reason is kept for the caller.
      unscored.push({
        competencyId: competency.id,
        reason: error instanceof Error ? error.message : "unknown error",
      });
      // `covered` records that the model produced a score for this competency.
      // Whether the candidate answered it is `answerCount`, which the report
      // uses to tell "never reached" apart from "could not score".
      scores.push({ ...base, covered: false });
      continue;
    }

    scores.push({
      ...base,
      covered: true,
      verdict,
      anchor: competency.anchors[verdict.level],
    });
  }

  // `covered` records that the model produced a score. A competency that was
  // asked about but could not be scored is reported in `unscored`, with an
  // `answerCount` above zero so the report never calls it "never reached".
  const uncoveredMustCover = findUncoveredMustCover(rubric, scores);
  const overall = weightedOverall(scores);

  return {
    role: rubric.role,
    level: rubric.level,
    ...(rubricVersionId ? { rubricVersionId } : {}),
    ...(rubric.profile ? { profile: rubric.profile } : {}),
    ...(rubric.seniority ? { seniority: rubric.seniority } : {}),
    overall,
    competencies: scores,
    uncoveredMustCover,
    ...(unscored.length > 0 ? { unscored } : {}),
    ...(evaluatorModel ? { evaluatorModel } : {}),
    summary: buildSummary(rubric, scores, overall, uncoveredMustCover),
  };
}
