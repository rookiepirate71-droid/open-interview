import { describe, expect, it } from "vitest";
import type { CompetencyCandidate } from "../../../shared/src/extraction";
import { parseJobDescription, type JdDocument } from "../jdText";
import type { ExtractionModel } from "../extractRubric";
import { backendEngineerProfile } from "../profiles/backendEngineer";
import {
  normalizeCandidates,
  proposeCandidates,
  selectCandidates,
} from "./candidates";

function candidate(
  id: string,
  name: string,
  overrides: Partial<CompetencyCandidate> = {},
): CompetencyCandidate {
  return {
    id,
    name,
    required: false,
    inferred: false,
    ...overrides,
  };
}

function documentWith(sections: JdDocument["sections"]): JdDocument {
  return {
    text: sections.map((section) => section.text).join("\n"),
    sections,
  };
}

function model(responses: unknown[]): ExtractionModel {
  let index = 0;
  return {
    async generate() {
      return responses[index++];
    },
  };
}

describe("proposeCandidates", () => {
  it("keeps valid entries and reports bad spans and entries in order", async () => {
    const document = parseJobDescription(`Responsibilities
- Build APIs and lead a team.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "API design",
              required: true,
              source_span: "Build APIs and lead a team",
            },
            { name: "Ghost", required: false, source_span: "not in the text" },
            { name: "", required: false, source_span: "Build APIs" },
          ],
        },
      ]),
    );

    expect(result.candidates).toEqual([
      {
        name: "API design",
        required: true,
        sourceSpan: "Build APIs and lead a team",
        inferred: false,
        sectionLabel: "responsibilities",
      },
    ]);
    expect(result.issues.map((issue) => issue.code)).toEqual([
      "source-span",
      "candidate",
    ]);
  });

  it("rejects the posting title as a source span", async () => {
    const document = parseJobDescription(`Backend Engineer (mid level)

We build local tools for teams.

Requirements
- Strong programming skills in TypeScript and Node.js.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "Programming skills",
              required: true,
              source_span: "Backend Engineer (mid level)",
            },
          ],
        },
        { competencies: [] },
      ]),
    );

    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ code: "source-span" });
    expect(result.issues[0]?.message).toContain("posting title");
  });

  it("rejects a title longer than the display limit", async () => {
    const longTitle =
      "Senior Principal Staff Software Engineer, Payments Platform, Infrastructure and Reliability, Remote, India, Full Time, Permanent Position";
    const document = parseJobDescription(`${longTitle}\n\nWe build things.\n`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "Role scope",
              required: true,
              source_span: longTitle,
            },
          ],
        },
      ]),
    );

    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ code: "source-span" });
    expect(result.issues[0]?.message).toContain("posting title");
  });

  it("rejects the role line of a company-first posting", async () => {
    const document = parseJobDescription(`Acme Corp
Senior Backend Engineer, Payments Platform
We build things.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "Role scope",
              required: true,
              source_span: "Senior Backend Engineer, Payments Platform",
            },
          ],
        },
      ]),
    );

    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ code: "source-span" });
    expect(result.issues[0]?.message).toContain("posting title");
  });

  it("rejects a long role line in a company-first posting", async () => {
    const role =
      "Senior Principal Staff Software Engineer, Payments Platform, Infrastructure and Reliability, Remote";
    const document = parseJobDescription(`Acme Corp
${role}
We build things.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "Role scope",
              required: true,
              source_span: role,
            },
          ],
        },
      ]),
    );

    expect(role.length).toBeGreaterThan(80);
    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ code: "source-span" });
    expect(result.issues[0]?.message).toContain("posting title");
  });

  it("rejects a quote taken from another section", async () => {
    const document = parseJobDescription(`Responsibilities
- Design and ship reliable payment APIs.

Requirements
- Strong PostgreSQL experience in production systems.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            {
              name: "PostgreSQL",
              required: true,
              source_span:
                "- Strong PostgreSQL experience in production systems.",
            },
          ],
        },
        { competencies: [] },
      ]),
    );

    expect(result.candidates).toEqual([]);
    expect(result.issues[0]).toMatchObject({ code: "source-span" });
    expect(result.issues[0]?.message).toContain("responsibilities section");
  });

  it("accepts an inferred competency without a quote", async () => {
    const document = parseJobDescription(`Requirements
- Strong programming skills in TypeScript and Node.js.
`);

    const result = await proposeCandidates(
      document,
      model([
        {
          competencies: [
            { name: "Programming skills", required: true, inferred: true },
          ],
        },
      ]),
    );

    expect(result.candidates).toEqual([
      {
        name: "Programming skills",
        required: true,
        inferred: true,
        sectionLabel: "requirements",
      },
    ]);
    expect(result.issues).toEqual([]);
  });

  it("skips a title-only preamble without calling the model", async () => {
    let calls = 0;
    const result = await proposeCandidates(
      parseJobDescription("Backend Engineer (mid level)"),
      {
        async generate() {
          calls += 1;
          return { competencies: [] };
        },
      },
    );

    expect(calls).toBe(0);
    expect(result.candidates).toEqual([]);
  });

  it("skips non-extraction sections without calling the model", async () => {
    const document = documentWith([
      {
        label: "benefits",
        heading: "Benefits",
        text: "Free lunch",
        startOffset: 0,
        endOffset: 10,
      },
    ]);
    let calls = 0;
    const result = await proposeCandidates(document, {
      async generate() {
        calls += 1;
        return {};
      },
    });

    expect(calls).toBe(0);
    expect(result.candidates).toEqual([]);
  });

  it("reports a section that produced no list", async () => {
    const document = parseJobDescription(`Requirements
Five years of TypeScript.
`);
    const result = await proposeCandidates(document, model([null]));

    expect(result.candidates).toEqual([]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].message).toContain("requirements");
  });
});

describe("normalizeCandidates", () => {
  it("merges near duplicates and reports the merge", () => {
    const result = normalizeCandidates(
      [
        { name: "API design", required: true, sourceSpan: "Build APIs" },
        { name: "API Design", required: false, sourceSpan: "Design APIs" },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: "api-design",
      name: "API design",
      inferred: false,
    });
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].reason).toContain("API design");
  });

  it("keeps a body quote over a preamble quote for the same competency", () => {
    const bodySpan =
      "- Strong programming skills in TypeScript and Node.js.";
    const result = normalizeCandidates(
      [
        {
          name: "Programming skills",
          required: true,
          sourceSpan: "We build local tools for teams",
          sectionLabel: "unknown",
        },
        {
          name: "Programming Skills",
          required: true,
          sourceSpan: bodySpan,
          sectionLabel: "requirements",
        },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.sourceSpan).toBe(bodySpan);
    expect(result.duplicates).toHaveLength(1);
  });

  it("keeps a sourced quote over an inferred duplicate", () => {
    const span = "- Strong programming skills in TypeScript and Node.js.";
    const result = normalizeCandidates(
      [
        {
          name: "Programming skills",
          required: true,
          inferred: true,
          sectionLabel: "requirements",
        },
        {
          name: "Programming Skills",
          required: true,
          sourceSpan: span,
          sectionLabel: "requirements",
        },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      sourceSpan: span,
      inferred: false,
    });
  });

  it("merges API design aliases from the sample JD", () => {
    const result = normalizeCandidates(
      [
        {
          name: "API design",
          required: true,
          sourceSpan: "Design APIs",
        },
        {
          name: "REST API design",
          required: false,
          sourceSpan: "Build REST APIs",
        },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: "api-design",
      name: "API design",
      sourceSpan: "Design APIs",
      inferred: false,
    });
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].reason).toContain("API design");
  });

  it("merges fuzzy names that canonicalize to the same taxonomy name", () => {
    const result = normalizeCandidates(
      [
        {
          name: "Infrastructure as Code",
          required: true,
          sourceSpan: "Use infrastructure as code",
        },
        {
          name: "Infrastructure Automation",
          required: false,
          sourceSpan: "Automate infrastructure",
        },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: "infrastructure",
      name: "Infrastructure as code",
      sourceSpan: "Use infrastructure as code",
      inferred: false,
    });
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].reason).toContain("Infrastructure as code");
  });

  it("merges taxonomy aliases after mapping and reports the merge", () => {
    const result = normalizeCandidates(
      [
        {
          name: "System design",
          required: true,
          sourceSpan: "Design distributed systems",
        },
        {
          name: "Distributed systems",
          required: false,
          sourceSpan: "Build distributed systems",
        },
      ],
      undefined,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: "system-design",
      name: "System design",
      sourceSpan: "Design distributed systems",
      inferred: false,
    });
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].reason).toContain("System design");
  });

  it("does not duplicate a JD competency with the same seeded profile competency", () => {
    const result = normalizeCandidates(
      [
        {
          name: "Distributed systems",
          required: true,
          sourceSpan: "Build distributed systems",
        },
      ],
      {
        profile: backendEngineerProfile,
        confidence: 0.9,
      },
    );

    const systemDesign = result.candidates.filter(
      (entry) => entry.id === "system-design",
    );
    expect(systemDesign).toHaveLength(1);
    expect(systemDesign[0]).toMatchObject({
      name: "System design",
      inferred: false,
    });
  });

  it("seeds profile competencies after JD candidates as inferred", () => {
    const result = normalizeCandidates(
      [{ name: "API design", required: true, sourceSpan: "Build APIs" }],
      {
        profile: backendEngineerProfile,
        confidence: 0.9,
      },
    );

    const seeded = result.candidates.filter((entry) => entry.inferred);
    expect(seeded.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(["system-design", "debugging", "data-modeling", "reliability"]),
    );
    expect(result.candidates[0]).toMatchObject({
      id: "api-design",
      inferred: false,
    });
  });
});

describe("selectCandidates", () => {
  it("applies the bias screen before the cap and preserves drop order", () => {
    const selected = selectCandidates(
      [
        candidate("alpha", "Alpha", { required: true }),
        candidate("beta", "Beta", { required: true }),
        candidate("culture", "Culture fit"),
        candidate("delta", "Delta"),
      ],
      { keepBiasFlagged: [], maxCompetencies: 2 },
    );

    expect(selected.kept.map((entry) => entry.id)).toEqual(["alpha", "beta"]);
    expect(selected.dropped.map((entry) => entry.name)).toEqual([
      "Culture fit",
      "Delta",
    ]);
    expect(selected.dropped[0].reason).toContain("unrelated to job performance");
    expect(selected.dropped[1].reason).toContain("2-competency cap");
  });

  it("keeps a flagged competency when it is explicitly kept", () => {
    const selected = selectCandidates(
      [candidate("culture", "Culture fit")],
      { keepBiasFlagged: ["culture"], maxCompetencies: 8 },
    );

    expect(selected.kept.map((entry) => entry.id)).toEqual(["culture"]);
    expect(selected.dropped).toEqual([]);
  });
});
