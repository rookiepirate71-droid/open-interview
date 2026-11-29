import { describe, expect, it } from "vitest";
import {
  bandToLevel,
  compareBands,
  detectSeniority,
  detectSeniorityInText,
  isSeniorityBand,
} from "./seniority";

describe("seniority", () => {
  it("detects an internship", () => {
    const seniority = detectSeniority("Software Engineering Intern");

    expect(seniority.band).toBe("intern");
    expect(seniority.level).toBe("junior");
    expect(seniority.terms).toContain("intern");
  });

  it("detects a fresher posting", () => {
    expect(detectSeniority("Graduate Software Engineer").band).toBe("fresher");
    expect(
      detectSeniority("Backend Engineer", "Fresh graduate, 0 years experience")
        .band,
    ).toBe("fresher");
  });

  it("separates junior from mid from senior from staff", () => {
    expect(detectSeniority("Junior Backend Engineer").band).toBe("junior");
    expect(detectSeniority("Backend Engineer").band).toBe("mid");
    expect(detectSeniority("Senior Backend Engineer").band).toBe("senior");
    expect(detectSeniority("Staff Engineer").band).toBe("staff");
    expect(detectSeniority("Principal Engineer").band).toBe("staff");
  });

  it("trusts the title over the body", () => {
    const seniority = detectSeniority(
      "Senior Backend Engineer",
      "You will mentor juniors and coach freshers.",
    );

    expect(seniority.band).toBe("senior");
    expect(seniority.terms).toEqual(["senior"]);
  });

it("falls back to the body when the title says nothing", () => {
    expect(
      detectSeniority("Backend Engineer", "7+ years of experience required").band,
    ).toBe("senior");
    expect(
      detectSeniority("Backend Engineer", "3+ years of experience required").band,
    ).toBe("mid");
    expect(
      detectSeniority("Backend Engineer", "1 year of experience required").band,
    ).toBe("junior");
  });

  it("reads the years asked for", () => {
    expect(detectSeniority("Backend Engineer", "5+ years of experience").yearsMin).toBe(
      5,
    );
    expect(detectSeniority("Backend Engineer", "2-3 years of experience").yearsMin).toBe(
      2,
    );
    expect(detectSeniority("Backend Engineer").yearsMin).toBeUndefined();
  });

  it("maps every band to a rubric level", () => {
    expect(bandToLevel("intern")).toBe("junior");
    expect(bandToLevel("fresher")).toBe("junior");
    expect(bandToLevel("junior")).toBe("junior");
    expect(bandToLevel("mid")).toBe("mid");
    expect(bandToLevel("senior")).toBe("senior");
    expect(bandToLevel("staff")).toBe("staff");
  });

  it("orders bands so deeper interviews win a tie", () => {
    expect(compareBands("intern", "fresher")).toBeLessThan(0);
    expect(compareBands("senior", "staff")).toBeLessThan(0);
    expect(compareBands("mid", "mid")).toBe(0);
  });

  it("defaults to mid when nothing signals a level", () => {
    const seniority = detectSeniorityInText("We build things for people");

    expect(seniority.band).toBe("mid");
    expect(seniority.terms).toEqual([]);
  });

  it("validates a band coming from outside", () => {
    expect(isSeniorityBand("fresher")).toBe(true);
    expect(isSeniorityBand("principal")).toBe(false);
    expect(isSeniorityBand(3)).toBe(false);
  });

  it("does not read seniority from unrelated words", () => {
    expect(detectSeniorityInText("Our internal tooling is great").band).toBe("mid");
  });

  it("reads Lead in a title as a staff level", () => {
    expect(detectSeniority("Tech Lead", "Build APIs.").band).toBe("staff");
    expect(detectSeniority("Team Lead").band).toBe("staff");
  });

  it("does not read the verb lead in a body as a level", () => {
    // "you will lead design reviews" describes the work, not the level, so it
    // must not classify a mid-level role as staff.
    const seniority = detectSeniority(
      "Backend Engineer",
      "You will lead design reviews and pair with teammates. 3 years of experience.",
    );

    expect(seniority.band).toBe("mid");
    expect(seniority.terms).toEqual([]);
  });

  it("prefers an explicit years requirement over an incidental body word", () => {
    // The title says nothing, so the years figure is the stronger statement of
    // the level than "lead a team" in the requirements.
    expect(
      detectSeniority("Engineering Manager", "You will lead a team of 5. 8 years of experience.")
        .band,
    ).toBe("senior");
  });

  it("clamps years of experience to the range the rubric schema allows", () => {
    // The schema accepts 0 to 60, so a posting's 70 must not produce a rubric
    // the app's own validator would reject.
    expect(detectSeniority("Engineer", "Requires 70 years of experience.").yearsMin).toBe(60);
    expect(detectSeniority("Engineer", "Requires 70 years of experience.").band).toBe("staff");
  });
});