import type { ProfileSelection } from "../../shared/src/profile";
import type {
  CompetencyCandidate,
  ExtractionDrop,
  ExtractionIssue,
  ExtractionProgressUpdate,
} from "../../shared/src/extraction";
import type {
  Competency,
  Rubric,
  RoleLevel,
} from "../../shared/src/rubric";
import type { Seniority } from "../../shared/src/seniority";
import {
  biasedCompetencyIds,
  screenRubricForBias,
  type BiasFinding,
} from "./biasScreen";
import { baseFollowupsFor } from "./interviewPlan";
import type { JdDocument } from "./jdText";
import { validateRubric } from "./validateRubric";
import { distributeWeights, estimateDurationMinutes } from "./rubricMath";
import { writeCompetencyContent } from "./extraction/competencyContent";
import {
  normalizeCandidates,
  proposeCandidates,
  selectCandidates,
} from "./extraction/candidates";

export {
  distributeWeights,
  emptyCompetency,
  estimateDurationMinutes,
  redistributeWeights,
} from "./rubricMath";

export type JsonRecord = Record<string, unknown>;

export type ExtractionPrompt = {
  system: string;
  user: string;
  format: JsonRecord;
  maxTokens: number;
};

export type ExtractionModel = {
  generate(
    prompt: ExtractionPrompt,
    options: { signal?: AbortSignal; onProgress?: () => void },
  ): Promise<unknown>;
};

type ExtractionResult = {
  rubric: Rubric;
  issues: ExtractionIssue[];
  dropped: ExtractionDrop[];
  candidates: CompetencyCandidate[];
  durationEstimateMinutes: number;
};

type ExtractRubricInput = {
  document: JdDocument;
  model: ExtractionModel;
  selection?: ProfileSelection;
  role: string;
  level: RoleLevel;
  durationMinutes: number;
  maxFollowupsPerCompetency?: number;
  maxCompetencies?: number;
  seniority?: Seniority;
  keepBiasFlagged?: readonly string[];
  onProgress?: (progress: ExtractionProgressUpdate) => void;
  signal?: AbortSignal;
};

const maxCompetencyCap = 8;

function followupAdjustmentFor(
  profile: ProfileSelection["profile"] | undefined,
  seniority: Seniority | undefined,
  level: RoleLevel,
): number {
  const adjustments = profile?.seniority_adjustments ?? {};
  if (seniority) {
    return (
      adjustments[seniority.band]?.followups_per_competency ??
      adjustments[seniority.level]?.followups_per_competency ??
      0
    );
  }
  return adjustments[level]?.followups_per_competency ?? 0;
}

export async function extractRubric({
  document,
  model,
  selection,
  role,
  level,
  durationMinutes,
  maxFollowupsPerCompetency,
  maxCompetencies = maxCompetencyCap,
  seniority,
  keepBiasFlagged = [],
  onProgress,
  signal,
}: ExtractRubricInput): Promise<ExtractionResult> {
  const issues: ExtractionIssue[] = [];
  const dropped: ExtractionDrop[] = [];

  const proposed = await proposeCandidates(document, model, signal, onProgress);
  issues.push(...proposed.issues);

  const normalized = normalizeCandidates(proposed.candidates, selection);
  dropped.push(...normalized.duplicates);

  const selected = selectCandidates(normalized.candidates, {
    keepBiasFlagged,
    maxCompetencies,
  });
  dropped.push(...selected.dropped);

  const competencies: Competency[] = [];
  for (const [index, candidate] of selected.kept.entries()) {
    onProgress?.({
      phase: "writing-competencies",
      completed: index,
      total: selected.kept.length,
      state: "waiting",
    });
    const competency = await writeCompetencyContent(
      candidate,
      role,
      level,
      model,
      issues,
      signal,
      () =>
        onProgress?.({
          phase: "writing-competencies",
          completed: index,
          total: selected.kept.length,
          state: "generating",
        }),
    );
    if (competency) {
      competencies.push(competency);
    }
    onProgress?.({
      phase: "writing-competencies",
      completed: index + 1,
      total: selected.kept.length,
      state: "waiting",
    });
  }

  const weights = distributeWeights(competencies);
  for (const competency of competencies) {
    competency.weight = weights.get(competency.id) ?? competency.weight;
  }

  const followupAdjustment = followupAdjustmentFor(
    selection?.profile,
    seniority,
    level,
  );
  const followups = Math.min(
    4,
    Math.max(
      0,
      (maxFollowupsPerCompetency ??
        (seniority ? baseFollowupsFor(seniority.band) : 1)) +
        followupAdjustment,
    ),
  );

  const durationEstimateMinutes = estimateDurationMinutes(
    competencies.length,
    followups,
  );
  if (durationEstimateMinutes > durationMinutes) {
    issues.push({
      code: "duration",
      message: `${competencies.length} competencies need about ${durationEstimateMinutes} minutes, more than the ${durationMinutes}-minute interview`,
    });
  }

  const rubric: Rubric = {
    $id: "rubric.v1",
    role,
    level,
    duration_minutes: durationMinutes,
    competencies,
    rules: {
      max_followups_per_competency: followups,
      must_cover: competencies
        .filter((competency) => competency.required)
        .map((competency) => competency.id),
    },
    ...(seniority ? { seniority } : {}),
  };

  if (selection) {
    rubric.profile = {
      id: selection.profile.id,
      version: selection.profile.version,
      confidence: selection.confidence,
      ...(selection.overridden ? { overridden: true } : {}),
    };
  }

  const findings: BiasFinding[] = screenRubricForBias(rubric);
  if (findings.length > 0) {
    issues.push({
      code: "bias",
      message: `bias screen flagged ${biasedCompetencyIds(findings).length} competencies: ${[
        ...new Set(findings.map((finding) => finding.term)),
      ].join(", ")}`,
    });
  }

  for (const error of validateRubric(rubric)) {
    issues.push({ code: "schema", message: error });
  }

  if (competencies.length === 0) {
    issues.push({
      code: "empty",
      message: "no competency could be built from this job description",
    });
  }

  return {
    rubric,
    issues,
    dropped,
    candidates: selected.kept,
    durationEstimateMinutes,
  };
}
