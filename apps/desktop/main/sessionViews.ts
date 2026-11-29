import type { StoredSession } from "../../../packages/shared/src/desktopApi";
import type {
  SessionRecord,
  SessionSummary,
} from "../../../packages/shared/src/persistence";

/**
 * One projection for both the library listing and the detail view. The listing
 * omits the transcript so the whole history is not held in memory at once; the
 * detail view includes it. Everything else is identical, so the two surfaces
 * cannot drift.
 */
export function toStoredSession(
  record: SessionRecord,
  options: { includeTranscript: boolean; summary?: SessionSummary },
): StoredSession {
  const summary = options.summary;
  return {
    id: record.id,
    rubricVersionId: record.rubricVersionId,
    model: record.model,
    ...(record.practice ? { practice: true } : {}),
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    role: summary?.role ?? record.report?.role ?? record.rubric?.role ?? "Interview",
    ...(summary?.overall !== undefined
      ? { overall: summary.overall }
      : record.report?.overall !== undefined
        ? { overall: record.report.overall }
        : {}),
    hasReport: summary?.hasReport ?? record.report !== undefined,
    turnCount:
      summary?.turnCount ??
      record.transcript.filter((line) => line.role === "candidate").length,
    ...(options.includeTranscript ? { transcript: record.transcript } : {}),
    ...(record.routeAudit ? { routeAudit: record.routeAudit } : {}),
    ...(record.metrics ? { metrics: record.metrics } : {}),
    ...(record.report ? { report: record.report } : {}),
  };
}
