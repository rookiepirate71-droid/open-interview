import { describe, expect, it } from "vitest";
import {
  boilerplateLabels,
  extractTitle,
  findSourceSpan,
  parseJobDescription,
  sectionPromptText,
  titleLines,
  validateSourceSpan,
} from "./jdText";

const jd = `Senior Backend Engineer

About the role
We are building the payments platform that every merchant runs on.

Responsibilities
- Design and ship services that process orders reliably
- Own the data model for the ledger

Requirements
- 5+ years building distributed services
- Strong debugging under production incidents

Nice to have
- Experience with Kafka

Tech Stack
Go, Postgres, Kubernetes

Benefits
- Free lunch and a ping-pong table

Equal Opportunity Employer
We consider all applicants without regard to nationality or age.
`;

describe("job description text", () => {
  it("splits a job description into labelled sections with offsets", () => {
    const document = parseJobDescription(jd);

    expect(document.sections.map((section) => section.label)).toEqual([
      "unknown",
      "role",
      "responsibilities",
      "requirements",
      "nice-to-have",
      "stack",
      "benefits",
      "legal",
    ]);
    expect(document.sections[0].heading).toBe("");
    expect(document.sections[2].text.trim().startsWith("- Design")).toBe(true);
  });

  it("keeps offsets that map back into the source text", () => {
    const document = parseJobDescription(jd);
    const section = document.sections.find(
      (entry) => entry.label === "requirements",
    );

    expect(section).toBeDefined();
    expect(
      document.text.slice(section?.startOffset, section?.endOffset),
    ).toBe(section?.text);
    expect(document.text).toContain("- 5+ years building distributed services");
  });

  it("marks boilerplate sections so they can be stripped", () => {
    const document = parseJobDescription(jd);

    expect(
      document.sections
        .filter((section) => boilerplateLabels.includes(section.label))
        .map((section) => section.label),
    ).toEqual(["benefits", "legal"]);
  });

  it("reads headings with markdown, colons and mixed case", () => {
    const document = parseJobDescription(
      "# RESPONSIBILITIES:\nBuild things.\n\n## What we are looking for\nShip things.",
    );

    expect(document.sections.map((section) => section.label)).toEqual([
      "responsibilities",
      "requirements",
    ]);
    expect(document.sections[0].heading).toBe("RESPONSIBILITIES");
  });

  it("labels an unheaded document as a single unknown section", () => {
    const document = parseJobDescription("We need someone who can ship.");

    expect(document.sections).toHaveLength(1);
    expect(document.sections[0].label).toBe("unknown");
  });

  it("normalizes line endings before splitting", () => {
    const document = parseJobDescription("Requirements\r\n- Ship things.\r\n");

    expect(document.text).not.toContain("\r");
    expect(document.sections[0].text.trim()).toBe("- Ship things.");
  });

  it("takes the title from the first line", () => {
    expect(extractTitle(parseJobDescription(jd))).toBe(
      "Senior Backend Engineer",
    );
  });

  it("verifies a source span against the document", () => {
    const document = parseJobDescription(jd);

    expect(
      findSourceSpan(document, "- Own the data model for the ledger"),
    ).toMatchObject({ found: true });
    expect(findSourceSpan(document, "Owns the entire platform")).toEqual({
      found: false,
    });
    expect(findSourceSpan(document, "   ")).toEqual({ found: false });
  });

  it("does not accept a heading as a source span", () => {
    const document = parseJobDescription("Requirements\n");

    expect(findSourceSpan(document, "Requirements")).toEqual({ found: false });
  });

  it("keeps the posting title out of the extraction prompt", () => {
    const document = parseJobDescription(
      "# Senior Backend Engineer\n\nWe build payments.\n\nResponsibilities\n- Design reliable APIs.",
    );
    const preamble = document.sections[0];

    expect(preamble.text).toContain("Senior Backend Engineer");
    expect(sectionPromptText(document, preamble)).toBe("We build payments.");
  });

  it("returns no prompt text for a title-only posting", () => {
    const document = parseJobDescription("Backend Engineer (mid level)");

    expect(sectionPromptText(document, document.sections[0])).toBe("");
  });

  it("accepts a whole body sentence and rejects the title or a fragment", () => {
    const document = parseJobDescription(`Senior Backend Engineer

Responsibilities
- Design and ship reliable payment APIs.
- Debug production incidents quickly.

Requirements
- Strong experience with PostgreSQL and indexing.
`);
    const responsibilities = document.sections.find(
      (section) => section.label === "responsibilities",
    );
    const preamble = document.sections[0];

    expect(responsibilities).toBeDefined();
    if (!responsibilities || !preamble) {
      throw new Error("expected the fixture sections");
    }

    expect(
      validateSourceSpan(
        document,
        responsibilities,
        "- Design and ship reliable payment APIs.",
      ),
    ).toEqual({
      ok: true,
      text: "- Design and ship reliable payment APIs.",
    });
    expect(
      validateSourceSpan(
        document,
        responsibilities,
        "Design and ship reliable payment APIs",
      ).ok,
    ).toBe(true);
    expect(
      validateSourceSpan(document, preamble, "Senior Backend Engineer"),
    ).toEqual({ ok: false, reason: "title-or-heading" });
    expect(
      validateSourceSpan(
        document,
        responsibilities,
        "- Strong experience with PostgreSQL and indexing.",
      ),
    ).toEqual({ ok: false, reason: "not-in-section" });
    expect(
      validateSourceSpan(document, responsibilities, "ship reliable payment APIs"),
    ).toEqual({ ok: false, reason: "not-a-statement" });
  });

  it("rejects a short line even when it is a whole line", () => {
    const document = parseJobDescription("Requirements\n- Ship it\n- Write code daily.");
    const requirements = document.sections[0];

    expect(requirements).toBeDefined();
    if (!requirements) {
      throw new Error("expected a requirements section");
    }
    expect(validateSourceSpan(document, requirements, "Ship it")).toEqual({
      ok: false,
      reason: "too-short",
    });
  });

  it("rejects a title longer than the display limit", () => {
    const longTitle =
      "Senior Principal Staff Software Engineer, Payments Platform, Infrastructure and Reliability, Remote, India, Full Time, Permanent Position";
    const document = parseJobDescription(`${longTitle}\n\nWe build things.\n`);
    const preamble = document.sections[0];

    if (!preamble) {
      throw new Error("expected a preamble");
    }
    expect(longTitle.length).toBeGreaterThan(120);
    // `extractTitle` truncates for display; validation must see every character.
    expect(extractTitle(document).length).toBeLessThan(longTitle.length);
    expect(validateSourceSpan(document, preamble, longTitle)).toEqual({
      ok: false,
      reason: "title-or-heading",
    });
  });

  it("keeps a company-first role line out of the prompt and out of evidence", () => {
    const document = parseJobDescription(`Acme Corp
Senior Backend Engineer, Payments Platform
We build things.
`);
    const preamble = document.sections[0];

    if (!preamble) {
      throw new Error("expected a preamble");
    }
    expect(titleLines(document)).toEqual([
      "Acme Corp",
      "Senior Backend Engineer, Payments Platform",
    ]);
    expect(sectionPromptText(document, preamble)).toBe("We build things.");
    expect(
      validateSourceSpan(
        document,
        preamble,
        "Senior Backend Engineer, Payments Platform",
      ),
    ).toEqual({ ok: false, reason: "title-or-heading" });
  });

  it("keeps a long company-first role line out of the prompt and out of evidence", () => {
    const role =
      "Senior Principal Staff Software Engineer, Payments Platform, Infrastructure and Reliability, Remote";
    const document = parseJobDescription(`Acme Corp
${role}
We build things.
`);
    const preamble = document.sections[0];

    if (!preamble) {
      throw new Error("expected a preamble");
    }
    expect(role.length).toBeGreaterThan(80);
    expect(titleLines(document)).toEqual(["Acme Corp", role]);
    expect(sectionPromptText(document, preamble)).toBe("We build things.");
    expect(validateSourceSpan(document, preamble, role)).toEqual({
      ok: false,
      reason: "title-or-heading",
    });
  });

  it("stops the title run at a bullet, not at a length limit", () => {
    const document = parseJobDescription(`Backend Engineer
- Strong TypeScript and Node.js
- PostgreSQL in production
`);
    const preamble = document.sections[0];

    if (!preamble) {
      throw new Error("expected a preamble");
    }
    expect(titleLines(document)).toEqual(["Backend Engineer"]);
    expect(sectionPromptText(document, preamble)).toBe(
      "- Strong TypeScript and Node.js\n- PostgreSQL in production",
    );
  });
});