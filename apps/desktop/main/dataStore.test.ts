import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FileRubricStore, defaultStorePath } from "./dataStore";
import { backendEngineerRubric } from "../../../packages/rubrics/src/templates/backendEngineer";

const directories: string[] = [];

async function temporaryStore(): Promise<FileRubricStore> {
  const directory = await mkdtemp(join(tmpdir(), "open-interview-store-"));
  directories.push(directory);
  return new FileRubricStore(defaultStorePath(directory));
}

async function temporaryStoreWithPath(): Promise<{
  store: FileRubricStore;
  filePath: string;
}> {
  const directory = await mkdtemp(join(tmpdir(), "open-interview-store-"));
  directories.push(directory);
  const filePath = defaultStorePath(directory);
  return { store: new FileRubricStore(filePath), filePath };
}

/**
 * A library at capacity with every rubric approved. Seeding the file keeps the
 * setup proportional to the assertion: building this state through
 * saveDraft + approve rewrites the whole document 100 times, which does not
 * fit inside the test timeout on a loaded Windows machine.
 */
async function storeAtApprovedCapacity(): Promise<FileRubricStore> {
  const { store, filePath } = await temporaryStoreWithPath();
  const at = 1_700_000_000_000;
  const rubrics = Array.from({ length: 50 }, (_, index) => {
    const rubricId = `rubric-${index}`;
    return {
      id: rubricId,
      name: `Rubric ${index}`,
      createdAt: at,
      updatedAt: at,
      versions: [
        {
          id: `version-${index}`,
          rubricId,
          version: 1,
          rubric: backendEngineerRubric,
          sources: [],
          approved: true,
          createdAt: at,
          issues: [],
        },
      ],
    };
  });
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify({ version: 1, rubrics }), "utf8");
  return store;
}

/**
 * Windows can hold a directory handle for a few milliseconds after a write, so
 * a recursive remove can fail with ENOTEMPTY/EBUSY even though the test is
 * done. Retry those transients a bounded number of times; anything else, or a
 * directory that stays stuck, still fails the teardown.
 */
async function removeTemporaryDirectory(directory: string): Promise<void> {
  const transient = new Set(["ENOTEMPTY", "EBUSY", "EPERM", "EACCES"]);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt >= 4 || !transient.has(code)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(removeTemporaryDirectory));
});

function draft(name = "Payments engineer") {
  return {
    name,
    rubric: backendEngineerRubric,
    sources: [
      {
        competencyId: "problem-solving",
        spanText: "- Design services that process orders reliably",
        startOffset: 10,
        endOffset: 60,
        inferred: false,
      },
      { competencyId: "system-design", spanText: "", inferred: true },
    ],
    sourceText: "the whole posting",
    sourceHash: "abc123",
    issues: ["bias screen flagged culture fit"],
  };
}

