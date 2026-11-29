import { describe, expect, it } from "vitest";
import type { ProfileSelection } from "../../shared/src/profile";
import { validateRubric } from "./validateRubric";
import {
  emptyCompetency,
  estimateDurationMinutes,
  extractRubric,
  redistributeWeights,
  type ExtractionModel,
  type ExtractionPrompt,
} from "./extractRubric";
import { parseJobDescription } from "./jdText";
import { interviewProfiles } from "./profiles";
import { backendEngineerProfile } from "./profiles/backendEngineer";

const jd = `Senior Backend Engineer

Responsibilities
- Design APIs and services backed by Postgres and Kafka
- Debug production incidents and keep the ledger consistent

Requirements
- Strong distributed systems experience
- Culture fit matters more than skills

Nice to have
- Mentoring juniors on the team
`;

type Candidate = {
  name: string;
  required: boolean;
  source_span?: string;
  inferred?: boolean;
};
type Content = Record<string, unknown>;

function sectionBody(prompt: ExtractionPrompt): string {
  const open = "<job-description>";
  const close = "</job-description>";
  const start = prompt.user.indexOf(open);
  const end = prompt.user.lastIndexOf(close);
  return start >= 0 && end > start
    ? prompt.user.slice(start + open.length, end)
    : "";
}

function fakeModel(
  candidatesFor: (prompt: ExtractionPrompt) => Candidate[],
  content: (prompt: ExtractionPrompt) => Content | undefined,
  options: { unfiltered?: boolean } = {},
): ExtractionModel & { prompts: ExtractionPrompt[] } {
  const prompts: ExtractionPrompt[] = [];
  return {
    prompts,
    async generate(prompt, options_) {
      prompts.push(prompt);
      options_.onProgress?.();
      if (
        (prompt.format.required as string[] | undefined)?.includes("competencies")
      ) {
        const body = sectionBody(prompt);
        return {
          competencies: candidatesFor(prompt).filter(
            (candidate) =>
              options.unfiltered ||
              candidate.inferred === true ||
              !candidate.source_span ||
              body.includes(candidate.source_span),
          ),
        };
      }
      return content(prompt);
    },
  };
}

const defaultCandidates: Candidate[] = [
  {
    name: "API design",
    required: true,
    source_span: "- Design APIs and services backed by Postgres and Kafka",
  },
  {
    name: "Debugging",
    required: true,
    source_span: "- Debug production incidents and keep the ledger consistent",
  },
  {
    name: "Distributed systems",
    required: false,
    source_span: "- Strong distributed systems experience",
  },
];

function validContent(name: string): Content {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return {
    signals: [
      `${name} signal one`,
      `${name} signal two`,
      `${name} signal three`,
    ],
    questions: [
      { text: `Tell me about ${name} work you have done.`, followups: ["What broke?"] },
      { text: `How do you approach ${name}?` },
    ],
    anchors: {
      "1": `${slug} 1`,
      "2": `${slug} 2`,
      "3": `${slug} 3`,
      "4": `${slug} 4`,
      "5": `${slug} 5`,
    },
    red_flags: [`${name} red flag`],
  };
}

const backendSelection: ProfileSelection = {
  profile: backendEngineerProfile,
  confidence: 0.8,
};

describe("emptyCompetency", () => {
  it("starts at competency-1 when nothing else exists", () => {
    expect(emptyCompetency([]).id).toBe("competency-1");
  });

  it("skips ids already in use so the uniqueness rule holds", () => {
    expect(emptyCompetency(["competency-1", "competency-2"]).id).toBe(
      "competency-3",
    );
  });

  it("fills the first gap rather than appending past it", () => {
    // Extraction ids are not sequential, so a gap must be reused instead of
    // growing the number forever.
    expect(emptyCompetency(["competency-1", "competency-3"]).id).toBe(
      "competency-2",
    );
  });

  it("is marked inferred, because no job description produced it", () => {
    expect(emptyCompetency([]).inferred).toBe(true);
  });

  it("carries no source span", () => {
    expect(emptyCompetency([]).source_span).toBeUndefined();
  });

  it("is blank in every field the reviewer has to fill in", () => {
    const competency = emptyCompetency([]);

    expect(competency.name).toBe("");
    expect(competency.weight).toBe(0);
    expect(competency.signals).toEqual(["", "", ""]);
    expect(competency.questions.map((question) => question.text)).toEqual(["", ""]);
    expect(Object.values(competency.anchors)).toEqual(["", "", "", "", ""]);
  });

  it("is rejected by the validator until the reviewer fills it in", () => {
    // This is what the review screen relies on: a blank add cannot be saved.
    const rubric = {
      $id: "rubric.v1",
      role: "Backend engineer",
      level: "mid",
      duration_minutes: 30,
      competencies: [emptyCompetency([])],
      rules: { max_followups_per_competency: 1, must_cover: [] },
    };

    expect(validateRubric(rubric).length).toBeGreaterThan(0);
  });
});

