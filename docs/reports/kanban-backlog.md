---
qualia: writeup
---

# Voice-to-Voice Wrapper — Kanban Board, Backlog & Bug/Spike Tracker

*Shared operational board for all agents. Update this board, its repo mirror (*`open-interview/docs/reports/kanban-backlog.md`*), and *`research/open-interview-knowledge.json`* at every completed block. End goal: a verified, local-first + BYOK full-duplex voice-to-voice wrapper (6 modes, strict mode-locking, <15 GiB small-GPU runtime, authenticated TLS gateway, brutalist UI, and YC-ready empirical benchmarks).*

---

## Completed

- **Sequential App & Runtime Audits (**`T-b7c232a83991`**, **`T-aab14203bf8a`**, **`T-951ee0ae3a75`**, **`T-e9a0f92249df`**)** — Confirmed sequential Whisper–Ollama–Piper flow [[claim:C-2d7bf60d2dc9]], serialized competency evaluation / post-STT timer [[claim:C-2bc1c2ce3c3b]], delivery-based confidence cue [[claim:C-d43c3a053331]], cloud system-prompt redaction gap [[claim:C-dcb92a5093c1]], desktop output-pull coupling [[claim:C-4532416b82e8]], and leakage-safe prompt evaluation plan (`research/system-prompt-evaluation.md`).
- **External Context Protocol & Coordinator (**`T-f9ef3ef052a2`**, **`T-7f19a7680a04`**)** — Built `context_contract.py`, `interview_coordinator.py`, `interview_server.py` (opt-in external-controller mode, monotonic version/turn, expiry, private-note exclusion).
- **Developer-Gated Desktop Duplex Preview & Echo Guard** — Wired audio/transport preview with browser `echoCancellation` fail-closed check (real acoustic suppression still unverified). [[claim:C-72e08c937b96]] [[claim:C-32f089eb01a8]]
- **Capture Cancellation Race Fix (**`T-16bc9e42d0ff`**)** — Fixed late `getUserMedia` / `AudioContext.resume` / worklet leak after preview stop; 60/60 focused tests passed; committed at `2c6b383`. [[claim:C-0b87d63eb325]] [[claim:C-817d1cba13d3]]
- **CPU Transport Baseline & 2-Frame Pipelining Study (**`T-fc3f190afc4c`**, **`T-7f1ee6eecd8c`**)** — 164-frame fake-echo median 48.28 ms [[claim:C-7d018cfef77f]]; 2-frame pipelining gave 8.1% unpaced gain (29.75 vs 32.37 ms) but nearly doubled frame p95 (0.381 vs 0.197–0.203 ms) and paced live capture never filled slot 2 -> retain serial depth; full appendix at `runs/cpu_stream_pipeline/duplex-frame-pipelining-study.md` (`3d4ef32`). [[claim:C-2441fabbce05]]
- **Voice-to-Voice Personalization Harness (**`T-5ac73e5815a4`**, **`T-df0c8d3b261d`**)** — Built `voice_harness/` (6-mode lock, live acoustic/lexical signal extractor, prefix-cache delta compiler, local/BYOK provider registry, coordinator bridge); 15/15 unit tests + 12/12 offline eval scenarios passed.
- **NF4 Main-Transformer Refactor & L4 24 GB Pilot (**`T-518d2ef70531`**, **`T-7c1bf6d3c5a5`**)** — 4/4 CPU equivalence tests passed against pinned upstream Moshi modules; single **L4 24 GB** run hit **9.84 GiB NVML peak** (<15 GiB cap), **57.22 ms p50 / 59.38 ms p95** (<80 ms frame budget), and **-30.47 dBFS** post-injection speech where offline `faster-whisper-tiny.en` detected the injected keyword (`expected_hits: [0]`, `forbidden_hits: []`). [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]] [[claim:C-c2aaa3096da0]]
- **Post-Injection Spoken Compliance Grader (**`T-27f153fab8cd`**)** — Built `runs/audio_verification/compliance_grader.py` (6/6 tests + offline Whisper smoke).
- **Live Audio-Only Pipeline Simulation (**`T-9eabdf55cd33`**)** — Built `runs/audio_pipeline_sim/` (56 canonical stage rows, 7/7 tests); proved capture queues must be time-sized (ms), not fixed frame count. [[claim:C-f9b925af4e60]] [[claim:C-c3f37ab1c918]]
- **CPU & Hybrid Load-Distribution Edge-Case Simulator (**`T-0439fabd5652`**)** — Verified 1/4/8/16 concurrent streams (0% >80 ms misses, 10.78 ms p99 at 16x), fail-closed privacy under local overload, authorized BYOK overflow + budget cap, stateful session affinity, and circuit-breaker trip/recovery. [[claim:C-d1c1640cc955]] [[claim:C-631ca49ddc65]]
- **L4 24 GB GPU Edge-Case Stress Suite (**`T-d666a25860da`**)** — Single warm 164f/384f p95 59.11/59.34 ms (0% misses), 5x burst prefills 9.15% misses (107.33 ms p95), 2 unbatched models fit in 18.83 GiB but missed 99.375% of 80 ms deadlines. [[claim:C-58384f314591]] [[claim:C-ea6b023a84d1]]
- **L4 100% Batched Saturation Sweep & CUDA Graph Control (**`T-fe1bd25b521a`**)** — Shared-weight `B=1/2` passed at 56.20/66.49 ms p95 (0% misses, 9.84/11.37 GiB); `B=4/8` fit in 14.58/20.68 GiB (100% peak NVML util at B8) but accumulated deadline backlog; CUDA graphs gave ~5.3x speedup at B1 (56.08 vs 296.97 ms). Device verified 0 MiB / idle. [[claim:C-14e64bb1bb53]] [[claim:C-eacd7aee2462]]
- **Brutalist 6-Mode Wrapper UI Prototype (**`T-30a76aa64dfd`**)** — Built `voice_preview/wrapper-ui.html` (all 6 modes, 8 providers, local default, cloud consent gate, disabled live send until TLS gateway).
- **Study Mode Source Container (**`T-462ee221ceab`**)** — Built `voice_harness/study_container.py` (7/7 tests including real PDF extraction, exact citations, opt-in public fetcher policy).
- **Live Public Question Connector & Selector (**`T-12a6ff2c0405`**, **`T-d05ae82393e0`**)** — Built `public_interview_data/live_questions.py` and `open-interview/packages/engine/src/questionSuggestions.ts` (7/7 tests).
- **Detached Live Feedback Controller (**`T-8e7801a76f64`**)** — Built `open-interview/packages/engine/src/liveFeedback.ts` (10/10 mock tests; stays disabled until trustworthy heard-question verifier exists [[claim:C-6c16d503a362]]).
- **BYOK Credential Vault Prototype (**`T-59e37188de6c`**)** — Built `open-interview/apps/desktop/main/byokVault.ts` (16/16 Node tests on simulated OS backends; committed at `2c6b383`).
- **Combined Load Report & Project-Level Research Paper (**`T-49bd6c163aca`**)** — Finalized `research/load-distribution-edge-cases-report.md` (`9512b95`) and `research/open-interview-duplex-research-paper.md` (`3d4ef32`) with all successes, failures, mistakes, metrics, claim IDs, and logs.
- **Multi-Provider Voice SDK Adapter (**`T-41c49484056c`**)** — Built `voice_sdk/base.py`, `voice_sdk/openai_realtime.py`, and `voice_sdk/README.md` (8/8 fake-socket tests passed, explicit cloud-audio consent & BYOK; Gemini Live / LiveKit / Pipecat documented, unwired). [[claim:C-6b6152d55f57]]
- **Hybrid Load Scheduler (**`T-e3beab43a90c`**)** — Built `open-interview/packages/providers/src/hybridLoadBalancer.ts`, `hybridLoadBalancer.test.ts`, and `hybridLoadBalancer.md` (9/9 isolated Vitest mock tests + strict TypeScript passed; detached, no live billing/throughput claims).
- **Async Context Delivery Actor (**`T-df1e84533189`**)** — Built `live_context_runtime/` (`LiveContextRuntime`, dedicated worker serializing model I/O, bounded queues, fail-closed invalidation on in-flight prefill); 8 actor + 80 root tests passed [[claim:C-0596f96f4756]] [[claim:C-b3ffb9e5d6f2]].
- **Master Verification & Real-Time Monitoring Runner (**`T-2a3c15bea978`**, **`T-c41fd5b1df72`**, **`T-1bcd349b8afe`**)** — Built `runs/final_verification/run_all_checks.py` with atomic JSON/JSONL `run_id` sync (`live_monitor.jsonl` + `final_verification_report.json`); integrated CPU run passed **9/9 suites (0 failures, 2 GPU checks ready via **`--with-gpu`**) in 12.17 s**; canonical harness CPU table `C-26c008bb592d`.
- **Hardware-Calibrated Admission & Buffer Guards (**`T-c41fd5b1df72`**, closes **`BUG-04`** & **`BUG-05`**)** — Implemented `voice_harness/admission.py` (4/4 tests) enforcing `<=8` audio workers/process, millisecond-bounded capture ring sizing, L4 `1 unbatched / 2 batched + CUDA graphs` cap, and `>=20-frame` mid-stream injection rate limiting.
- **Desktop Async Output-Push Decoupling (**`T-edd142b7b5ec`**, closes **`BUG-02`**)** — Decoupled queued server audio delivery from next input-frame IPC pull with bounded 1-chunk in-flight ACK credit and legacy pull compatibility; 65 Node + 12 IPC/preload tests passed. [[claim:C-4532416b82e8]]
- **Unified 6-Mode Voice Wrapper Server (**`T-0eb9013aa059`**)** — Built `voice_app/server.py` wiring all 6 modes, admission guards, `StudyContainer`, `ExternalInterviewCoordinator`, expiring origin/user-bound token gateway, brutalist UI serving, and `/api/monitor/status`; 3/3 E2E tests passed. Fixed CPU-only 0 GB VRAM allowance for `local_ollama_cascaded` (`C-f85c6c7f6049`).
- **Cloud System-Prompt Redaction Fix (**`T-069decea6e9e`**, closes **`BUG-03`**)** — Applied pattern redaction to routed cloud and external OpenAI-compatible system prompts while preserving local profiles; 65/65 tests passed (`8ca968f`). [[claim:C-dcb92a5093c1]] [[claim:C-a630081aa8d4]]
- **Low-RAM (4/8/12/16 GB) & Intel i5/i7 CPU-Constrained Benchmark (**`T-7589494bc29d`**)** — Measured 20 reps/condition on 1/2/4 x86 CPUs (`C-bdc46524810c`, `C-4d2bddf558c7`): `faster-whisper-tiny.en` INT8 p95 767/412/310 ms (695–735 MiB RSS) on 13.12 s audio; Study null-engine loop p95 0.0092–0.0093 ms/frame (90–98 MiB RSS); authored `research/low-ram-cpu-benchmarks.md` with 4/8/12/16 GB lowest-settings profiles.
- **Full 11/11 **`--with-gpu`** L4 Verification & Signoff (**`T-e714f5cbf046`**, **`T-0ac33d98bf93`**)** — All **11/11 stages passed (0 failed, 0 skipped, 659.08 s, **`run-20261206T151421Z`**)** with atomic JSON/JSONL `run_id` agreement, 11 live stage rows (`C-2a04c81c303d`), 9 fresh run-namespaced L4 GPU rows (`C-58384f314591` rev 4), and `nvidia-smi` confirmed 0 MiB / 0 processes after exit. [[claim:C-852cf3dc2a21]]
- **Native Rust Rune Desktop App (**`open-interview/rune-desktop`**, **`T-444e5605f90e`**..**`T-1979e1e9b22a`**)** — Built zero-Electron native GPU desktop application pinned to `anomalyco/rune` (`rev cd14bcba`, modeled on `anomalyco/opencode-rune`) with 6 decoupled `#![forbid(unsafe_code)]` crates (`oi-hardware` live CPU/RAM/GPU/disk probe + empirical tier recommender, `oi-vault` 0600 encrypted BYOK vault + fail-closed consent + budget cap + BUG-03 PII redaction, `oi-installer` 1-button SHA-256 verified stack installer, `oi-updater` semver/channel feed + SHA-256 staging + `.bak` rollback swap, `oi-voice-core` 6 locked modes + StudyContainer + admission & unverified-scoring guards + `:8765` gateway bridge, `oi-theme` Brutalist Parchment/Obsidian), 6-screen interactive Rune UI (20/20 tests, 0 clippy warnings, 7/7 headless Lavapipe PNG renders inspected), Linux `.tar.gz`/`.deb` + macOS + Windows packaging scripts, `latest.json` manifest builder, and CI/CD templates (`ci-templates/` + `scripts/install-github-workflows.sh`, needed because OAuth token lacks `workflow` scope). [[claim:C-57b6baf7e40c]] [[claim:C-1b7812f38213]] [[claim:C-3feb1c94062d]] [[claim:C-743d4093e927]]

