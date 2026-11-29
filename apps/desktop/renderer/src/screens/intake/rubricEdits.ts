import type {
  ExtractionView,
  SaveRubricInput,
} from "../../../../../../packages/shared/src/desktopApi";
import type { Competency, Rubric } from "../../../../../../packages/shared/src/rubric";
import {
  emptyCompetency,
  redistributeWeights,
} from "../../../../../../packages/rubrics/src/extractRubric";
import { validateRubric } from "../../../../../../packages/rubrics/src/validateRubric";

/**
 * Applies one edited competency. The edited item moves to the end, matching
 * the order the review list has always shown. An invalid edit leaves the
 * rubric untouched and returns only the first validation error.
 */
export function applyCompetencyEdit(input: {
  rubric: Rubric;
  added: readonly Competency[];
  next: Competency;
}): { rubric: Rubric; error?: string } {
  const competencies = [
    ...input.rubric.competencies.filter((entry) => entry.id !== input.next.id),
    ...input.added.filter((entry) => entry.id !== input.next.id),
    input.next,
  ];
  const error = validateRubric({ ...input.rubric, competencies })[0];
  if (error) {
    return { rubric: input.rubric, error };
  }
  return { rubric: { ...input.rubric, competencies } };
}

export function appendCompetency(input: {
  rubric: Rubric;
  added: readonly Competency[];
}): { rubric: Rubric; competency: Competency; error: string } {
  const existingIds = [
    ...input.rubric.competencies.map((entry) => entry.id),
    ...input.added.map((entry) => entry.id),
  ];
  const competency = emptyCompetency(existingIds);
  return {
    rubric: {
      ...input.rubric,
      competencies: [...input.rubric.competencies, competency],
    },
    competency,
    error:
      "Fill in the new competency: name, 3 to 5 signals, 2 questions and anchors 1 to 5.",
  };
}

export type SavePlan =
  | { ok: true; input: SaveRubricInput }
  | { ok: false; error: string };

/**
 * Builds the payload for Save and approve. Validation runs before weights are
 * redistributed, which is the current behavior: dropping a weighted competency
 * is rejected rather than silently reweighted.
 */
export function planSave(input: {
  draft: ExtractionView;
  dropped: readonly string[];
}): SavePlan {
  const source = input.draft.draft;
  const kept = source.rubric.competencies.filter(
    (competency) => !input.dropped.includes(competency.id),
  );
  const error = validateRubric({
    ...source.rubric,
    competencies: kept,
  })[0];
  if (error) {
    return { ok: false, error };
  }

  const weights = redistributeWeights(kept);
  const rubric: Rubric = {
    ...source.rubric,
    competencies: kept.map((competency) => ({
      ...competency,
      weight: weights.get(competency.id) ?? competency.weight,
    })),
    rules: {
      ...source.rubric.rules,
      must_cover: source.rubric.rules.must_cover.filter(
        (id) => !input.dropped.includes(id),
      ),
    },
  };

  return {
    ok: true,
    input: {
      name: rubric.role,
      rubric,
      sources: source.sources.filter(
        (sourceRecord) => !input.dropped.includes(sourceRecord.competencyId),
      ),
      ...(source.sourceText ? { sourceText: source.sourceText } : {}),
    },
  };
}
