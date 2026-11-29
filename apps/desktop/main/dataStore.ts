import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  DraftRequest,
  RubricStore,
  RubricSummary,
  RubricSourceRecord,
  RubricVersionRecord,
} from "../../../packages/shared/src/persistence";
import { rubricName } from "../../../packages/shared/src/persistence";
import { validateRubric } from "../../../packages/rubrics/src/validateRubric";
type RubricEntry = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  versions: RubricVersionRecord[];
};

type StoreFile = {
  version: number;
  rubrics: RubricEntry[];
};

/** Bumped only with a migration in this file, per blueprint section 28.1. */
const storeVersion = 1;
const maxRubrics = 50;
const maxVersions = 25;

function emptyFile(): StoreFile {
  return { version: storeVersion, rubrics: [] };
}

function isSourceRecord(value: unknown): value is RubricSourceRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<RubricSourceRecord>;
  return (
    typeof candidate.competencyId === "string" &&
    candidate.competencyId.trim().length > 0 &&
    typeof candidate.spanText === "string" &&
    typeof candidate.inferred === "boolean" &&
    (candidate.startOffset === undefined ||
      (typeof candidate.startOffset === "number" &&
        Number.isInteger(candidate.startOffset) &&
        candidate.startOffset >= 0)) &&
    (candidate.endOffset === undefined ||
      (typeof candidate.endOffset === "number" &&
        Number.isInteger(candidate.endOffset) &&
        candidate.endOffset >= 0 &&
        (candidate.startOffset === undefined ||
          candidate.endOffset >= candidate.startOffset)))
  );
}

function isStoreFile(value: unknown): value is StoreFile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<StoreFile>;
  if (candidate.version !== storeVersion || !Array.isArray(candidate.rubrics)) {
    return false;
  }
  return candidate.rubrics.every(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      typeof entry.id === "string" &&
      entry.id.trim().length > 0 &&
      typeof entry.name === "string" &&
      entry.name.trim().length > 0 &&
      typeof entry.createdAt === "number" &&
      Number.isFinite(entry.createdAt) &&
      typeof entry.updatedAt === "number" &&
      Number.isFinite(entry.updatedAt) &&
      Array.isArray(entry.versions) &&
      entry.versions.every(
        (version) =>
          typeof version === "object" &&
          version !== null &&
          typeof version.id === "string" &&
          version.id.trim().length > 0 &&
          typeof version.rubricId === "string" &&
          version.rubricId.trim().length > 0 &&
          typeof version.version === "number" &&
          Number.isInteger(version.version) &&
          version.version >= 1 &&
          typeof version.approved === "boolean" &&
          typeof version.rubric === "object" &&
          version.rubric !== null &&
          validateRubric(version.rubric).length === 0 &&
          Array.isArray(version.sources) &&
          version.sources.every(isSourceRecord),
      ),
  );
}

export type StoreProblem = {
  code: "corrupt" | "unreadable" | "future-version";
  message: string;
};

export class RubricStoreError extends Error {
  constructor(readonly problem: StoreProblem) {
    super(problem.message);
    this.name = "RubricStoreError";
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

/**
 * A rubric is ready to interview against when any version of it is approved,
 * which is not necessarily the newest one: saving a new draft does not withdraw
 * the approval of the version already in use.
 */
function summarizeRubric(
  rubric: { id: string; name: string; updatedAt: number; versions: RubricVersionRecord[] },
): RubricSummary {
  const approvedVersion =
    rubric.versions.find((version) => version.approved) ??
    rubric.versions.at(-1);
  return summarize(
    rubric.id,
    rubric.name,
    rubric.updatedAt,
    approvedVersion,
  );
}

function summarize(
  rubricId: string,
  name: string,
  updatedAt: number,
  version: RubricVersionRecord | undefined,
): RubricSummary {
  return {
    id: rubricId,
    versionId: version?.id ?? "",
    name,
    approved: version?.approved ?? false,
    updatedAt,
    competencyCount: version?.rubric.competencies.length ?? 0,
    role: version?.rubric.role ?? "",
    level: version?.rubric.level ?? "",
    ...(version?.rubric.seniority
      ? { seniorityBand: version.rubric.seniority.band }
      : {}),
    ...(version?.rubric.profile ? { profileId: version.rubric.profile.id } : {}),
  };
}

function migrations(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    // Do not turn an unknown shape into an empty store. The caller validates
    // the result and quarantines anything it cannot understand.
    return raw;
  }
  const version = (raw as { version?: unknown }).version;
  if (version === undefined) {
    // Written before the store had a version: every entry was version 1.
    return { version: storeVersion, rubrics: (raw as { rubrics: unknown }).rubrics };
  }
  return raw;
}

/**
 * Rubrics live in one JSON document under the app's data directory. The store
 * never overwrites a file it could not understand: an unreadable or damaged
 * file is moved aside for the user to recover, and the app refuses to write
 * until they have dealt with it.
 */
export class FileRubricStore implements RubricStore {
  private queue: Promise<unknown> = Promise.resolve();
  private damaged: StoreProblem | undefined;

