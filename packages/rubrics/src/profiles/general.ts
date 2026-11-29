import type { InterviewProfile } from "../../../shared/src/profile";

export const generalProfile: InterviewProfile = {
  id: "general",
  version: 1,
  name: "General",
  fallback: true,
  signals: {
    title_terms: [],
    body_terms: [],
    negative_terms: [],
  },
  rounds: [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 25, style: "scenario" },
    { id: "behavioural", minutes: 15, style: "scenario" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
  ],
  competency_pool: [
    { id: "problem-solving", weight: 35 },
    { id: "communication", weight: 25 },
    { id: "collaboration", weight: 20 },
    { id: "ownership", weight: 20 },
  ],
};