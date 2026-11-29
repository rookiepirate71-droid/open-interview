import { safeStorage } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ProviderProfile } from "../../../packages/shared/src/providerChain";

/**
 * Provider profiles and their secret handles (blueprint sections 24.1, 24.2).
 *
 * A profile records WHICH key a provider uses, never the key: `keyRef` names an
 * entry in the OS keychain. Profiles can therefore be listed, edited and shown
 * in the UI without a secret crossing the IPC boundary, and the renderer can
 * never read a key back (§22.4: secret channels are write-only).
 *
 * The handle file is written owner-only, and a file this build cannot read is
 * moved aside rather than overwritten, so a damaged library is not silently
 * replaced by an empty one.
 */

export type ProviderHandleFile = {
  version: number;
  profiles: ProviderProfile[];
};

const storeVersion = 1;

/** A profile as the renderer is allowed to see it: never the key. */
export type ProviderProfileView = Omit<ProviderProfile, "keyRef"> & {
  /** True when a key is stored for this profile. The key itself is not sent. */
  hasKey: boolean;
};

/** The renderer may describe a provider, but it may never name a key handle. */
type ProviderProfileInput = Omit<ProviderProfile, "keyRef">;

export type SecretStoreProblem = {
  code: "corrupt" | "unreadable" | "future-version" | "keychain-unavailable";
  message: string;
  quarantinedTo?: string;
};

