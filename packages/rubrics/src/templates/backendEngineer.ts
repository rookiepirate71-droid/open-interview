import type { Rubric } from "../../../shared/src/rubric";

export const backendEngineerRubric: Rubric = {
  $id: "rubric.v1",
  role: "Backend engineer",
  level: "mid",
  duration_minutes: 20,
  competencies: [
    {
      id: "problem-solving",
      name: "Problem solving",
      weight: 40,
      signals: [
        "breaks the problem into smaller parts",
        "considers edge cases and constraints",
        "compares alternatives before choosing",
        "explains trade-offs clearly",
      ],
      questions: [
        {
          text: "Tell me about a difficult technical problem you solved and how you approached it.",
        },
        {
          text: "How do you decide between two possible solutions to the same problem?",
        },
      ],
      anchors: {
        "1": "Answer is unclear or off-topic, with no visible approach.",
        "2": "Describes a solution but not how it was reached or why.",
        "3": "Gives a reasonable approach with limited edge cases or trade-offs.",
        "4": "Clear approach that weighs alternatives and names real constraints.",
        "5": "Structured reasoning with trade-offs, edge cases and evidence from outcomes.",
      },
    },
    {
      id: "system-design",
      name: "System design",
      weight: 35,
      signals: [
        "identifies core components and data flow",
        "discusses scalability and failure modes",
        "justifies data storage choices",
        "considers operations, monitoring and deployment",
      ],
      questions: [
        {
          text: "Walk me through how you would design a service that processes orders reliably.",
        },
        {
          text: "How would you handle a downstream service that is slow or unavailable?",
        },
      ],
      anchors: {
        "1": "No coherent design; components and flow are missing.",
        "2": "Lists components without explaining how they interact.",
        "3": "Sound basic design with little on failure modes or scale.",
        "4": "Coherent design that covers failure handling and storage choices.",
        "5": "Complete design with failure modes, scaling limits and operational concerns.",
      },
    },
    {
      id: "communication",
      name: "Communication",
      weight: 25,
      signals: [
        "explains technical ideas clearly",
        "structures answers logically",
        "states assumptions and clarifies when unsure",
        "adjusts explanations to the listener",
      ],
      questions: [
        {
          text: "Describe a time you explained a technical decision to a non-technical stakeholder.",
        },
        {
          text: "How do you share status when a project is behind schedule?",
        },
      ],
      anchors: {
        "1": "Hard to follow; ideas are not connected.",
        "2": "Some structure but key points are buried or unclear.",
        "3": "Clear enough, with a logical order but little adaptation to the listener.",
        "4": "Well structured, states assumptions and adapts to the audience.",
        "5": "Concise, structured and audience-aware; clarifies uncertainty proactively.",
      },
    },
  ],
  rules: {
    max_followups_per_competency: 1,
    must_cover: ["system-design"],
  },
};
