import { describe, expect, it } from "vitest";
import type { InterviewProfile } from "./profile";
import { buildWorkspace, vocabularyPrompt } from "./workspace";
import { interviewProfiles } from "../../rubrics/src/profiles";

const companyProfile: InterviewProfile = {
  id: "payments-backend",
  version: 1,
  name: "Payments backend (Northwind)",
  signals: {
    title_terms: ["payments engineer"],
    body_terms: ["ledger", "settlement", "payouts"],
    negative_terms: [],
  },
  rounds: [{ id: "intro", minutes: 5, style: "background" }],
  competency_pool: [{ id: "reliability", weight: 100 }],
};

describe("company workspace", () => {
  it("falls back to the bundled profiles with no config", () => {
    const workspace = buildWorkspace(interviewProfiles, undefined);

    expect(workspace.profiles).toHaveLength(interviewProfiles.length);
    expect(workspace.problems).toEqual([]);
    expect(workspace.defaultDurationMinutes).toBe(30);
  });

  it("adds a company profile and remembers it is custom", () => {
    const workspace = buildWorkspace(interviewProfiles, {
      company: "Northwind",
      profiles: [companyProfile],
    });

    expect(workspace.company).toBe("Northwind");
    expect(workspace.profiles.map((profile) => profile.id)).toContain(
      "payments-backend",
    );
    expect(workspace.customProfileIds).toEqual(["payments-backend"]);
    expect(workspace.overriddenProfileIds).toEqual([]);
  });

  it("lets a company replace a bundled archetype by id", () => {
    const workspace = buildWorkspace(interviewProfiles, {
      profiles: [
        {
          ...companyProfile,
          id: "backend-engineer",
          name: "Backend engineer (Northwind)",
        },
      ],
    });

    expect(workspace.profiles).toHaveLength(interviewProfiles.length);
    expect(
      workspace.profiles.filter((profile) => profile.id === "backend-engineer"),
    ).toHaveLength(1);
    expect(
      workspace.profiles.find((profile) => profile.id === "backend-engineer")
        ?.name,
    ).toBe("Backend engineer (Northwind)");
    expect(workspace.overriddenProfileIds).toEqual(["backend-engineer"]);
  });

  it("keeps vocabulary for speech recognition, de-duplicated", () => {
    const workspace = buildWorkspace(interviewProfiles, {
      vocabulary: ["Ledger", "ledger", "settlement", " idempotency "],
    });

    expect(workspace.vocabulary).toEqual(["Ledger", "settlement", "idempotency"]);
  });

  it("joins the vocabulary into a speech prompt", () => {
    expect(vocabularyPrompt(["ledger", "settlement"])).toBe("ledger, settlement");
    expect(vocabularyPrompt([])).toBeUndefined();
  });

  it("caps how much vocabulary goes into one prompt", () => {
    const many = Array.from({ length: 80 }, (_, index) => `term${index}`);

    expect(vocabularyPrompt(many, 5)).toBe("term0, term1, term2, term3, term4");
  });

  it("bounds a prompt by tokens, not just term count", () => {
    // A long term can exhaust the prompt budget on its own: at four characters
    // per token a 40-character entry costs about ten, so a handful of them
    // reach the 160-token ceiling long before 40 entries do.
    const long = Array.from({ length: 40 }, (_, index) => `word${index}`.padEnd(40, "x"));
    const prompt = vocabularyPrompt(long) ?? "";
    const terms = prompt.split(", ");

    expect(terms.length).toBeGreaterThan(0);
    expect(terms.length).toBeLessThan(40);
    // The budget is an estimate, so assert it is respected rather than exact.
    expect(Math.ceil((prompt.length + terms.length) / 4)).toBeLessThanOrEqual(160);
  });

  it("still admits a vocabulary that fits inside the token budget", () => {
    const short = Array.from({ length: 30 }, (_, index) => `term${index}`);

    expect(vocabularyPrompt(short)?.split(", ")).toHaveLength(30);
  });

  it("reports a broken config instead of throwing", () => {
    const workspace = buildWorkspace(interviewProfiles, {
      profiles: [{ id: "broken" }, "not a profile"],
      vocabulary: ["ok", 7],
      defaultDurationMinutes: 900,
      company: "",
    });

    expect(workspace.profiles).toHaveLength(interviewProfiles.length);
    expect(workspace.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("workspace.profiles[0]"),
        expect.stringContaining("workspace.profiles[1]"),
        expect.stringContaining("workspace.vocabulary"),
        expect.stringContaining("workspace.defaultDurationMinutes"),
        expect.stringContaining("workspace.company"),
      ]),
    );
    expect(workspace.vocabulary).toEqual(["ok"]);
    expect(workspace.defaultDurationMinutes).toBe(30);
  });

  it("ignores a config that is not an object", () => {
    const workspace = buildWorkspace(interviewProfiles, ["nope"]);

    expect(workspace.profiles).toHaveLength(interviewProfiles.length);
    expect(workspace.problems).toContainEqual(
      expect.stringContaining("not an object"),
    );
  });

  it("accepts a company duration inside the schema range", () => {
    const workspace = buildWorkspace(interviewProfiles, {
      defaultDurationMinutes: 45,
    });

    expect(workspace.defaultDurationMinutes).toBe(45);
    expect(workspace.problems).toEqual([]);
  });
});