---

## Doing (In Progress / Paused)

*No active or paused tasks remaining; L4 GPU verified 0 MiB / 0 processes after exit.*

---

## To Do (Backlog Until End Goal)

### 1. Immediate Spikes & Bug Tests

- **SPIKE-01: MiniCPM-o 4.5 on L4 24 GB** | *Status:* To Do | *Depends on:* `T-fe1bd25b521a` | *Closing evidence:* Matched L4 benchmark table comparing Apache-2.0 MiniCPM-o 4.5 vs NF4 DuetaSpan-7B on NVML peak VRAM (<15 GiB), paced p95 latency, barge-in yield, and offline Whisper compliance.
- **SPIKE-02: Multi-Trial Real-Audio Context & Barge-In A/B** | *Status:* To Do | *Depends on:* `SPIKE-01`, `T-27f153fab8cd` | *Closing evidence:* >= 10 paired consented real-audio trials graded by dual offline Whisper (`tiny.en` + `base.en`) + human listening log verifying spoken mode-lock and rubric-probe compliance.
- **SPIKE-03: Shared-Weight Batch Size **`B=3`** Probe on L4** | *Status:* To Do | *Depends on:* `T-fe1bd25b521a` | *Closing evidence:* Paced L4 run at `B=3` establishing whether exact real-time capacity cap is 2 or 3 streams (`B=2` passed at 66.49 ms p95; `B=4` failed at 536.25 ms p95 [[claim:C-14e64bb1bb53]]).
- **BUG-01: GitHub Push 403 Write Permission** | *Status:* Completed | *Depends on:* GitHub connector scope | *Closing evidence:* Pushed `09385a7..8ca968f` to `origin/qualia/duplex-live-integration-20261202` and verified via `git ls-remote` + GitHub API.
- **BUG-02: Desktop Output-Pull Coupling** | *Status:* Completed (`T-edd142b7b5ec`) | *Depends on:* `T-16bc9e42d0ff` | *Closing evidence:* 65 Node + 12 IPC/preload tests verified bounded 1-chunk push delivery without waiting for next input-frame IPC request. [[claim:C-4532416b82e8]]
- **BUG-03: Cloud System-Prompt Redaction Gap** | *Status:* Completed (`T-069decea6e9e`, `8ca968f`) | *Depends on:* `T-aab14203bf8a` | *Closing evidence:* 65/65 provider/router/compat tests verify cloud system-prompt pattern redaction with local preservation. [[claim:C-dcb92a5093c1]] [[claim:C-a630081aa8d4]]
- **BUG-04: Python 16x Thread GIL Tail Latency** | *Status:* Completed (`T-c41fd5b1df72`) | *Depends on:* `T-0439fabd5652` | *Closing evidence:* `voice_harness/admission.py` enforces `<=8` live streams per Python process with shard recommendation (`tests/test_admission_guards.py`). [[claim:C-d1c1640cc955]]
- **BUG-05: Capture Queue Sizing (Time vs Frames)** | *Status:* Completed (`T-c41fd5b1df72`) | *Depends on:* `T-9eabdf55cd33` | *Closing evidence:* `capture_queue_capacity_frames(target_buffer_ms, frame_ms)` enforces equal duration headroom (3 frames @ 80 ms == 12 frames @ 20 ms for 240 ms). [[claim:C-c3f37ab1c918]]
- **BUG-06: Connector Telemetry & Piper Allocation Guard** | *Status:* To Do | *Depends on:* `T-aab14203bf8a` | *Closing evidence:* Regression tests fixing nonstreaming cloud TTFT reporting, local token/seed metadata, and Piper buffer allocation guards.
- **BUG-07: Delivery-Based Confidence Routing Cue** | *Status:* To Do | *Depends on:* `T-8e7801a76f64` | *Closing evidence:* Unit test proving audio energy/pace cues do not bias interview question routing unless explicitly enabled as non-grading coaching. [[claim:C-d43c3a053331]]
- **BUG-08: Desktop Hardcoded 8K Ollama Context Window** | *Status:* To Do | *Depends on:* `T-7589494bc29d` | *Closing evidence:* Make `num_ctx` configurable in the desktop client so 8 GB RAM laptops can run lower context windows (e.g., 2K–4K) without client override. [[claim:C-5cac60ca8046]]

