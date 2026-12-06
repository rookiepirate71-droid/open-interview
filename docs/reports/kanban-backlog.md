---
qualia: writeup
---

# Voice-to-Voice Wrapper — Kanban Board, Backlog & Bug/Spike Tracker

*Shared operational board for all agents. Update this board and `research/open-interview-knowledge.json` at every completed block. End goal: a verified, local-first + BYOK full-duplex voice-to-voice wrapper (6 modes, strict mode-locking, <15 GiB small-GPU runtime, authenticated gateway, brutalist UI, and YC-ready empirical benchmarks).*

---

## Completed

- [x] **Sequential App Audit** — Confirmed existing `open-interview` desktop app is segmented sequential Whisper–Ollama–Piper; requires new frame-streaming path. [[claim:C-2d7bf60d2dc9]]
- [x] **External Context Protocol & Coordinator** — Built `context_contract.py`, `interview_coordinator.py`, `interview_server.py` (opt-in external-controller mode, monotonic version/turn, expiry, private-note exclusion).
- [x] **Developer-Gated Desktop Duplex Preview & Echo Guard** — Wired audio/transport preview with browser `echoCancellation` fail-closed check (real acoustic suppression still unverified). [[claim:C-72e08c937b96]] [[claim:C-32f089eb01a8]]
- [x] **Capture Cancellation Race Fix** — Fixed late `getUserMedia` / `AudioContext.resume` / worklet leak after preview stop; 60/60 focused tests passed. [[claim:C-0b87d63eb325]] [[claim:C-817d1cba13d3]]
- [x] **CPU Transport Baseline & Pipelining Spike** — 164-frame fake-echo median 48.3 ms [[claim:C-7d018cfef77f]]; 2-frame pipelining gave 8.1% unpaced gain but worse p95 and no paced benefit -> retain serial depth.
- [x] **Voice-to-Voice Personalization Harness (Phase 1)** — Built `voice_harness/` (6-mode lock, live acoustic/lexical signal extractor, prefix-cache delta compiler, local/BYOK provider registry, coordinator bridge); 15/15 unit tests + 12/12 offline eval scenarios passed.
- [x] **NF4 Main-Transformer Refactor & L4 24 GB Pilot** — 4/4 CPU equivalence tests passed against pinned upstream Moshi modules; single **L4 24 GB** run hit **9.84 GiB NVML peak** (<15 GiB cap), **57.22 ms p50 / 59.38 ms p95** (<80 ms frame budget), and **-30.47 dBFS** post-injection speech where offline `faster-whisper-tiny.en` detected the injected keyword (`expected_hits: [0]`, `forbidden_hits: []`). [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]] [[claim:C-c2aaa3096da0]]
- [x] **Post-Injection Spoken Compliance Grader** — Built `runs/audio_verification/compliance_grader.py` (6/6 tests + offline Whisper smoke).
- [x] **Live Audio-Only Pipeline Simulation** — Built `runs/audio_pipeline_sim/` (56 stage rows, 7/7 tests); proved capture queues must be time-sized (ms), not fixed frame count. [[claim:C-f9b925af4e60]] [[claim:C-c3f37ab1c918]]
- [x] **CPU & Hybrid Load-Distribution Edge-Case Simulator** — Verified 1/4/8/16 concurrent streams (0% >80 ms misses, 10.78 ms p99 at 16x), fail-closed privacy under local overload, authorized BYOK overflow + budget cap, stateful session affinity, and circuit-breaker trip/recovery. [[claim:C-d1c1640cc955]] [[claim:C-631ca49ddc65]]
- [x] **Brutalist 6-Mode Wrapper UI Prototype** — Built `voice_preview/wrapper-ui.html` (all 6 modes, 8 providers, local default, cloud consent gate, disabled live send until TLS gateway).
- [x] **Study Mode Source Container** — Built `voice_harness/study_container.py` (7/7 tests including real PDF extraction, exact citations, opt-in public fetcher policy).
- [x] **Live Public Question Connector & Selector** — Built `public_interview_data/live_questions.py` and `open-interview/packages/engine/src/questionSuggestions.ts` (7/7 tests).
- [x] **Detached Live Feedback Controller** — Built `open-interview/packages/engine/src/liveFeedback.ts` (10/10 mock tests; stays disabled until trustworthy heard-question verifier exists [[claim:C-6c16d503a362]]).
- [x] **BYOK Credential Vault Prototype** — Built `open-interview/apps/desktop/main/byokVault.ts` (16/16 Node tests on simulated OS backends).

---

## Doing (In Progress Now)

