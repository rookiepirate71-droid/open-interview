# Open Interview

**Windows x64 preview** — [Download the portable Rune ZIP](https://github.com/rookiepirate71-droid/open-interview/releases/download/v0.2.1-windows.4/open-interview-rune-0.2.1-windows.4-x64.zip) · [Setup and limitations](rune-desktop/WINDOWS.md). [Documentation](https://rookiepirate71-droid.github.io/open-interview/docs/). Preview 4 includes a skippable opening, a voice-reactive studio, a collapsible sidebar, local profiles, model management and timed API checks. Full-duplex scoring is disabled.

Practice answering interview questions aloud on your own device. The Windows preview uses local English (US) speech recognition and synthesis. It offers rule-based practice, not competency grades. The optional Ollama coach receives recognized text only when requested. See the [integration handoff](HANDOFF.md) for the difference between released builds and branch work.

- **Default Desktop App:** Native Rust **Rune Desktop** (`rune-desktop/`, zero Electron, Vulkan/wgpu UI, `#![forbid(unsafe_code)]`)
- **Interactive Preview & Website:** `site/` (Studio Obsidian & Editorial Parchment archival themes, Blender 3D feature mockups, ordered-dither previews)
- **YouTube Demo:** [youtu.be/aJ4vMHBx7dk](https://youtu.be/aJ4vMHBx7dk)
- **Pitch Deck:** [`submission/open-interview-scaler-round-2-pitch.pdf`](submission/open-interview-scaler-round-2-pitch.pdf)

## Run the default desktop app (Native Rust Rune)

Open Interview ships **Rune Desktop** (`rune-desktop/`, pinned to `anomalyco/rune` rev `cd14bcba`) as its default desktop application, replacing the legacy Electron shell.

Requirements: Rust toolchain (`rustup` / `cargo`) and Node.js 24+ (for monorepo scripts).

```bash
pnpm dev             # Build and launch native Open Interview Rune desktop
pnpm build           # Compile release binary (open-interview-rune)
pnpm start           # Launch compiled native desktop binary
pnpm test:rune       # Run the Rust workspace unit, security, and headless UI tests
pnpm clippy:rune     # Strict zero-warning clippy lints under forbid(unsafe_code)
pnpm package         # Package platform release tarball + SHA-256 + latest.json manifest
pnpm verify:rune-update  # Run E2E local HTTP self-update + tamper rejection + .bak rollback
```

### Native Rune Desktop Highlights

- **Zero-Electron Memory Safety:** Six decoupled Rust crates (`oi-theme`, `oi-hardware`, `oi-vault`, `oi-installer`, `oi-updater`, `oi-voice-core`) plus `open-interview-rune` UI shell under workspace-wide `unsafe_code = "forbid"`.
- **Phase 1 Security Hardening:** `oi-vault` uses audited **ChaCha20-Poly1305 AEAD** with **HKDF-SHA256**, random 96-bit OS CSPRNG nonces, provider AAD binding, `0600` atomic persistence, and `zeroize` wiping; `oi-installer` enforces fail-closed 64-hex SHA-256 checksums and HTTPS-only downloads; `oi-voice-core` enforces explicit `Idle / Active / Draining / Closed` session lifecycles with monotonic frame-TTL context-span pruning.
- **Archival Dual Themes:** Built-in **Editorial Parchment** (light) and **Studio Obsidian** (dark) high-contrast palettes rendered natively via Vulkan/wgpu.
- **Verified Self-Updater:** Downloads versioned `.tar.gz` archives + `latest.json`, rejects tampered hashes before swap, and preserves `.bak` rollback on launch failure.
- **Local-First & Privacy-Preserving:** Loopback execution by default; optional cloud providers require explicit per-session consent and pattern redaction; zero emotion, personality, or accent scoring.

## Legacy Electron Desktop (Deprecated Fallback)

The original Electron desktop application (`apps/desktop/`, sequential `Ollama + whisper.cpp + Piper` pipeline) is preserved for backwards compatibility and regression testing, but is no longer the default launcher:

```bash
pnpm dev:electron-legacy
pnpm build:electron-legacy
pnpm start:electron-legacy
pnpm package:electron-legacy
```

To run the legacy Electron stack inside Docker + RDP (`127.0.0.1:3390`, session `Xorg`, user `interview`, password `openinterview`):

```bash
docker compose up --build
```

## Verification & Monorepo Suites

```bash
pnpm test            # Vitest suites across packages/, apps/, and site/
pnpm test:rune       # Rust workspace security, updater, and headless Rune UI tests
pnpm verify:seo      # Verify Open Interview website metadata and structure
```