### 2. Core Product & Security Milestones

- **PROD-01: Authenticated TLS Browser Gateway** | *Status:* To Do | *Depends on:* `T-30a76aa64dfd` | *Closing evidence:* TLS-enabled gateway with expiring user-bound tokens, verified HTTPS origin policy, and passing browser handshake + disconnect cleanup tests. [[claim:C-ce3ddd96341e]]
- **PROD-02: Real Streaming ASR + Heard-Question Verifier** | *Status:* To Do | *Depends on:* `PROD-01`, `T-8e7801a76f64` | *Closing evidence:* End-to-end test proving `liveFeedback.ts` enables scoring only when independent streaming ASR confirms the spoken question. [[claim:C-6c16d503a362]]
- **PROD-03: Real Hardware Acoustic Echo Cancellation (AEC) Test** | *Status:* To Do | *Depends on:* `PROD-01` | *Closing evidence:* Measured speaker-to-microphone echo attenuation (dB) and barge-in false-trigger rate on real laptop hardware. [[claim:C-32f089eb01a8]]
- **PROD-04: Wire BYOK Vault + Multi-Provider Voice SDKs** | *Status:* To Do | *Depends on:* `T-59e37188de6c`, `T-41c49484056c`, `T-e3beab43a90c` | *Closing evidence:* Integration tests covering OS keychain storage, localhost Ollama auto-detect, and explicit-consent BYOK routing for OpenAI Realtime, ElevenLabs Realtime, Gemini Live, and Sarvam AI.
- **PROD-05: 45–60 min Session & 90 min Soak Test** | *Status:* To Do | *Depends on:* `PROD-01`, `SPIKE-01` | *Closing evidence:* Continuous 90-minute L4 soak metrics confirming zero VRAM/RSS leak, clean reconnect recovery, and <1% >80 ms deadline misses.
- **PROD-06: Hosted Small Transcription & Prepaid Credit Metering** | *Status:* To Do | *Depends on:* `PROD-04` | *Closing evidence:* Metered local/hosted small-ASR endpoint with prepaid balance enforcement and fail-closed zero-balance tests.
- **PROD-07: Wire Remaining 5 Voice Modes** | *Status:* To Do | *Depends on:* `PROD-01`, `T-462ee221ceab` | *Closing evidence:* Live integration tests for `speech_practice`, `language`, `study` (with source container), `social_skills`, and `free_conversation` preserving strict mode-lock.
- **PROD-08: Final Integrated Verification & Real-Time Monitoring Re-Run** | *Status:* To Do (Runner Built: `runs/final_verification/run_all_checks.py`) | *Depends on:* `PROD-01..07`, `SPIKE-01..02` | *Closing evidence:* Full `--with-gpu` re-run of all Python, Node, CPU, live-audio, and L4 GPU tests/benchmarks streaming live telemetry to `runs/final_verification/live_monitor.jsonl` + `final_verification_report.json` with 0 failures and refreshed knowledge-graph tables.

