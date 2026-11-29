import { createHash } from "node:crypto";
import { classifyJobDescription } from "../../../packages/rubrics/src/classifyJd";
import { extractRubric } from "../../../packages/rubrics/src/extractRubric";
import { parseJobDescription } from "../../../packages/rubrics/src/jdText";
import { resolveInterviewPlan } from "../../../packages/rubrics/src/interviewPlan";
import { findProfile } from "../../../packages/rubrics/src/profiles";
import { validateRubric } from "../../../packages/rubrics/src/validateRubric";
import { createLocalExtractionModel } from "../../../packages/providers/src/localProviders";
import type {
  ArchetypeScoreView,
  ExtractionRequest,
  ExtractionProgressUpdate,
  ExtractionView,
  JobClassification,
  SaveRubricInput,
  WorkspaceSummary,
} from "../../../packages/shared/src/desktopApi";
import type {
  RubricSourceRecord,
  RubricStore,
  RubricSummary,
  RubricVersionRecord,
} from "../../../packages/shared/src/persistence";
import type { Rubric } from "../../../packages/shared/src/rubric";
import {
  bandToLevel,
  isSeniorityBand,
  type Seniority,
  type SeniorityBand,
} from "../../../packages/shared/src/seniority";
import {
  defaultWorkspaceDurationMinutes,
  type Workspace,
} from "../../../packages/shared/src/workspace";
import type { ProviderOptions } from "./providerOptions";

/** One rubric may require many serial model calls on the user's local device. */
export const extractionTimeoutMs = 45 * 60_000;
/**
 * Bounds what the renderer can push into the extraction prompt and into the
 * rubric store: the posting is read whole by the local model and kept verbatim
 * as provenance, so an unbounded paste is both a cost and a disk problem.
 */
const maxJobDescriptionCharacters = 200_000;

export type RubricServiceDependencies = {
  store: RubricStore;
  workspace: Workspace;
  providerOptions(): ProviderOptions;
};

export type RubricService = {
  workspaceSummary(): WorkspaceSummary;
  classify(text: string): JobClassification;
  extract(
    request: ExtractionRequest,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: ExtractionProgressUpdate) => void;
    },
  ): Promise<ExtractionView>;
  listRubrics(): Promise<RubricSummary[]>;
  getRubric(versionId: string): Promise<RubricVersionRecord | null>;
  saveRubric(input: SaveRubricInput): Promise<RubricVersionRecord>;
  approveRubric(versionId: string): Promise<RubricVersionRecord>;
  resolveRubric(versionId?: string): Promise<{
    rubric: Rubric;
    versionId: string;
    sourceText?: string;
  }>;
};

