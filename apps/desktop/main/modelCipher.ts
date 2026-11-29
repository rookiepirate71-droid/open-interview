/* ============================================================================
   At-rest encryption for downloaded model files.
   ----------------------------------------------------------------------------
   A 32-byte key is generated once, wrapped with Electron `safeStorage` (DPAPI on
   Windows, Keychain on macOS, libsecret on Linux), and stored owner-only. Each
   file is encrypted with AES-256-GCM, so a modified ciphertext fails the auth
   tag instead of being loaded as a model.

   The key is never written in plaintext and never leaves the device. If the
   key file cannot be unwrapped, the store fails closed rather than replacing
   the key and silently orphaning every installed model.
   ========================================================================== */

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type ModelCipher = {
  encrypt(plain: Buffer): Promise<Buffer>;
  decrypt(encrypted: Buffer): Promise<Buffer>;
};

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

const magic = Buffer.from("OIM1", "ascii");
const ivBytes = 12;
const tagBytes = 16;
const keyBytes = 32;
const headerBytes = magic.length + ivBytes + tagBytes;

/** Exposed for the tamper test and for a future key-rotation tool. */
export function encryptWithKey(key: Buffer, plain: Buffer): Buffer {
  if (key.length !== keyBytes) {
    throw new Error("The model key must be 32 bytes");
  }
  const iv = randomBytes(ivBytes);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([magic, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptWithKey(key: Buffer, payload: Buffer): Buffer {
  if (key.length !== keyBytes) {
    throw new Error("The model key must be 32 bytes");
  }
  if (payload.length < headerBytes || !payload.subarray(0, magic.length).equals(magic)) {
    throw new Error("The encrypted model file has an unknown format");
  }
  const iv = payload.subarray(magic.length, magic.length + ivBytes);
  const tag = payload.subarray(
    magic.length + ivBytes,
    magic.length + ivBytes + tagBytes,
  );
  const ciphertext = payload.subarray(headerBytes);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  // `final()` throws when the ciphertext or tag was modified.
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function loadOrCreateKey(
  safeStorage: SafeStorageLike,
  keyPath: string,
): Promise<Buffer> {
  try {
    const wrapped = await readFile(keyPath);
    const hex = safeStorage.decryptString(wrapped);
    const key = Buffer.from(hex, "hex");
    if (key.length !== keyBytes) {
      throw new Error("The stored model key has an invalid length");
    }
    return key;
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: string }).code
        : undefined;
    if (code !== "ENOENT") {
      throw new Error(
        "The model encryption key cannot be read on this device. Installed models are unavailable; remove the model store and download them again.",
      );
    }
  }

  const key = randomBytes(keyBytes);
  await mkdir(dirname(keyPath), { recursive: true, mode: 0o700 });
  await writeFile(keyPath, safeStorage.encryptString(key.toString("hex")), {
    mode: 0o600,
  });
  return key;
}

/**
 * Creates a cipher backed by a safeStorage-wrapped key. The key is loaded on
 * first use, so constructing the store does not touch the keychain.
 */
export function createSafeStorageModelCipher({
  safeStorage,
  keyPath,
}: {
  safeStorage: SafeStorageLike;
  keyPath: string;
}): ModelCipher {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("The OS keychain is not available");
  }
  let keyPromise: Promise<Buffer> | undefined;
  const key = () => {
    keyPromise ??= loadOrCreateKey(safeStorage, keyPath);
    return keyPromise;
  };
  return {
    async encrypt(plain) {
      return encryptWithKey(await key(), plain);
    },
    async decrypt(encrypted) {
      return decryptWithKey(await key(), encrypted);
    },
  };
}
