import type { Competency, Rubric } from "../../shared/src/rubric";

const defaultWrapUpBeforeMs = 60_000;

export type QuestionDirective =
  | { type: "introduction"; questionSeed: string }
  | { type: "project_probe"; questionSeed: string }
  | { type: "ask"; competencyId: string; questionSeed: string }
  | { type: "transition"; competencyId: string; questionSeed: string }
  | { type: "probe"; competencyId: string; questionSeed: string }
  | {
      type: "clarify";
      competencyId?: string;
      questionSeed: string;
      reframeAttempt: number;
    };

type InterviewDirective = QuestionDirective | { type: "wrap_up" };

export type FlowState = {
  askedCompetencyIds: string[];
  currentCompetencyId?: string;
  followupsUsed: Record<string, number>;
  endDeclined: boolean;
  /** The opening asks for an introduction; the next turn deep-dives the project. */
  phase: "introduction" | "project" | "competencies";
};

export function createFlowState(): FlowState {
  return {
    askedCompetencyIds: [],
    followupsUsed: {},
    endDeclined: false,
    phase: "introduction",
  };
}

function competencyById(rubric: Rubric, id: string): Competency {
  const found = rubric.competencies.find((competency) => competency.id === id);
  if (!found) {
    throw new Error(`Unknown competency in interview flow: ${id}`);
  }
  return found;
}

function byWeight(rubric: Rubric): Competency[] {
  return [...rubric.competencies].sort((a, b) => b.weight - a.weight);
}

function firstUncovered(
  state: FlowState,
  candidates: Competency[],
): Competency | undefined {
  return candidates.find(
    (competency) => !state.askedCompetencyIds.includes(competency.id),
  );
}

function askDirective(
  competency: Competency,
  type: "ask" | "transition",
): QuestionDirective {
  return {
    type,
    competencyId: competency.id,
    // The rubric supplies the evaluation topic, not a pre-written question.
    // The model writes the actual question from the candidate's last answer.
    questionSeed: competency.name,
  };
}

function probeDirective(competency: Competency): QuestionDirective {
  return {
    type: "probe",
    competencyId: competency.id,
    // The name is the topic, not a script. The prompt asks the model to use
    // the candidate's latest answer to choose the actual follow-up.
    questionSeed: competency.name,
  };
}

export function openingDirective(_rubric?: Rubric): QuestionDirective {
  return {
    type: "introduction",
    questionSeed:
      "To start, introduce yourself and walk me through the project you are most proud of.",
  };
}

/**
 * A competency-first opening for tests and benchmark harnesses that need a
 * scored turn immediately. Production uses `openingDirective()`.
 */
export function competencyOpeningDirective(rubric: Rubric): QuestionDirective {
  return askDirective(byWeight(rubric)[0], "ask");
}

export function nextDirective(
  rubric: Rubric,
  state: FlowState,
  elapsedMs: number,
  wrapUpBeforeMs = defaultWrapUpBeforeMs,
): InterviewDirective {
  const timeUp = elapsedMs >= rubric.duration_minutes * 60_000 - wrapUpBeforeMs;
  if (timeUp && !state.endDeclined) {
    return { type: "wrap_up" };
  }

  // The opening is an introduction. The next answer gets a project deep-dive
  // before the rubric starts, so the interview follows a real interview arc.
  if (state.phase === "project") {
    return {
      type: "project_probe",
      questionSeed:
        "the project the candidate just named, their specific role, the key decision, and the outcome",
    };
  }

  const mustCover = firstUncovered(
    state,
    rubric.rules.must_cover.map((id) => competencyById(rubric, id)),
  );
  if (mustCover) {
    return askDirective(mustCover, "transition");
  }

  const current = state.currentCompetencyId
    ? competencyById(rubric, state.currentCompetencyId)
    : undefined;
  if (
    current &&
    (state.followupsUsed[current.id] ?? 0) < rubric.rules.max_followups_per_competency
  ) {
    return probeDirective(current);
  }

  const uncovered = firstUncovered(state, byWeight(rubric));
  if (uncovered) {
    return askDirective(uncovered, "transition");
  }

  if (!state.endDeclined) {
    return { type: "wrap_up" };
  }
  return probeDirective(current ?? byWeight(rubric)[0]);
}

export function applyDirective(
  state: FlowState,
  directive: InterviewDirective,
): FlowState {
  switch (directive.type) {
    case "introduction":
      return { ...state, phase: "project" };
    case "project_probe":
      return { ...state, phase: "competencies" };
    case "clarify":
      // A clarification is not a new question in the plan; it re-asks the
      // current one more clearly and must not consume the answer slot.
      return state;
    case "ask":
    case "transition":
      return {
        ...state,
        phase: "competencies",
        askedCompetencyIds: [...state.askedCompetencyIds, directive.competencyId],
        currentCompetencyId: directive.competencyId,
      };
    case "probe":
      return {
        ...state,
        followupsUsed: {
          ...state.followupsUsed,
          [directive.competencyId]:
            (state.followupsUsed[directive.competencyId] ?? 0) + 1,
        },
      };
    case "wrap_up":
      return state;
  }
}

export function declineEnd(state: FlowState): FlowState {
  return { ...state, endDeclined: true };
}

/**
 * The candidate asked to move on. Exhaust the current competency's follow-up
 * budget without recording an answer, so the next directive becomes a
 * transition to the next uncovered competency instead of another probe.
 */
export function skipCurrentCompetency(
  state: FlowState,
  rubric: Rubric,
): FlowState {
  if (!state.currentCompetencyId) return state;
  return {
    ...state,
    followupsUsed: {
      ...state.followupsUsed,
      [state.currentCompetencyId]: rubric.rules.max_followups_per_competency,
    },
  };
}

/** The introduction and project probe are not tied to a scored competency. */
export function directiveCompetencyId(
  directive: QuestionDirective,
): string | undefined {
  return "competencyId" in directive ? directive.competencyId : undefined;
}
