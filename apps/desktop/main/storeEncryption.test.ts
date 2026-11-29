import { describe, expect, it } from "vitest";
import {
  createEncryptedCodec,
  encryptedStoreFormat,
  plaintextCodec,
  StoreDecryptionError,
  type SafeStorageLike,
} from "./storeEncryption";

function reverseStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plaintext) =>
      Buffer.from(plaintext.split("").reverse().join(""), "utf8"),
    decryptString: (encrypted) =>
      encrypted.toString("utf8").split("").reverse().join(""),
  };
}

describe("plaintextCodec", () => {
  it("round-trips without changing the file", () => {
    expect(plaintextCodec.decode(plaintextCodec.encode("{\"a\":1}"))).toBe(
      "{\"a\":1}",
    );
  });
});

describe("createEncryptedCodec", () => {
  it("encrypts the transcript and round-trips it", () => {
    const codec = createEncryptedCodec(reverseStorage());
    const plaintext = JSON.stringify({
      sessions: [{ transcript: [{ text: "I led the migration" }] }],
    });

    const raw = codec.encode(plaintext);

    expect(raw).not.toContain("I led the migration");
    expect(JSON.parse(raw).format).toBe(encryptedStoreFormat);
    expect(codec.decode(raw)).toBe(plaintext);
  });

  it("reads a legacy plaintext file", () => {
    const codec = createEncryptedCodec(reverseStorage());
    expect(codec.decode("{\"version\":1,\"sessions\":[]}")).toBe(
      "{\"version\":1,\"sessions\":[]}",
    );
  });

  it("falls back to plaintext when the keychain is unavailable", () => {
    const codec = createEncryptedCodec(reverseStorage(false));
    expect(codec.encode("{\"sessions\":[]}")).toBe("{\"sessions\":[]}");
  });

  it("rejects an encrypted envelope without data", () => {
    const codec = createEncryptedCodec(reverseStorage());
    expect(() => codec.decode(`{"format":"${encryptedStoreFormat}"}`)).toThrow(
      /no data/i,
    );
  });

  it("names a file encrypted with a different device key", () => {
    const raw = createEncryptedCodec(reverseStorage()).encode("{\"a\":1}");
    const otherDevice = createEncryptedCodec({
      isEncryptionAvailable: () => true,
      encryptString: (plaintext) => Buffer.from(plaintext, "utf8"),
      decryptString: () => {
        throw new Error("bad key");
      },
    });

    expect(() => otherDevice.decode(raw)).toThrow(StoreDecryptionError);
  });
});