### 3. Fine-Tuning & YC Readiness

- **FT-01: Gate-Driven LoRA/DPO Fine-Tuning** | *Status:* Conditional | *Depends on:* `SPIKE-01`, `SPIKE-02` | *Closing evidence:* Triggered only if held-out real-audio trials show mode-lock or rubric-probe failure; requires consented dialogue dataset manifest + before/after held-out ASR + human listening comparison.
- **YC-01: YC Benchmark & Brutalist Demo Package** | *Status:* To Do | *Depends on:* `SPIKE-02`, `PROD-01`, `PROD-05` | *Closing evidence:* Reproducible head-to-head benchmark table (harness + local small-GPU backbone vs raw models) and live authenticated demo video/deployment.

---

## Failed / Ruled-Out Tasks (Archived)

- `T-534a5ab91864`\*\* — Cap GPU with offload (Failed / Ruled Out):\*\* Upstream CPU offload dispatched before checkpoint load [[claim:C-232a976042e4]] and crashed on meta tensors during warmup after order repair [[claim:C-e09143f1669e]]; superseded by CPU-first NF4 main-transformer quantization (`T-518d2ef70531`, `T-7c1bf6d3c5a5`).
- `T-bf5e1177415f`\*\* — Initial Desktop Voice Bridge (Failed / Superseded):\*\* Replaced by opt-in streaming desktop bridge (`T-adff15a95bc9`, `T-3e39273c2cea`, `T-96425361472a`, `T-8003fef7e0b5`).

