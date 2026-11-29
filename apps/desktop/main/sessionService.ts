import type {
  SessionPage,
  StoredSession,
} from "../../../packages/shared/src/desktopApi";
import type {
  SessionStore,
  SessionSummary,
} from "../../../packages/shared/src/persistence";
import { scoreInterview, type CompetencyJudge } from "../../../packages/engine/src/scoreInterview";
import { toStoredSession } from "./sessionViews";

export type SessionService = {
  /** One bounded page of saved interviews, without transcripts or reports. */
  list(options?: { limit?: number; offset?: number }): Promise<SessionPage>;
  get(id: string): Promise<StoredSession | null>;
  remove(id: string): Promise<void>;
  /**
   * Re-score a stored interview on a chosen local model. The answers were
   * stored with the record, so this does not need the original session or its
   * audio.
   */
  rescore(id: string, model: string, judge: CompetencyJudge): Promise<StoredSession>;
};

function toListSession(summary: SessionSummary): StoredSession {
  return {
    id: summary.id,
    ...(summary.rubricVersionId
      ? { rubricVersionId: summary.rubricVersionId }
      : {}),
    model: summary.model,
    startedAt: summary.startedAt,
    endedAt: summary.endedAt,
    role: summary.role,
    ...(summary.overall !== undefined ? { overall: summary.overall } : {}),
    hasReport: summary.hasReport,
    turnCount: summary.turnCount,
  };
}

export function createSessionService(sessionStore: SessionStore): SessionService {
  return {
    async list(options) {
      const page = await sessionStore.listPage(options);
      return {
        sessions: page.summaries.map(toListSession),
        total: page.total,
        nextOffset: page.nextOffset,
      };
    },
    async get(id) {
      const record = await sessionStore.get(id);
      return record ? toStoredSession(record, { includeTranscript: true }) : null;
    },
    async rescore(id, model, judge) {
      const record = await sessionStore.get(id);
      if (!record) throw new Error("That interview no longer exists.");
      if (!record.rubric) throw new Error("That interview has no stored rubric.");
      if (!record.answers?.length) {
        throw new Error("That interview has no stored answers to re-score.");
      }
      const report = await scoreInterview({
        rubric: record.rubric,
        answers: record.answers,
        judge,
        ...(record.rubricVersionId
          ? { rubricVersionId: record.rubricVersionId }
          : {}),
        evaluatorModel: model,
      });
      const updated = { ...record, report, rescoredBy: model };
      await sessionStore.save(updated);
      return toStoredSession(updated, { includeTranscript: true });
    },
    remove: (id) => sessionStore.remove(id),
  };
}
