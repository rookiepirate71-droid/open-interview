import type { Seniority } from "./seniority";

export type ScoreLevel = "1" | "2" | "3" | "4" | "5";

export type RoleLevel = "junior" | "mid" | "senior" | "staff";

export type InterviewQuestion = {
  text: string;
  followups?: string[];
};

export type Competency = {
  id: string;
  name: string;
  weight: number;
  required?: boolean;
  signals: string[];
  questions: InterviewQuestion[];
  anchors: Record<ScoreLevel, string>;
  red_flags?: string[];
  source_span?: string;
  inferred?: boolean;
};

export type RubricProvenance = {
  id: string;
  version: number;
  confidence?: number;
  overridden?: boolean;
};

export type Rubric = {
  $id: "rubric.v1";
  role: string;
  level: RoleLevel;
  duration_minutes: number;
  profile?: RubricProvenance;
  seniority?: Seniority;
  competencies: Competency[];
  rules: {
    max_followups_per_competency: number;
    must_cover: string[];
  };
};