# Open Interview

[![Open Interview particle poster](site/public/readme-posters/rune-particle-poster.png)](site/public/readme-posters/rune-particle-motion.gif)

*The cover is a deterministic particle render. Open it to view the looped motion poster.*

[Windows x64 preview](https://github.com/rookiepirate71-droid/open-interview/releases/download/v0.2.1-windows.4/open-interview-rune-0.2.1-windows.4-x64.zip) · [Windows setup](rune-desktop/WINDOWS.md) · [Documentation](https://rookiepirate71-droid.github.io/open-interview/docs/) · [Demo](https://youtu.be/aJ4vMHBx7dk)

Open Interview is a local-first voice practice app built with Rust and Rune. Use it to rehearse interviews, languages, social conversation, study recall, and speaking structure. The current Windows preview uses local English (US) speech. A session follows a listen, answer, pause rhythm. The live, interruptible conversation engine remains experimental work.

## Current preview

- Six practice modes are available in Studio: Interview, Language, Social Skills, Study, Speech Practice, and Free Conversation.
- Windows Speech handles English (US) recognition and synthesis locally. Normal practice does not save microphone audio. Transcripts stay in session memory.
- The optional Ollama coach receives recognized text only when the user enables it. It returns written tips and does not power the speech loop.
- The local coach preset is `qwen2.5:3b-instruct-q4_K_M`. The model library also offers the smaller `qwen2.5:0.5b` option.
- Provider keys are stored in the encrypted Rune vault. Cloud requests require explicit consent and do not silently replace local speech.
- The preview does not provide full-duplex voice or candidate competency grades. Scoring stays disabled until the exact question heard can be verified.

## Architecture

The diagram separates the shipped Windows path from proposed research and live-conversation work.

```mermaid
flowchart LR
  Human["Learner"] --> Rune["Rune Desktop<br/>Rust UI"]
  Rune --> Core["oi-voice-core<br/>six mode contracts<br/>bounded session context"]
  Core <--> Speech["Windows Speech worker<br/>local English (US) STT and TTS<br/>turn-based preview"]
  Core -.-> Ollama["Local Ollama coach<br/>opt-in transcript text<br/>written feedback"]
  Rune --> Vault["oi-vault<br/>encrypted provider keys<br/>consent and budget gates"]
  Vault --> APIs["Optional cloud APIs<br/>explicit user consent"]
  Rune --> Hardware["oi-hardware<br/>local device probe"]
  Rune --> Installer["oi-installer<br/>verified downloads"]
  Rune --> Updater["oi-updater<br/>hash check and rollback"]

  subgraph proposed["Proposed work, not in the Windows preview"]
    Exa["Exa<br/>public-source discovery"] --> Pack["Cited research snapshot"]
    Firecrawl["Firecrawl<br/>page extraction"] --> Pack
    Pack -. safe-boundary update .-> Core
    Live["Streaming conversation<br/>interruptions and live follow-ups"] -.-> Core
    Memory["Longer-lived, user-controlled memory"] -.-> Core
    Groups["Bounded multi-agent sessions"] -.-> Core
  end
```

### Rust workspace

| Layer | Implementation | Role |
| --- | --- | --- |
| Desktop | Rust 2024, Rune UI, `wgpu` | Native Rune desktop shell and views |
| Voice policy | `oi-voice-core` | Mode contracts, session state, bounded context, and question-verification guards |
| Speech | Windows Speech worker | Local English (US) recognition and synthesis in the current preview |
| Local coaching | Ollama over loopback | Optional text-only feedback using a small local model |
| Provider vault | `oi-vault` | ChaCha20-Poly1305 and HKDF-SHA256 key encryption, consent checks, budgets, and redaction |
| Hardware | `oi-hardware` | Local host probe and advisory resource recommendations |
| Installer | `oi-installer` | HTTPS downloads, SHA-256 validation, staged install, and rollback |
| Updates | `oi-updater` | Versioned release metadata, hash verification, and rollback on launch failure |
| Web preview | `site/` | Separate product preview with Rune feature mockups and procedural visual work |

The Rune dependency is pinned to upstream revision `cd14bcba7d5c1778177d0c47c832605f2da0db1e`. Workspace Rust code forbids `unsafe`.

## Poster set

These three posters use the same procedural particle system and palette. The cover above has a separate looping animation. No AI-generated artwork is used.

<p align="center">
  <img src="site/public/readme-posters/poster-local-voice.png" width="31%" alt="Procedural particle poster for local English speech in Rune" />
  <img src="site/public/readme-posters/poster-six-modes.png" width="31%" alt="Procedural particle poster showing Rune's six practice modes" />
  <img src="site/public/readme-posters/poster-study-mode.png" width="31%" alt="Procedural particle poster for source-grounded Study mode" />
</p>

Regenerate the posters with `python3 site/scripts/render_readme_posters.py`. The optional art script requires Pillow.

## Build and test

For voice and privacy work in Replicas, see the [development guide](docs/replicas.md) for workspace setup, automatic Rust checks, and how to rerun a failing test.

See [native compiler decisions and checks](docs/native-builds.md) before changing a build toolchain.

Install Rust with `rustup`, then run the app directly from the Rust workspace.

```bash
cd rune-desktop
cargo run -p open-interview-rune
```

Run the Rust checks from `rune-desktop`.

```bash
cargo clippy --workspace --all-targets
cargo test --workspace
```

Root `pnpm` scripts wrap the Rust tasks and run the separate website and repository suites. They require Node.js 24 and pnpm. Windows packaging and speech setup details are in the [Windows guide](rune-desktop/WINDOWS.md). Workspace layout and headless Rune snapshots are in the [Rune README](rune-desktop/README.md).

## In progress and research

- Live interruption, follow-ups that respond to unfinished speech, user-controlled topic changes, and longer-lived memory are product goals. The Windows release remains turn-based while the audio and memory paths are validated.
- Group sessions are planned with one active speaker at a time and a hard response budget per human contribution.
- The [Exa and Firecrawl report](docs/reports/exa-firecrawl-rune-integration-pitch.md) proposes opt-in public-source research with provenance and bounded context. The connectors are not part of the current runtime.
- Rust remains Rune's production language. Blood is a separate language experiment. Blood v0.0.22 includes a Windows x86-64 compiler archive, while Windows remains experimental and its current guide notes that UI and full-suite tests were not rerun after the store rewrite. [Blood v0.0.22 release](https://github.com/anomalyco/blood/releases/tag/v0.0.22) · [Blood Windows guide](https://github.com/anomalyco/blood/blob/dev/docs/windows-bootstrap.md)

## Further reading

- [Windows installation, speech behavior, and limitations](rune-desktop/WINDOWS.md)
- [Rune workspace, crate layout, and headless UI tests](rune-desktop/README.md)
- [Integration handoff](HANDOFF.md)
- [Product documentation](https://rookiepirate71-droid.github.io/open-interview/docs/)
- [Pitch deck](submission/open-interview-scaler-round-2-pitch.pdf)
