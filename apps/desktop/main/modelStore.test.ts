import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ModelStore } from "./modelStore";
import { decryptWithKey, encryptWithKey, type ModelCipher } from "./modelCipher";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fixture(
  payload: Buffer,
  cipher?: ModelCipher,
): Promise<{
  store: ModelStore;
  root: string;
  requests: string[];
  close: () => Promise<void>;
}> {
  const directory = await mkdtemp(join(tmpdir(), "open-interview-model-"));
  directories.push(directory);
  const root = join(directory, "models");
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.headers.range ?? "full");
    const range = request.headers.range;
    if (range) {
      const match = /bytes=(\d+)-/.exec(range);
      const start = match ? Number(match[1]) : 0;
      response.writeHead(206, {
        "content-type": "application/octet-stream",
        "content-length": payload.length - start,
        "content-range": `bytes ${start}-${payload.length - 1}/${payload.length}`,
      });
      response.end(payload.subarray(start));
      return;
    }
    response.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": payload.length,
    });
    response.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");

  const manifestPath = join(directory, "models.json");
  await writeFile(
    manifestPath,
    JSON.stringify({
      version: 1,
      assets: [
        {
          id: "test-asset",
          label: "Test asset",
          kind: "tts",
          version: "1.0.0",
          license: "test",
          files: [
            {
              fileName: "voice/model.bin",
              sourceUrl: `http://127.0.0.1:${address.port}/model.bin`,
              sha256: hash(payload),
              sizeBytes: payload.length,
            },
          ],
        },
      ],
    }),
  );

  return {
    store: new ModelStore({
      manifestPath,
      rootDir: root,
      ...(cipher ? { cipher } : {}),
    }),
    root,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

describe("ModelStore", () => {
  it("downloads, verifies, and reports the installed asset", async () => {
    const payload = Buffer.from("model-bytes-".repeat(100));
    const { store, root, close } = await fixture(payload);
    try {
      const progress: number[] = [];
      const asset = await store.download("test-asset", {
        onProgress: (update) => progress.push(update.percent),
      });

      expect(asset.installed).toBe(true);
      expect(asset.installedBytes).toBe(payload.length);
      expect(progress.at(-1)).toBe(100);
      expect(await readFile(join(root, "voice", "model.bin"))).toEqual(payload);
      expect(await store.verify("test-asset")).toBe(true);

      const storage = await store.list();
      expect(storage.installedBytes).toBe(payload.length);
      expect(storage.freeBytes).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  it("resumes a partial file with a Range request", async () => {
    const payload = Buffer.from("resume-me-".repeat(100));
    const { store, root, requests, close } = await fixture(payload);
    try {
      await mkdir(join(root, "voice"), { recursive: true });
      await writeFile(join(root, "voice", "model.bin.part"), payload.subarray(0, 10));

      await store.download("test-asset");

      expect(requests.some((range) => range === "bytes=10-")).toBe(true);
      expect(await readFile(join(root, "voice", "model.bin"))).toEqual(payload);
    } finally {
      await close();
    }
  });

  it("rejects a file whose hash does not match and keeps no part", async () => {
    const payload = Buffer.from("good-bytes");
    const { store, root, close } = await fixture(payload);
    try {
      const manifest = await store.manifest();
      manifest.assets[0].files[0].sha256 = hash(Buffer.from("other-bytes"));
      await expect(store.download("test-asset")).rejects.toThrow(/SHA-256/);
      await expect(stat(join(root, "voice", "model.bin"))).rejects.toThrow();
      await expect(
        stat(join(root, "voice", "model.bin.part")),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it("removes the asset and its partial file", async () => {
    const payload = Buffer.from("remove-me".repeat(50));
    const { store, root, close } = await fixture(payload);
    try {
      await store.download("test-asset");
      const storage = await store.remove("test-asset");
      expect(storage.assets[0].installed).toBe(false);
      await expect(stat(join(root, "voice", "model.bin"))).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it("encrypts the installed file and keeps the plaintext out of the store", async () => {
    const key = Buffer.alloc(32, 7);
    const cipher: ModelCipher = {
      encrypt: async (plain) => encryptWithKey(key, plain),
      decrypt: async (encrypted) => decryptWithKey(key, encrypted),
    };
    const payload = Buffer.from("encrypted-model-".repeat(100));
    const { store, root, close } = await fixture(payload, cipher);
    try {
      const asset = await store.download("test-asset");
      expect(asset.installed).toBe(true);
      await expect(stat(join(root, "voice", "model.bin"))).rejects.toThrow();
      const encrypted = await readFile(join(root, "voice", "model.bin.enc"));
      expect(encrypted.equals(payload)).toBe(false);
      expect(encrypted.subarray(0, 4).toString("ascii")).toBe("OIM1");
      expect(await store.verify("test-asset")).toBe(true);
      const storage = await store.list();
      expect(storage.installedBytes).toBe(payload.length);
    } finally {
      await close();
    }
  });

  it("rejects a tampered ciphertext and repairs it on the next download", async () => {
    const key = Buffer.alloc(32, 9);
    const cipher: ModelCipher = {
      encrypt: async (plain) => encryptWithKey(key, plain),
      decrypt: async (encrypted) => decryptWithKey(key, encrypted),
    };
    const payload = Buffer.from("tamper-target-".repeat(100));
    const { store, root, requests, close } = await fixture(payload, cipher);
    try {
      await store.download("test-asset");
      const encryptedPath = join(root, "voice", "model.bin.enc");
      const encrypted = await readFile(encryptedPath);
      encrypted[encrypted.length - 1] ^= 0xff;
      await writeFile(encryptedPath, encrypted);

      expect(await store.verify("test-asset")).toBe(false);

      const before = requests.length;
      await store.download("test-asset");
      expect(requests.length).toBeGreaterThan(before);
      expect(await store.verify("test-asset")).toBe(true);
    } finally {
      await close();
    }
  });

  it("migrates a legacy plaintext install to ciphertext on the next download", async () => {
    const key = Buffer.alloc(32, 11);
    const cipher: ModelCipher = {
      encrypt: async (plain) => encryptWithKey(key, plain),
      decrypt: async (encrypted) => decryptWithKey(key, encrypted),
    };
    const payload = Buffer.from("legacy-plaintext-".repeat(100));
    const plaintext = await fixture(payload);
    try {
      await plaintext.store.download("test-asset");
      const encryptedStore = new ModelStore({
        manifestPath: join(plaintext.root, "..", "models.json"),
        rootDir: plaintext.root,
        cipher,
      });
      const asset = await encryptedStore.download("test-asset");
      expect(asset.installed).toBe(true);
      await expect(stat(join(plaintext.root, "voice", "model.bin"))).rejects.toThrow();
      expect(await encryptedStore.verify("test-asset")).toBe(true);
    } finally {
      await plaintext.close();
    }
  });

  it("removes the ciphertext and metadata", async () => {
    const key = Buffer.alloc(32, 13);
    const cipher: ModelCipher = {
      encrypt: async (plain) => encryptWithKey(key, plain),
      decrypt: async (encrypted) => decryptWithKey(key, encrypted),
    };
    const payload = Buffer.from("remove-encrypted-".repeat(50));
    const { store, root, close } = await fixture(payload, cipher);
    try {
      await store.download("test-asset");
      await store.remove("test-asset");
      await expect(
        stat(join(root, "voice", "model.bin.enc")),
      ).rejects.toThrow();
      await expect(
        stat(join(root, "voice", "model.bin.enc.meta")),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });
});
