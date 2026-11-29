import type { InterviewProfile } from "../../shared/src/profile";
import type { RoleLevel } from "../../shared/src/rubric";
import { detectSeniority, type Seniority } from "../../shared/src/seniority";
import { wordBoundaryPattern } from "../../shared/src/text";
import {
  extractTitle,
  type JdDocument,
} from "./jdText";

export type ArchetypeScore = {
  profileId: string;
  score: number;
  evidence: string[];
};

export type JdClassification = {
  profile: InterviewProfile;
  confidence: number;
  title: string;
  level: RoleLevel;
  seniority: Seniority;
  scores: ArchetypeScore[];
  alternatives: ArchetypeScore[];
  needsConfirmation: boolean;
};

export type ClassifyOptions = {
  titleWeight?: number;
  bodyWeight?: number;
  negativeWeight?: number;
  saturation?: number;
  confidenceThreshold?: number;
  marginThreshold?: number;
  llmConfirmed?: boolean;
};

const defaults = {
  titleWeight: 3,
  bodyWeight: 1,
  negativeWeight: 2,
  saturation: 6,
  confidenceThreshold: 0.34,
  marginThreshold: 0.1,
};


const termPattern = wordBoundaryPattern;

function matchTerms(
  haystack: string,
  terms: string[],
): { matched: string[]; weight: number } {
  const usableTerms = terms.filter(
    (term) => typeof term === "string" && term.trim().length > 0,
  );
  const matched = usableTerms.filter((term) => termPattern(term).test(haystack));
  return { matched, weight: matched.length };
}

function scoreProfile(
  profile: InterviewProfile,
  document: JdDocument,
  title: string,
  options: Required<Omit<ClassifyOptions, "llmConfirmed">>,
): ArchetypeScore {
  const titleMatch = matchTerms(title, profile.signals.title_terms);
  const bodyMatch = matchTerms(document.text, profile.signals.body_terms);
  const negativeMatch = matchTerms(document.text, profile.signals.negative_terms);

  const score =
    titleMatch.weight * options.titleWeight +
    bodyMatch.weight * options.bodyWeight -
    negativeMatch.weight * options.negativeWeight;

  return {
    profileId: profile.id,
    score,
    evidence: [...titleMatch.matched, ...bodyMatch.matched, ...negativeMatch.matched],
  };
}

export function evidenceFor(
  classification: JdClassification,
  profileId: string,
): string[] {
  return (
    classification.scores.find((entry) => entry.profileId === profileId)
      ?.evidence ?? []
  );
}

export function classifyJobDescription(
  document: JdDocument,
  profiles: readonly InterviewProfile[],
  options: ClassifyOptions = {},
): JdClassification {
  const resolved = { ...defaults, ...options };
  const title = extractTitle(document);
  const seniority = detectSeniority(title, document.text);
  const level = seniority.level;

  const scored = profiles
    .filter(
      (profile) =>
        !profile.fallback &&
        profile.signals.title_terms.length + profile.signals.body_terms.length > 0,
    )
    .map((profile) => scoreProfile(profile, document, title, resolved))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  const fallback = profiles.find((profile) => profile.fallback);
  const top = scored[0];
  const runnerUpScore = scored[1]?.score ?? 0;
  const confidenceOf = (score: number) =>
    Math.min(1, Math.max(0, score / resolved.saturation));

  const clearWinner =
    top !== undefined &&
    confidenceOf(top.score) >= resolved.confidenceThreshold &&
    confidenceOf(top.score - runnerUpScore) >= resolved.marginThreshold;

  const selected =
    clearWinner && top
      ? profiles.find((profile) => profile.id === top.profileId)
      : fallback;

  if (!selected) {
    throw new Error(
      "No interview profile is available to classify this job description",
    );
  }

  const winner = scored.find((entry) => entry.profileId === selected.id);
  const confidence = winner ? confidenceOf(winner.score) : 0;
  const alternatives = scored
    .filter((entry) => entry.profileId !== selected.id)
    .slice(0, 2);

  return {
    profile: selected,
    confidence,
    title,
    level,
    seniority,
    scores: scored,
    alternatives,
    needsConfirmation:
      options.llmConfirmed !== true ||
      !clearWinner ||
      confidence - confidenceOf(alternatives[0]?.score ?? 0) <
        resolved.marginThreshold,
  };
}
