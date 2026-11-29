import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  SessionRecord,
  SessionStore,
  SessionSummary,
  SessionSummaryPage,
} from "../../../packages/shared/src/persistence";
import type {
  CompetencyScore,
  InterviewReport,
} from "../../../packages/shared/src/report";
import { validateRubric } from "../../../packages/rubrics/src/validateRubric";
import {
  maxSessionFileBytes,
  maxSessions,
  maxTranscriptLines,
  maxTranscriptText,
  sessionRecordProblem,
} from "./sessionLimits";
import {
  plaintextCodec,
  StoreDecryptionError,
  type StoreCodec,
} from "./storeEncryption";

type SessionsFile = {
  version: number;
  sessions: SessionRecord[];
};

const storeVersion = 1;

function emptyFile(): SessionsFile {
  return { version: storeVersion, sessions: [] };
}

function isSessionRecord(value: unknown): value is SessionRecord {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<SessionRecord>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.model === "string" &&
    candidate.model.trim().length > 0 &&
    typeof candidate.startedAt === "number" &&
    Number.isFinite(candidate.startedAt) &&
    typeof candidate.endedAt === "number" &&
    Number.isFinite(candidate.endedAt) &&
    Array.isArray(candidate.transcript) &&
    candidate.transcript.length <= maxTranscriptLines &&
    candidate.transcript.every(
      (line) =>
        typeof line === "object" &&
        line !== null &&
        (line.role === "interviewer" || line.role === "candidate") &&
        typeof line.text === "string" &&
        line.text.length <= maxTranscriptText,
    ) &&
    (candidate.report === undefined || isReport(candidate.report)) &&
    (candidate.rubric === undefined ||
      (typeof candidate.rubric === "object" &&
        candidate.rubric !== null &&
        !Array.isArray(candidate.rubric) &&
        validateRubric(candidate.rubric).length === 0))
  );
}

function isScoreLevel(value: unknown): value is "1" | "2" | "3" | "4" | "5" {
  return (
    value === "1" ||
    value === "2" ||
    value === "3" ||
    value === "4" ||
    value === "5"
  );
}

function isCompetencyScore(value: unknown): value is CompetencyScore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const score = value as Partial<CompetencyScore>;
  return (
    typeof score.competencyId === "string" &&
    score.competencyId.trim().length > 0 &&
    typeof score.competencyName === "string" &&
    score.competencyName.trim().length > 0 &&
    typeof score.weight === "number" &&
    Number.isFinite(score.weight) &&
    typeof score.covered === "boolean" &&
    typeof score.answerCount === "number" &&
    Number.isInteger(score.answerCount) &&
    score.answerCount >= 0 &&
    (score.anchor === undefined || typeof score.anchor === "string") &&
    (score.verdict === undefined ||
      (typeof score.verdict === "object" &&
        score.verdict !== null &&
        isScoreLevel(score.verdict.level) &&
        Array.isArray(score.verdict.evidence) &&
        score.verdict.evidence.every((entry) => typeof entry === "string") &&
        typeof score.verdict.rationale === "string"))
  );
}

function isReport(value: unknown): value is InterviewReport {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<InterviewReport>;
  return (
    typeof candidate.role === "string" &&
    typeof candidate.summary === "string" &&
    (candidate.level === "junior" ||
      candidate.level === "mid" ||
      candidate.level === "senior" ||
      candidate.level === "staff") &&
    (candidate.overall === undefined ||
      (typeof candidate.overall === "number" &&
        Number.isFinite(candidate.overall))) &&
    Array.isArray(candidate.competencies) &&
    candidate.competencies.every(isCompetencyScore) &&
    Array.isArray(candidate.uncoveredMustCover) &&
    candidate.uncoveredMustCover.every((entry) => typeof entry === "string") &&
    (candidate.unscored === undefined ||
      (Array.isArray(candidate.unscored) &&
        candidate.unscored.every(
          (entry) =>
            typeof entry === "object" &&
            entry !== null &&
            typeof entry.competencyId === "string" &&
            typeof entry.reason === "string",
        ))) &&
    (candidate.rubricVersionId === undefined ||
      typeof candidate.rubricVersionId === "string") &&
    (candidate.profile === undefined ||
      (typeof candidate.profile === "object" &&
        candidate.profile !== null &&
        typeof candidate.profile.id === "string" &&
        typeof candidate.profile.version === "number" &&
        Number.isFinite(candidate.profile.version))) &&
    (candidate.seniority === undefined ||
      (typeof candidate.seniority === "object" &&
        candidate.seniority !== null &&
        typeof candidate.seniority.band === "string"))
  );
}

