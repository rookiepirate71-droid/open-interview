/* ============================================================================
   Download, verify, cache, and remove model files.
   ----------------------------------------------------------------------------
   A transfer is resumable: the incomplete file is kept as `.part` and the next
   attempt sends a Range request from its current size. The completed file is
   only renamed into place after its SHA-256 matches the manifest, so a corrupt
   or truncated download is never treated as installed.

   The store never decides which model to use. It only answers "what is on
   disk", "how big is it", "how much room is left", and "download or remove
   this asset".
   ========================================================================== */

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { createReadStream } from "node:fs";
import { once } from "node:events";
import {
  mkdir,
  readFile,
  rename,
  stat,
  statfs,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  assetBytes,
  findAsset,
  parseModelManifest,
  type ModelAsset,
  type ModelAssetView,
  type ModelDownloadProgress,
  type ModelManifest,
  type ModelStorageView,
} from "../../../packages/providers/src/modelManifest";
import type { ModelCipher } from "./modelCipher";

export type { ModelDownloadProgress } from "../../../packages/providers/src/modelManifest";

type ModelStoreOptions = {
  manifestPath: string;
  rootDir: string;
  fetcher?: typeof fetch;
  /**
   * When present, installed files are encrypted at rest. Without it the store
   * keeps the plaintext behavior used by the unit tests and by a device whose
   * OS keychain is unavailable.
   */
  cipher?: ModelCipher;
};

type EncryptedFileMeta = {
  version: 1;
  plainSizeBytes: number;
  sha256: string;
};

/** 16 MB of headroom so a download cannot fill the disk exactly to zero. */
const freeSpaceMarginBytes = 16 * 1024 * 1024;

export class ModelStore {
  private cachedManifest: ModelManifest | undefined;
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: ModelStoreOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async manifest(): Promise<ModelManifest> {
    if (!this.cachedManifest) {
      const raw = await readFile(this.options.manifestPath, "utf8");
      this.cachedManifest = parseModelManifest(JSON.parse(raw));
    }
    return this.cachedManifest;
  }

  private filePath(fileName: string): string {
    const target = resolve(this.options.rootDir, fileName);
    const relation = relative(this.options.rootDir, target);
    if (!relation || relation.startsWith("..") || isAbsolute(relation)) {
      throw new Error(`model file "${fileName}" escapes the model store`);
    }
    return target;
  }

  private encryptedPath(fileName: string): string {
    return `${this.filePath(fileName)}.enc`;
  }

  private metaPath(fileName: string): string {
    return `${this.filePath(fileName)}.enc.meta`;
  }

  private async readMeta(
    fileName: string,
  ): Promise<EncryptedFileMeta | undefined> {
    try {
      const parsed = JSON.parse(
        await readFile(this.metaPath(fileName), "utf8"),
      ) as Partial<EncryptedFileMeta>;
      if (
        parsed.version !== 1 ||
        typeof parsed.plainSizeBytes !== "number" ||
        typeof parsed.sha256 !== "string"
      ) {
        return undefined;
      }
      return {
        version: 1,
        plainSizeBytes: parsed.plainSizeBytes,
        sha256: parsed.sha256,
      };
    } catch {
      return undefined;
    }
  }

  private async hashBuffer(bytes: Buffer): Promise<string> {
    return createHash("sha256").update(bytes).digest("hex");
  }

  /**
   * Cheap installed check for the UI. A legacy plaintext file still counts so
   * an upgrade does not hide models that were downloaded before encryption.
   */
  private async isInstalled(
    file: { fileName: string; sizeBytes: number },
  ): Promise<boolean> {
    if ((await this.sizeOf(this.filePath(file.fileName))) === file.sizeBytes) {
      return true;
    }
    if (!this.options.cipher) return false;
    const meta = await this.readMeta(file.fileName);
    if (
      !meta ||
      meta.plainSizeBytes !== file.sizeBytes ||
      (await this.sizeOf(this.encryptedPath(file.fileName))) === undefined
    ) {
      return false;
    }
    return true;
  }

  /** Full integrity check: decrypt when needed and hash the plaintext. */
  private async verifyFile(file: {
    fileName: string;
    sizeBytes: number;
    sha256: string;
  }): Promise<boolean> {
    const target = this.filePath(file.fileName);
    if ((await this.sizeOf(target)) === file.sizeBytes) {
      return (await this.hashOf(target)) === file.sha256;
    }
    if (!this.options.cipher) return false;
    const meta = await this.readMeta(file.fileName);
    if (!meta || meta.plainSizeBytes !== file.sizeBytes || meta.sha256 !== file.sha256) {
      return false;
    }
    try {
      const encrypted = await readFile(this.encryptedPath(file.fileName));
      const plain = await this.options.cipher.decrypt(encrypted);
      if (plain.length !== file.sizeBytes) return false;
      return (await this.hashBuffer(plain)) === file.sha256;
    } catch {
      return false;
    }
  }

