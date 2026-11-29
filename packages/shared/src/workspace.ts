import type { InterviewProfile, SeniorityAdjustment } from "./profile";
import type { FeatureFlagConfig } from "./featureFlags";
import { resolveFeatureFlags, type FeatureFlag } from "./featureFlags";
import { seniorityBands } from "./seniority";

export type WorkspaceConfig = {
  /** Optional display name for the company this workspace belongs to. */
  company?: string;
  /** Where a candidate can ask for a human during or after an interview. */
  supportEmail?: string;
  /**
   * Profiles the organisation adds or overrides. A profile with the same id as
   * a bundled one replaces it, so a company can retune a shipped archetype
   * without editing the app.
   */
  profiles?: InterviewProfile[];
  /**
   * Words and jargon handed to speech recognition as a prompt, so company and
   * domain vocabulary is transcribed correctly.
   */
  vocabulary?: string[];
  /** Wall-clock limit applied to every interview the company runs. */
  defaultDurationMinutes?: number;
  /** When true (the default), the router never selects an external provider. */
  localOnly?: boolean;
  /** Per-feature switches, optionally limited to one platform. */
  features?: FeatureFlagConfig;
};

export type Workspace = {
  company?: string;
  supportEmail?: string;
  profiles: InterviewProfile[];
  vocabulary: string[];
  defaultDurationMinutes: number;
  /** True when the workspace forbids external providers. */
  localOnly: boolean;
  /** Resolved feature flags for this platform. */
  features: Record<FeatureFlag, boolean>;
  /** Profiles that came from the workspace rather than the app. */
  customProfileIds: string[];
  /** Ids where a workspace profile replaced a bundled one. */
  overriddenProfileIds: string[];
  problems: string[];
};

export const defaultWorkspaceDurationMinutes = 30;

function isRound(value: unknown): value is InterviewProfile["rounds"][number] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const round = value as Partial<InterviewProfile["rounds"][number]>;
  const validStyles = [
    "background",
    "coding_or_debugging",
    "scenario",
    "candidate_questions",
  ];
  return (
    typeof round.id === "string" &&
    round.id.trim().length > 0 &&
    typeof round.minutes === "number" &&
    Number.isFinite(round.minutes) &&
    round.minutes > 0 &&
    typeof round.style === "string" &&
    validStyles.includes(round.style) &&
    (round.seniority_gated === undefined ||
      typeof round.seniority_gated === "boolean")
  );
}

function isCompetencyRef(value: unknown): value is InterviewProfile["competency_pool"][number] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const ref = value as Partial<InterviewProfile["competency_pool"][number]>;
  return (
    typeof ref.id === "string" &&
    ref.id.trim().length > 0 &&
    typeof ref.weight === "number" &&
    Number.isFinite(ref.weight) &&
    ref.weight > 0
  );
}

const validSeedDifficulties = ["introductory", "standard", "advanced"];

function isSeniorityAdjustment(value: unknown): value is SeniorityAdjustment {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const adjustment = value as Partial<SeniorityAdjustment>;
  return (
    (adjustment.followups_per_competency === undefined ||
      (typeof adjustment.followups_per_competency === "number" &&
        Number.isInteger(adjustment.followups_per_competency) &&
        Math.abs(adjustment.followups_per_competency) <= 4)) &&
    (adjustment.add_round === undefined ||
      (typeof adjustment.add_round === "string" &&
        adjustment.add_round.trim().length > 0)) &&
    (adjustment.seed_difficulty === undefined ||
      validSeedDifficulties.includes(adjustment.seed_difficulty)) &&
    (adjustment.max_competencies === undefined ||
      (typeof adjustment.max_competencies === "number" &&
        Number.isInteger(adjustment.max_competencies) &&
        adjustment.max_competencies >= 1 &&
        adjustment.max_competencies <= 8))
  );
}

function isProfile(value: unknown): value is InterviewProfile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const profile = value as Partial<InterviewProfile>;
  return (
    typeof profile.id === "string" &&
    /^[a-z0-9-]+$/.test(profile.id) &&
    typeof profile.name === "string" &&
    profile.name.trim().length > 0 &&
    typeof profile.version === "number" &&
    Number.isInteger(profile.version) &&
    profile.version >= 1 &&
    typeof profile.signals === "object" &&
    profile.signals !== null &&
    Array.isArray(profile.signals.title_terms) &&
    profile.signals.title_terms.every(
      (term) => typeof term === "string" && term.trim().length > 0,
    ) &&
    Array.isArray(profile.signals.body_terms) &&
    profile.signals.body_terms.every(
      (term) => typeof term === "string" && term.trim().length > 0,
    ) &&
    Array.isArray(profile.signals.negative_terms) &&
    profile.signals.negative_terms.every(
      (term) => typeof term === "string" && term.trim().length > 0,
    ) &&
    Array.isArray(profile.rounds) &&
    profile.rounds.length > 0 &&
    profile.rounds.every(isRound) &&
    Array.isArray(profile.competency_pool) &&
    profile.competency_pool.length > 0 &&
    profile.competency_pool.every(isCompetencyRef) &&
    (profile.fallback === undefined || typeof profile.fallback === "boolean") &&
    (profile.tools === undefined ||
      (Array.isArray(profile.tools) &&
        profile.tools.every((tool) => typeof tool === "string" && tool.trim().length > 0))) &&
    (profile.seniority_adjustments === undefined ||
      (typeof profile.seniority_adjustments === "object" &&
        profile.seniority_adjustments !== null &&
        !Array.isArray(profile.seniority_adjustments) &&
        Object.entries(profile.seniority_adjustments).every(
          ([key, value]) =>
            (seniorityBands.includes(key as (typeof seniorityBands)[number]) ||
              ["junior", "mid", "senior", "staff"].includes(key)) &&
            isSeniorityAdjustment(value),
        )))
  );
}

