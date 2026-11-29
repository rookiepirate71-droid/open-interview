import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assetBytes,
  findAsset,
  parseModelManifest,
} from "./modelManifest";

const valid = {
  version: 1,
  assets: [
    {
      id: "voice",
      label: "Voice",
      kind: "tts",
      version: "1.0.0",
      license: "test",
      files: [
        {
          fileName: "piper/voice.onnx",
          sourceUrl: "https://example.test/voice.onnx",
          sha256: "a".repeat(64),
          sizeBytes: 10,
        },
      ],
    },
  ],
};

describe("parseModelManifest", () => {
  it("accepts the shipped models.json", async () => {
    const manifest = parseModelManifest(
      JSON.parse(await readFile("models.json", "utf8")),
    );
    expect(manifest.assets.length).toBeGreaterThan(0);
    expect(assetBytes(manifest.assets[0])).toBeGreaterThan(0);
    expect(findAsset(manifest, manifest.assets[0].id)).toBeDefined();
  });

  it("rejects a path that escapes the model store", () => {
    const input = structuredClone(valid);
    input.assets[0].files[0].fileName = "../escape.onnx";
    expect(() => parseModelManifest(input)).toThrow(/unsafe file name/);
  });

  it("rejects a bad hash and a non-HTTPS source", () => {
    const badHash = structuredClone(valid);
    badHash.assets[0].files[0].sha256 = "not-a-hash";
    expect(() => parseModelManifest(badHash)).toThrow(/SHA-256/);

    const badUrl = structuredClone(valid);
    badUrl.assets[0].files[0].sourceUrl = "http://example.test/voice.onnx";
    expect(() => parseModelManifest(badUrl)).toThrow(/unsafe source URL/);
  });

  it("rejects duplicate ids and empty file lists", () => {
    const duplicate = structuredClone(valid);
    duplicate.assets.push(structuredClone(duplicate.assets[0]));
    expect(() => parseModelManifest(duplicate)).toThrow(/repeated/);

    const empty = structuredClone(valid);
    empty.assets[0].files = [];
    expect(() => parseModelManifest(empty)).toThrow(/no files/);
  });

  it("allows a loopback HTTP source for the test server", () => {
    const input = structuredClone(valid);
    input.assets[0].files[0].sourceUrl = "http://127.0.0.1:1234/voice.onnx";
    expect(() => parseModelManifest(input)).not.toThrow();
  });
});
