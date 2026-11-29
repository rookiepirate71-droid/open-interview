import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSessionStore, SessionStoreError } from "./sessionStore";
import { createEncryptedCodec } from "./storeEncryption";
import type { SessionRecord } from "../../../packages/shared/src/persistence";

let directory = "";

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "session-store-"));
});

afterEach(async () => {
  directory = "";
});

function filePath(): string {
  return join(directory, "data", "sessions.json");
}

/** Write a raw file where the store expects it, creating the parent first. */
async function writeRawFile(contents: string): Promise<void> {
  await mkdir(dirname(filePath()), { recursive: true });
  await writeFile(filePath(), contents, "utf8");
}

function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "session-1",
    model: "llama3",
    startedAt: 1_000,
    endedAt: 2_000,
    transcript: [
      { role: "interviewer", text: "Tell me about testing." },
      { role: "candidate", text: "I write tests first." },
    ],
    ...overrides,
  };
}

describe("FileSessionStore", () => {
  it("starts empty when the file does not exist", async () => {
    const store = new FileSessionStore(filePath());

    await expect(store.list()).resolves.toEqual([]);
    await expect(store.get("session-1")).resolves.toBeUndefined();
  });

  it("saves a session and reads it back", async () => {
    const store = new FileSessionStore(filePath());
    const saved = record();

    await store.save(saved);

    const [summary] = await store.list();
    expect(summary.id).toBe("session-1");
    expect(summary.role).toBe("Interview");
    expect(summary.turnCount).toBe(1);
    expect(summary.hasReport).toBe(false);

    const fetched = await store.get("session-1");
    expect(fetched?.transcript).toEqual(saved.transcript);
  });

  it("encrypts the transcript on disk and reads it back", async () => {
    const codec = createEncryptedCodec({
      isEncryptionAvailable: () => true,
      encryptString: (plaintext) =>
        Buffer.from(plaintext.split("").reverse().join(""), "utf8"),
      decryptString: (encrypted) =>
        encrypted.toString("utf8").split("").reverse().join(""),
    });
    const store = new FileSessionStore(filePath(), () => 0, codec);

    await store.save(
      record({
        transcript: [{ role: "candidate", text: "I led the migration" }],
      }),
    );

    const raw = await readFile(filePath(), "utf8");
    expect(raw).not.toContain("I led the migration");

    const reopened = new FileSessionStore(filePath(), () => 0, codec);
    expect((await reopened.get("session-1"))?.transcript?.[0]?.text).toBe(
      "I led the migration",
    );
  });

  it("reads a legacy plaintext history with an encrypted codec", async () => {
    const codec = createEncryptedCodec({
      isEncryptionAvailable: () => true,
      encryptString: (plaintext) => Buffer.from(plaintext, "utf8"),
      decryptString: (encrypted) => encrypted.toString("utf8"),
    });
    await writeRawFile(
      JSON.stringify({ version: 1, sessions: [record({ id: "legacy" })] }),
    );

    const store = new FileSessionStore(filePath(), () => 0, codec);
    expect((await store.list()).map((entry) => entry.id)).toEqual(["legacy"]);
  });

  it("replaces an existing session with the same id instead of duplicating", async () => {
    const store = new FileSessionStore(filePath());

    await store.save(record({ model: "first" }));
    await store.save(record({ model: "second" }));

    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0].model).toBe("second");
  });

  it("lists the most recently ended session first", async () => {
    const store = new FileSessionStore(filePath());

    await store.save(record({ id: "older", endedAt: 1_000 }));
    await store.save(record({ id: "newer", endedAt: 9_000 }));

    const list = await store.list();
    expect(list.map((entry) => entry.id)).toEqual(["newer", "older"]);
  });

  it("projects the report role and overall score into the summary", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(
      record({
        report: {
          role: "Backend engineer",
          summary: "Solid.",
          overall: 4,
          level: "mid",
          competencies: [],
          uncoveredMustCover: [],
        },
      }),
    );

    const [summary] = await store.list();
    expect(summary.role).toBe("Backend engineer");
    expect(summary.overall).toBe(4);
    expect(summary.hasReport).toBe(true);
  });

  it("removes a session by id", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record({ id: "keep" }));
    await store.save(record({ id: "drop" }));

    await store.remove("drop");

    const list = await store.list();
    expect(list.map((entry) => entry.id)).toEqual(["keep"]);
  });

  it("removing an unknown id changes nothing and does not throw", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record());

    await expect(store.remove("missing")).resolves.toBeUndefined();
    await expect(store.list()).resolves.toHaveLength(1);
  });

  it("serializes the store to disk so a restart sees the sessions", async () => {
    const first = new FileSessionStore(filePath());
    await first.save(record());

    // A fresh store instance stands in for the app restarting: it reads the
    // same file from scratch.
    const second = new FileSessionStore(filePath());
    await expect(second.list()).resolves.toHaveLength(1);
  });

  it("quarantines a damaged file instead of overwriting it", async () => {
    const store = new FileSessionStore(filePath(), () => 0);
    await store.save(record());
    await writeRawFile("{ this is not json");

    const reopened = new FileSessionStore(filePath(), () => 0);
    const error = await reopened.list().then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(SessionStoreError);
    // The damaged file was moved aside, not deleted, so nothing is lost.
    const { readdir } = await import("node:fs/promises");
    const files = await readdir(join(directory, "data"));
    expect(files).toContain("sessions.json.damaged-0");
  });

  it("refuses to read a file written by a newer version", async () => {
    await writeRawFile(JSON.stringify({ version: 999, sessions: [] }));
    const store = new FileSessionStore(filePath());

    const error = await store.list().then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(SessionStoreError);
  });

  it("rejects a record that is missing required fields", async () => {
    await writeRawFile(
      JSON.stringify({ version: 1, sessions: [{ id: "x" }] }),
    );
    const store = new FileSessionStore(filePath());

    const error = await store.get("x").then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(SessionStoreError);
  });

  it("writes the file with a 0o600 mode on POSIX", async () => {
    if (process.platform === "win32") {
      return;
    }
    const store = new FileSessionStore(filePath());
    await store.save(record());

    const { stat } = await import("node:fs/promises");
    const stats = await stat(filePath());
    expect(stats.mode & 0o777).toBe(0o600);
  });

  it("lists summaries with their records from a single read", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record({ id: "older", endedAt: 1_000 }));
    await store.save(
      record({
        id: "newer",
        endedAt: 9_000,
        rubricVersionId: "rubric-v2",
        report: {
          role: "Backend engineer",
          level: "mid",
          summary: "Strong",
          overall: 4,
          competencies: [],
          uncoveredMustCover: [],
        },
      }),
    );

    const entries = await store.listWithRecords();

    expect(entries.map((entry) => entry.summary.id)).toEqual(["newer", "older"]);
    expect(entries[0]?.record.rubricVersionId).toBe("rubric-v2");
    expect(entries[0]?.summary.role).toBe("Backend engineer");
    expect(entries[0]?.summary.overall).toBe(4);
    expect(entries[0]?.summary.hasReport).toBe(true);
    expect(entries[0]?.summary.turnCount).toBe(1);
    expect(entries[1]?.record.transcript).toHaveLength(2);
  });

  it("reads the file once for the whole library, not once per session", async () => {
    const seeding = new FileSessionStore(filePath());
    for (let index = 0; index < 5; index += 1) {
      await seeding.save(record({ id: `session-${index}`, endedAt: index }));
    }

    // `read` is private, so it is counted on the prototype and restored after.
    const proto = FileSessionStore.prototype as unknown as {
      read: () => Promise<unknown>;
    };
    const original = proto.read;
    let reads = 0;
    proto.read = function (this: unknown) {
      reads += 1;
      return original.call(this);
    };

    try {
      const entries = await new FileSessionStore(filePath()).listWithRecords();

      expect(entries).toHaveLength(5);
      expect(reads).toBe(1);
    } finally {
      proto.read = original;
    }
  });

  it("returns an empty list from one read when the file does not exist", async () => {
    const store = new FileSessionStore(filePath());

    expect(await store.listWithRecords()).toEqual([]);
  });

  it("refuses a transcript over the line cap without touching the file", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record({ id: "kept" }));

    const oversized = record({
      id: "oversized",
      transcript: Array.from({ length: 2_001 }, () => ({
        role: "candidate" as const,
        text: "answer",
      })),
    });

    await expect(store.save(oversized)).rejects.toMatchObject({
      problem: { code: "too-large" },
    });
    expect((await store.list()).map((entry) => entry.id)).toEqual(["kept"]);
  });

  it("refuses a single transcript line over the text cap", async () => {
    const store = new FileSessionStore(filePath());

    await expect(
      store.save(
        record({
          transcript: [{ role: "candidate", text: "x".repeat(10_001) }],
        }),
      ),
    ).rejects.toMatchObject({ problem: { code: "too-large" } });
    expect(await store.list()).toEqual([]);
  });

  it("refuses invalid timestamps before writing", async () => {
    const store = new FileSessionStore(filePath());

    await expect(
      store.save(record({ startedAt: Number.NaN })),
    ).rejects.toBeInstanceOf(SessionStoreError);
    expect(await store.list()).toEqual([]);
  });

  it("pages the summary library newest first without loading records", async () => {
    const store = new FileSessionStore(filePath());
    for (let index = 0; index < 5; index += 1) {
      await store.save(
        record({
          id: `session-${index}`,
          endedAt: index,
          rubricVersionId: `rubric-${index}`,
        }),
      );
    }

    const first = await store.listPage({ limit: 2 });
    expect(first.summaries.map((entry) => entry.id)).toEqual([
      "session-4",
      "session-3",
    ]);
    expect(first.total).toBe(5);
    expect(first.nextOffset).toBe(2);
    expect(first.summaries[0].rubricVersionId).toBe("rubric-4");

    const second = await store.listPage({ limit: 2, offset: 2 });
    expect(second.summaries.map((entry) => entry.id)).toEqual([
      "session-2",
      "session-1",
    ]);
    expect(second.nextOffset).toBe(4);

    const last = await store.listPage({ limit: 2, offset: 4 });
    expect(last.summaries.map((entry) => entry.id)).toEqual(["session-0"]);
    expect(last.nextOffset).toBeNull();
  });

  it("clamps a page limit to the store's own cap", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record({ id: "only" }));

    const page = await store.listPage({ limit: 10_000 });
    expect(page.summaries).toHaveLength(1);
    expect(page.total).toBe(1);
    expect(page.nextOffset).toBeNull();
  });

  it("refuses a record that fails full shape validation without touching the file", async () => {
    const store = new FileSessionStore(filePath());
    await store.save(record({ id: "kept" }));

    await expect(
      store.save(record({ id: "bad", model: "" })),
    ).rejects.toBeInstanceOf(SessionStoreError);

    expect((await store.list()).map((entry) => entry.id)).toEqual(["kept"]);
  });

  it("refuses a report with malformed nested fields", async () => {
    const store = new FileSessionStore(filePath());

    await expect(
      store.save(
        record({
          report: {
            role: "Backend engineer",
            level: "mid",
            summary: "Strong",
            competencies: [
              {
                competencyId: "api-design",
                competencyName: "API design",
              },
            ],
            uncoveredMustCover: [],
          } as never,
        }),
      ),
    ).rejects.toMatchObject({ problem: { code: "corrupt" } });

    expect(await store.list()).toEqual([]);
  });

  it("does not purge a corrupt history into an empty store", async () => {
    const store = new FileSessionStore(filePath());
    await writeRawFile("{not json");

    await expect(store.purge()).rejects.toBeInstanceOf(SessionStoreError);
    await expect(readFile(filePath(), "utf8")).rejects.toThrow();
  });
});