function isSessionsFile(value: unknown): value is SessionsFile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<SessionsFile>;
  return (
    candidate.version === storeVersion &&
    Array.isArray(candidate.sessions) &&
    candidate.sessions.every(isSessionRecord)
  );
}

function summarize(record: SessionRecord): SessionSummary {
  return {
    id: record.id,
    ...(record.rubricVersionId
      ? { rubricVersionId: record.rubricVersionId }
      : {}),
    role: record.report?.role ?? record.rubric?.role ?? "Interview",
    model: record.model,
    ...(record.report?.overall !== undefined
      ? { overall: record.report.overall }
      : {}),
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    hasReport: record.report !== undefined,
    turnCount: record.transcript.filter((line) => line.role === "candidate").length,
  };
}

type SessionStoreProblem = {
  code: "corrupt" | "unreadable" | "future-version" | "too-large";
  message: string;
};

export class SessionStoreError extends Error {
  constructor(readonly problem: SessionStoreProblem) {
    super(problem.message);
    this.name = "SessionStoreError";
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

/**
 * Completed interviews live in one JSON document beside the rubric library.
 * The same durability discipline as the rubric store applies: a file the app
 * cannot understand is moved aside rather than overwritten, and a single
 * recorded damage blocks further writes for the life of the process.
 */
export class FileSessionStore implements SessionStore {
  private queue: Promise<unknown> = Promise.resolve();
  private damaged: SessionStoreProblem | undefined;

  private damage(problem: SessionStoreProblem): SessionStoreError {
    this.damaged ??= problem;
    return new SessionStoreError(this.damaged);
  }

  constructor(
    private readonly filePath: string,
    private readonly now: () => number = () => Date.now(),
    private readonly codec: StoreCodec = plaintextCodec,
  ) {}

  private async read(): Promise<SessionsFile> {
    if (this.damaged) {
      throw new SessionStoreError(this.damaged);
    }
    try {
      const info = await stat(this.filePath);
      if (info.size > maxSessionFileBytes) {
        throw this.damage({
          code: "too-large",
          message:
            "The session history is larger than this app will open. Export or delete some interviews, then restart.",
        });
      }
    } catch (error) {
      if (error instanceof SessionStoreError) {
        throw error;
      }
      // ENOENT and other stat failures fall through: readFile produces the
      // existing, more specific message for them.
    }
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return emptyFile();
      }
      throw this.damage({
        code: "unreadable",
        message: `The session history could not be read (${
          errorCode(error) ?? "unknown error"
        }), so it was left untouched.`,
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(this.codec.decode(raw));
    } catch (error) {
      const quarantine = `${this.filePath}.damaged-${this.now()}`;
      try {
        await rename(this.filePath, quarantine);
      } catch {
        // The file stays where it is; nothing is overwritten, because every
        // later call re-throws the recorded problem.
      }
      console.warn(`session store quarantined: ${quarantine}`);
      throw this.damage({
        code: "corrupt",
        message:
          error instanceof StoreDecryptionError
            ? "The session history was encrypted on another device and has been moved aside, so nothing was overwritten. Its full path is in the app log."
            : "The session history file was damaged and has been moved aside, " +
              "so nothing was overwritten. Its full path is in the app log.",
      });
    }

    if (!isSessionsFile(parsed)) {
      const writtenByNewerApp =
        typeof (parsed as { version?: unknown }).version === "number" &&
        (parsed as { version: number }).version > storeVersion;
      throw this.damage({
        code: writtenByNewerApp ? "future-version" : "corrupt",
        message: writtenByNewerApp
          ? "The session history was written by a newer version of the app."
          : "The session history file is not in a format this app understands.",
      });
    }

    return parsed;
  }

  private async write(file: SessionsFile): Promise<void> {
    // A session holds the full transcript and report, so its file is kept
    // owner-only. The mode is a POSIX concept and is ignored on Windows.
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, this.codec.encode(JSON.stringify(file)), {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.filePath);
  }

  private mutate<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async listPage(
    options: { limit?: number; offset?: number } = {},
  ): Promise<SessionSummaryPage> {
    const file = await this.read();
    const sorted = file.sessions
      .map(summarize)
      .sort((left, right) => right.endedAt - left.endedAt);

    const offset = Number.isFinite(options.offset)
      ? Math.max(0, Math.floor(options.offset as number))
      : 0;
    const requested = Number.isFinite(options.limit)
      ? Math.floor(options.limit as number)
      : 20;
    const limit = Math.max(1, Math.min(requested, maxSessions));
    const summaries = sorted.slice(offset, offset + limit);
    const nextOffset =
      offset + summaries.length < sorted.length
        ? offset + summaries.length
        : null;

    return { summaries, total: sorted.length, nextOffset };
  }

  async list(): Promise<SessionSummary[]> {
    return (await this.listPage({ limit: maxSessions })).summaries;
  }

  async listWithRecords(): Promise<
    Array<{ summary: SessionSummary; record: SessionRecord }>
  > {
    const file = await this.read();
    return file.sessions
      .map((record) => ({ summary: summarize(record), record }))
      .sort((left, right) => right.summary.endedAt - left.summary.endedAt);
  }

  async get(id: string): Promise<SessionRecord | undefined> {
    const file = await this.read();
    return file.sessions.find((record) => record.id === id);
  }

  save(record: SessionRecord): Promise<void> {
    return this.mutate(async () => {
      // Refuse an unstoreable record before touching the file. The read side
      // rejects an oversized transcript, so writing one would make the next
      // read quarantine the whole history.
      const problem = sessionRecordProblem(record);
      if (problem) {
        throw new SessionStoreError({ code: "too-large", message: problem });
      }
      if (!isSessionRecord(record)) {
        throw new SessionStoreError({
          code: "corrupt",
          message:
            "That session is not valid, so it was not saved. The existing history is unchanged.",
        });
      }
      const file = await this.read();
      // A save replaces any earlier record with the same id, so a re-saved
      // session never appears twice.
      file.sessions = file.sessions.filter((entry) => entry.id !== record.id);
      file.sessions.push(record);
      file.sessions = file.sessions
        .sort((left, right) => right.endedAt - left.endedAt)
        .slice(0, maxSessions);
      await this.write(file);
    });
  }

  remove(id: string): Promise<void> {
    return this.mutate(async () => {
      const file = await this.read();
      const remaining = file.sessions.filter((entry) => entry.id !== id);
      if (remaining.length === file.sessions.length) {
        return;
      }
      file.sessions = remaining;
      await this.write(file);
    });
  }

  /** Remove every saved session, leaving an empty store behind. */
  purge(): Promise<void> {
    return this.mutate(async () => {
      // Read first: an unreadable or corrupt history must be quarantined or
      // reported, never replaced by an empty store.
      await this.read();
      await this.write(emptyFile());
    });
  }
}

export function defaultSessionStorePath(userDataDirectory: string): string {
  return join(userDataDirectory, "data", "sessions.json");
}
