import type {
  InterviewProfile,
  InterviewRound,
  SeedDifficulty,
  SeniorityAdjustment,
} from "../../shared/src/profile";
import type { Seniority, SeniorityBand } from "../../shared/src/seniority";
import { bandToLevel, compareBands } from "../../shared/src/seniority";

type InterviewPlan = {
  seniority: Seniority;
  level: Seniority["level"];
  rounds: InterviewRound[];
  minutes: number;
  followupsPerCompetency: number;
  seedDifficulty: SeedDifficulty;
  maxCompetencies: number;
  notes: string[];
};

type PlanOptions = {
  /** Overrides the detected seniority, which is what the review screen does. */
  seniority?: Seniority;
  maxFollowupsPerCompetency?: number;
  maxCompetencies?: number;
  durationMinutes?: number;
};

const defaultDifficulty: Record<SeniorityBand, SeedDifficulty> = {
  intern: "introductory",
  fresher: "introductory",
  junior: "introductory",
  mid: "standard",
  senior: "advanced",
  staff: "advanced",
};

const baseFollowups: Record<SeniorityBand, number> = {
  intern: 0,
  fresher: 1,
  junior: 1,
  mid: 1,
  senior: 2,
  staff: 2,
};

export function baseFollowupsFor(band: SeniorityBand): number {
  return baseFollowups[band];
}

function adjustmentFor(
  profile: InterviewProfile,
  band: SeniorityBand,
): SeniorityAdjustment {
  const adjustments = profile.seniority_adjustments ?? {};
  return (
    adjustments[band as keyof typeof adjustments] ??
    adjustments[bandToLevel(band) as keyof typeof adjustments] ??
    {}
  );
}

export function resolveInterviewPlan(
  profile: InterviewProfile,
  options: PlanOptions = {},
): InterviewPlan {
  const seniority = options.seniority ?? {
    band: "mid" as SeniorityBand,
    level: "mid" as const,
    title: "",
    terms: [],
  };
  const band = seniority.band;
  const adjustment = adjustmentFor(profile, band);
  const notes: string[] = [];

  const addedRound = adjustment.add_round;
  const rounds = profile.rounds.filter((round) => {
    if (!round.seniority_gated) {
      return true;
    }
    return round.id === addedRound;
  });
  const skippedRounds = profile.rounds.filter(
    (round) => round.seniority_gated && round.id !== addedRound,
  );
  for (const round of skippedRounds) {
    notes.push(
      `${round.id} is reserved for a higher seniority and was skipped for a ${band} role`,
    );
  }
  if (addedRound && !rounds.some((round) => round.id === addedRound)) {
    notes.push(`${addedRound} was requested for a ${band} role but is not in the profile`);
  }

  const plannedMinutes = rounds.reduce((sum, round) => sum + round.minutes, 0);
  // A supplied duration is clamped like a derived one, so no caller can write
  // a length that makes the interview wrap up immediately or never wrap up.
  const requested = options.durationMinutes;
  const durationMinutes =
    typeof requested === "number" && Number.isFinite(requested)
      ? Math.max(5, Math.min(90, Math.round(requested)))
      : Math.max(5, Math.min(90, Math.round(plannedMinutes)));
  if (plannedMinutes !== durationMinutes) {
    notes.push(
      `rounds total ${plannedMinutes} minutes, clamped to the ${durationMinutes}-minute limit`,
    );
  }

  const followups = Math.min(
    4,
    Math.max(
      0,
      options.maxFollowupsPerCompetency ??
        baseFollowups[band] + (adjustment.followups_per_competency ?? 0),
    ),
  );

  const seedDifficulty = adjustment.seed_difficulty ?? defaultDifficulty[band];
  const maxCompetencies = Math.min(
    8,
    Math.max(1, options.maxCompetencies ?? adjustment.max_competencies ?? 8),
  );

  if (band === "intern" || band === "fresher") {
    notes.push(
      `a ${band} interview keeps follow-ups at ${followups} and starts from the introductory seed questions`,
    );
  }
  if (seniority.yearsMin !== undefined && compareBands(band, "senior") >= 0) {
    notes.push(`the posting asks for ${seniority.yearsMin}+ years of experience`);
  }

  return {
    seniority: { ...seniority, level: bandToLevel(band) },
    level: bandToLevel(band),
    rounds,
    minutes: durationMinutes,
    followupsPerCompetency: followups,
    seedDifficulty,
    maxCompetencies,
    notes,
  };
}