  private async removeInstalled(fileName: string): Promise<void> {
    await unlink(this.filePath(fileName)).catch(() => undefined);
    await unlink(this.encryptedPath(fileName)).catch(() => undefined);
    await unlink(this.metaPath(fileName)).catch(() => undefined);
    await unlink(`${this.encryptedPath(fileName)}.part`).catch(() => undefined);
    await unlink(`${this.metaPath(fileName)}.part`).catch(() => undefined);
  }

  /**
   * Encrypts a verified plaintext source (a completed `.part` or a legacy
   * plaintext install), writes the ciphertext and its metadata atomically, and
   * removes the source. The metadata is what makes a cheap installed check
   * possible without decrypting a 63 MB file on every list.
   */
  private async encryptAndInstall(
    file: { fileName: string; sizeBytes: number; sha256: string },
    sourcePath: string,
  ): Promise<void> {
    const cipher = this.options.cipher;
    if (!cipher) throw new Error("No model cipher is configured");
    const plain = await readFile(sourcePath);
    if (plain.length !== file.sizeBytes) {
      throw new Error(`${file.fileName} changed size before encryption`);
    }
    const encrypted = await cipher.encrypt(plain);
    const encryptedPath = this.encryptedPath(file.fileName);
    const metaPath = this.metaPath(file.fileName);
    const encryptedPart = `${encryptedPath}.part`;
    const metaPart = `${metaPath}.part`;
    const meta: EncryptedFileMeta = {
      version: 1,
      plainSizeBytes: file.sizeBytes,
      sha256: file.sha256,
    };
    await writeFile(encryptedPart, encrypted, { mode: 0o600 });
    await writeFile(metaPart, `${JSON.stringify(meta)}\n`, { mode: 0o600 });
    await rename(encryptedPart, encryptedPath);
    await rename(metaPart, metaPath);
    await unlink(sourcePath).catch(() => undefined);
  }

  private async sizeOf(path: string): Promise<number | undefined> {
    try {
      const info = await stat(path);
      return info.isFile() ? info.size : undefined;
    } catch {
      return undefined;
    }
  }

  private async hashOf(path: string): Promise<string> {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest("hex");
  }

  private async freeBytes(): Promise<number> {
    try {
      const stats = await statfs(this.options.rootDir);
      return stats.bavail * stats.bsize;
    } catch {
      return 0;
    }
  }

  private async assetView(asset: ModelAsset): Promise<ModelAssetView> {
    let installedBytes = 0;
    const files = [];
    for (const file of asset.files) {
      const installed = await this.isInstalled(file);
      if (installed) installedBytes += file.sizeBytes;
      files.push({
        fileName: file.fileName,
        sizeBytes: file.sizeBytes,
        installed,
        // Size is cheap; the hash is verified on download and before removal
        // is not destructive. `verify()` performs the full hash check.
        verified: installed,
      });
    }
    return {
      id: asset.id,
      label: asset.label,
      kind: asset.kind,
      version: asset.version,
      license: asset.license,
      sizeBytes: assetBytes(asset),
      installedBytes,
      installed: files.every((file) => file.installed),
      files,
    };
  }

  async list(): Promise<ModelStorageView> {
    await mkdir(this.options.rootDir, { recursive: true });
    const manifest = await this.manifest();
    const assets = [];
    for (const asset of manifest.assets) {
      assets.push(await this.assetView(asset));
    }
    return {
      rootDir: this.options.rootDir,
      installedBytes: assets.reduce((total, asset) => total + asset.installedBytes, 0),
      freeBytes: await this.freeBytes(),
      assets,
    };
  }

  async verify(id: string): Promise<boolean> {
    const asset = findAsset(await this.manifest(), id);
    if (!asset) throw new Error(`Unknown model asset "${id}"`);
    for (const file of asset.files) {
      if (!(await this.verifyFile(file))) return false;
    }
    return true;
  }

