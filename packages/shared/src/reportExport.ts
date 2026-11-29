import type { InterviewReport } from "./report";

/**
 * Markdown is a link/HTML surface, and the transcript is untrusted candidate
 * text. Escape the characters that could turn a quote into a link or raw HTML
 * before it is written into an exported report.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([`*_{}[\]<>|])/g, "\\$1");
}

/**
 * Renders a report as Markdown. Every score cites its evidence quotes, and the
 * decision-support notice from section 12 is included so an exported file
 * carries the same framing as the on-screen report. Timestamps are not part of
 * the stored model yet, so the transcript (when present) is rendered as an
 * ordered list of turns instead of per-quote timestamps.
 */
export function reportToMarkdown(
  report: InterviewReport,
  transcript?: Array<{ role: "interviewer" | "candidate"; text: string }>,
): string {
  const lines: string[] = [];

  lines.push(`# Interview report — ${escapeMarkdown(report.role)}`);
  if (report.overall !== undefined) {
    lines.push("");
    lines.push(`**Overall: ${report.overall}/5**`);
  }
  lines.push("");
  lines.push(`Level: ${report.level}${report.seniority?.band ? ` · ${report.seniority.band}` : ""}`);
  lines.push("");
  lines.push(escapeMarkdown(report.summary));
  lines.push("");
  lines.push(
    "> Scores are decision support, not a decision. Each score cites quotes from the transcript.",
  );

  if (report.profile) {
    lines.push("");
    lines.push(
      `Profile: ${report.profile.id} v${report.profile.version}${
        report.profile.overridden ? " (overridden by hand)" : ""
      }`,
    );
  }

  lines.push("");
  lines.push("## Competencies");
  for (const score of report.competencies) {
    lines.push("");
    if (score.verdict) {
      lines.push(
        `### ${escapeMarkdown(score.competencyName)} — ${score.verdict.level}/5 (${score.weight}% weight)`,
      );
      lines.push("");
      lines.push(escapeMarkdown(score.verdict.rationale));
      if (score.verdict.evidence.length > 0) {
        lines.push("");
        lines.push("Evidence:");
        for (const quote of score.verdict.evidence) {
          lines.push(`- "${escapeMarkdown(quote)}"`);
        }
      }
    } else {
      lines.push(`### ${escapeMarkdown(score.competencyName)} — not scored (${score.weight}% weight)`);
      lines.push("");
      // `covered` says whether the model produced a score, so it cannot by
      // itself tell "the interview never got there" from "the model could not
      // score what was said". `answerCount` is the fact that separates them:
      // a competency with answers in it was asked about.
      lines.push(
        score.answerCount > 0
          ? "The local model could not score this competency, so it carries no score."
          : "The interview never reached this competency, so it carries no score.",
      );
    }
  }

  if (report.uncoveredMustCover.length > 0) {
    lines.push("");
    lines.push(`Required but never covered: ${report.uncoveredMustCover.map(escapeMarkdown).join(", ")}`);
  }

  if (transcript && transcript.length > 0) {
    lines.push("");
    lines.push("## Transcript");
    lines.push("");
    for (const line of transcript) {
      const speaker = line.role === "interviewer" ? "Interviewer" : "Candidate";
      lines.push(`**${speaker}:** ${escapeMarkdown(line.text)}`);
      lines.push("");
    }
  }

  lines.push("");
  return lines.join("\n");
}

/** A stable, pretty-printed JSON export for programmatic use. */
export function reportToJson(report: InterviewReport): string {
  return JSON.stringify(report, null, 2);
}
