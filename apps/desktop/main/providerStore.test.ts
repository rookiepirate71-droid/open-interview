import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderProfile } from "../../../packages/shared/src/providerChain";
import { ProviderStore, SecretStoreError } from "./providerStore";

const electron = vi.hoisted(() => ({ encryptionAvailable: true }));

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => electron.encryptionAvailable,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (buffer: Buffer) => buffer.toString("utf8"),
  },
}));

const directories: string[] = [];

beforeEach(() => {
  electron.encryptionAvailable = true;
});

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryStore(): Promise<{ store: ProviderStore; filePath: string }> {
  const directory = await mkdtemp(join(tmpdir(), "open-interview-provider-"));
  directories.push(directory);
  const filePath = join(directory, "providers.json");
  return { store: new ProviderStore({ filePath, now: () => 1_000 }), filePath };
}

function sampleProfile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: "groq-main",
    family: "openai-compat",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    capabilities: { llm: true, structuredOutput: "schema", streaming: true },
    models: {},
    dataLeavesDevice: true,
    ...overrides,
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("ProviderStore", () => {
  it("keeps working after the keychain becomes unavailable", async () => {
    const { store } = await temporaryStore();
    const profile = sampleProfile();

    expect((await store.save(profile, "secret-key")).hasKey).toBe(true);

    electron.encryptionAvailable = false;
    const failure = await rejection(store.keyFor(profile.id));
    expect(failure).toBeInstanceOf(SecretStoreError);
    expect((failure as SecretStoreError).problem.code).toBe("keychain-unavailable");
    expect((await store.list()).map((entry) => entry.id)).toEqual([profile.id]);

    electron.encryptionAvailable = true;
    expect(await store.keyFor(profile.id)).toBe("secret-key");
  });

  it("does not read the stored key when the keychain is unavailable", async () => {
    const { store, filePath } = await temporaryStore();
    const profile = sampleProfile();

    await store.save(profile, "secret-key");

    const handle = JSON.parse(await readFile(filePath, "utf8")) as {
      profiles: Array<{ keyRef?: string }>;
    };
    const keyRef = handle.profiles[0]?.keyRef;
    if (keyRef === undefined) {
      throw new Error("Expected the saved profile to reference a stored key");
    }

    await unlink(keyRef);
    electron.encryptionAvailable = false;

    const failure = await rejection(store.keyFor(profile.id));
    expect(failure).toBeInstanceOf(SecretStoreError);
    expect((failure as SecretStoreError).problem.code).toBe("keychain-unavailable");
  });

  it("never persists a caller-supplied keyRef", async () => {
    const { store, filePath } = await temporaryStore();
    const profile = sampleProfile({ keyRef: join(tmpdir(), "outside.key") });

    const saved = await store.save(profile);

    expect(saved.hasKey).toBe(false);
    const handle = JSON.parse(await readFile(filePath, "utf8")) as {
      profiles: Array<{ keyRef?: string }>;
    };
    expect(handle.profiles[0]?.keyRef).toBeUndefined();
  });

  it("refuses to read a key handle outside the app key directory", async () => {
    const { store, filePath } = await temporaryStore();
    const outside = join(dirname(filePath), "outside.key");
    await writeFile(outside, "outside secret", "utf8");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        profiles: [sampleProfile({ keyRef: outside })],
      }),
      "utf8",
    );

    const failure = await rejection(store.keyFor("groq-main"));

    expect(failure).toBeInstanceOf(SecretStoreError);
    expect((failure as SecretStoreError).problem.code).toBe("corrupt");
  });

  it("does not delete a file outside the app key directory", async () => {
    const { store, filePath } = await temporaryStore();
    const outside = join(dirname(filePath), "outside.key");
    await writeFile(outside, "do not delete", "utf8");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        profiles: [sampleProfile({ keyRef: outside })],
      }),
      "utf8",
    );

    const failure = await rejection(store.remove("groq-main"));

    expect(failure).toBeInstanceOf(SecretStoreError);
    expect(await readFile(outside, "utf8")).toBe("do not delete");
  });

  it("drops the stored key after the base URL changes", async () => {
    const { store, filePath } = await temporaryStore();
    await store.save(sampleProfile(), "secret-key");

    const handle = JSON.parse(await readFile(filePath, "utf8")) as {
      profiles: Array<{ keyRef?: string }>;
    };
    const keyRef = handle.profiles[0]?.keyRef;
    if (keyRef === undefined) {
      throw new Error("Expected the saved profile to reference a stored key");
    }

    const saved = await store.save(
      sampleProfile({ baseUrl: "https://api.groq.com/openai/v2" }),
    );

    expect(saved.hasKey).toBe(false);
    await expect(readFile(keyRef, "utf8")).rejects.toThrow();
  });

  it("removes the profile and its stored key", async () => {
    const { store, filePath } = await temporaryStore();
    await store.save(sampleProfile(), "secret-key");

    const handle = JSON.parse(await readFile(filePath, "utf8")) as {
      profiles: Array<{ keyRef?: string }>;
    };
    const keyRef = handle.profiles[0]?.keyRef;
    if (keyRef === undefined) {
      throw new Error("Expected the saved profile to reference a stored key");
    }

    await store.remove("groq-main");

    expect(await store.list()).toEqual([]);
    await expect(readFile(keyRef, "utf8")).rejects.toThrow();
  });
});