- [ ] **`T-d666a25860da` — GPU L4 Load Edge Cases** (`Duplex Inference` on warm L4 `7b229bdc51054552b991c9f51f388bd0`): 80 ms-paced steady-state, 5x burst mid-stream injections, 2-session admission/OOM probe, teardown VRAM leak check, 320+ frame KV stability.
- [ ] **`T-fe1bd25b521a` — L4 100% Saturation Sweep** (`Duplex Inference`, queued behind `T-d666a25860da` on same warm L4): Shared-weight batched concurrency `batch_size = 1, 2, 4, 8`, NVML SM compute/memory utilization, power/thermal, max concurrent real-time sessions <=80 ms p95.
- [ ] **`T-49bd6c163aca` — Finalize GPU + CPU Load Report** (`Qualia`, blocked by `T-d666a25860da`, `T-fe1bd25b521a`): Merge L4 stress & 100% saturation metrics into `research/load-distribution-edge-cases-report.md` and `open-interview/docs/reports/`.

### Paused by User (Resume in UI tabs to continue)
- [ ] `T-df1e84533189` — Async context delivery (`Context Delivery`)
- [ ] `T-069decea6e9e` — Fix cloud system-prompt redaction gap [[claim:C-dcb92a5093c1]] (`Connectors`)
- [ ] `T-e3beab43a90c` — Hybrid load scheduler in `packages/providers` (`Hybrid Routing`)
- [ ] `T-41c49484056c` — Multi-provider Voice SDK adapters (`Voice SDKs`)

---

## To Do (Backlog Until End Goal)

### 1. Immediate Spikes & Bug Tests
- [ ] **SPIKE-01: MiniCPM-o 4.5 on L4 24 GB** — Benchmark Apache-2.0 MiniCPM-o 4.5 (~12 GB) vs NF4 DuetaSpan-7B on the same L4 (VRAM, p95 latency, barge-in yield, spoken mode-lock adherence).
- [ ] **SPIKE-02: Multi-Trial Real-Audio Context & Barge-In A/B** — Run >=10 paired authorized audio trials with human listening + dual offline Whisper (`tiny.en` + `base.en`) to verify spoken compliance beyond single cold fixture.
- [ ] **BUG-01: GitHub Push 403 Write Permission** — Enable `contents:write` on connected GitHub token (`rookiepirate71-droid/open-interview`) and push `qualia/duplex-live-integration-20261202`.
- [ ] **BUG-02: Desktop Output-Pull Coupling** — Decouple asynchronous server audio delivery from next input-frame IPC pull [[claim:C-4532416b82e8]].
- [ ] **BUG-03: Cloud System-Prompt Redaction Gap** — Ensure cloud router redacts job description & candidate brief inside system prompt [[claim:C-dcb92a5093c1]].
- [ ] **BUG-04: Python 16x Thread GIL Tail Latency** — Cap live audio workers at <=8 per Python process or shard across processes (p99 rose from 2.62 ms at 4x to 10.78 ms at 16x [[claim:C-d1c1640cc955]]).
- [ ] **BUG-05: Capture Queue Sizing** — Convert fixed 3-frame capture queues to millisecond-bounded buffers (prevents 12x drop spike at 20 ms framing [[claim:C-c3f37ab1c918]]).

### 2. Core Product & Security Milestones
- [ ] **PROD-01: Authenticated TLS Browser Gateway** — Add TLS, expiring user-bound tokens, and origin policy to `voice_preview/gateway.py` so real microphone/speaker preview can be enabled safely [[claim:C-ce3ddd96341e]].
- [ ] **PROD-02: Wire Real Streaming ASR + Heard-Question Verifier** — Connect real streaming ASR so `liveFeedback.ts` only scores when the spoken question is verified [[claim:C-6c16d503a362]].
- [ ] **PROD-03: Real Acoustic Echo Cancellation (AEC) Hardware Test** — Measure actual speaker-to-mic echo leakage and barge-in on real laptop hardware [[claim:C-32f089eb01a8]].
- [ ] **PROD-04: Wire BYOK Vault + Multi-Provider Voice SDKs** — Connect `byokVault.ts` to OpenAI Realtime, ElevenLabs Realtime (OpenAI-compatible), Gemini Live, Sarvam AI, and localhost Ollama auto-detect with explicit per-session cloud consent.
- [ ] **PROD-05: End-to-End 45–60 min Session & 90 min Soak Test** — Verify zero VRAM/RSS drift, clean reconnects, and sustained real-time pacing over full interview duration.

### 3. Fine-Tuning & YC Readiness
- [ ] **FT-01: Targeted LoRA/DPO Fine-Tuning (Gate-Driven)** — Only if SPIKE-01/SPIKE-02 show mode-lock or rubric-probe adherence gaps on the chosen local backbone; train on consented role-locked duplex dialogues.
- [ ] **YC-01: Benchmark & Demo Package** — Compile head-to-head numbers (NF4 DuetaSpan / MiniCPM-o + harness vs raw models on latency, VRAM, interruption yield, mode-lock adherence) and clean brutalist live demo for YC application.