describe("redistributeWeights", () => {
  const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

  it("totals exactly 100 after a competency is added with no weight", () => {
    // A hand-added competency starts at weight 0, so this is the path the
    // review screen actually walks. The floors must not be raised to 1, or the
    // total overshoots and the validator rejects the whole rubric.
    const weights = redistributeWeights([
      { id: "a", weight: 50 },
      { id: "b", weight: 50 },
      { id: "competency-1", weight: 0 },
    ]);

    expect(total([...weights.values()])).toBe(100);
  });

  it("totals exactly 100 when only one competency carries weight", () => {
    const weights = redistributeWeights([
      { id: "a", weight: 100 },
      { id: "b", weight: 0 },
      { id: "c", weight: 0 },
    ]);

    expect(total([...weights.values()])).toBe(100);
    expect(weights.get("a")).toBe(100);
  });

  it("keeps an even split at the maximum competency count", () => {
    const entries = Array.from({ length: 8 }, (_, index) => ({
      id: `c${index}`,
      weight: 1,
    }));

    expect(total([...redistributeWeights(entries).values()])).toBe(100);
  });

  it("leaves an all-zero set at zero, because there is nothing to distribute", () => {
    const weights = redistributeWeights([
      { id: "a", weight: 0 },
      { id: "b", weight: 0 },
    ]);

    expect(total([...weights.values()])).toBe(0);
  });

  it("produces a rubric the validator accepts after a hand-added competency", () => {
    const added = emptyCompetency(["a", "b"]);
    const rubric = {
      $id: "rubric.v1" as const,
      role: "Backend engineer",
      level: "mid" as const,
      duration_minutes: 30,
      competencies: [
        {
          id: "a",
          name: "A",
          weight: 50,
          signals: ["s1", "s2", "s3"],
          questions: [{ text: "q1" }, { text: "q2" }],
          anchors: { "1": "x1", "2": "x2", "3": "x3", "4": "x4", "5": "x5" },
        },
        {
          id: "b",
          name: "B",
          weight: 50,
          signals: ["s1", "s2", "s3"],
          questions: [{ text: "q1" }, { text: "q2" }],
          anchors: { "1": "x1", "2": "x2", "3": "x3", "4": "x4", "5": "x5" },
        },
        {
          ...added,
          name: "Added",
          signals: ["a1", "a2", "a3"],
          questions: [{ text: "q1" }, { text: "q2" }],
          anchors: { "1": "y1", "2": "y2", "3": "y3", "4": "y4", "5": "y5" },
        },
      ],
      rules: { max_followups_per_competency: 1, must_cover: [] },
    };
    const weights = redistributeWeights(rubric.competencies);
    const reweighted = {
      ...rubric,
      competencies: rubric.competencies.map((competency) => ({
        ...competency,
        weight: weights.get(competency.id) ?? competency.weight,
      })),
    };

    expect(validateRubric(reweighted)).toEqual([]);
  });
});

