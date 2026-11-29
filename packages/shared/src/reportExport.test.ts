import { describe, expect, it } from "vitest";
import { escapeMarkdown, reportToJson, reportToMarkdown } from "./reportExport";
import type { InterviewReport } from "./report";

const report: InterviewReport = {
  role: "Backend engineer",
  level: "senior",
  rubricVersionId: "abcd1234-5678",
  overall: 4,
  summary: "Strong systems answers, thin on testing.",
  competencies: [
    {
      competencyId: "system-design",
      competencyName: "System design",
      weight: 60,
      covered: true,
      answerCount: 2,
      verdict: {
        level: "4",
        evidence: ["I sharded the write path by tenant"],
        rationale: "Clear depth on partitioning tradeoffs.",
      },
    },
    {
      competencyId: "testing",
      competencyName: "Testing",
      weight: 40,
      covered: false,
      answerCount: 0,
    },
  ],
  uncoveredMustCover: ["testing"],
  unscored: [{ competencyId: "testing", reason: "not reached" }],
};

describe("reportToMarkdown", () => {
  it("leads with the role and overall score", () => {
    const markdown = reportToMarkdown(report);

    expect(markdown).toContain("# Interview report — Backend engineer");
    expect(markdown).toContain("**Overall: 4/5**");
  });

  it("carries the decision-support notice", () => {
    expect(reportToMarkdown(report)).toContain("decision support");
  });

  it("renders a scored competency with its evidence quote", () => {
    const markdown = reportToMarkdown(report);

    expect(markdown).toContain("### System design — 4/5 (60% weight)");
    expect(markdown).toContain('"I sharded the write path by tenant"');
  });

  it("marks an uncovered competency as not scored", () => {
    const markdown = reportToMarkdown(report);

    expect(markdown).toContain("### Testing — not scored (40% weight)");
    expect(markdown).toContain("never reached this competency");
  });

  it("lists required-but-uncovered competencies", () => {
    expect(reportToMarkdown(report)).toContain(
      "Required but never covered: testing",
    );
  });

  it("appends the transcript when one is provided", () => {
    const markdown = reportToMarkdown(report, [
      { role: "interviewer", text: "How do you shard?" },
      { role: "candidate", text: "By tenant." },
    ]);

    expect(markdown).toContain("## Transcript");
    expect(markdown).toContain("**Interviewer:** How do you shard?");
    expect(markdown).toContain("**Candidate:** By tenant.");
  });

  it("omits the transcript section when there is none", () => {
    expect(reportToMarkdown(report)).not.toContain("## Transcript");
  });

  it("escapes untrusted transcript text so it cannot become a link or HTML", () => {
    const markdown = reportToMarkdown(report, [
      {
        role: "candidate",
        text: '<script>alert(1)</script> [click](javascript:alert(1))',
      },
    ]);

    expect(markdown).toContain("\\<script\\>");
    expect(markdown).toContain("\\[click\\]");
    expect(markdown).not.toContain("<script>");
    expect(markdown).not.toContain("[click](javascript:");
  });

  it("escapes Markdown control characters and line breaks", () => {
    expect(escapeMarkdown("a_b *c* [d] <e>\nnext")).toBe(
      "a\\_b \\*c\\* \\[d\\] \\<e\\> next",
    );
  });
  it("says a competency with answers in it could not be scored, not that it was never reached", () => {
    // `covered` is false here because the model produced no score, but the
    // candidate did answer. Reporting "never reached" would contradict the
    // transcript printed in the same file.
    const markdown = reportToMarkdown({
      ...report,
      competencies: [
        {
          competencyId: "debugging",
          competencyName: "Debugging",
          weight: 40,
          covered: false,
          answerCount: 1,
        },
      ],
      uncoveredMustCover: [],
    });

    expect(markdown).toContain(
      "The local model could not score this competency",
    );
    expect(markdown).not.toContain("never reached this competency");
  });

  it("still says never reached when nothing was asked", () => {
    const markdown = reportToMarkdown({
      ...report,
      competencies: [
        {
          competencyId: "testing",
          competencyName: "Testing",
          weight: 40,
          covered: false,
          answerCount: 0,
        },
      ],
    });

    expect(markdown).toContain("The interview never reached this competency");
  });
});

describe("reportToJson", () => {
  it("round-trips the report", () => {
    expect(JSON.parse(reportToJson(report))).toEqual(report);
  });

  it("is indented for human reading", () => {
    expect(reportToJson(report)).toContain('\n  "role"');
  });
});

describe("escapeMarkdown", () => {
  it("neutralizes HTML, links, emphasis, code, and table syntax", () => {
    const escaped = escapeMarkdown(
      "<script>alert(1)</script> [x](https://evil.example) *bold* _em_ `code` | a | b",
    );

    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("\\<script\\>");
    expect(escaped).toContain("\\[x\\](https://evil.example)");
    expect(escaped).toContain("\\*bold\\*");
    expect(escaped).toContain("\\_em\\_");
    expect(escaped).toContain("\\`code\\`");
    expect(escaped).toContain("\\| a \\| b");
  });

  it("flattens line breaks so injected text cannot start a new block", () => {
    expect(escapeMarkdown("safe\n# Heading")).toBe("safe # Heading");
    expect(escapeMarkdown("safe\r\n> quote")).toBe("safe \\> quote");
  });

  it("escapes a backslash before the characters it protects", () => {
    expect(escapeMarkdown("\\*")).toBe("\\\\\\*");
  });
});
