import type { Competency, Rubric, ScoreLevel } from "../../shared/src/rubric";
import { wordBoundaryPattern } from "../../shared/src/text";

const scoreLevels: ScoreLevel[] = ["1", "2", "3", "4", "5"];

export type BiasField =
  | "name"
  | "signals"
  | "red_flags"
  | "questions"
  | "anchors";

export type BiasFinding = {
  competencyId: string;
  competencyName: string;
  field: BiasField;
  term: string;
  excerpt: string;
};

const nonPerformanceTerms = [
  "age",
  "aged",
  "young",
  "youthful",
  "recent graduate",
  "over 40",
  "under 30",
  "native speaker",
  "native english",
  "nationality",
  "national",
  "citizen",
  "citizenship",
  "immigration",
  "ethnic",
  "race",
  "religion",
  "male",
  "female",
  "gender",
  "disability",
  "disabled",
  "pregnant",
  "pregnancy",
  "maternity",
  "paternity",
  "nursing mother",
  "veteran status",
  "married",
  "single",
  "culture fit",
  "cultural fit",
  "energetic",
  "extrovert",
  "young and energetic",
  "handshake",
  "eye contact",
  "smile",
  "smiles",
  "physical appearance",
  "no tattoos",
];

const termPattern = wordBoundaryPattern;

function matchTerm(text: string, term: string): string | undefined {
  const match = termPattern(term).exec(text);
  if (!match) {
    return undefined;
  }
  const start = Math.max(0, match.index - 40);
  const end = Math.min(text.length, match.index + match[0].length + 40);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function screenField(
  competency: Competency,
  field: BiasField,
  value: string,
  findings: BiasFinding[],
): void {
  for (const term of nonPerformanceTerms) {
    const excerpt = matchTerm(value, term);
    if (excerpt) {
      findings.push({
        competencyId: competency.id,
        competencyName: competency.name,
        field,
        term,
        excerpt,
      });
    }
  }
}

function screenCompetencyForBias(
  competency: Competency,
): BiasFinding[] {
  const findings: BiasFinding[] = [];
  screenField(competency, "name", competency.name, findings);
  competency.signals.forEach((signal) =>
    screenField(competency, "signals", signal, findings),
  );
  competency.red_flags?.forEach((flag) =>
    screenField(competency, "red_flags", flag, findings),
  );
  // The questions and anchors are what the interview and the report actually
  // use, so a discriminatory criterion there matters most.
  competency.questions.forEach((question) =>
    screenField(competency, "questions", question.text, findings),
  );
  scoreLevels.forEach((level) =>
    screenField(competency, "anchors", competency.anchors[level], findings),
  );
  return findings;
}

export function screenNameForBias(
  competencyId: string,
  name: string,
): BiasFinding[] {
  const findings: BiasFinding[] = [];
  screenField(
    { id: competencyId, name } as Competency,
    "name",
    name,
    findings,
  );
  return findings;
}

export function screenRubricForBias(rubric: Rubric): BiasFinding[] {
  return rubric.competencies.flatMap(screenCompetencyForBias);
}

export function biasedCompetencyIds(findings: BiasFinding[]): string[] {
  return [...new Set(findings.map((finding) => finding.competencyId))];
}