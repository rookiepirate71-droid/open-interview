import { stat } from "node:fs/promises";
import type { FileRubricStore } from "./dataStore";
import type { FileSessionStore } from "./sessionStore";

/** A per-file size, so the UI can show what actually takes up space. */
type StorageEntry = {
  label: string;
  bytes: number;
};

type StorageUsage = {
  entries: StorageEntry[];
  totalBytes: number;
};

async function fileSize(path: string): Promise<number> {
  try {
    const stats = await stat(path);
    return stats.isFile() ? stats.size : 0;
  } catch {
    // A file that does not exist yet contributes nothing.
    return 0;
  }
}

type StorageManagerOptions = {
  rubricStore: FileRubricStore;
  sessionStore: FileSessionStore;
  rubricStorePath: string;
  sessionStorePath: string;
};

/**
 * Reports and reclaims local storage (blueprint sections 19 and 8.3). It reads
 * the two JSON documents the app writes and can purge them on request; audio
 * is not retained by default, so there is no audio directory to sweep yet.
 */
export class StorageManager {
  constructor(private readonly options: StorageManagerOptions) {}

  async usage(): Promise<StorageUsage> {
    const entries: StorageEntry[] = [
      { label: "Rubric library", bytes: await fileSize(this.options.rubricStorePath) },
      { label: "Saved sessions", bytes: await fileSize(this.options.sessionStorePath) },
    ];
    const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    return { entries, totalBytes };
  }

  /** Delete every saved session and rubric. Destructive and irreversible. */
  async purgeAll(): Promise<void> {
    // Preflight both stores before deleting either one, so an unreadable or
    // damaged store aborts the purge instead of leaving a partial result.
    await this.options.rubricStore.list();
    await this.options.sessionStore.list();
    // Purge rubrics first: if that fails, sessions are untouched. A write
    // failure after this point can still leave one store cleared; the caller
    // should retry.
    await this.options.rubricStore.purge();
    await this.options.sessionStore.purge();
  }
}
