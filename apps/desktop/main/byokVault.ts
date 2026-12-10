import { createHash } from "node:crypto";

/** Main-process only. This module is not wired to IPC or provider dispatch. */
export type ByokScope = { profileId: string; providerId: string; endpoint: string };
export type ByokSelection = { scope: ByokScope; consented: boolean } | undefined;

export interface ByokSafeStorage {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

/** Trusted adapter: replace and delete atomically; store only ciphertext. */
export interface ByokCiphertextStore {
  read(id: string): Promise<Buffer | undefined>;
  replace(id: string, ciphertext: Buffer): Promise<void>;
  delete(id: string): Promise<void>;
}

type ErrorCode = "invalid-input" | "unavailable" | "denied" | "storage-failure";
export class ByokVaultError extends Error {
  constructor(readonly code: ErrorCode) {
    super(`BYOK vault: ${code}`);
    this.name = "ByokVaultError";
  }
}

const linuxBackends = new Set(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]);
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}(?![\s\S])/;
const portableKey = /^[\x21-\x7e]{1,8192}(?![\s\S])/;

function scopeId(scope: ByokScope): string {
  if (typeof scope !== "object" || scope === null) throw new ByokVaultError("invalid-input");
  const { profileId, providerId, endpoint } = scope;
  if (typeof profileId !== "string" || !idPattern.test(profileId) ||
      typeof providerId !== "string" || !idPattern.test(providerId) ||
      typeof endpoint !== "string" || !/^https:\/\/[^/@]+(?:\/|$)/u.test(endpoint) ||
      /[\s\x00-\x1f\x7f\\?#]/u.test(endpoint) || endpoint.length > 2048) {
    throw new ByokVaultError("invalid-input");
  }
  try {
    const url = new URL(endpoint);
    if (!url.hostname || url.username || url.password) throw new Error();
    return createHash("sha256").update(JSON.stringify([profileId, providerId, url.href])).digest("hex");
  } catch {
    throw new ByokVaultError("invalid-input");
  }
}

function requireEncryption(storage: ByokSafeStorage, platform: string): void {
  try {
    if (!storage.isEncryptionAvailable()) throw new Error();
    if (platform === "linux") {
      const backend = storage.getSelectedStorageBackend?.();
      if (!backend || !linuxBackends.has(backend)) throw new Error();
    } else if (platform !== "darwin" && platform !== "win32") {
      throw new Error();
    }
  } catch {
    throw new ByokVaultError("unavailable");
  }
}

/**
 * Selection must come from current trusted main-process policy. Consent must
 * cover this exact profile, provider and endpoint. Never expose the constructor,
 * enrollment or release to untrusted code. Only a trusted built-in adapter may
 * consume the released credential, and it must send only to the bound endpoint.
 */
export class ByokVault {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: ByokSafeStorage,
    private readonly store: ByokCiphertextStore,
    private readonly platform: string,
    private readonly selection: () => ByokSelection,
  ) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private requireSelection(id: string): void {
    try {
      const selected = this.selection();
      if (selected?.consented === true && scopeId(selected.scope) === id) return;
    } catch {
      // Do not propagate policy errors or contents.
    }
    throw new ByokVaultError("denied");
  }

  /** Explicit main-process enrollment/rotation. Does not authorize release. */
  async set(scope: ByokScope, secret: string): Promise<void> {
    const id = scopeId(scope);
    if (typeof secret !== "string" || !portableKey.test(secret)) {
      throw new ByokVaultError("invalid-input");
    }
    return this.serial(async () => {
      requireEncryption(this.storage, this.platform);
      try {
        // Scope ID inside the protected payload detects misplaced records.
        const ciphertext = this.storage.encryptString(JSON.stringify({ id, secret }));
        await this.store.replace(id, ciphertext);
      } catch {
        throw new ByokVaultError("storage-failure");
      }
    });
  }

  /** Never call this from IPC or send its output to the renderer. */
  async release(scope: ByokScope): Promise<string | undefined> {
    const id = scopeId(scope);
    return this.serial(async () => {
      this.requireSelection(id);
      requireEncryption(this.storage, this.platform);
      let ciphertext: Buffer | undefined;
      try {
        ciphertext = await this.store.read(id);
      } catch {
        throw new ByokVaultError("storage-failure");
      }
      // Selection and backend may have changed while the store was being read.
      this.requireSelection(id);
      requireEncryption(this.storage, this.platform);
      if (ciphertext === undefined) return undefined;
      let secret: string;
      try {
        const record = JSON.parse(this.storage.decryptString(ciphertext));
        if (record?.id !== id || typeof record.secret !== "string" || !portableKey.test(record.secret)) {
          throw new Error();
        }
        secret = record.secret;
      } catch {
        throw new ByokVaultError("storage-failure");
      }
      this.requireSelection(id);
      return secret;
    });
  }

  /** Removal needs no keychain and is safe to retry with an idempotent adapter. */
  async delete(scope: ByokScope): Promise<void> {
    const id = scopeId(scope);
    return this.serial(async () => {
      try {
        await this.store.delete(id);
      } catch {
        throw new ByokVaultError("storage-failure");
      }
    });
  }
}
