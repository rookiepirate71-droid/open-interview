import type {
  AnswerRecord,
  CompetencyVerdict,
} from "../../shared/src/report";
import type { Competency, Rubric, ScoreLevel } from "../../shared/src/rubric";
import {
  isRecord as sharedIsRecord,
  normalizeText,
} from "../../shared/src/text";

const scoreLevels: ScoreLevel[] = ["1", "2", "3", "4", "5"];
const maxEvidencePhrases = 3;

export type JudgeInput = {
  competency: Competency;
  answers: AnswerRecord[];
  role: string;
  level: Rubric["level"];
};

export type CompetencyJudge = {
  judge(
    input: JudgeInput,
    options: { signal?: AbortSignal },
  ): Promise<CompetencyVerdict>;
};

export class InvalidVerdictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidVerdictError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return sharedIsRecord(value);
}

function normalize(text: string): string {
  return normalizeText(text);
}

/**
 * Shape and count validation for the evidence field. Returned phrases are
 * already trimmed and stripped of trailing punctuation, because the report
 * stores the normalized form.
 */
export function normalizeEvidence(raw: unknown): string[] {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > maxEvidencePhrases ||
    !raw.every(
      (phrase) => typeof phrase === "string" && phrase.trim().length > 0,
    )
  ) {
    throw new InvalidVerdictError(
      `The scorer must cite 1 to ${maxEvidencePhrases} answers as evidence`,
    );
  }
  return raw.map((phrase) => phrase.trim().replace(/[.!?]+$/, ""));
}

/**
 * Grounding is a substring check on normalized text. It is deliberately not a
 * word-boundary match: the report's contract is "the model quoted the answer",
 * and normalization already folds case, whitespace, and curly apostrophes.
 */
export function assertEvidenceGrounded(
  evidence: string[],
  answers: AnswerRecord[],
): void {
  const normalizedAnswers = answers.map((record) => normalize(record.answer));
  for (const phrase of evidence) {
    const normalizedPhrase = normalize(phrase);
    if (
      !normalizedPhrase ||
      !normalizedAnswers.some((answer) => answer.includes(normalizedPhrase))
    ) {
      throw new InvalidVerdictError(
        "The scorer's evidence was not found in the candidate's answers",
      );
    }
  }
}

export function validateVerdict(
  input: JudgeInput,
  verdict: unknown,
): CompetencyVerdict {
  if (!isRecord(verdict)) {
    throw new InvalidVerdictError("The scorer returned an invalid verdict");
  }

  const level = verdict.level;
  if (
    typeof level !== "string" ||
    !scoreLevels.includes(level as ScoreLevel)
  ) {
    throw new InvalidVerdictError(
      "The scorer returned a score outside 1 to 5",
    );
  }

  const phrases = normalizeEvidence(verdict.evidence);

  const rationale = verdict.rationale;
  if (typeof rationale !== "string" || !rationale.trim()) {
    throw new InvalidVerdictError("The scorer returned no rationale");
  }

  assertEvidenceGrounded(phrases, input.answers);

  return {
    level: level as ScoreLevel,
    evidence: phrases,
    rationale: rationale.trim(),
  };
}
