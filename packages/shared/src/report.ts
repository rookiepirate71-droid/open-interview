import type { Rubric, RubricProvenance, ScoreLevel } from "./rubric";
import type { Seniority } from "./seniority";

export type AnswerRecord = {
  competencyId: string;
  question: string;
  answer: string;
};

export type CompetencyVerdict = {
  level: ScoreLevel;
  evidence: string[];
  rationale: string;
};

export type CompetencyScore = {
  competencyId: string;
  competencyName: string;
  weight: number;
  covered: boolean;
  answerCount: number;
  verdict?: CompetencyVerdict;
  anchor?: string;
};

export type InterviewReport = {
  role: string;
  level: Rubric["level"];
  rubricVersionId?: string;
  profile?: RubricProvenance;
  seniority?: Seniority;
  overall?: number;
  competencies: CompetencyScore[];
  uncoveredMustCover: string[];
  /** Competencies that were asked about but could not be scored. */
  unscored?: Array<{ competencyId: string; reason: string }>;
  /** The model that produced the verdicts; the evaluator is pinned per session. */
  evaluatorModel?: string;
  summary: string;
};