import type { InterviewProfile } from "../../../shared/src/profile";

export const backendEngineerProfile: InterviewProfile = {
  id: "backend-engineer",
  version: 1,
  name: "Backend engineer",
  signals: {
    title_terms: ["backend engineer", "back end engineer", "server engineer", "api engineer"],
    body_terms: [
      "apis",
      "services",
      "databases",
      "queues",
      "distributed systems",
      "backend",
      "scalability",
      "microservices",
      "postgres",
      "kafka",
    ],
    negative_terms: ["pixel-perfect ui", "css"],
  },
  rounds: [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 25, style: "coding_or_debugging" },
    { id: "design", minutes: 15, style: "scenario" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
    { id: "architecture", minutes: 10, style: "scenario", seniority_gated: true },
  ],
  competency_pool: [
    { id: "system-design", weight: 30 },
    { id: "debugging", weight: 25 },
    { id: "api-design", weight: 20 },
    { id: "data-modeling", weight: 15 },
    { id: "reliability", weight: 10 },
  ],
  tools: ["code_pane"],
  seniority_adjustments: {
    senior: { followups_per_competency: 2, add_round: "architecture" },
    staff: { followups_per_competency: 3, add_round: "architecture" },
  },
};