# BYOK vault integration gates

`byokVault.ts` is a main-process interface for provider credentials supplied by the user. It is not registered in the app. It is separate from the legacy provider store and must not silently import its keys. The injected ciphertext store has no production implementation here.

The vault checks Electron `safeStorage` before encrypting or decrypting. On Windows and macOS it requires encryption availability. On Linux it also requires one of the documented GNOME or KWallet secure backends and rejects `basic_text`, unknown, and missing backends. See [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). On Windows, DPAPI does not protect against arbitrary programs running as the same user. This interface does not protect against compromised main-process code, process memory inspection, or a compromised OS.

The release policy must be supplied by trusted main-process code. It must reflect explicit consent for the selected profile, provider and canonical HTTPS endpoint at dispatch time, including on retries. Do not expose a release IPC or allow a renderer, fallback route, or extension to authorize release. The built-in connector must recheck current selection before dispatch, carry the secret in an authentication header, refuse redirects and sanitize any downstream errors. Separate consent is required for interview data egress. Rotation does not revoke keys at the provider; deletion does not erase backups or recoverable disk copies.

Before enabling the feature:

- Implement storage in a separate per-user enclave or private application directory, with atomic replacement, bounded reads, an idempotent delete, and no plaintext or legacy fallback. Verify permissions/ACLs, restart persistence, failed rotation, and recovery with the packaged build.
- Test Windows DPAPI, macOS Keychain, and Linux Secret Service or KWallet on native hosts. Check save, restart, rotation, delete, and locked or unavailable stores. On Linux verify that forced `basic_text` rejects both storage and retrieval, even if Electron reports encryption available.
- Test the packaged enrollment and connector boundary with synthetic keys. Check that no credential is returned over IPC, placed in URLs or logs, or sent to a different provider, endpoint, or redirect target. Leave the feature disabled where these checks have not passed.

The policy unit suite injects a test cipher and an in-memory ciphertext store; it does not exercise any native keychain or contact a provider. Run from the repository root with Node 22:

```sh
node --experimental-transform-types --test apps/desktop/main/byokVault.test.mjs
```
