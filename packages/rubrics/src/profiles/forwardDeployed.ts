import type { InterviewProfile } from "../../../shared/src/profile";

export const forwardDeployedProfile: InterviewProfile = {
  id: "fde",
  version: 1,
  name: "Forward Deployed Engineer",
  signals: {
    title_terms: ["forward deployed", "fde", "deployment engineer", "solutions engineer"],
    body_terms: [
      "customer-facing",
      "customer facing",
      "on-site",
      "on site",
      "embedded with customers",
      "integrations",
      "rapid prototyping",
      "stakeholders",
      "prototype",
    ],
    negative_terms: ["pure research", "inbound sales", "quota carrying"],
  },
  rounds: [
    { id: "intro", minutes: 5, style: "background" },
    { id: "technical", minutes: 20, style: "coding_or_debugging" },
    { id: "customer-scenario", minutes: 15, style: "scenario" },
    { id: "wrap", minutes: 5, style: "candidate_questions" },
    { id: "architecture", minutes: 10, style: "scenario", seniority_gated: true },
  ],
  competency_pool: [
    { id: "customer-communication", weight: 25 },
    { id: "ambiguity", weight: 25 },
    { id: "integration", weight: 25 },
    { id: "prototyping-speed", weight: 15 },
    { id: "ownership", weight: 10 },
  ],
  tools: ["code_pane"],
  seniority_adjustments: {
    senior: { followups_per_competency: 2, add_round: "architecture" },
    staff: { followups_per_competency: 3, add_round: "architecture" },
  },
};