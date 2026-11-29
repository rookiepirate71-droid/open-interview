import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionRecord } from "../../../packages/shared/src/persistence";
import { FileRubricStore } from "./dataStore";
import { FileSessionStore } from "./sessionStore";
import { StorageManager } from "./storageManager";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function sessionRecord(): SessionRecord {
  return {
    id: "session-1",
    model: "llama3",
    startedAt: 1_000,
    endedAt: 2_000,
    transcript: [{ role: "candidate", text: "I write tests first." }],
  };
}

describe("StorageManager", () => {
  it("does not clear sessions when the rubric store is unreadable", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-storage-"));
    directories.push(directory);
    const rubricPath = join(directory, "data", "rubrics.json");
    const sessionPath = join(directory, "data", "sessions.json");
    await mkdir(dirname(rubricPath), { recursive: true });
    await writeFile(rubricPath, "[]", "utf8");

    const rubricStore = new FileRubricStore(rubricPath);
    const sessionStore = new FileSessionStore(sessionPath);
    await sessionStore.save(sessionRecord());

    const storage = new StorageManager({
      rubricStore,
      sessionStore,
      rubricStorePath: rubricPath,
      sessionStorePath: sessionPath,
    });

    await expect(storage.purgeAll()).rejects.toThrow();
    expect((await sessionStore.list()).map((entry) => entry.id)).toEqual([
      "session-1",
    ]);
  });
});