  /**
   * Remembers a failed read for the life of this store, so a damaged file is
   * never replaced by a fresh one just because the next call sees ENOENT.
   */
  private damage(problem: StoreProblem): RubricStoreError {
    this.damaged ??= problem;
    return new RubricStoreError(this.damaged);
  }

  constructor(
    private readonly filePath: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async readFile(): Promise<{ file: StoreFile }> {
    if (this.damaged) {
      throw new RubricStoreError(this.damaged);
    }
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return { file: emptyFile() };
      }
      throw this.damage({
        code: "unreadable",
        message: `The rubric library could not be read (${
          errorCode(error) ?? "unknown error"
        }), so it was left untouched.`,
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const quarantine = `${this.filePath}.damaged-${this.now()}`;
      try {
        await rename(this.filePath, quarantine);
      } catch {
        // The file stays where it is; nothing is overwritten, because every
        // later call re-throws the recorded problem.
      }
      console.warn(`rubric store quarantined: ${quarantine}`);
      throw this.damage({
        code: "corrupt",
        message:
          "The rubric library file was damaged and has been moved aside, " +
          "so nothing was overwritten. Its full path is in the app log.",
      });
    }

    const migrated = migrations(parsed);
    if (!isStoreFile(migrated)) {
      const writtenByNewerApp =
        typeof (migrated as { version?: unknown }).version === "number" &&
        (migrated as { version: number }).version > storeVersion;
      throw this.damage({
        code: writtenByNewerApp ? "future-version" : "corrupt",
        message: writtenByNewerApp
          ? "The rubric library was written by a newer version of the app."
          : "The rubric library file is not in a format this app understands.",
      });
    }

    return { file: migrated };
  }

  private async read(): Promise<StoreFile> {
    const { file } = await this.readFile();
    return file;
  }

  private async write(file: StoreFile): Promise<void> {
    // The rubric library holds a pasted job description, so its directory and
    // file are kept owner-only. The mode is a POSIX concept; on Windows the
    // option is ignored, which is why the ACL is left to the install path.
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(file), {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(temporary, this.filePath);
    } catch (error) {
      // A failed rename must not leave a temp file behind: StorageManager
      // never counts it, so it would be invisible disk usage forever.
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  /** Serialises mutations so two writes can never interleave or lose one. */
  private mutate<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async list(): Promise<RubricSummary[]> {
    const file = await this.read();
    return file.rubrics
      .map(summarizeRubric)
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }

  saveDraft(request: DraftRequest): Promise<RubricVersionRecord> {
    return this.mutate(async () => {
      const errors = validateRubric(request.rubric);
      if (errors.length > 0) {
        throw new Error(errors[0]);
      }
      if (!Array.isArray(request.sources) || !request.sources.every(isSourceRecord)) {
        throw new Error("sources must be an array of source records");
      }
      const file = await this.read();
      const now = this.now();
      // A blank or absent name already means "use the rubric's own name", so a
      // non-string is treated the same way rather than throwing on `.trim()`.
      const name =
        (typeof request.name === "string" ? request.name.trim() : "") ||
        rubricName(request.rubric);
      let entry = file.rubrics.find((rubric) => rubric.name === name);
      if (!entry) {
        entry = { id: randomUUID(), name, createdAt: now, updatedAt: now, versions: [] };
        file.rubrics.push(entry);
        if (file.rubrics.length > maxRubrics) {
          const removable = file.rubrics
            .filter(
              (rubric) =>
                rubric !== entry &&
                !rubric.versions.some((candidate) => candidate.approved),
            )
            .sort((left, right) => left.updatedAt - right.updatedAt);
          const excess = file.rubrics.length - maxRubrics;
          if (removable.length < excess) {
            throw new Error(
              "The rubric library is full. Remove an old rubric before saving a new one; approved rubrics are never deleted automatically.",
            );
          }
          const dropped = new Set(removable.slice(0, excess));
          file.rubrics = file.rubrics.filter((rubric) => !dropped.has(rubric));
        }
      }

      const version =
        entry.versions.reduce(
          (highest, current) => Math.max(highest, current.version),
          0,
        ) + 1;
      const record: RubricVersionRecord = {
        id: randomUUID(),
        rubricId: entry.id,
        version,
        rubric: request.rubric,
        sources: request.sources,
        ...(request.sourceText ? { sourceText: request.sourceText } : {}),
        ...(request.sourceHash ? { sourceHash: request.sourceHash } : {}),
        approved: false,
        createdAt: now,
        issues: request.issues ?? [],
      };

      entry.versions.push(record);
      if (entry.versions.length > maxVersions) {
        const removable = entry.versions
          .filter(
            (candidate) =>
              candidate.id !== record.id && !candidate.approved,
          )
          .sort((left, right) => left.createdAt - right.createdAt);
        const excess = entry.versions.length - maxVersions;
        if (removable.length < excess) {
          throw new Error(
            "This rubric has too many saved versions. Remove an old draft before saving a new one; approved versions are never deleted automatically.",
          );
        }
        const dropped = new Set(removable.slice(0, excess));
        entry.versions = entry.versions.filter(
          (candidate) => !dropped.has(candidate),
        );
      }
      entry.updatedAt = now;
      await this.write(file);
      return record;
    });
  }

  approve(versionId: string): Promise<RubricVersionRecord> {
    return this.mutate(async () => {
      const file = await this.read();
      const owner = file.rubrics.find((rubric) =>
        rubric.versions.some((version) => version.id === versionId),
      );
      const record = owner?.versions.find((version) => version.id === versionId);
      if (!owner || !record) {
        throw new Error("That rubric version no longer exists");
      }
      const errors = validateRubric(record.rubric);
      if (errors.length > 0) {
        throw new Error(errors[0]);
      }
      for (const version of owner.versions) {
        version.approved = version.id === versionId;
      }
      await this.write(file);
      return record;
    });
  }

  async get(versionId: string): Promise<RubricVersionRecord | undefined> {
    const file = await this.read();
    for (const rubric of file.rubrics) {
      const record = rubric.versions.find((version) => version.id === versionId);
      if (record) {
        return record;
      }
    }
    return undefined;
  }

  async latestApproved(): Promise<RubricVersionRecord | undefined> {
    const file = await this.read();
    return file.rubrics
      .flatMap((rubric) => rubric.versions)
      .filter((version) => version.approved)
      .sort((left, right) => right.createdAt - left.createdAt || right.version - left.version)[0];
  }

  remove(rubricId: string): Promise<void> {
    return this.mutate(async () => {
      const file = await this.read();
      const remaining = file.rubrics.filter((rubric) => rubric.id !== rubricId);
      if (remaining.length === file.rubrics.length) {
        return;
      }
      file.rubrics = remaining;
      await this.write(file);
    });
  }

  /** Remove every rubric and version, leaving an empty library behind. */
  purge(): Promise<void> {
    return this.mutate(async () => {
      // Read first: a corrupt or unreadable file must be quarantined/reported,
      // never replaced by an empty library.
      await this.read();
      await this.write(emptyFile());
    });
  }
}

export function defaultStorePath(userDataDirectory: string): string {
  return join(userDataDirectory, "data", "rubrics.json");
}


