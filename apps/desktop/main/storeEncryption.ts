/**
 * File codecs for the local stores.
 *
 * The session store holds transcripts and reports, so it is encrypted with the
 * OS keychain when one is available. The rubric store contains job postings,
 * not candidate answers, and is left as JSON.
 */

export const encryptedStoreFormat = "open-interview-encrypted-v1";

export type StoreCodec = {
  encode(plaintext: string): string;
  decode(raw: string): string;
};

/** Used by tests and by stores that do not hold candidate data. */
export const plaintextCodec: StoreCodec = {
  encode: (plaintext) => plaintext,
  decode: (raw) => raw,
};

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plaintext: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

/** A file encrypted with a key this device does not have. */
export class StoreDecryptionError extends Error {
  constructor() {
    super("The store was encrypted with a different device key.");
    this.name = "StoreDecryptionError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Wrap a store file in a device-bound key.
 *
 * When the OS keychain is unavailable the codec falls back to plaintext so the
 * app still works; the caller is responsible for telling the user. A file
 * encrypted on one device cannot be decrypted on another, by design.
 */
export function createEncryptedCodec(storage: SafeStorageLike): StoreCodec {
  return {
    encode(plaintext) {
      if (!storage.isEncryptionAvailable()) {
        return plaintext;
      }
      const data = storage.encryptString(plaintext);
      return JSON.stringify({
        format: encryptedStoreFormat,
        data: data.toString("base64"),
      });
    },
    decode(raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Legacy plaintext is valid JSON; anything else is handled by the
        // store's existing corruption path.
        return raw;
      }
      if (!isRecord(parsed) || parsed.format !== encryptedStoreFormat) {
        return raw;
      }
      if (typeof parsed.data !== "string") {
        throw new Error("Encrypted store has no data");
      }
      try {
        return storage.decryptString(Buffer.from(parsed.data, "base64"));
      } catch {
        throw new StoreDecryptionError();
      }
    },
  };
}