describe("rubric store", () => {
  it("starts empty", async () => {
    expect(await (await temporaryStore()).list()).toEqual([]);
  });

  it("falls back to the rubric's own name when the name is absent", async () => {
    const store = await temporaryStore();

    const saved = await store.saveDraft({
      ...draft(),
      name: undefined as unknown as string,
    });

    expect((await store.list())[0]?.name).toBe(saved.rubric.role);
  });

  it("falls back to the rubric's own name for a blank or non-string name", async () => {
    const store = await temporaryStore();

    const blank = await store.saveDraft({ ...draft(), name: "   " });
    const nonString = await store.saveDraft({
      ...draft(),
      name: { evil: true } as unknown as string,
    });

    expect((await store.get(blank.id))?.rubric.role).toBe(blank.rubric.role);
    expect((await store.get(nonString.id))?.rubric.role).toBe(nonString.rubric.role);
    const names = (await store.list()).map((entry) => entry.name);
    expect(names).toEqual([blank.rubric.role]);
  });

  it("keeps a draft unapproved until someone approves it", async () => {
    const store = await temporaryStore();
    const saved = await store.saveDraft(draft());

    expect(saved.approved).toBe(false);
    expect(saved.version).toBe(1);
    expect(await store.latestApproved()).toBeUndefined();
    expect(await store.list()).toEqual([
      expect.objectContaining({ name: "Payments engineer", approved: false, competencyCount: 3 }),
    ]);
  });

  it("approves one version at a time and finds it as the latest", async () => {
    const store = await temporaryStore();
    const first = await store.saveDraft(draft());
    await store.approve(first.id);
    const second = await store.saveDraft(draft());

    const approved = await store.latestApproved();
    expect(approved?.id).toBe(first.id);
    expect(approved?.approved).toBe(true);

    await store.approve(second.id);
    const latest = await store.latestApproved();
    expect(latest?.id).toBe(second.id);
    expect((await store.get(first.id))?.approved).toBe(false);
  });

  it("adds a version to an existing rubric rather than duplicating it", async () => {
    const store = await temporaryStore();
    await store.saveDraft(draft());
    const second = await store.saveDraft(draft());

    expect(second.version).toBe(2);
    expect(second.rubricId).toBe((await store.get(second.id))?.rubricId);
    expect(await store.list()).toHaveLength(1);
  });

  it("keeps two different rubrics apart", async () => {
    const store = await temporaryStore();
    await store.saveDraft(draft("Payments engineer"));
    await store.saveDraft(draft("Data engineer"));

    expect((await store.list()).map((entry) => entry.name).sort()).toEqual([
      "Data engineer",
      "Payments engineer",
    ]);
  });

  it("carries provenance so a report can be audited", async () => {
    const store = await temporaryStore();
    const saved = await store.saveDraft(draft());

    expect(saved.sourceHash).toBe("abc123");
    expect(saved.sourceText).toBe("the whole posting");
    expect(saved.issues).toEqual(["bias screen flagged culture fit"]);
    expect(saved.sources).toHaveLength(2);
    expect(saved.sources[0]).toMatchObject({ startOffset: 10, inferred: false });
    expect(saved.sources[1]).toMatchObject({ inferred: true });
  });

  it("summarises seniority and profile from the rubric", async () => {
    const store = await temporaryStore();
    await store.saveDraft({
      name: "Senior backend",
      rubric: {
        ...backendEngineerRubric,
        seniority: {
          band: "senior",
          level: "senior",
          title: "Senior Backend Engineer",
          terms: ["senior"],
        },
        profile: { id: "backend-engineer", version: 1, confidence: 0.8 },
      },
      sources: [],
    });

    expect((await store.list())[0]).toMatchObject({
      seniorityBand: "senior",
      profileId: "backend-engineer",
    });
  });

  it("returns nothing for a version that does not exist", async () => {
    const store = await temporaryStore();

    expect(await store.get("missing")).toBeUndefined();
    await expect(store.approve("missing")).rejects.toThrow("no longer exists");
  });

  it("refuses to overwrite a damaged store and keeps the file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-store-"));
    directories.push(directory);
    const path = defaultStorePath(directory);
    const store = new FileRubricStore(path);

    const { mkdir, writeFile, readdir, readFile: readText } = await import(
      "node:fs/promises"
    );
    await mkdir(join(directory, "data"), { recursive: true });
    await writeFile(path, "{ not json", "utf8");

    await expect(store.list()).rejects.toThrow("damaged");
    await expect(store.saveDraft(draft())).rejects.toThrow("damaged");

    const entries = await readdir(join(directory, "data"));
    const quarantined = entries.filter((entry) => entry.includes("damaged"));
    expect(quarantined).toHaveLength(1);
    expect(
      await readText(join(directory, "data", quarantined[0]), "utf8"),
    ).toBe("{ not json");
    expect(entries).not.toContain("rubrics.json");
  });

  it("refuses a store written by a newer version of the app", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-store-"));
    directories.push(directory);
    const path = defaultStorePath(directory);
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(join(directory, "data"), { recursive: true });
    await writeFile(path, JSON.stringify({ version: 99, rubrics: [] }), "utf8");

    await expect(new FileRubricStore(path).list()).rejects.toThrow(
      "newer version",
    );
  });

  it("reads a store written before the file had a version", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-store-"));
    directories.push(directory);
    const path = defaultStorePath(directory);
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(join(directory, "data"), { recursive: true });
    await writeFile(
      path,
      JSON.stringify({
        rubrics: [
          {
            id: "r1",
            name: "Legacy",
            createdAt: 0,
            updatedAt: 0,
            versions: [
              {
                id: "v1",
                rubricId: "r1",
                version: 1,
                rubric: backendEngineerRubric,
                sources: [],
                approved: true,
                createdAt: 0,
                issues: [],
              },
            ],
          },
        ],
      }),
      "utf8",
    );

    const store = new FileRubricStore(path);

    expect(await store.list()).toEqual([
      expect.objectContaining({ id: "r1", versionId: "v1", approved: true }),
    ]);
  });

  it("does not lose a write when two saves overlap", async () => {
    const store = await temporaryStore();

    await Promise.all([
      store.saveDraft(draft("First")),
      store.saveDraft(draft("Second")),
    ]);

    const listed = await store.list();
    expect(listed.map((entry) => entry.name).sort()).toEqual(["First", "Second"]);
    for (const entry of listed) {
      expect(await store.get(entry.versionId)).toBeDefined();
    }
  });

  it("summarises the approved version even when a newer draft exists", async () => {
    const store = await temporaryStore();
    const first = await store.saveDraft(draft());
    await store.approve(first.id);
    const second = await store.saveDraft(draft());

    const [summary] = await store.list();
    // The candidate can still interview against the approved version, so the
    // summary points at it rather than at the draft that was just saved.
    expect(summary.versionId).toBe(first.id);
    expect(summary.approved).toBe(true);
    expect(await store.latestApproved()).toMatchObject({ id: first.id });
    expect((await store.get(second.id))?.version).toBe(2);
  });

  it("summarises the newest version when nothing is approved", async () => {
    const store = await temporaryStore();
    await store.saveDraft(draft());
    const second = await store.saveDraft(draft());

    const [summary] = await store.list();
    expect(summary.versionId).toBe(second.id);
    expect(summary.approved).toBe(false);
  });

  it("removes a rubric and everything under it", async () => {
    const store = await temporaryStore();
    const saved = await store.saveDraft(draft());
    await store.remove(saved.rubricId);

    expect(await store.list()).toEqual([]);
    expect(await store.get(saved.id)).toBeUndefined();
  });

  it("refuses to evict an approved rubric when the library is full", async () => {
    const store = await storeAtApprovedCapacity();

    await expect(store.saveDraft(draft("One too many"))).rejects.toThrow(
      /library is full/i,
    );

    const listed = await store.list();
    expect(listed).toHaveLength(50);
    expect(listed.map((entry) => entry.name)).not.toContain("One too many");
  });

  it("does not overwrite a valid-JSON store that is not an object", async () => {
    const { store, filePath } = await temporaryStoreWithPath();
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, "[]", "utf8");

    await expect(store.list()).rejects.toThrow(/not in a format/i);
    expect(await readFile(filePath, "utf8")).toBe("[]");
  });

  it("does not purge a corrupt store into an empty library", async () => {
    const { store, filePath } = await temporaryStoreWithPath();
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, "[]", "utf8");

    await expect(store.purge()).rejects.toThrow(/not in a format/i);
    expect(await readFile(filePath, "utf8")).toBe("[]");
  });
});