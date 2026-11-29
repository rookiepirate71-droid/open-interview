import type { Rubric } from "./rubric";
import type { Seniority } from "./seniority";
import type { ProfileSelection } from "./profile";
import type { AnswerRecord, InterviewReport } from "./report";
import type { ClientSessionMetrics } from "./sessionMetrics";

/** One component call, recorded so a past session can be audited. */
export type SessionRouteAudit = {
  role: "stt" | "llm" | "tts";
  /** The candidate id that handled the call. */
  providerId: string;
  location: "local" | "cloud";
  model?: string;
  engine?: string;
  parameters?: Record<string, string | number | boolean>;
  /** Pinned sampling seed, when the stage used one. */
  seed?: number;
  durationMs: number;
  outcome: "ok" | "degraded" | "failed";
};

/** A stored, completed interview: the report, its transcript and what produced it. */
export type SessionRecord = {
  id: string;
  /** The rubric version the interview ran against, when it was a saved one. */
  rubricVersionId?: string;
  /** A frozen copy of the rubric, so a past report renders even if the library changed. */
  rubric?: Rubric;
  seniority?: Seniority;
  model: string;
  /** True for a practice run, which is shown but never saved. */
  practice?: boolean;
  /** Which provider and model handled each stage, for audit and privacy claims. */
  routeAudit?: SessionRouteAudit[];
  startedAt: number;
  endedAt: number;
  transcript: Array<{ role: "interviewer" | "candidate"; text: string }>;
  /** The scored answers, kept so a stored session can be re-scored later. */
  answers?: AnswerRecord[];
  /** The model that produced the current report after an async re-score. */
  rescoredBy?: string;
  /** Client-side audio/turn metrics for this session. */
  metrics?: ClientSessionMetrics;
  /** Absent when scoring was unavailable; the session is still kept. */
  report?: InterviewReport;
};

/** The list-view projection, so Home need not load every full transcript. */
export type SessionSummary = {
  id: string;
  rubricVersionId?: string;
  role: string;
  model: string;
  overall?: number;
  startedAt: number;
  endedAt: number;
  hasReport: boolean;
  turnCount: number;
};

/** One bounded page of summaries, with the offset for the next page. */
export type SessionSummaryPage = {
  summaries: SessionSummary[];
  total: number;
  nextOffset: number | null;
};

export type SessionStore = {
  list(): Promise<SessionSummary[]>;
  /**
   * A bounded page of summaries. The file is still parsed whole, but the
   * caller never receives more than `limit` records, so a large library does
   * not become a large renderer state or IPC payload.
   */
  listPage(options?: {
    limit?: number;
    offset?: number;
  }): Promise<SessionSummaryPage>;
  /**
   * Every summary with the record behind it, newest first, from a single read.
   * Listing the library and then fetching each record separately would re-read
   * and re-parse the whole file once per session, and the file holds every
   * transcript and report at once.
   */
  listWithRecords(): Promise<Array<{ summary: SessionSummary; record: SessionRecord }>>;
  get(id: string): Promise<SessionRecord | undefined>;
  save(record: SessionRecord): Promise<void>;
  remove(id: string): Promise<void>;
};

export type RubricSourceRecord = {
  competencyId: string;
  spanText: string;
  startOffset?: number;
  endOffset?: number;
  inferred: boolean;
};

export type RubricVersionRecord = {
  id: string;
  rubricId: string;
  version: number;
  rubric: Rubric;
  sources: RubricSourceRecord[];
  sourceText?: string;
  sourceHash?: string;
  approved: boolean;
  createdAt: number;
  issues: string[];
};

export type RubricSummary = {
  /** Stable id of the library entry. */
  id: string;
  /** Id of the newest version, which is what every version-scoped call takes. */
  versionId: string;
  name: string;
  role: string;
  level: string;
  seniorityBand?: string;
  profileId?: string;
  approved: boolean;
  updatedAt: number;
  competencyCount: number;
};

export type DraftRequest = {
  name: string;
  rubric: Rubric;
  sources: RubricSourceRecord[];
  sourceText?: string;
  sourceHash?: string;
  issues?: string[];
  selection?: ProfileSelection;
};

export type RubricStore = {
  list(): Promise<RubricSummary[]>;
  saveDraft(request: DraftRequest): Promise<RubricVersionRecord>;
  approve(versionId: string): Promise<RubricVersionRecord>;
  get(versionId: string): Promise<RubricVersionRecord | undefined>;
  latestApproved(): Promise<RubricVersionRecord | undefined>;
  remove(rubricId: string): Promise<void>;
};

export function rubricName(rubric: Rubric, fallback = "Untitled rubric"): string {
  return rubric.role.trim().length > 0 ? rubric.role.trim() : fallback;
}