  /**
   * Downloads every file in an asset. A completed file is skipped; a partial
   * file is resumed with a Range request. The final rename is the only moment
   * the asset becomes installed.
   */
  async download(
    id: string,
    {
      signal,
      onProgress,
    }: {
      signal?: AbortSignal;
      onProgress?: (progress: ModelDownloadProgress) => void;
    } = {},
  ): Promise<ModelAssetView> {
    const asset = findAsset(await this.manifest(), id);
    if (!asset) throw new Error(`Unknown model asset "${id}"`);

    await mkdir(this.options.rootDir, { recursive: true });
    const required = assetBytes(asset) + freeSpaceMarginBytes;
    const free = await this.freeBytes();
    if (free < required) {
      throw new Error(
        `Not enough disk space for ${asset.label}: ${Math.ceil(
          required / 1024 ** 2,
        )} MB needed, ${Math.floor(free / 1024 ** 2)} MB free.`,
      );
    }

    for (const file of asset.files) {
      const target = this.filePath(file.fileName);
      await mkdir(dirname(target), { recursive: true });
      const part = `${target}.part`;

      const plaintextSize = await this.sizeOf(target);
      const plaintextValid =
        plaintextSize === file.sizeBytes &&
        (await this.hashOf(target)) === file.sha256;
      if (plaintextValid) {
        if (this.options.cipher) {
          await this.encryptAndInstall(file, target);
        }
        onProgress?.({
          assetId: id,
          fileName: file.fileName,
          receivedBytes: file.sizeBytes,
          totalBytes: file.sizeBytes,
          percent: 100,
        });
        continue;
      }
      if (
        (await this.isInstalled(file)) &&
        (await this.verifyFile(file))
      ) {
        onProgress?.({
          assetId: id,
          fileName: file.fileName,
          receivedBytes: file.sizeBytes,
          totalBytes: file.sizeBytes,
          percent: 100,
        });
        continue;
      }
      await this.removeInstalled(file.fileName);

      let existing = (await this.sizeOf(part)) ?? 0;
      if (existing > file.sizeBytes) {
        await unlink(part).catch(() => undefined);
        existing = 0;
      }

      const headers: Record<string, string> = {};
      if (existing > 0) {
        headers.range = `bytes=${existing}-`;
      }
      const response = await this.fetcher(file.sourceUrl, {
        headers,
        signal,
        redirect: "follow",
      });

      let skipTransfer = false;
      if (response.status === 416 && existing === file.sizeBytes) {
        // The part is already the whole file; verify it below.
        skipTransfer = true;
      } else if (response.status === 206 && existing > 0) {
        // Resume from the current byte.
      } else if (response.status === 200) {
        // The server ignored the Range header, so restart from zero.
        existing = 0;
      } else {
        throw new Error(
          `Downloading ${file.fileName} failed with HTTP ${response.status}`,
        );
      }

      const body = response.body;
      if (!body && !skipTransfer) {
        throw new Error(`Downloading ${file.fileName} returned no body`);
      }
      let received = existing;
      if (!skipTransfer && body) {
        const writer = createWriteStream(part, {
          flags: existing > 0 ? "a" : "w",
        });
        try {
          const reader = body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            received += chunk.byteLength;
            if (received > file.sizeBytes) {
              throw new Error(`${file.fileName} is larger than the manifest says`);
            }
            if (!writer.write(chunk)) {
              await once(writer, "drain");
            }
            onProgress?.({
              assetId: id,
              fileName: file.fileName,
              receivedBytes: received,
              totalBytes: file.sizeBytes,
              percent: Math.min(100, Math.floor((received / file.sizeBytes) * 100)),
            });
          }
          await new Promise<void>((resolveEnd, rejectEnd) => {
            writer.end((error?: Error | null) =>
              error ? rejectEnd(error) : resolveEnd(),
            );
          });
        } catch (error) {
          writer.destroy();
          throw error;
        }
      }

      if (received !== file.sizeBytes) {
        throw new Error(
          `${file.fileName} ended at ${received} of ${file.sizeBytes} bytes; the partial file is kept for the next attempt`,
        );
      }
      const digest = await this.hashOf(part);
      if (digest !== file.sha256) {
        await unlink(part).catch(() => undefined);
        throw new Error(
          `${file.fileName} failed SHA-256 verification; the download was discarded`,
        );
      }
      if (this.options.cipher) {
        await this.encryptAndInstall(file, part);
      } else {
        await rename(part, target);
      }
    }

    return this.assetView(asset);
  }

  async remove(id: string): Promise<ModelStorageView> {
    const asset = findAsset(await this.manifest(), id);
    if (!asset) throw new Error(`Unknown model asset "${id}"`);
    for (const file of asset.files) {
      await this.removeInstalled(file.fileName);
      await unlink(`${this.filePath(file.fileName)}.part`).catch(() => undefined);
    }
    return this.list();
  }
}