---

## Inventory Coverage Check (62 Workspace Tasks Reconciled)

- **Completed (60/60 covered):** Core protocol & data (`T-a1ad6acaa8ab`, `T-0f995e44d20c`, `T-ee43532169d8`, `T-2511523f02a0`, `T-ae4a45e9163b`, `T-57d81dec1868`, `T-b23198cc09d3`, `T-7036b1fae75d`, `T-f9ef3ef052a2`, `T-7f19a7680a04`), desktop/audio/preview (`T-71c612004740`, `T-886b539fecfb`, `T-adff15a95bc9`, `T-3e39273c2cea`, `T-96425361472a`, `T-8003fef7e0b5`, `T-952117c6f8fd`, `T-e0a861d09003`, `T-662737459ed4`, `T-31e91062f43e`, `T-951ee0ae3a75`, `T-16bc9e42d0ff`, `T-30a76aa64dfd`, `T-edd142b7b5ec`), A100/L4 GPU & ASR (`T-2c98f924c844`, `T-022b22ead090`, `T-022a2cb005d7`, `T-cc0cc267cbdd`, `T-518d2ef70531`, `T-7c1bf6d3c5a5`, `T-27f153fab8cd`, `T-d666a25860da`, `T-fe1bd25b521a`, `T-080c4496d2cb`, `T-49bd6c163aca`, `T-e714f5cbf046`, `T-0ac33d98bf93`), CPU transport/pipeline/load/low-RAM (`T-fc3f190afc4c`, `T-7f1ee6eecd8c`, `T-9eabdf55cd33`, `T-0439fabd5652`, `T-2a3c15bea978`, `T-c41fd5b1df72`, `T-1bcd349b8afe`, `T-7589494bc29d`), harness/product/audits (`T-b7c232a83991`, `T-aab14203bf8a`, `T-e9a0f92249df`, `T-12a6ff2c0405`, `T-d05ae82393e0`, `T-8e7801a76f64`, `T-59e37188de6c`, `T-41c49484056c`, `T-e3beab43a90c`, `T-df1e84533189`, `T-5ac73e5815a4`, `T-df0c8d3b261d`, `T-462ee221ceab`, `T-0eb9013aa059`, `T-069decea6e9e`).
- **Failed / Ruled Out (2/2 covered):** `T-534a5ab91864`, `T-bf5e1177415f`.
- **Active / Paused (0/0):** All previously paused tasks completed.
- **Backlog Cards (21/21 with Status, Dependencies & Closing Evidence):** `SPIKE-01..03`, `BUG-01..08` (5 closed: `BUG-01..05`; 3 open: `BUG-06..08`), `PROD-01..08`, `FT-01`, `YC-01`. Unmatched tasks: `0`.