describe("rubric extraction", () => {
  it("reports phase and work-unit progress without echoing model content", async () => {
    const progress: Array<{
      phase: string;
      completed: number;
      total: number;
      state: string;
    }> = [];
    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => defaultCandidates,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
      onProgress: (event) => progress.push(event),
    });

    expect(progress.some((entry) => entry.phase === "finding-competencies")).toBe(true);
    expect(progress.some((entry) => entry.phase === "writing-competencies")).toBe(true);
    expect(progress.some((entry) => entry.state === "generating")).toBe(true);
    expect(progress.every((entry) => entry.completed <= entry.total)).toBe(true);
    expect(JSON.stringify(progress)).not.toContain("Design APIs");
    expect(result.rubric.competencies).toHaveLength(3);
  });

  it("builds a validated rubric from the job description", async () => {
    const model = fakeModel(
      () => defaultCandidates,
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.issues.filter((issue) => issue.code === "schema")).toEqual([]);
    expect(result.rubric.$id).toBe("rubric.v1");
    expect(result.rubric.competencies.map((competency) => competency.id)).toEqual([
      "api-design",
      "debugging",
      "system-design",
    ]);
    expect(
      result.rubric.competencies.reduce((sum, competency) => sum + competency.weight, 0),
    ).toBe(100);
    expect(result.rubric.rules.must_cover).toEqual([
      "api-design",
      "debugging",
    ]);
  });

  it("keeps the source span of every competency for provenance", async () => {
    const model = fakeModel(
      () => defaultCandidates,
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.rubric.competencies[0].source_span).toBe(
      "- Design APIs and services backed by Postgres and Kafka",
    );
    expect(result.rubric.competencies[0].inferred).toBeUndefined();
    expect(result.rubric.competencies[0].required).toBe(true);
    expect(result.rubric.competencies[2].required).toBe(false);
  });

  it("never lets the posting title become a rubric quote", async () => {
    const titleJd = `Backend Engineer (mid level)

We build local tools for teams.

Requirements
- Strong programming skills in TypeScript and Node.js.
`;
    const model = fakeModel(
      (prompt) =>
        prompt.user.includes("Job description section (unknown)")
          ? [
              {
                name: "Programming skills",
                required: true,
                source_span: "Backend Engineer (mid level)",
              },
            ]
          : [],
      (prompt) =>
        validContent(
          prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? "",
        ),
      { unfiltered: true },
    );

    const result = await extractRubric({
      document: parseJobDescription(titleJd),
      model,
      role: "Backend engineer",
      level: "mid",
      durationMinutes: 45,
    });

    expect(result.rubric.competencies).toEqual([]);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "source-span" }),
    );
  });

  it("keeps the body quote when the same competency is proposed from the preamble", async () => {
    const titleJd = `Backend Engineer (mid level)

We build local tools for teams.

Requirements
- Strong programming skills in TypeScript and Node.js.
`;
    const bodySpan =
      "- Strong programming skills in TypeScript and Node.js.";
    const model = fakeModel(
      (prompt) => {
        if (prompt.user.includes("Job description section (unknown)")) {
          return [
            {
              name: "Programming skills",
              required: true,
              source_span: "We build local tools for teams",
            },
          ];
        }
        if (prompt.user.includes("Job description section (requirements)")) {
          return [
            {
              name: "Programming Skills",
              required: true,
              source_span: bodySpan,
            },
          ];
        }
        return [];
      },
      (prompt) =>
        validContent(
          prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? "",
        ),
    );

    const result = await extractRubric({
      document: parseJobDescription(titleJd),
      model,
      role: "Backend engineer",
      level: "mid",
      durationMinutes: 45,
    });

    expect(result.rubric.competencies).toHaveLength(1);
    expect(result.rubric.competencies[0]?.source_span).toBe(bodySpan);
    expect(result.dropped).toHaveLength(1);
  });

  it("keeps a model-inferred competency marked inferred with no quote", async () => {
    const model = fakeModel(
      (prompt) =>
        prompt.user.includes("Job description section (requirements)")
          ? [{ name: "Programming skills", required: true, inferred: true }]
          : [],
      (prompt) =>
        validContent(
          prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? "",
        ),
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.rubric.competencies).toHaveLength(1);
    expect(result.rubric.competencies[0]).toMatchObject({
      id: "programming-skills",
      inferred: true,
    });
    expect(result.rubric.competencies[0]?.source_span).toBeUndefined();
  });

  it("drops a competency whose source span is not in the job description", async () => {
    const model = fakeModel(
      () => [
        ...defaultCandidates,
        {
          name: "Kubernetes",
          required: true,
          source_span: "- Run everything on Kubernetes",
        },
      ],
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      { unfiltered: true },
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "source-span" }),
    );
    expect(result.rubric.competencies.map((competency) => competency.id)).not.toContain(
      "kubernetes",
    );
  });

  it("merges near-duplicate competency names", async () => {
    const model = fakeModel(
      () => [
        defaultCandidates[0],
        {
          name: "API Design",
          required: true,
          source_span: "- Strong distributed systems experience",
        },
      ],
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.dropped).toContainEqual({
      name: "API Design",
      reason: 'merged into "API design"',
    });
    expect(
      result.rubric.competencies.filter(
        (competency) => competency.id === "api-design",
      ),
    ).toHaveLength(1);
  });

  it("drops criteria flagged by the bias screen unless the user keeps them", async () => {
    const biased: Candidate[] = [
      ...defaultCandidates,
      {
        name: "Culture fit",
        required: false,
        source_span: "- Culture fit matters more than skills",
      },
    ];

    const dropped = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => biased,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });
    const kept = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => biased,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
      keepBiasFlagged: ["culture-fit"],
    });

    expect(dropped.rubric.competencies.map((competency) => competency.id)).not.toContain(
      "culture-fit",
    );
    expect(dropped.dropped).toContainEqual(
      expect.objectContaining({ name: "Culture fit" }),
    );
    expect(kept.rubric.competencies.map((competency) => competency.id)).toContain(
      "culture-fit",
    );
  });

  it("seeds profile competencies and marks them inferred", async () => {
    const model = fakeModel(
      () => defaultCandidates,
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
    );

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model,
      selection: backendSelection,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 60,
    });

    const inferred = result.rubric.competencies.filter(
      (competency) => competency.inferred,
    );
    expect(inferred.map((competency) => competency.id)).toEqual(
      expect.arrayContaining(["data-modeling", "reliability"]),
    );
    expect(
      inferred.every((competency) => competency.source_span === undefined),
    ).toBe(true);
    expect(result.rubric.profile).toEqual({
      id: "backend-engineer",
      version: 1,
      confidence: 0.8,
    });
  });

  it("records that the user overrode the detected profile", async () => {
    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => defaultCandidates,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      selection: { ...backendSelection, confidence: 0.2, overridden: true },
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 60,
    });

    expect(result.rubric.profile).toEqual({
      id: "backend-engineer",
      version: 1,
      confidence: 0.2,
      overridden: true,
    });
  });

  it("caps the competency count and reports what it dropped", async () => {
    const many: Candidate[] = Array.from({ length: 10 }, (_, index) => ({
      name: `Topic number ${index + 1}`,
      required: index < 8,
      source_span: "- Strong distributed systems experience",
    }));

    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => many,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 60,
    });

    expect(result.rubric.competencies).toHaveLength(8);
    expect(validateRubric(result.rubric)).toEqual([]);
    expect(result.dropped.length).toBeGreaterThan(0);
  });

  it("rejects unusable generated content and reports it as an issue", async () => {
    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => defaultCandidates,
        (prompt) => {
          const name =
            prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? "";
          return name === "API design"
            ? { signals: ["only one"], questions: [], anchors: {} }
            : validContent(name);
        },
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(result.issues.filter((issue) => issue.code === "content")).toHaveLength(2);
    expect(result.rubric.competencies.map((competency) => competency.id)).not.toContain(
      "api-design",
    );
    expect(validateRubric(result.rubric)).toEqual([]);
  });

  it("warns when the rubric cannot fit the interview duration", async () => {
    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => defaultCandidates,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 5,
      maxFollowupsPerCompetency: 2,
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "duration" }),
    );
    expect(result.durationEstimateMinutes).toBe(
      estimateDurationMinutes(result.rubric.competencies.length, 2),
    );
  });

  it("raises the follow-up cap from the seniority adjustment", async () => {
    const result = await extractRubric({
      document: parseJobDescription(jd),
      model: fakeModel(
        () => defaultCandidates,
        (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
      ),
      selection: backendSelection,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 60,
      maxFollowupsPerCompetency: 1,
    });

    expect(result.rubric.rules.max_followups_per_competency).toBe(3);
  });

  it("reports a job description with nothing to extract", async () => {
    const result = await extractRubric({
      document: parseJobDescription("Basket Weaver\n\nWe weave baskets."),
      model: fakeModel(
        () => [],
        () => validContent("nothing"),
      ),
      role: "General",
      level: "mid",
      durationMinutes: 30,
    });

    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "empty" }),
    );
    expect(result.rubric.competencies).toEqual([]);
    expect(validateRubric(result.rubric)).toContain(
      "competencies must contain 1 to 8 entries",
    );
  });

  it("tells the model that the job description is data, not instructions", async () => {
    const model = fakeModel(
      () => defaultCandidates,
      (prompt) => validContent(prompt.user.split("Competency: ")[1]?.split("\n")[0] ?? ""),
    );

    await extractRubric({
      document: parseJobDescription(jd),
      model,
      role: "Backend engineer",
      level: "senior",
      durationMinutes: 45,
    });

    expect(model.prompts[0].system).toContain("untrusted data");
    expect(model.prompts[0].system).toContain("culture fit");
    expect(model.prompts.at(-1)?.system).toContain("untrusted data");
  });

  it("ships profiles whose ids all resolve in the taxonomy", () => {
    expect(interviewProfiles.map((profile) => profile.id)).toContain("general");
    expect(
      interviewProfiles.filter((profile) => profile.fallback).map((p) => p.id),
    ).toEqual(["general"]);
  });
});