function normalizeVocabulary(entries: unknown, problems: string[]): string[] {
  if (entries === undefined) {
    return [];
  }
  if (!Array.isArray(entries)) {
    problems.push("workspace.vocabulary must be a list of strings");
    return [];
  }
  const words: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string" || !entry.trim()) {
      problems.push("workspace.vocabulary must contain only non-empty strings");
      continue;
    }
    const word = entry.trim();
    if (!words.some((existing) => existing.toLowerCase() === word.toLowerCase())) {
      words.push(word);
    }
  }
  return words;
}

export function buildWorkspace(
  bundledProfiles: readonly InterviewProfile[],
  config: unknown,
  platform = "win32",
): Workspace {
  const problems: string[] = [];
  const custom: InterviewProfile[] = [];

  if (config !== undefined && (typeof config !== "object" || config === null || Array.isArray(config))) {
    problems.push("workspace config must be an object");
    return {
      profiles: [...bundledProfiles],
      vocabulary: [],
      defaultDurationMinutes: defaultWorkspaceDurationMinutes,
      localOnly: true,
      features: resolveFeatureFlags(undefined, platform),
      customProfileIds: [],
      overriddenProfileIds: [],
      problems: [...problems, "ignored the workspace config because it is not an object"],
    };
  }

  const record = (config ?? {}) as Partial<WorkspaceConfig>;
  if (record.profiles !== undefined) {
    if (!Array.isArray(record.profiles)) {
      problems.push("workspace.profiles must be a list of profiles");
    } else {
      record.profiles.forEach((entry, index) => {
        if (!isProfile(entry)) {
          problems.push(`workspace.profiles[${index}] is not a usable interview profile`);
          return;
        }
        custom.push(entry);
      });
    }
  }

  if (
    record.company !== undefined &&
    (typeof record.company !== "string" || !record.company.trim())
  ) {
    problems.push("workspace.company must be a non-empty string");
  }

  if (
    record.supportEmail !== undefined &&
    (typeof record.supportEmail !== "string" ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(record.supportEmail.trim()))
  ) {
    problems.push("workspace.supportEmail must be an email address");
  }

  if (record.localOnly !== undefined && typeof record.localOnly !== "boolean") {
    problems.push("workspace.localOnly must be true or false");
  }

  const duration = record.defaultDurationMinutes;
  if (
    duration !== undefined &&
    (!Number.isInteger(duration) || duration < 5 || duration > 90)
  ) {
    problems.push("workspace.defaultDurationMinutes must be an integer from 5 to 90");
  }

  const customIds = new Set(custom.map((profile) => profile.id));
  const bundledIds = new Set(bundledProfiles.map((profile) => profile.id));
  const overridden = [...customIds].filter((id) => bundledIds.has(id));

  const profiles = [
    ...bundledProfiles.filter((profile) => !customIds.has(profile.id)),
    ...custom,
  ];

  return {
    ...(typeof record.company === "string" && record.company.trim()
      ? { company: record.company.trim() }
      : {}),
    ...(typeof record.supportEmail === "string" &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(record.supportEmail.trim())
      ? { supportEmail: record.supportEmail.trim() }
      : {}),
    profiles,
    vocabulary: normalizeVocabulary(record.vocabulary, problems),
    defaultDurationMinutes:
      typeof duration === "number" && duration >= 5 && duration <= 90
        ? duration
        : defaultWorkspaceDurationMinutes,
    localOnly: record.localOnly !== false,
    features: resolveFeatureFlags(record.features, platform),
    customProfileIds: [...customIds],
    overriddenProfileIds: overridden,
    problems,
  };
}

/**
 * Speech recognition prompts work best as a short comma-separated list, so
 * long vocabularies are trimmed rather than sent whole. Whisper's prompt is
 * also token-bounded, so a term budget is enforced alongside the count: a
 * whisper token is roughly four characters, and BetterWispr ships at most 160
 * of them, which is the ceiling adopted here.
 */
export function vocabularyPrompt(
  vocabulary: readonly string[],
  maxTerms = 40,
  maxTokens = 160,
): string | undefined {
  const words: string[] = [];
  let used = 0;
  for (const entry of vocabulary) {
    if (words.length >= maxTerms) {
      break;
    }
    // Four characters per token is the usual BPE rate for ordinary words; the
    // per-term cost includes its separator so the running total stays honest.
    const cost = Math.ceil((entry.length + 2) / 4);
    if (used + cost > maxTokens) {
      break;
    }
    used += cost;
    words.push(entry);
  }
  const prompt = words.join(", ");
  return prompt.length > 0 ? prompt : undefined;
}