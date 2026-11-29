import { describe, expect, it } from "vitest";
import type { Seniority } from "../../shared/src/seniority";
import { bandToLevel } from "../../shared/src/seniority";
import { resolveInterviewPlan } from "./interviewPlan";
import { backendEngineerProfile } from "./profiles/backendEngineer";
import { generalProfile } from "./profiles/general";

function seniorityAt(band: Seniority["band"]): Seniority {
  return { band, level: bandToLevel(band), title: `Engineer (${band})`, terms: [] };
}

describe("interview plan", () => {
  it("keeps a fresher interview shallow and skips the senior round", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("fresher"),
    });

    expect(plan.level).toBe("junior");
    expect(plan.followupsPerCompetency).toBe(1);
    expect(plan.seedDifficulty).toBe("introductory");
    expect(plan.rounds.map((round) => round.id)).toEqual(["intro", "technical", "design", "wrap"]);
    expect(plan.notes.join(" ")).toContain("architecture");
  });

  it("gives an intern no follow-ups at all", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("intern"),
    });

    expect(plan.followupsPerCompetency).toBe(0);
    expect(plan.notes.join(" ")).toContain("intern interview");
  });

  it("adds the architecture round and deep seeds for a senior", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("senior"),
    });

    expect(plan.rounds.map((round) => round.id)).toContain("architecture");
    expect(plan.followupsPerCompetency).toBe(4);
    expect(plan.seedDifficulty).toBe("advanced");
    expect(plan.minutes).toBe(60);
  });

  it("keeps a mid interview at the base depth", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("mid"),
    });

    expect(plan.rounds.map((round) => round.id)).not.toContain("architecture");
    expect(plan.followupsPerCompetency).toBe(1);
    expect(plan.seedDifficulty).toBe("standard");
  });

  it("never exceeds the schema follow-up limit", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("staff"),
      maxFollowupsPerCompetency: 4,
    });

    expect(plan.followupsPerCompetency).toBeLessThanOrEqual(4);
  });

  it("honours an explicit duration and notes the clamp", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile, {
      seniority: seniorityAt("mid"),
      durationMinutes: 20,
    });

    expect(plan.minutes).toBe(20);
    expect(plan.notes.join(" ")).toContain("rounds total");
  });

  it("does not schedule a gated round the profile never names", () => {
    const plan = resolveInterviewPlan(generalProfile, {
      seniority: seniorityAt("senior"),
    });

    expect(plan.rounds.every((round) => !round.seniority_gated)).toBe(true);
  });

  it("reports a gated round that a profile asks for but does not define", () => {
    const plan = resolveInterviewPlan(
      {
        ...generalProfile,
        seniority_adjustments: { senior: { add_round: "missing" } },
      },
      { seniority: seniorityAt("senior") },
    );

    expect(plan.notes.join(" ")).toContain("missing");
  });

  it("defaults to a mid plan when no seniority was detected", () => {
    const plan = resolveInterviewPlan(backendEngineerProfile);

    expect(plan.level).toBe("mid");
    expect(plan.followupsPerCompetency).toBe(1);
  });

  it("keeps the competency cap inside the rubric schema", () => {
    const plan = resolveInterviewPlan(
      { ...backendEngineerProfile, seniority_adjustments: { junior: { max_competencies: 20 } } },
      { seniority: seniorityAt("junior") },
    );

    expect(plan.maxCompetencies).toBe(8);
  });
});