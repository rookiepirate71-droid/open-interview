# Voice2Voice

[Open the studio](https://voice-voice.online/#studio) · [Watch the film](https://voice-voice.online/#demo) · [Windows downloads](https://voice-voice.online/desktop.html#install) · [Guides](https://voice-voice.online/docs/)

[![Voice2Voice crystal scene from the product film](site/public/voice/pitch.jpg)](https://voice-voice.online/#demo)

Voice2Voice is a voice-to-voice wrapper for real-time conversations. Talk with one AI partner or invite up to three. Try a two-person debate with Mira and Sol, ask Noa to quiz you on a topic, or practise a pitch with Iris. You can interrupt a reply, mute the microphone or choose when each turn ends.

## Voice rooms

Start with **Test your mic** in the [studio](https://voice-voice.online/). Choose Free talk, Interview, Language, Social skills, Study, Speech practice, Debate or Pitch room. Six partners have distinct roles, and you can change their voices, pace and reply length.

For live audio, clone the repository and use Node.js 24. Set `OPENAI_API_KEY` in your terminal environment, then run this command from the repository root.

```sh
node voice/serve.mjs
```

Open the single-use link printed in your terminal. Keep that link and your key private. The local companion issues short-lived credentials. On the hosted site, **Connect voice** also accepts one temporary client secret per partner. Never paste a permanent key into the browser.

Each partner opens a separate OpenAI Realtime session. Review the cost and audio sharing prompt before joining. **End room** closes the connections. [Personalization](docs/reports/voice-personalization.md) starts off. You can enable it for the session or device, pause it or clear the profile. Suggestions use your feedback and pause settings. They do not retrain the speech model.

### Headless use

Run `node voice/agent.mjs` and send one JSON command per line. These three commands work without provider credentials or a microphone.

```jsonl
{"op":"catalog"}
{"op":"set","config":{"mode":"debate","bots":["mira","sol"],"learning":"session"}}
{"op":"status"}
```

The [agent](voice/agent.mjs) accepts PCM audio in 20 ms frames after you explicitly consent and start a room. Use `--profile NAME` for local preferences or `--tiny` for [local English captions](voice/local_tiny_asr.py). Captions require the Python packages and cached Whisper Tiny model in the [voice test setup](.github/workflows/voice.yml). The [Context.dev connector](docs/reports/voice-context.md) requires `--context` and separate approval for each lookup. Review the source before attaching it to a room.

Send `{"op":"usage"}` for the current room or the last room in this process.
The browser shows **Last room** after a call. Input and playback counts use
24,000 samples per second. `committedSamples` counts each sent turn once.
`sentSamples` counts successful microphone writes across all connections,
including short or cleared turns. `sharedSamples` counts bot audio forwarded
to other partners. Only acknowledged playback advances `playedSamples`.

A turn can produce several responses. The totals include only matched
[Realtime usage reports](https://developers.openai.com/api/reference/resources/realtime/server-events),
including reports on cancelled replies. `missingReports` identifies gaps.
Token counts are null until the first valid report. The app makes no cost
estimate from audio length. These room summaries stay in memory.

## Windows desktops

[Rune](rune-desktop/README.md) uses Rust. [Blood](blood-desktop/) is a separate native prototype written in [Blood Language](https://github.com/anomalyco/blood). Both use Windows Speech for local, turn-based English (US) practice. See the [comparison and release checks](docs/desktop-comparison.md) for what each build has passed.

### Earlier Rune preview

[Download the Windows x64 ZIP](https://github.com/rookiepirate71-droid/voice2voice/releases/download/v0.2.1-windows.4/open-interview-rune-0.2.1-windows.4-x64.zip) · [Windows setup](rune-desktop/WINDOWS.md) · [Demo](https://youtu.be/aJ4vMHBx7dk)

Earlier releases and package names still use Open Interview.

- Six practice modes are available in Studio: Interview, Language, Social Skills, Study, Speech Practice, and Free Conversation.
- Windows Speech handles English (US) recognition and synthesis locally. Normal practice does not save microphone audio. Transcripts stay in session memory.
- The optional Ollama coach receives recognized text only when the user enables it. It returns written tips and does not power the speech loop.
- The local coach preset is `qwen2.5:3b-instruct-q4_K_M`. The model library also offers the smaller `qwen2.5:0.5b` option.
- Provider keys are stored in the encrypted Rune vault. Cloud requests require explicit consent and do not silently replace local speech.
- The preview does not provide full-duplex voice or candidate competency grades. Scoring stays disabled until the exact question heard can be verified.

### Rune architecture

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
| Web preview | `site/` | Voice studio, local companion UI and film |

The Rune dependency is pinned to upstream revision `cd14bcba7d5c1778177d0c47c832605f2da0db1e`. Workspace Rust code forbids `unsafe`.

## Visuals

The [film](site/scripts/film.mjs) combines crystal renders from headless Blender with WebGL particles and a C++ WebAssembly simulation. [Bloodshot Studio](https://github.com/anomalyco/bloodshot) renders the [Blood waveform scene](site/scripts/signal.blood). The three earlier Rune posters below share the [motion poster](site/public/readme-posters/rune-particle-motion.gif) palette.

<p align="center">
  <img src="site/public/readme-posters/poster-local-voice.png" width="31%" alt="Procedural particle poster for local English speech in Rune" />
  <img src="site/public/readme-posters/poster-six-modes.png" width="31%" alt="Procedural particle poster showing Rune's six practice modes" />
  <img src="site/public/readme-posters/poster-study-mode.png" width="31%" alt="Procedural particle poster for source-grounded Study mode" />
</p>

Regenerate the posters with `python3 site/scripts/render_readme_posters.py`. The optional art script requires Pillow.

## Build and test

For voice and privacy work in Replicas, see the [development guide](docs/replicas.md) for workspace setup, automatic Rust checks, and how to rerun a failing test.

See [native compiler decisions and checks](docs/native-builds.md) before changing a build toolchain.

Run the room and companion tests with `node --test site/tests/voice*.test.mjs voice/*.test.mjs`.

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

## Further reading

- [Voice room design](docs/reports/voice-wrapper-harness-architecture.md)
- [Context.dev](https://docs.context.dev/install-mcp) provides optional web context. [Exa.ai](https://exa.ai/docs/search/quickstart) was evaluated for [source discovery](docs/reports/exa-firecrawl-rune-integration-pitch.md) and is not enabled in the app.
- [Windows installation, speech behavior, and limitations](rune-desktop/WINDOWS.md)
- [Rune workspace, crate layout, and headless UI tests](rune-desktop/README.md)
- [Integration handoff](HANDOFF.md)
- [Product documentation](https://voice-voice.online/docs/)
- [Pitch deck](submission/open-interview-scaler-round-2-pitch.pdf)
