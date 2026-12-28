import assert from "node:assert/strict";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { test } from "node:test";
import { ByokVault } from "./byokVault.ts";

const scope = { profileId: "profile-a", providerId: "provider-a", endpoint: "https://api.example.invalid/v1" };
const byCode = (code) => ({ name: "ByokVaultError", code, message: `BYOK vault: ${code}` });

function setup(platform = "linux", backend = "gnome_libsecret") {
  const key = randomBytes(32);
  const records = new Map();
  const state = { available: true, selected: { scope, consented: true }, reads: 0, decryptions: 0 };
  // A test cipher, not Electron or a machine keychain. Only synthetic values are used.
  const storage = {
    isEncryptionAvailable: () => state.available,
    getSelectedStorageBackend: () => backend,
    encryptString(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), sealed]);
    },
    decryptString(value) {
      state.decryptions++;
      const decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
    },
  };
  const store = {
    async read(id) { state.reads++; return records.get(id); },
    async replace(id, ciphertext) { records.set(id, ciphertext); },
    async delete(id) { records.delete(id); },
  };
  return { vault: new ByokVault(storage, store, platform, () => state.selected), storage, store, state, records };
}

for (const [platform, backend] of [["win32", null], ["darwin", null], ["linux", "gnome_libsecret"], ["linux", "kwallet"], ["linux", "kwallet5"], ["linux", "kwallet6"]]) {
  test(`${platform}/${backend}: seals, releases, rotates and deletes`, async () => {
    const { vault, state, records } = setup(platform, backend);
    const first = randomBytes(24).toString("hex");
    const second = randomBytes(24).toString("hex");
    if (platform !== "linux") assert.ok(backend === null);
    assert.equal(await vault.release(scope), undefined);
    assert.equal(await vault.set(scope, first), undefined);
    assert.equal([...records.keys()][0].includes(first), false);
    assert.equal([...records.values()][0].includes(first), false);
    assert.equal(await vault.release(scope), first);
    await vault.set(scope, second);
    assert.equal(records.size, 1);
    assert.equal(await vault.release(scope), second);
    state.available = false;
    await assert.rejects(vault.release(scope), byCode("unavailable"));
    await vault.delete(scope);
    await vault.delete(scope);
    assert.equal(records.size, 0);
    state.available = true;
    assert.equal(await vault.release(scope), undefined);
  });
}

for (const [platform, backend] of [["linux", "basic_text"], ["linux", "unknown"], ["linux", "future"], ["freebsd", null]]) {
  test(`${platform}/${backend}: denies backend before I/O`, async () => {
    const { vault, records, state } = setup(platform, backend);
    await assert.rejects(vault.set(scope, "synthetic"), byCode("unavailable"));
    await assert.rejects(vault.release(scope), byCode("unavailable"));
    assert.equal(records.size, 0);
    assert.equal(state.reads, 0);
  });
}

test("denies missing backend and normalizes availability errors", async () => {
  const { vault, storage } = setup();
  delete storage.getSelectedStorageBackend;
  await assert.rejects(vault.set(scope, "synthetic"), byCode("unavailable"));
  storage.isEncryptionAvailable = () => { throw new Error("private backend detail"); };
  await assert.rejects(vault.release(scope), byCode("unavailable"));
});

test("requires explicit consent and exact profile, provider and endpoint", async () => {
  const { vault, state } = setup();
  await vault.set(scope, "synthetic");
  for (const selection of [undefined, { scope, consented: false }, ...[
    { profileId: "profile-b" }, { providerId: "provider-b" },
    { endpoint: "https://other.example.invalid/v1" }, { endpoint: "https://api.example.invalid/v2" },
  ].map((change) => ({ scope: { ...scope, ...change }, consented: true }))]) {
    state.selected = selection;
    await assert.rejects(vault.release(scope), byCode("denied"));
  }
  assert.equal(state.reads, 0);
  assert.equal(state.decryptions, 0);
});

test("rechecks consent and backend before decryption after an async read", async () => {
  for (const revoke of ["consent", "backend"]) {
    const { vault, state, store } = setup();
    await vault.set(scope, "synthetic");
    const read = store.read;
    store.read = async (id) => {
      if (revoke === "consent") state.selected = undefined;
      else state.available = false;
      return read(id);
    };
    await assert.rejects(vault.release(scope), byCode(revoke === "consent" ? "denied" : "unavailable"));
    assert.equal(state.decryptions, 0);
  }
});

test("does not release a swapped or corrupted ciphertext", async () => {
  const { vault, state, records } = setup();
  await vault.set(scope, "synthetic-one");
  const other = { ...scope, providerId: "provider-b" };
  await vault.set(other, "synthetic-two");
  const [first, second] = [...records.keys()];
  records.set(first, records.get(second));
  await assert.rejects(vault.release(scope), byCode("storage-failure"));
  state.selected = { scope: other, consented: true };
  assert.equal(await vault.release(other), "synthetic-two");
  records.set(second, Buffer.alloc(40));
  await assert.rejects(vault.release(other), byCode("storage-failure"));
});

test("redacts policy, encryption, decryption and storage failures", async () => {
  const { vault, storage, store } = setup();
  const privateDetail = randomBytes(24).toString("hex");
  const fail = () => { throw new Error(privateDetail); };
  const rejectsWithoutDetail = async (operation, code) => assert.rejects(operation, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.stack.includes(privateDetail), false);
    assert.equal(error.cause, undefined);
    return true;
  });
  await vault.set(scope, "synthetic");
  const denying = new ByokVault(storage, store, "win32", fail);
  await rejectsWithoutDetail(denying.release(scope), "denied");
  storage.encryptString = fail;
  await rejectsWithoutDetail(vault.set(scope, "synthetic"), "storage-failure");
  storage.decryptString = fail;
  await rejectsWithoutDetail(vault.release(scope), "storage-failure");
  store.read = store.delete = fail;
  await rejectsWithoutDetail(vault.release(scope), "storage-failure");
  await rejectsWithoutDetail(vault.delete(scope), "storage-failure");
});

test("refuses unsafe endpoints and malformed IDs or key input", async () => {
  const { vault, records } = setup();
  for (const endpoint of ["http://example.invalid", "https://u:p@example.invalid", "https://@example.invalid", "https://example.invalid/?", "https://example.invalid/#", "https://example.invalid/\n", "https:///example.invalid", "https://example.invalid\\path"]) {
    await assert.rejects(vault.set({ ...scope, endpoint }, "synthetic"), byCode("invalid-input"));
  }
  for (const profileId of ["../other", "bad\n", ""]) {
    await assert.rejects(vault.set({ ...scope, profileId }, "synthetic"), byCode("invalid-input"));
  }
  for (const secret of ["", " ", "synthetic\n", "synthetic\r\n", "x".repeat(8193)]) {
    await assert.rejects(vault.set(scope, secret), byCode("invalid-input"));
  }
  assert.equal(records.size, 0);
});