export function createRubricService({
  store,
  workspace,
  providerOptions,
}: RubricServiceDependencies): RubricService {
  function profileName(profileId: string): string {
    return (
      workspace.profiles.find((profile) => profile.id === profileId)?.name ??
      profileId
    );
  }

  function toView(score: {
    profileId: string;
    score: number;
    evidence: string[];
  }): ArchetypeScoreView {
    return { ...score, name: profileName(score.profileId) };
  }

  function workspaceSummary(): WorkspaceSummary {
    return {
      ...(workspace.company ? { company: workspace.company } : {}),
      ...(workspace.supportEmail ? { supportEmail: workspace.supportEmail } : {}),
      profiles: workspace.profiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        fallback: profile.fallback === true,
      })),
      vocabulary: workspace.vocabulary,
      defaultDurationMinutes:
        workspace.defaultDurationMinutes ?? defaultWorkspaceDurationMinutes,
      localOnly: workspace.localOnly,
      features: workspace.features,
      customProfileIds: workspace.customProfileIds,
      overriddenProfileIds: workspace.overriddenProfileIds,
      problems: workspace.problems,
    };
  }

  function classify(text: string): JobClassification {
    const result = classifyJobDescription(
      parseJobDescription(text),
      workspace.profiles,
    );
    const winner = result.scores.find(
      (entry) => entry.profileId === result.profile.id,
    );

    return {
      archetype: {
        profileId: result.profile.id,
        name: result.profile.name,
        score: winner?.score ?? 0,
        evidence: winner?.evidence ?? [],
      },
      alternatives: result.alternatives.map(toView),
      scores: result.scores.map(toView),
      title: result.title,
      seniority: result.seniority,
      confidence: result.confidence,
      needsConfirmation: result.needsConfirmation,
    };
  }

  function sourceHash(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
  }

  function sourcesFor(rubric: Rubric, text: string): RubricSourceRecord[] {
    return rubric.competencies.flatMap((competency): RubricSourceRecord[] => {
      if (!competency.source_span) {
        return competency.inferred
          ? [{ competencyId: competency.id, spanText: "", inferred: true }]
          : [];
      }
      const startOffset = text.indexOf(competency.source_span);
      return [
        {
          competencyId: competency.id,
          spanText: competency.source_span,
          ...(startOffset >= 0
            ? {
                startOffset,
                endOffset: startOffset + competency.source_span.length,
              }
            : {}),
          inferred: false,
        },
      ];
    });
  }

  async function extract(
    request: ExtractionRequest,
    options: {
      signal?: AbortSignal;
      onProgress?: (progress: ExtractionProgressUpdate) => void;
    } = {},
  ): Promise<ExtractionView> {
    const text = request.text.trim();
    if (!text) {
      throw new Error("Paste a job description first");
    }
    if (text.length > maxJobDescriptionCharacters) {
      throw new Error(
        `That job description is ${text.length} characters. Paste the posting itself, under ${maxJobDescriptionCharacters}.`,
      );
    }
    if (!request.model.trim()) {
      throw new Error("Choose an installed local model");
    }

    const document = parseJobDescription(text);
    const classification = classifyJobDescription(document, workspace.profiles);
    const profile =
      (request.profileId
        ? findProfile(workspace.profiles, request.profileId)
        : undefined) ?? classification.profile;

    const band: SeniorityBand =
      request.seniorityBand && isSeniorityBand(request.seniorityBand)
        ? request.seniorityBand
        : classification.seniority.band;
    const seniority: Seniority = {
      ...classification.seniority,
      band,
      level: bandToLevel(band),
    };

    const requestedMinutes =
      request.durationMinutes ?? workspace.defaultDurationMinutes;
    if (
      !Number.isInteger(requestedMinutes) ||
      requestedMinutes < 5 ||
      requestedMinutes > 90
    ) {
      throw new Error(
        "Interview length must be a whole number of minutes from 5 to 90",
      );
    }

    const plan = resolveInterviewPlan(profile, {
      seniority,
      durationMinutes: requestedMinutes,
    });

    const deadline = AbortSignal.timeout(extractionTimeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadline])
      : deadline;
    let result;
    try {
      result = await extractRubric({
        document,
        model: createLocalExtractionModel({
          model: request.model,
          ...providerOptions(),
        }),
        selection: {
          profile,
          confidence: classification.confidence,
          ...(request.profileId && request.profileId !== classification.profile.id
            ? { overridden: true }
            : {}),
        },
        role: classification.title || profile.name,
        level: seniority.level,
        durationMinutes: plan.minutes,
        maxFollowupsPerCompetency: plan.followupsPerCompetency,
        maxCompetencies: plan.maxCompetencies,
        seniority,
        keepBiasFlagged: request.keepBiasFlagged ?? [],
        signal,
        onProgress: options.onProgress,
      });
    } catch (error) {
      if (deadline.aborted && !options.signal?.aborted) {
        throw new Error(
          "Rubric extraction exceeded the 45-minute limit. The local model may be too slow or unresponsive; retry with a smaller model.",
        );
      }
      throw error;
    }

    if (signal.aborted) {
      if (deadline.aborted && !options.signal?.aborted) {
        throw new Error(
          "Rubric extraction exceeded the 45-minute limit. The local model may be too slow or unresponsive; retry with a smaller model.",
        );
      }
      throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Rubric extraction cancelled", "AbortError");
    }

    const draft = await store.saveDraft({
      name: request.name?.trim() || classification.title || profile.name,
      rubric: result.rubric,
      sources: sourcesFor(result.rubric, text),
      sourceText: text,
      sourceHash: sourceHash(text),
      issues: result.issues.map((issue) => issue.message),
    });

    return {
      draft,
      issues: result.issues,
      dropped: result.dropped,
      classification: { ...classify(text), seniority },
      seniority,
      plan: {
        rounds: plan.rounds.map((round) => ({
          id: round.id,
          minutes: round.minutes,
          style: round.style,
        })),
        minutes: plan.minutes,
        followupsPerCompetency: plan.followupsPerCompetency,
        seedDifficulty: plan.seedDifficulty,
        notes: plan.notes,
      },
    };
  }

  async function saveRubric(input: SaveRubricInput): Promise<RubricVersionRecord> {
    // The store trims the name to decide whether to fall back to the rubric's
    // own name, so a missing name has to be caught here rather than surfacing
    // as a TypeError from inside the store.
    if (typeof input.name !== "string") {
      throw new Error("That rubric is not valid: a name is required");
    }
    const errors = validateRubric(input.rubric);
    if (errors.length > 0) {
      throw new Error(`This rubric is not usable yet: ${errors.join("; ")}`);
    }
    return store.saveDraft({
      name: input.name,
      rubric: input.rubric,
      sources: input.sources,
      ...(input.sourceText ? { sourceText: input.sourceText } : {}),
    });
  }

  async function resolveRubric(versionId?: string): Promise<{
    rubric: Rubric;
    versionId: string;
    sourceText?: string;
  }> {
    const record = versionId
      ? await store.get(versionId)
      : await store.latestApproved();
    if (!record) {
      throw new Error(
        versionId
          ? "That rubric version no longer exists. Refresh the rubric library."
          : "Create and approve a rubric from a job description first",
      );
    }
    if (!record.approved) {
      throw new Error("Approve the rubric before interviewing with it");
    }
    const errors = validateRubric(record.rubric);
    if (errors.length > 0) {
      throw new Error(`This rubric is not usable yet: ${errors.join("; ")}`);
    }
    return {
      rubric: record.rubric,
      versionId: record.id,
      ...(record.sourceText ? { sourceText: record.sourceText } : {}),
    };
  }

  async function getRubric(versionId: string): Promise<RubricVersionRecord | null> {
    return (await store.get(versionId)) ?? null;
  }

  async function approveRubric(versionId: string): Promise<RubricVersionRecord> {
    const existing = await store.get(versionId);
    if (!existing) {
      throw new Error(
        "That rubric version no longer exists. Refresh the rubric library.",
      );
    }
    const errors = validateRubric(existing.rubric);
    if (errors.length > 0) {
      throw new Error(`This rubric is not usable yet: ${errors.join("; ")}`);
    }
    // Approve only after the rubric validates, so an unusable version can never
    // displace a previously approved one.
    return store.approve(versionId);
  }

  return {
    workspaceSummary,
    classify,
    extract,
    listRubrics: () => store.list(),
    getRubric,
    saveRubric,
    approveRubric,
    resolveRubric,
  };
}
