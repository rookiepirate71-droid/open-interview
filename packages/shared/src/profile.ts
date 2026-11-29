import type { RoleLevel } from "./rubric";
import type { SeniorityBand } from "./seniority";

export type RoundStyle =
  | "background"
  | "coding_or_debugging"
  | "scenario"
  | "candidate_questions";

export type InterviewRound = {
  id: string;
  minutes: number;
  style: RoundStyle;
  /**
   * A gated round is part of the profile but only scheduled at the seniority
   * levels that name it in `seniority_adjustments`.
   */
  seniority_gated?: boolean;
};

export type CompetencyRef = {
  id: string;
  weight: number;
};

export type SeedDifficulty = "introductory" | "standard" | "advanced";

export type SeniorityAdjustment = {
  followups_per_competency?: number;
  add_round?: string;
  seed_difficulty?: SeedDifficulty;
  max_competencies?: number;
};

export type InterviewProfile = {
  id: string;
  version: number;
  name: string;
  fallback?: boolean;
  signals: {
    title_terms: string[];
    body_terms: string[];
    negative_terms: string[];
  };
  rounds: InterviewRound[];
  competency_pool: CompetencyRef[];
  tools?: string[];
  seniority_adjustments?: Partial<
    Record<SeniorityBand | RoleLevel, SeniorityAdjustment>
  >;
};

export type ProfileSelection = {
  profile: InterviewProfile;
  confidence: number;
  overridden?: boolean;
};