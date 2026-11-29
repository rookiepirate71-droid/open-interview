import type { InterviewProfile } from "../../../shared/src/profile";

export const frontendEngineerProfile: InterviewProfile = {
  id: "frontend-engineer",
  version: 1,
  name: "Frontend engineer",
  signals: {
    title_terms: ["frontend engineer", "front end engineer", "ui engineer", "web engineer"],
    body_terms: [
      "react",
      "typescript",
      "css",
      "accessibility",
      "design systems",
      "performance",
      "frontend",
      "browser",
      "web performance",
    ],
    negative_terms: ["etl", "data warehouse"],
  },
  rounds: [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 25, style: "coding_or_debugging" },
    { id: "design", minutes: 15, style: "scenario" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
    { id: "architecture", minutes: 10, style: "scenario", seniority_gated: true },
  ],
  competency_pool: [
    { id: "frontend", weight: 30 },
    { id: "accessibility", weight: 20 },
    { id: "design-systems", weight: 20 },
    { id: "performance", weight: 20 },
    { id: "code-quality", weight: 10 },
  ],
  tools: ["code_pane"],
  seniority_adjustments: {
    senior: { followups_per_competency: 2, add_round: "architecture" },
    staff: { followups_per_competency: 3, add_round: "architecture" },
  },
};