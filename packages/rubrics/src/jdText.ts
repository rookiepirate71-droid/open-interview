export type SectionLabel =
  | "responsibilities"
  | "requirements"
  | "nice-to-have"
  | "stack"
  | "role"
  | "company"
  | "benefits"
  | "legal"
  | "unknown";

export type JdSection = {
  label: SectionLabel;
  heading: string;
  text: string;
  startOffset: number;
  endOffset: number;
};

export type JdDocument = {
  text: string;
  sections: JdSection[];
};

export type SectionLabelRule = {
  label: SectionLabel;
  pattern: RegExp;
};

export const sectionLabelRules: SectionLabelRule[] = [
  { label: "responsibilities", pattern: /^(?:key\s+)?responsibilit(?:y|ies)\b/i },
  {
    label: "responsibilities",
    pattern:
      /^(?:what\s+you(?:'ll|’ll| will)?\s+do|the\s+role|your\s+impact|day[-\s]to[-\s]day)\b/i,
  },
  { label: "requirements", pattern: /^(?:requirements?|qualifications?)\b/i },
  {
    label: "requirements",
    pattern:
      /^(?:what\s+we(?:'re|’re| are)?\s+(?:looking\s+for|need)|must\s+have|minimum\s+qualifications|minimum\s+experience)\b/i,
  },
  {
    label: "nice-to-have",
    pattern:
      /^(?:nice[-\s]?to[-\s]?haves?|preferred|bonus(?:es)?|pluses?|good\s+to\s+have|desired)\b/i,
  },
  {
    label: "stack",
    pattern: /^(?:tech\s*stack|stack|tools|technologies|we\s+use|technology)\b/i,
  },
  { label: "role", pattern: /^(?:about\s+the\s+role|the\s+opportunity|role\s*summary|summary)\b/i },
  { label: "company", pattern: /^(?:about\s+us|about\s+the\s+company|who\s+we\s+are|the\s+company|our\s+mission)\b/i },
  { label: "benefits", pattern: /^(?:benefits?|perks?|what\s+we\s+offer|compensation|compensation\s+and\s+benefits)\b/i },
  {
    label: "legal",
    pattern:
      /^(?:equal\s+opportunity|our\s+commitment|diversity|privacy|legal|disclaimer|how\s+we\s+use\s+your\s+data)\b/i,
  },
];

export const boilerplateLabels: SectionLabel[] = ["benefits", "legal", "company"];

export const extractionLabels: SectionLabel[] = [
  "responsibilities",
  "requirements",
  "nice-to-have",
  "stack",
  "role",
  "unknown",
];

function normalizeText(input: string): string {
  return input.replace(/\r\n?/g, "\n").replace(/\t/g, "  ");
}

function cleanHeading(line: string): string {
  return line
    .replace(/^#+\s*/, "")
    .replace(/[*_`]/g, "")
    .replace(/[:\-–—\s]+$/, "")
    .trim();
}

function labelForHeading(heading: string): SectionLabel | undefined {
  if (!heading) {
    return undefined;
  }
  return sectionLabelRules.find((rule) => rule.pattern.test(heading))?.label;
}

type Block = {
  heading: string;
  label: SectionLabel;
  bodyStart: number;
  bodyEnd: number;
};

function splitBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let heading = "";
  let label: SectionLabel | undefined;
  let bodyStart = 0;
  let offset = 0;

  for (const line of lines) {
    const cleaned = cleanHeading(line);
    const isHeading = cleaned.length > 0 && cleaned.length <= 80;
    const nextLabel = isHeading ? labelForHeading(cleaned) : undefined;

    if (nextLabel) {
      if (heading || offset > bodyStart) {
        blocks.push({
          heading,
          label: label ?? "unknown",
          bodyStart,
          bodyEnd: offset,
        });
      }
      heading = cleaned;
      label = nextLabel;
      bodyStart = offset + line.length + 1;
    }
    offset += line.length + 1;
  }

  blocks.push({
    heading,
    label: label ?? "unknown",
    bodyStart,
    bodyEnd: text.length,
  });

  return blocks.filter(
    (block) => block.bodyEnd > block.bodyStart || block.heading !== "",
  );
}

export function parseJobDescription(input: string): JdDocument {
  const text = normalizeText(input);
  const sections = splitBlocks(text)
    .map((block): JdSection => ({
      label: block.label,
      heading: block.heading,
      text: text.slice(block.bodyStart, block.bodyEnd),
      startOffset: block.bodyStart,
      endOffset: block.bodyEnd,
    }))
    .filter((section) => section.text.trim().length > 0);

  return { text, sections };
}

export function extractTitle(document: JdDocument): string {
  const firstLine = document.text
    .split("\n")
    .map((line) => cleanHeading(line))
    .find((line) => line.trim().length > 0);
  return (firstLine ?? "").slice(0, 120).trim();
}

const maxTitleLines = 4;

/**
 * The lines that name the posting instead of describing the job: the first
 * non-empty line of the preamble, plus the leading lines after it that still
 * read like a title. A company-first posting puts the role on the second line,
 * and a role line can be long, so length is not the boundary; a sentence or a
 * bullet is. `extractTitle` truncates for display; validation needs every
 * character, because a model can quote past the truncation.
 */
export function titleLines(document: JdDocument): string[] {
  const preamble = document.sections.find(
    (section) => section.startOffset === 0,
  );
  if (!preamble) {
    return [];
  }
  const titles: string[] = [];
  for (const line of preamble.text.split("\n")) {
    const cleaned = cleanHeading(line);
    if (!cleaned) {
      continue;
    }
    if (titles.length === 0) {
      titles.push(cleaned);
      continue;
    }
    if (titles.length >= maxTitleLines) {
      break;
    }
    // A bullet starts the body; a sentence starts the introduction.
    if (/^\s*(?:[-*•]|\d+[.)])\s+/.test(line) || /[.!?]$/.test(cleaned)) {
      break;
    }
    titles.push(cleaned);
  }
  return titles;
}

export type SourceSpanProblem =
  | "empty"
  | "not-in-section"
  | "title-or-heading"
  | "too-short"
  | "not-a-statement";

export type SourceSpanCheck =
  | { ok: true; text: string }
  | { ok: false; reason: SourceSpanProblem };

function normalizedLabel(input: string): string {
  return cleanHeading(input.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""))
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * True when the span covers a whole bullet or sentence instead of a fragment
 * of one. A title line also looks like a whole line, so the caller rejects the
 * title and headings separately.
 */
function isWholeStatement(
  sectionText: string,
  start: number,
  length: number,
): boolean {
  const before = sectionText.slice(0, start);
  const after = sectionText.slice(start + length);
  const linePrefix = before.slice(before.lastIndexOf("\n") + 1);
  const startsAtBoundary =
    /^\s*(?:[-*•]|\d+[.)])?\s*$/.test(linePrefix) ||
    /[.!?;:]\s+$/.test(before);
  if (!startsAtBoundary) {
    return false;
  }
  if (after.length === 0 || /^\s*(?:\r?\n|$)/.test(after)) {
    return true;
  }
  if (/^\s*["'”’)\]]?[.!?;:]/.test(after)) {
    return true;
  }
  return (
    /[.!?;:]$/.test(sectionText.slice(start, start + length)) &&
    /^\s/.test(after)
  );
}

/**
 * Checks a model-supplied source span against the section the model was asked
 * about. Exact presence in the whole document is not enough: the quote must sit
 * in that section, be a whole statement, and not be the posting title or a
 * heading. The check is deliberately narrow - it proves provenance, not that
 * the quote actually supports the competency.
 */
export function validateSourceSpan(
  document: JdDocument,
  section: JdSection,
  span: string,
): SourceSpanCheck {
  const text = span.trim();
  if (!text) {
    return { ok: false, reason: "empty" };
  }
  const start = section.text.indexOf(text);
  if (start < 0) {
    return { ok: false, reason: "not-in-section" };
  }

  const labels = new Set(
    [
      ...titleLines(document),
      ...document.sections.map((entry) => entry.heading),
    ]
      .map(normalizedLabel)
      .filter(Boolean),
  );
  const lines = text
    .split("\n")
    .map(normalizedLabel)
    .filter(Boolean);
  if (lines.some((line) => labels.has(line))) {
    return { ok: false, reason: "title-or-heading" };
  }

  const words = text
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
    .split(/\s+/)
    .filter((word) => /[A-Za-z0-9]/.test(word));
  if (words.length < 4) {
    return { ok: false, reason: "too-short" };
  }
  if (!isWholeStatement(section.text, start, text.length)) {
    return { ok: false, reason: "not-a-statement" };
  }
  return { ok: true, text };
}

/**
 * The section text a model may quote from. The first block is the preamble:
 * the posting title, sometimes a company name and role on separate lines, plus
 * any introduction. None of those title lines asks for a competency, so they
 * are removed from the prompt while the introduction is kept. Any later
 * section is returned unchanged.
 */
export function sectionPromptText(
  document: JdDocument,
  section: JdSection,
): string {
  if (section.startOffset !== 0 || section.label !== "unknown") {
    return section.text;
  }
  const titles = titleLines(document);
  if (titles.length === 0) {
    return section.text;
  }
  const lines = section.text.split("\n");
  let index = 0;
  let removed = 0;
  while (index < lines.length && removed < titles.length) {
    const cleaned = cleanHeading(lines[index] ?? "");
    if (!cleaned) {
      index += 1;
      continue;
    }
    if (cleaned !== titles[removed]) {
      break;
    }
    index += 1;
    removed += 1;
  }
  if (removed === 0) {
    return section.text;
  }
  return lines.slice(index).join("\n").trim();
}

export function findSourceSpan(
  document: JdDocument,
  span: string,
  section?: JdSection,
): { found: boolean; section?: JdSection } {
  const trimmed = span.trim();
  if (!trimmed) {
    return { found: false };
  }
  let index = document.text.indexOf(trimmed);
  while (index >= 0) {
    const containing = section
      ? index >= section.startOffset &&
        index + trimmed.length <= section.endOffset
        ? section
        : undefined
      : document.sections.find(
          (entry) =>
            index >= entry.startOffset &&
            index + trimmed.length <= entry.endOffset,
        );
    if (containing) {
      return { found: true, section: containing };
    }
    index = document.text.indexOf(trimmed, index + 1);
  }
  return { found: false };
}