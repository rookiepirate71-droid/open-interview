import { describe, expect, it } from "vitest";
import { interviewProfiles } from "./profiles";
import { classifyJobDescription, evidenceFor } from "./classifyJd";
import { parseJobDescription } from "./jdText";

const backendJd = `Senior Backend Engineer

Responsibilities
- Design APIs and services backed by Postgres and Kafka
- Debug production incidents and keep the ledger consistent
- Improve reliability of the order pipeline

Requirements
- 5+ years building distributed systems
- Experience with queues and databases
`;

const frontendJd = `Frontend Engineer

Responsibilities
- Build React and TypeScript interfaces
- Own accessibility and design systems
- Improve web performance and browser rendering

Requirements
- Strong CSS and TypeScript skills
- Experience with component libraries
`;

const fdeJd = `Forward Deployed Engineer

Responsibilities
- Work on-site with customers on integrations
- Build rapid prototypes against messy real systems
- Explain trade-offs to non-technical stakeholders

Requirements
- Customer-facing engineering experience
- Prototype delivery under tight deadlines
`;

const unknownJd = `Basket Weaver

Responsibilities
- Weave baskets and repair looms
`;

describe("job description classification", () => {
  it("picks the backend archetype with quoted evidence", () => {
    const result = classifyJobDescription(
      parseJobDescription(backendJd),
      interviewProfiles,
    );

    expect(result.profile.id).toBe("backend-engineer");
    expect(result.title).toBe("Senior Backend Engineer");
    expect(result.level).toBe("senior");
    expect(evidenceFor(result, "backend-engineer")).toContain(
      "backend engineer",
    );
    expect(result.confidence).toBeGreaterThan(0.34);
  });

  it("picks the frontend archetype for a UI-heavy description", () => {
    const result = classifyJobDescription(
      parseJobDescription(frontendJd),
      interviewProfiles,
    );

    expect(result.profile.id).toBe("frontend-engineer");
  });

  it("picks the forward deployed archetype over backend for a customer-facing role", () => {
    const result = classifyJobDescription(
      parseJobDescription(fdeJd),
      interviewProfiles,
    );

    expect(result.profile.id).toBe("fde");
  });

  it("detects the seniority level from the title first", () => {
    expect(
      classifyJobDescription(
        parseJobDescription("Junior Backend Engineer\n\nRequirements\n- APIs"),
        interviewProfiles,
      ).level,
    ).toBe("junior");
    expect(
      classifyJobDescription(
        parseJobDescription("Backend Engineer\n\nRequirements\n- APIs and services"),
        interviewProfiles,
      ).level,
    ).toBe("mid");
  });

  it("falls back to the general profile when nothing scores", () => {
    const result = classifyJobDescription(
      parseJobDescription(unknownJd),
      interviewProfiles,
    );

    expect(result.profile.id).toBe("general");
    expect(result.confidence).toBe(0);
    expect(result.scores).toEqual([]);
    expect(result.needsConfirmation).toBe(true);
  });

  it("always asks for confirmation until an LLM pass confirms the rules", () => {
    const document = parseJobDescription(backendJd);

    expect(
      classifyJobDescription(document, interviewProfiles).needsConfirmation,
    ).toBe(true);
    expect(
      classifyJobDescription(document, interviewProfiles, {
        llmConfirmed: true,
      }).needsConfirmation,
    ).toBe(false);
  });

  it("keeps asking when two archetypes score the same", () => {
    const result = classifyJobDescription(
      parseJobDescription(
        "Platform Engineer\n\nRequirements\n- React, TypeScript, APIs and services",
      ),
      interviewProfiles,
      { llmConfirmed: true },
    );

    expect(result.needsConfirmation).toBe(true);
    expect(result.alternatives.length).toBeGreaterThan(0);
  });

  it("drops a profile whose negative terms cancel its score", () => {
    const result = classifyJobDescription(
      parseJobDescription(
        "Platform Engineer\n\nRequirements\n- pixel-perfect UI and CSS work across services and APIs",
      ),
      interviewProfiles,
      { llmConfirmed: true },
    );

    expect(result.scores.map((entry) => entry.profileId)).toEqual([
      "frontend-engineer",
    ]);
    expect(evidenceFor(result, "frontend-engineer")).toContain("css");
    expect(result.profile.id).toBe("general");
    expect(result.needsConfirmation).toBe(true);
  });

  it("throws when no profile can take the description", () => {
    expect(() =>
      classifyJobDescription(parseJobDescription(backendJd), [
        interviewProfiles[0],
      ]),
    ).not.toThrow();

    expect(() =>
      classifyJobDescription(parseJobDescription(unknownJd), [
        { ...interviewProfiles[4], fallback: false },
      ]),
    ).toThrow("No interview profile is available");
  });
});