import { interviewProfiles } from "../src/profiles";
import { screenRubricForBias } from "../src/biasScreen";
import { competencyIdFromName, mapToTaxonomy } from "../src/taxonomy";
import { validateRubric } from "../src/validateRubric";
import { resolveInterviewPlan } from "../src/interviewPlan";
import {
  seniorityBands,
  bandToLevel,
} from "../../shared/src/seniority";
import { backendEngineerRubric } from "../src/templates/backendEngineer";

const problems: string[] = [];

const rubrics: Array<[string, unknown]> = [
  ["templates/backendEngineer", backendEngineerRubric],
];

for (const [name, rubric] of rubrics) {
  for (const error of validateRubric(rubric)) {
    problems.push(`${name}: ${error}`);
  }
}

for (const profile of interviewProfiles) {
  const where = `profiles/${profile.id}`;
  if (!/^[a-z0-9-]+$/.test(profile.id)) {
    problems.push(`${where}: id must use lowercase letters, digits or hyphens`);
  }
  if (!Number.isInteger(profile.version) || profile.version < 1) {
    problems.push(`${where}: version must be an integer of 1 or more`);
  }
  if (profile.rounds.length === 0) {
    problems.push(`${where}: needs at least one round`);
  }
  for (const round of profile.rounds) {
    if (!Number.isFinite(round.minutes) || round.minutes <= 0) {
      problems.push(`${where}: round ${round.id} needs positive minutes`);
    }
  }
  if (profile.competency_pool.length === 0) {
    problems.push(`${where}: needs at least one competency`);
  }
  if (!profile.fallback && profile.signals.title_terms.length + profile.signals.body_terms.length === 0) {
    problems.push(`${where}: a non-fallback profile needs classification signals`);
  }
  for (const entry of profile.competency_pool) {
    if (entry.weight <= 0) {
      problems.push(`${where}: pool entry ${entry.id} needs a positive weight`);
    }
    if (!mapToTaxonomy(entry.id.replace(/-/g, " "))) {
      problems.push(
        `${where}: pool entry ${entry.id} has no taxonomy entry (slug would be ${competencyIdFromName(entry.id.replace(/-/g, " "))})`,
      );
    }
  }
  const addedRounds = new Set<string>();
  for (const round of profile.seniority_adjustments
    ? Object.entries(profile.seniority_adjustments)
    : []) {
    const [level, adjustment] = round;
    if (!adjustment) {
      continue;
    }
    if (
      adjustment.followups_per_competency !== undefined &&
      Math.abs(adjustment.followups_per_competency) > 4
    ) {
      problems.push(`${where}: ${level} follow-up adjustment must be within 4`);
    }
    if (
      adjustment.add_round !== undefined &&
      !profile.rounds.some((entry) => entry.id === adjustment.add_round)
    ) {
      problems.push(`${where}: ${level} adds unknown round ${adjustment.add_round}`);
    }
    if (adjustment.add_round) {
      addedRounds.add(adjustment.add_round);
    }
  }

  for (const round of profile.rounds) {
    if (round.seniority_gated && !addedRounds.has(round.id)) {
      problems.push(
        `${where}: round ${round.id} is seniority-gated but no adjustment adds it`,
      );
    }
  }

  for (const key of Object.keys(profile.seniority_adjustments ?? {})) {
    if (!seniorityBands.includes(key as (typeof seniorityBands)[number]) && !["junior", "mid", "senior", "staff"].includes(key)) {
      problems.push(`${where}: seniority_adjustments has unknown level ${key}`);
    }
  }

  for (const band of seniorityBands) {
    const plan = resolveInterviewPlan(profile, {
      seniority: { band, level: bandToLevel(band), title: "", terms: [] },
    });
    if (plan.followupsPerCompetency < 0 || plan.followupsPerCompetency > 4) {
      problems.push(`${where}: ${band} plan breaks the follow-up limit`);
    }
    if (plan.rounds.length === 0) {
      problems.push(`${where}: ${band} plan has no rounds`);
    }
    if (plan.minutes < 5 || plan.minutes > 90) {
      problems.push(`${where}: ${band} plan is ${plan.minutes} minutes, outside 5 to 90`);
    }
    for (const round of plan.rounds) {
      if (!profile.rounds.some((entry) => entry.id === round.id)) {
        problems.push(`${where}: ${band} plan schedules unknown round ${round.id}`);
      }
    }
  }
}

for (const [name, rubric] of rubrics) {
  for (const finding of screenRubricForBias(rubric as never)) {
    problems.push(`${name}: bias screen flagged "${finding.competencyName}" (${finding.term})`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) {
    console.error(problem);
  }
  process.exit(1);
}

console.log(
  `rubrics: ${rubrics.length} rubric(s) and ${interviewProfiles.length} profile(s) are valid`,
);