export class SecretStoreError extends Error {
  constructor(readonly problem: SecretStoreProblem) {
    super(problem.message);
    this.name = "SecretStoreError";
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

/** Strips anything that would let a stored profile carry a secret. */
function toView(profile: ProviderProfile): ProviderProfileView {
  const { keyRef: _keyRef, ...rest } = profile;
  return { ...rest, hasKey: profile.keyRef !== undefined };
}

export type ProviderStoreOptions = {
  filePath: string;
  now?: () => number;
};

export class ProviderStore {
  private queue: Promise<unknown> = Promise.resolve();
  private damaged: SecretStoreProblem | undefined;

  private damage(problem: SecretStoreProblem): SecretStoreError {
    // A keychain that is temporarily unavailable is not a damaged store; the
    // profile list must keep working when the keychain comes back.
    if (problem.code !== "keychain-unavailable") {
      this.damaged ??= problem;
    }
    return new SecretStoreError(this.damaged ?? problem);
  }

  constructor(private readonly options: ProviderStoreOptions) {}

  private keysDirectory(): string {
    return join(dirname(this.options.filePath), "keys");
  }

  /**
   * A key handle is only valid when it names a file inside this app's own
   * `keys/` directory. This is the containment check that stops a stored
   * profile from turning into arbitrary file read or delete.
   */
  private isContainedKeyRef(keyRef: string): boolean {
    const root = resolve(this.keysDirectory());
    const target = resolve(keyRef);
    const relation = relative(root, target);
    return relation !== "" && !relation.startsWith("..") && !isAbsolute(relation);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private async read(): Promise<ProviderHandleFile> {
    if (this.damaged) {
      throw new SecretStoreError(this.damaged);
    }
    let raw: string;
    try {
      raw = await readFile(this.options.filePath, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return { version: storeVersion, profiles: [] };
      }
      throw this.damage({
        code: "unreadable",
        message: "The provider list could not be read, so it was left untouched.",
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const quarantine = `${this.options.filePath}.damaged-${this.now()}`;
      try {
        await rename(this.options.filePath, quarantine);
      } catch {
        // Nothing is overwritten, because every later call re-throws.
      }
      throw this.damage({
        code: "corrupt",
        quarantinedTo: quarantine,
        message:
          "The provider list was damaged and has been moved aside, so nothing was overwritten.",
      });
    }

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { version?: unknown }).version !== storeVersion ||
      !Array.isArray((parsed as { profiles?: unknown }).profiles)
    ) {
      const writtenByNewerApp =
        typeof (parsed as { version?: unknown }).version === "number" &&
        (parsed as { version: number }).version > storeVersion;
      throw this.damage({
        code: writtenByNewerApp ? "future-version" : "corrupt",
        message: writtenByNewerApp
          ? "The provider list was written by a newer version of the app."
          : "The provider list is not in a format this app understands.",
      });
    }

    for (const profile of (parsed as ProviderHandleFile).profiles) {
      if (
        typeof profile !== "object" ||
        profile === null ||
        (profile.keyRef !== undefined &&
          (typeof profile.keyRef !== "string" || !this.isContainedKeyRef(profile.keyRef)))
      ) {
        throw this.damage({
          code: "corrupt",
          message:
            "The provider list contains a key handle outside the app's key directory, so it was left untouched.",
        });
      }
    }

    return parsed as ProviderHandleFile;
  }

  private async write(file: ProviderHandleFile): Promise<void> {
    await mkdir(dirname(this.options.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.options.filePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(file), {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.options.filePath);
  }

  private mutate<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Lists profiles without any key material. */
  async list(): Promise<ProviderProfileView[]> {
    const file = await this.read();
    return file.profiles.map(toView);
  }

  /**
   * Saves a profile. When `key` is given it is written to the OS keychain and
   * the profile records only a handle to it, so the profile itself stays
   * readable. A key is bound to the profile's base URL: changing the URL drops
   * the stored key, so a swapped URL cannot capture one (§24.2).
   */
  async save(profile: ProviderProfileInput, key?: string): Promise<ProviderProfileView> {
    if (key !== undefined && key.length > 0 && !safeStorage.isEncryptionAvailable()) {
      throw this.damage({
        code: "keychain-unavailable",
        message:
          "This device has no OS keychain available, so a cloud key cannot be stored safely. Use a local backend instead.",
      });
    }

    return this.mutate(async () => {
      const file = await this.read();
      const previous = file.profiles.find((entry) => entry.id === profile.id);
      const urlChanged = previous !== undefined && previous.baseUrl !== profile.baseUrl;
      const previousKeyRef = previous?.keyRef;

      let keyRef = previousKeyRef;
      let newKeyRef: string | undefined;
      if (key !== undefined && key.length > 0) {
        newKeyRef = await this.writeKey(key);
        keyRef = newKeyRef;
      } else if (urlChanged) {
        // The URL moved, so the old key must not follow it.
        keyRef = undefined;
      }

      // Build the stored profile from named fields, never by spreading the
      // caller's object. A runtime caller cannot smuggle a `keyRef` in.
      const stored: ProviderProfile = {
        id: profile.id,
        family: profile.family,
        label: profile.label,
        baseUrl: profile.baseUrl,
        capabilities: { ...profile.capabilities },
        models: { ...profile.models },
        dataLeavesDevice: profile.dataLeavesDevice,
        ...(keyRef ? { keyRef } : {}),
      };
      file.profiles = [
        ...file.profiles.filter((entry) => entry.id !== profile.id),
        stored,
      ];

      try {
        await this.write(file);
      } catch (error) {
        // The profile did not land, so the new key must not be left behind.
        if (newKeyRef) {
          await this.deleteKey(newKeyRef);
        }
        throw error;
      }

      // Only after the new profile is durable may the old key be removed.
      if (previousKeyRef && previousKeyRef !== keyRef) {
        await this.deleteKey(previousKeyRef);
      }
      return toView(stored);
    });
  }

  async remove(id: string): Promise<void> {
    return this.mutate(async () => {
      const file = await this.read();
      const existing = file.profiles.find((entry) => entry.id === id);
      if (!existing) {
        return;
      }
      file.profiles = file.profiles.filter((entry) => entry.id !== id);
      await this.write(file);
      // Remove the key only after the profile removal is durable. A failed
      // delete leaves an orphaned key, never a profile pointing at nothing.
      if (existing.keyRef) {
        await this.deleteKey(existing.keyRef);
      }
    });
  }

  /**
   * The key for a provider, for the main process to use on a request. This never
   * crosses IPC: the renderer has no channel that returns it.
   */
  async keyFor(id: string): Promise<string | undefined> {
    const file = await this.read();
    const profile = file.profiles.find((entry) => entry.id === id);
    if (!profile?.keyRef) {
      return undefined;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw this.damage({
        code: "keychain-unavailable",
        message: "The OS keychain is unavailable, so the stored key cannot be read.",
      });
    }
    if (!this.isContainedKeyRef(profile.keyRef)) {
      throw this.damage({
        code: "corrupt",
        message:
          "The stored key handle is outside the app's key directory, so it was not read.",
      });
    }
    const encrypted = await readFile(profile.keyRef);
    const decrypted = safeStorage.decryptString(encrypted);
    return decrypted.length > 0 ? decrypted : undefined;
  }

  private async writeKey(key: string): Promise<string> {
    const encrypted = safeStorage.encryptString(key);
    const handle = join(
      dirname(this.options.filePath),
      "keys",
      `${randomUUID()}.key`,
    );
    await mkdir(dirname(handle), { recursive: true, mode: 0o700 });
    await writeFile(handle, encrypted, { mode: 0o600 });
    return handle;
  }

  private async deleteKey(keyRef: string): Promise<void> {
    if (!this.isContainedKeyRef(keyRef)) {
      // Never unlink a path the app did not create. A corrupt handle is
      // ignored rather than allowed to reach outside the key directory.
      return;
    }
    try {
      await unlink(keyRef);
    } catch {
      // A missing key file is already gone; nothing to undo.
    }
  }
}
