import type {
  Competency,
  Rubric,
  ScoreLevel,
} from "../../../../../../packages/shared/src/rubric";

/** The fields one competency can be hand-edited in, as plain text the form owns. */
export type CompetencyDraft = {
  name: string;
  weight: string;
  signals: string;
  questions: string;
  followups: string;
  followupCounts: number[];
  anchors: Record<ScoreLevel, string>;
};

export const scoreLevels: ScoreLevel[] = ["1", "2", "3", "4", "5"];

export function toDraft(competency: Competency): CompetencyDraft {
  return {
    name: competency.name,
    weight: String(competency.weight),
    signals: competency.signals.join("\n"),
    questions: competency.questions.map((question) => question.text).join("\n"),
    followups: competency.questions
      .flatMap((question) => question.followups ?? [])
      .join("\n"),
    followupCounts: competency.questions.map(
      (question) => question.followups?.length ?? 0,
    ),
    anchors: { ...competency.anchors },
  };
}

/**
 * Turns the editor's free text back into a competency. The spread comes first
 * so fields the editor does not expose (`red_flags`, `source_span`, `inferred`,
 * `required`) survive an edit.
 */
export function fromDraft(
  competency: Competency,
  draft: CompetencyDraft,
): Competency {
  const texts = draft.questions
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const followupLines = draft.followups
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let cursor = 0;
  const questions = texts.map((text, index) => {
    const count = draft.followupCounts[index] ?? 0;
    const assigned = followupLines.slice(cursor, cursor + count);
    cursor += count;
    return assigned.length > 0 ? { text, followups: assigned } : { text };
  });
  if (cursor < followupLines.length && questions.length > 0) {
    const last = questions[questions.length - 1];
    questions[questions.length - 1] = {
      ...last,
      followups: [...(last.followups ?? []), ...followupLines.slice(cursor)],
    };
  }

  return {
    ...competency,
    name: draft.name.trim() || competency.name,
    weight: Number.isFinite(Number(draft.weight))
      ? Number(draft.weight)
      : competency.weight,
    signals: draft.signals
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
    questions,
    anchors: Object.fromEntries(
      Object.entries(draft.anchors).map(([level, value]) => [
        level,
        value.trim(),
      ]),
    ) as Record<ScoreLevel, string>,
  };
}

export function toggleDropped(
  current: readonly string[],
  id: string,
): string[] {
  return current.includes(id)
    ? current.filter((entry) => entry !== id)
    : [...current, id];
}

/** The same cap the Add button uses: eight competencies that are still kept. */
export function canAddCompetency(
  rubric: Rubric,
  dropped: readonly string[],
  max = 8,
): boolean {
  const kept = rubric.competencies.filter(
    (competency) => !dropped.includes(competency.id),
  ).length;
  return kept < max;
}
