# Open Interview — Rune Native Desktop Application

A zero-Electron, native GPU-rendered Rust desktop client for **Open Interview**, built on Anomaly's [Rune](https://github.com/anomalyco/rune) UI framework and modeled on the workspace architecture of [`anomalyco/opencode-rune`](https://github.com/anomalyco/opencode-rune).

> **Existing sequential desktop path preserved:** `open-interview/apps/desktop` (Electron/Whisper–Ollama–Piper) remains untouched and regression-tested alongside this native Rune desktop workspace.

Before changing a native compiler, see the [compiler decisions and reproducible checks](../docs/native-builds.md).

For interactive Windows UI tests, speech replay, screenshots and CI assertions, see the [headless agent guide](HEADLESS.md).

## Workspace Layout

```
rune-desktop/
├── Cargo.toml                         # Pinned anomalyco/rune rev cd14bcba + [patch.crates-io] + forbid(unsafe_code)
├── clippy.toml                        # Strict clippy policy (unwrap/expect forbidden outside tests)
├── crates/
│   ├── oi-hardware/                   # Live host probe (CPU/RAM/GPU/Disk/tools) + calibrated tier recommender
│   ├── oi-vault/                      # Encrypted-at-rest BYOK vault (0600), fail-closed consent, budget cap, PII redaction
│   ├── oi-installer/                  # 1-button recommended stack installer with streaming SHA-256 + atomic swap/rollback
│   ├── oi-updater/                    # Semver + channel release engine, SHA-256 verified staging, atomic rollback swap
│   ├── oi-voice-core/                 # 6 locked voice modes, StudyContainer grounding, admission & verification guards
│   └── oi-theme/                      # Brutalist Editorial Parchment (light) & Studio Obsidian (dark) Rune Kit palettes
├── apps/desktop/
│   ├── src/                           # 6-screen native Rune UI + headless Runtime UI tests + `--scene` / `--snap` / `--tree`
│   └── scripts/                       # Linux (.tar.gz/.deb), macOS (.app/.dmg), Windows (.zip), and `latest.json` manifest builder
├── ci-templates/                      # Ready-to-enable GitHub Actions CI (`rune-desktop-ci.yml`) & multi-OS CD (`rune-desktop-release.yml`)
└── scripts/install-github-workflows.sh
```

## Quick Start

```bash
cd open-interview/rune-desktop

# Format, lint, and run all 20 unit + headless Rune Runtime UI tests
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Run the interactive GPU desktop app
cargo run -p open-interview-rune

# Render headless PNG + element tree snapshots (works on CPU via Mesa Lavapipe Vulkan)
cargo build -p open-interview-rune
./target/debug/open-interview-rune --scene studio --snap studio.png --tree studio.json
```

Available `--scene` presets: `studio`, `studio-dark`, `hardware`, `hardware-l4`, `installer`, `byok`, `monitor`, `updates`.

## Enabling Automatic CI/CD & Auto-Updates on GitHub

GitHub OAuth tokens without the `workflow` scope cannot push directly into `.github/workflows/`. To activate automatic CI and multi-OS auto-updating releases (`Linux x64`, `macOS arm64/x64`, `Windows x64`, `SHA256SUMS`, and `latest.json`), run once from a repo owner machine with `workflow` scope:

```bash
bash open-interview/rune-desktop/scripts/install-github-workflows.sh
git add open-interview/.github/workflows/
git commit -m "ci(rune-desktop): enable automated Rune CI and multi-OS auto-update CD"
git push
```

Tagging a release (`git tag v0.1.0 && git push --tags`) builds all platform archives, computes `SHA256SUMS`, synthesizes `latest.json` via `apps/desktop/scripts/build-release-manifest.py`, and publishes the GitHub Release consumed automatically by `crates/oi-updater`.

## Honesty & Safety Guarantees

- **Fail-closed cloud privacy:** Cloud audio/text consent defaults to `OFF`; external cloud system prompts pass through pattern PII redaction while local Ollama prompts stay untouched (`0 GiB VRAM` CPU-only Ollama explicitly allowed).
- **No fake compliance or unverified scoring:** Final-answer scoring stays disabled until an independent heard-question ASR verifier confirms the spoken prompt; acoustic telemetry is explicitly tagged non-scoring (`acoustic_proxy_only_not_emotion_or_score = true`).
- **Empirical admission guards:** Calibrated to measured L4 GPU and low-RAM CPU benchmarks (`<= 8` workers/process, `160 ms` capture queue, max `2` batched NF4 streams on 24 GB GPU, `>= 20`-frame context injection cooldown).
