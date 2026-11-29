import type {
  CompetencyScore,
  CompetencyVerdict,
} from "../../shared/src/report";
import type { Rubric } from "../../shared/src/rubric";

export type ScoredCompetency = CompetencyScore & { verdict: CompetencyVerdict };

export function coveredCompetencies(
  scores: CompetencyScore[],
): ScoredCompetency[] {
  return scores.filter(
    (score): score is ScoredCompetency => score.verdict !== undefined,
  );
}

export function weightedOverall(
  scores: CompetencyScore[],
): number | undefined {
  const covered = coveredCompetencies(scores);
  const weight = covered.reduce((sum, score) => sum + score.weight, 0);
  if (weight === 0) {
    return undefined;
  }

  const weighted = covered.reduce(
    (sum, score) => sum + Number(score.verdict.level) * score.weight,
    0,
  );
  return Math.round((weighted / weight) * 10) / 10;
}

export function rankByScore(scores: ScoredCompetency[]): ScoredCompetency[] {
  return [...scores].sort(
    (a, b) =>
      Number(b.verdict.level) - Number(a.verdict.level) || b.weight - a.weight,
  );
}

export function joinNames(names: string[]): string {
  if (names.length <= 1) {
    return names[0] ?? "";
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function competencyName(rubric: Rubric, id: string): string {
  return rubric.competencies.find((competency) => competency.id === id)?.name ?? id;
}

export function buildSummary(
  rubric: Rubric,
  scores: CompetencyScore[],
  overall: number | undefined,
  uncoveredMustCover: string[],
): string {
  const covered = coveredCompetencies(scores);
  const answered = scores.filter((score) => score.answerCount > 0);
  if (covered.length === 0) {
    return answered.length > 0
      ? "I was not able to score the answers you gave, so I have no scores to report. Please treat this report as incomplete."
      : "This interview did not reach any competency, so there is nothing to score.";
  }

  const coverage = `${covered.length} of ${scores.length} competencies were covered`;
  const sentences = [
    overall === undefined
      ? `Here is how the interview went. ${coverage}.`
      : `Here is how the interview went. ${coverage}, with an overall score of ${overall} out of 5.`,
  ];

  const ranked = rankByScore(covered);
  if (ranked.length === 1) {
    sentences.push(
      `${ranked[0].competencyName} scored ${ranked[0].verdict.level} out of 5.`,
    );
  } else {
    const strongest = ranked[0];
    const weakest = ranked[ranked.length - 1];
    sentences.push(
      `Strongest was ${strongest.competencyName} at ${strongest.verdict.level}. Weakest was ${weakest.competencyName} at ${weakest.verdict.level}.`,
    );
  }

  if (uncoveredMustCover.length > 0) {
    const names = uncoveredMustCover.map((id) => competencyName(rubric, id));
    sentences.push(
      `${joinNames(names)} ${
        names.length === 1 ? "was" : "were"
      } not covered, so ${
        names.length === 1 ? "it is" : "they are"
      } not scored.`,
    );
  }

  return sentences.join(" ");
}

/**
 * A competency counts as "asked" when at least one answer names it, even if
 * the judge could not score it. That keeps "not reached" and "could not score"
 * from producing contradictory summary sentences.
 */
export function findUncoveredMustCover(
  rubric: Rubric,
  scores: CompetencyScore[],
): string[] {
  const askedIds = new Set(
    scores
      .filter((score) => score.answerCount > 0)
      .map((score) => score.competencyId),
  );
  return rubric.rules.must_cover.filter((id) => !askedIds.has(id));
}
