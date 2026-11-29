import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createSafeStorageModelCipher,
  decryptWithKey,
  encryptWithKey,
  type SafeStorageLike,
} from "./modelCipher";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function fakeSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText) => Buffer.from(`wrap:${plainText}`, "utf8"),
    decryptString: (encrypted) => {
      const text = encrypted.toString("utf8");
      if (!text.startsWith("wrap:")) throw new Error("not a wrapped key");
      return text.slice("wrap:".length);
    },
  };
}

describe("encryptWithKey / decryptWithKey", () => {
  const key = Buffer.alloc(32, 5);

  it("round-trips a payload and produces a different ciphertext each time", () => {
    const plain = Buffer.from("model weights");
    const first = encryptWithKey(key, plain);
    const second = encryptWithKey(key, plain);
    expect(first.equals(second)).toBe(false);
    expect(decryptWithKey(key, first)).toEqual(plain);
    expect(decryptWithKey(key, second)).toEqual(plain);
  });

  it("rejects a tampered ciphertext or tag", () => {
    const encrypted = encryptWithKey(key, Buffer.from("model weights"));
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptWithKey(key, tampered)).toThrow();
  });

  it("rejects an unknown format and a wrong key", () => {
    expect(() => decryptWithKey(key, Buffer.from("plain"))).toThrow(/format/);
    const encrypted = encryptWithKey(key, Buffer.from("model weights"));
    expect(() => decryptWithKey(Buffer.alloc(32, 6), encrypted)).toThrow();
  });
});

describe("createSafeStorageModelCipher", () => {
  it("creates an owner-only wrapped key and round-trips a file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-cipher-"));
    directories.push(directory);
    const keyPath = join(directory, "models", "model-key.bin");
    const cipher = createSafeStorageModelCipher({
      safeStorage: fakeSafeStorage(),
      keyPath,
    });

    const encrypted = await cipher.encrypt(Buffer.from("weights"));
    expect(await cipher.decrypt(encrypted)).toEqual(Buffer.from("weights"));

    const wrapped = await readFile(keyPath, "utf8");
    expect(wrapped.startsWith("wrap:")).toBe(true);
    if (process.platform !== "win32") {
      const info = await stat(keyPath);
      expect(info.mode & 0o777).toBe(0o600);
    }
  });

  it("fails closed when the stored key cannot be unwrapped", async () => {
    const directory = await mkdtemp(join(tmpdir(), "open-interview-cipher-"));
    directories.push(directory);
    const keyPath = join(directory, "models", "model-key.bin");
    await mkdir(join(directory, "models"), { recursive: true });
    await writeFile(keyPath, "not-a-wrapped-key");
    const cipher = createSafeStorageModelCipher({
      safeStorage: fakeSafeStorage(),
      keyPath,
    });

    await expect(cipher.encrypt(Buffer.from("weights"))).rejects.toThrow(
      /cannot be read on this device/,
    );
  });

  it("refuses to construct when the OS keychain is unavailable", () => {
    expect(() =>
      createSafeStorageModelCipher({
        safeStorage: {
          ...fakeSafeStorage(),
          isEncryptionAvailable: () => false,
        },
        keyPath: "unused",
      }),
    ).toThrow(/keychain is not available/);
  });
});
