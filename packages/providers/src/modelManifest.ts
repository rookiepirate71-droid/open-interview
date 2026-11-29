/* ============================================================================
   The downloadable model manifest.
   ----------------------------------------------------------------------------
   `models.json` is data, not code: a URL, a size, and a SHA-256 for every file.
   Nothing is downloaded unless the hash is known, and nothing is used unless
   the hash matches. The manifest is validated before any file is touched.
   ========================================================================== */

export type ModelAssetKind = "tts" | "stt" | "llm";

export type ModelFile = {
  /** Relative to the model store root. Never absolute, never contains `..`. */
  fileName: string;
  sourceUrl: string;
  /** Lowercase hexadecimal SHA-256 of the complete file. */
  sha256: string;
  sizeBytes: number;
};

export type ModelAsset = {
  id: string;
  label: string;
  kind: ModelAssetKind;
  version: string;
  license: string;
  files: ModelFile[];
};

export type ModelManifest = {
  version: 1;
  assets: ModelAsset[];
};

export type ModelFileView = {
  fileName: string;
  sizeBytes: number;
  installed: boolean;
  /** True when the file exists at the expected size. Hash is checked on use. */
  verified: boolean;
};

export type ModelAssetView = {
  id: string;
  label: string;
  kind: ModelAssetKind;
  version: string;
  license: string;
  sizeBytes: number;
  installedBytes: number;
  installed: boolean;
  files: ModelFileView[];
};

export type ModelStorageView = {
  rootDir: string;
  installedBytes: number;
  freeBytes: number;
  assets: ModelAssetView[];
};

export type ModelDownloadProgress = {
  assetId: string;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
};

const kinds = new Set<ModelAssetKind>(["tts", "stt", "llm"]);
const sha256Pattern = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeRelativePath(value: string): boolean {
  if (!value.trim() || value.startsWith("/") || value.startsWith("\\")) {
    return false;
  }
  if (/^[A-Za-z]:/.test(value)) return false;
  return !value.split(/[\\/]/).some((part) => part === ".." || part === "");
}

function safeSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    // The test server is loopback. A production manifest must use HTTPS.
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

/**
 * Validates every field before a download starts. A manifest with a bad hash
 * or a path traversal is rejected whole, rather than partially trusted.
 */
export function parseModelManifest(input: unknown): ModelManifest {
  if (!isRecord(input) || input.version !== 1 || !Array.isArray(input.assets)) {
    throw new Error("models.json is not a version 1 manifest");
  }

  const ids = new Set<string>();
  const assets = input.assets.map((raw, index): ModelAsset => {
    if (!isRecord(raw)) {
      throw new Error(`models.json asset ${index + 1} is not an object`);
    }
    const id = raw.id;
    const label = raw.label;
    const kind = raw.kind;
    const version = raw.version;
    const license = raw.license;
    if (typeof id !== "string" || !id.trim()) {
      throw new Error(`models.json asset ${index + 1} has no id`);
    }
    if (ids.has(id)) throw new Error(`models.json asset id "${id}" is repeated`);
    ids.add(id);
    if (typeof label !== "string" || !label.trim()) {
      throw new Error(`models.json asset "${id}" has no label`);
    }
    if (typeof kind !== "string" || !kinds.has(kind as ModelAssetKind)) {
      throw new Error(`models.json asset "${id}" has an unknown kind`);
    }
    if (typeof version !== "string" || !version.trim()) {
      throw new Error(`models.json asset "${id}" has no version`);
    }
    if (typeof license !== "string" || !license.trim()) {
      throw new Error(`models.json asset "${id}" has no license`);
    }
    if (!Array.isArray(raw.files) || raw.files.length === 0) {
      throw new Error(`models.json asset "${id}" has no files`);
    }

    const fileNames = new Set<string>();
    const files = raw.files.map((rawFile, fileIndex): ModelFile => {
      if (!isRecord(rawFile)) {
        throw new Error(`models.json asset "${id}" file ${fileIndex + 1} is not an object`);
      }
      const fileName = rawFile.fileName;
      const sourceUrl = rawFile.sourceUrl;
      const sha256 = rawFile.sha256;
      const sizeBytes = rawFile.sizeBytes;
      if (typeof fileName !== "string" || !safeRelativePath(fileName)) {
        throw new Error(`models.json asset "${id}" has an unsafe file name`);
      }
      if (fileNames.has(fileName)) {
        throw new Error(`models.json asset "${id}" repeats "${fileName}"`);
      }
      fileNames.add(fileName);
      if (typeof sourceUrl !== "string" || !safeSourceUrl(sourceUrl)) {
        throw new Error(`models.json asset "${id}" has an unsafe source URL`);
      }
      if (typeof sha256 !== "string" || !sha256Pattern.test(sha256)) {
        throw new Error(`models.json asset "${id}" has an invalid SHA-256`);
      }
      if (
        typeof sizeBytes !== "number" ||
        !Number.isSafeInteger(sizeBytes) ||
        sizeBytes <= 0
      ) {
        throw new Error(`models.json asset "${id}" has an invalid size`);
      }
      return { fileName, sourceUrl, sha256, sizeBytes };
    });

    return {
      id,
      label,
      kind: kind as ModelAssetKind,
      version,
      license,
      files,
    };
  });

  return { version: 1, assets };
}

export function assetBytes(asset: ModelAsset): number {
  return asset.files.reduce((total, file) => total + file.sizeBytes, 0);
}

export function findAsset(
  manifest: ModelManifest,
  id: string,
): ModelAsset | undefined {
  return manifest.assets.find((asset) => asset.id === id);
}
