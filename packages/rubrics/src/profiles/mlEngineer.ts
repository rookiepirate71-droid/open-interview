import type { InterviewProfile } from "../../../shared/src/profile";

export const mlEngineerProfile: InterviewProfile = {
  id: "ml-engineer",
  version: 1,
  name: "ML or applied AI engineer",
  signals: {
    title_terms: [
      "machine learning engineer",
      "ml engineer",
      "applied ai engineer",
      "ai engineer",
      "data scientist",
    ],
    body_terms: [
      "models",
      "training",
      "evaluation",
      "mlops",
      "llm",
      "llms",
      "fine-tuning",
      "fine tuning",
      "rag",
      "embeddings",
      "pytorch",
    ],
    negative_terms: ["data warehouse sql only"],
  },
  rounds: [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 25, style: "coding_or_debugging" },
    { id: "design", minutes: 15, style: "scenario" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
    { id: "architecture", minutes: 10, style: "scenario", seniority_gated: true },
  ],
  competency_pool: [
    { id: "ml-fundamentals", weight: 30 },
    { id: "experimentation", weight: 25 },
    { id: "productionization", weight: 25 },
    { id: "problem-solving", weight: 10 },
    { id: "communication", weight: 10 },
  ],
  tools: ["code_pane"],
  seniority_adjustments: {
    senior: { followups_per_competency: 2, add_round: "architecture" },
    staff: { followups_per_competency: 3, add_round: "architecture" },
  },
};