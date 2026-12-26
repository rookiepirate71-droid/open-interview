---
qualia: writeup
---

# Open Interview x Interlatent Ivy: Architecture, Work Division, Verified Integration Status, and Funding Proposal

## Executive Summary

Open Interview is an open-source, local-first desktop practice application whose legacy pipeline records completed audio turns into WAV files and runs speech-to-text, language modeling, and text-to-speech sequentially [[claim:C-2d7bf60d2dc9]]. Across prior research in Qualia (the computational research environment housing the audio engine, benchmarks, and native desktop builds), we refactored the full-duplex speech stack around DuetaSpan-7B (a PersonaPlex-derived 7-billion-parameter speech model operating on 80 ms audio frames at 24 kHz) using CPU-first 4-bit NormalFloat (NF4) quantization of the main transformer. That stack runs on a single NVIDIA L4 24 GB GPU at 9.84 GiB device-wide NVIDIA Management Library (NVML) peak memory and 59.38 ms p95 frame latency [[claim:C-03e74f444d3e]], sustains up to two synchronized shared-weight streams at 66.49 ms p95 and 11.37 GiB [[claim:C-14e64bb1bb53]], passes an 11/11 CUDA-enabled verification suite in 659.08 s [[claim:C-71a8627d3041]] [[claim:C-852cf3dc2a21]], and ships with a six-crate native Rust desktop application (`open-interview/rune-desktop`, `#![forbid(unsafe_code)]`) verified across 34/34 unit/UI/security tests and end-to-end HTTP self-updating [[claim:C-13127a09595f]] [[claim:C-93ec8dd4972d]].

Adding live visual awareness (camera setup quality checks, whiteboard and code-editor state transitions, and visual speaking-turn onset detection) directly onto the same L4 GPU would compete with DuetaSpan-7B's tight 80 ms compute budget, where disabling CUDA graphs raises batch-1 latency to 296.97 ms [[claim:C-eacd7aee2462]] and burst context insertions break the 80 ms deadline [[claim:C-ea6b023a84d1]]. Interlatent Ivy (`https://interlatent.com`) complements Qualia directly: Ivy provides hosted video dataset management, vision inspection and segmentation tools (Grounding DINO, SAM video tracking, subtask segmentation, and Python ffmpeg recipes), metered custom vision model training (`run_training` bounded by `max_compute_usd`), and deployed pipeline APIs without displacing local audio compute.

We have built and verified the integration layer in [[file:ivy_agent/client.py]] and [[file:ivy_agent/experiments.py]]. Across 21/21 pytest checks, offline ethical/licensing/contract dry-runs, and safe zero-spend live probes against `https://interlatent-api.fly.dev`, public `/health` and `/api/v1/meta` returned HTTP 200 and `IVY_API_KEY` (prefix `ilk_`) authenticated cleanly against Deployed Pipelines (HTTP 404 on a nonexistent probe deployment, zero spend) [[claim:C-5137675f594a]] [[claim:C-af639653928f]]. Live Streamable HTTP Model Context Protocol (MCP, protocol `2025-06-18`) at `/api/mcp/` returned HTTP 401 because both `IVY_API_KEY` and `IVY_MCP_API_KEY` currently store the `ilk_` pipeline key rather than a dedicated Agent key created under Interlatent **Settings -> Agents -> Manual setup** (`/api/v1/mcp/keys`) [[claim:C-af639653928f]]. Exporting an Agent key unlocks live execution of three open-licensed vision experiments capped at $16 total for pilots ($80 full runs) before scaling into a structured compute-grant ($10,000), pre-seed ($150,000), or seed ($750,000) roadmap.

---

## 1. Architectural Complementarity: Why Interlatent Ivy and Qualia Fit Without Overlap

Open Interview requires two distinct real-time capabilities that have opposite hardware profiles and failure modes: continuous sub-80 ms full-duplex voice generation on user or edge hardware, and asynchronous video understanding plus custom small-vision model training across large visual corpora.

### 1.1 What Qualia Owns Today (Verified Audio, Control, and Desktop Stack)

Work completed in Qualia established and bounded the audio-first foundation:

- **Small-GPU Full-Duplex Speech Runtime:** Refactoring DuetaSpan-7B's 128 main-transformer linear layers to CPU-first NF4 quantization (retaining BF16 for the depth transformer, embeddings, audio codec, and output heads) reduced L4 24 GB NVML peak memory to 9.84 GiB with 59.38 ms p95 frame latency and audible post-injection speech (-30.47 dBFS) containing the offline `faster-whisper-tiny.en` detected keyword [[claim:C-03e74f444d3e]] [[claim:C-c2aaa3096da0]]. Shared-weight batching admits at most two synchronized paced streams (66.49 ms p95, 11.37 GiB) before compute saturates [[claim:C-14e64bb1bb53]], while CUDA graph replay is mandatory for staying inside the 80 ms frame budget [[claim:C-eacd7aee2462]].
- **Deterministic Context Control and Privacy Guardrails:** `ContextUpdateContract` ([[file:context_contract.py]]) enforces monotonic turn and version numbers, finite Unix-second expiry, public `visibility="model"` filtering, and rejection of explicit `evaluation_notes`. Pattern redaction now strips sensitive prompt fields before routed cloud and external OpenAI-compatible system prompts while preserving local profiles, though pattern matching does not guarantee full anonymization [[claim:C-dcb92a5093c1]]. Hybrid routing invariants (fail-closed privacy under local overload, Bring-Your-Own-Key (BYOK) budget caps, session affinity, and circuit-breaker recovery) passed isolated simulation [[claim:C-631ca49ddc65]] [[claim:C-f089842b916b]].
- **Native Rust Desktop Shell and Low-RAM Accessibility:** The zero-Electron Rune desktop application (`open-interview/rune-desktop`, pinned to `anomalyco/rune` rev `cd14bcba`, `#![forbid(unsafe_code)]`) passes 34/34 unit, security, and headless UI tests (with ChaCha20-Poly1305 AEAD vault encryption, mandatory SHA-256/HTTPS installer checks, and monotonic frame-TTL session lifecycles) with 0 clippy warnings, renders 7/7 software-rendered Vulkan screens via Lavapipe, and verifies real HTTP self-updating with SHA-256 verification and `.bak` rollback [[claim:C-13127a09595f]] [[claim:C-93ec8dd4972d]] [[claim:C-57b6baf7e40c]]. On CPU-constrained x86 setups (1 to 4 threads), offline `faster-whisper-tiny.en` INT8 transcription drops latency as CPU allowance grows while staying near 695 to 735 MiB resident set size (RSS) [[claim:C-4d2bddf558c7]] [[claim:C-bdc46524810c]].
- **Explicitly Unverified Voice Gates:** Live real-microphone acoustic echo cancellation (AEC) remains unverified [[claim:C-32f089eb01a8]], live browser voice preview remains blocked pending an authenticated TLS gateway [[claim:C-ce3ddd96341e]], automated final-answer scoring stays disabled until an independent heard-question verifier exists [[claim:C-6c16d503a362]], and the OpenAI Realtime adapter has passed fake-socket checks only [[claim:C-6b6152d55f57]].

### 1.2 Why Vision Belongs in Interlatent Ivy Rather Than on the Voice GPU

Technical interviews and study sessions are visual as well as verbal: candidates sketch architectures on whiteboards, edit code panes, step through slides, and run into lighting or framing issues before a session starts. Running general Vision-Language Models (VLMs) on the local L4 voice GPU is structurally incompatible with our measured L4 headroom: compute saturates at two NF4 audio streams [[claim:C-14e64bb1bb53]], and even five mid-stream text prefills spaced 16 frames apart pushed p95 frame time to 107.33 ms and caused 9.15% >80 ms deadline misses [[claim:C-ea6b023a84d1]]. Furthermore, curating video datasets, segmenting multi-hour recordings, running Grounding DINO and SAM video tracking, and iterating custom vision models require hosted video storage and burst GPU training pipelines rather than a long-lived stateful audio runtime.

Interlatent Ivy supplies that missing visual infrastructure cleanly. Per Interlatent's public documentation (`https://interlatent.com/llms.txt` and `https://interlatent.com/pricing`), Ivy imports or inspects video in place from connected storage, runs hosted vision analysis, segmentation, object tracking, and custom Python ffmpeg recipes, trains specialized vision models against explicit account-credit budgets (`max_compute_usd`), and packages repeatable recipes into deployed pipeline APIs (`POST /api/v1/deployments/{deployment_id}/runs`). Specializing vision models on Ivy keeps per-minute inference latency and cost below general VLM polling while leaving Qualia's L4 and desktop resources dedicated to real-time audio.

---

## 2. Work Division Matrix and Cross-System Data Contracts

### 2.1 System Ownership and Compute Boundary

| Subsystem | Primary Platform | Execution Target | Responsibilities | Explicit Non-Responsibilities |
| --- | --- | --- | --- | --- |
| Full-duplex voice generation & quantization | Qualia / Open Interview | Local L4 24 GB GPU or user GPU | 80 ms NF4 DuetaSpan-7B / MiniCPM-o inference, CUDA graphs, KV-cache stability, audio framing | Raw video ingestion, heavy VLM inference, video annotation |
| Session controller & personalization harness | Qualia / Open Interview | Local CPU (`voice_harness/`, `context_contract.py`) | 6 locked modes, acoustic/lexical delivery proxies, `ContextUpdateContract`, admission & 20-frame injection rate limiting | Trait, emotion, accent, or demographic scoring |
| Native desktop shell & security | Qualia / Open Interview | User desktop (`open-interview/rune-desktop`) | Hardware advisor, 0600 encrypted BYOK vault, consent gates, personally identifiable information (PII) redaction, SHA-256 updater, audio I/O | Unauthenticated browser voice origins, silent cloud audio upload |
| Video dataset ingest & quality auditing | Interlatent Ivy | Interlatent hosted compute / customer bucket | Open-licensed clip import, metadata indexing, frame-drop/blur/lighting/sync auditing, fixed train/val/test splits | Storing unconsented candidate recordings or candidate PII |
| Hosted vision tools & labeling | Interlatent Ivy | Interlatent MCP (`/api/mcp/`) | Grounding DINO, SAM video tracking, subtask segmentation, Python ffmpeg keyframe/luma recipes | Direct access to Open Interview rubric scores or private notes |
| Specialized vision model training | Interlatent Ivy | Interlatent Modal GPU (`run_training`) | Budget-capped (`max_compute_usd`) training of compact setup-QA, whiteboard/code transition, and turn-onset models | Unbounded spend without `get_account` balance check and cap |
| Deployed vision pipeline inference | Interlatent Ivy -> Qualia | `POST /api/v1/deployments/{id}/runs` | Batch/async clip processing, presigned artifact export, read-only `GET /api/v1/runs/{id}` polling | Synchronous blocking inside the 80 ms audio frame loop |
| Multimodal context fusion | Shared contract (`ivy_agent/experiments.py`) | Local CPU bridge (`VisualContextBridge`) | Schema/ethics/license checks, `<=480`-char `[VISUAL_DELTA ...]` formatting, `ContextUpdate` emission | Bypassing `ContextUpdateContract` expiry or `InjectionRateLimiter` |

### 2.2 Visual-Span to `ContextUpdateContract` Integration Contract

To connect Ivy visual outputs into Open Interview's duplex voice coordinator without violating real-time audio pacing or privacy invariants, [[file:ivy_agent/experiments.py]] defines a strict typed boundary:

1. **Observable Payload Validation (`validate_visual_payload`):** Before any Ivy output enters the voice session, a recursive guardrail rejects any key or string matching forbidden inference or private-scoring terms (`emotion`, `sentiment`, `affect`, `personality`, `big_five`, `trustworthiness`, `attractiveness`, `accent_score`, `disability`, `ethnicity`, `race`, `gender`, `age_estimate`, `demographic`, `hiring_score`, `hire_recommendation`, `candidate_score`, `rubric_score`, `evaluation_notes`, `private_notes`, `deception`, `microexpression`). This extends Open Interview's audio-layer separation (where auditing showed delivery-based cues can still bias routing unless explicitly isolated [[claim:C-d43c3a053331]]) to every visual channel.
2. **Bounded Public Reference Compilation (`compile_visual_context_reference`):** Each `VisualStateSpan` (`session_id`, `timestamp_start_sec`, `timestamp_end_sec`, `surface_type`, `transition_type`, `observable_summary`, `detected_regions`, `confidence`) is compiled into a compact `[VISUAL_DELTA ...]` reference capped at 480 characters (matching `voice_harness/context_compiler.py`'s dynamic delta budget and staying far below `ContextUpdateContract`'s 8,192-character ceiling).
3. **Contract Publication (`build_visual_context_update`):** The compiled string populates a genuine `ContextUpdate` with `visibility="model"`, `evaluation_notes=None`, monotonic `turn_id` and `version`, and a finite Unix-second `expires_at` timestamp. Any private note or expired timestamp is rejected by `ContextUpdateContract` before touching the neural engine.
4. **Hardware-Calibrated Rate Limiting (`VisualContextBridge`):** Wrapping `ContextUpdateContract` with `voice_harness.admission.InjectionRateLimiter(min_frame_spacing=20)` enforces at least 20 audio frames (1.6 s at 80 ms framing) between non-urgent visual injections. This directly protects the L4 audio loop against the burst-prefill deadline failure observed when injections occurred 16 frames apart [[claim:C-ea6b023a84d1]], and acknowledges that even off-loop async prefill preserves capture cadence without eliminating generation gaps during prefill [[claim:C-b3ffb9e5d6f2]].

---

## 3. Verified Setup Status, Live Auth Diagnostics, and 30-Second Activation Checklist

### 3.1 Live Probe and Test Suite Verification

We upgraded [[file:ivy_agent/client.py]] into a zero-dependency dual-mode client (`IvyMcpClient` for Streamable HTTP MCP `2025-06-18` with `Mcp-Session-Id` tracking and `IvyPipelineClient` for `/api/v1/deployments/{id}/runs`, `/health`, `/api/v1/meta`, and bounded read-only `poll_run`), built the turnkey three-experiment harness in [[file:ivy_agent/experiments.py]], and verified both modules with 21 unit and mocked-HTTP tests in [[file:ivy_agent/test_ivy_agent.py]]. Running `python -m ivy_agent.experiments --mode record-verification` recorded all six verification checks into Qualia runtime table [[claim:C-5137675f594a]].

| Check ID | Category | Passed | HTTP Status | Observed Metric / Result |
| --- | --- | --- | --- | --- |
| `pytest_ivy_agent` | Unit & mocked HTTP | True | N/A | 21 passed, 0 failed in 734.54 ms (headers, SSE, 401 diagnostics, zero secret leak, ethics/license rejection, bounded polling) |
| `experiments_dry_run` | Contract & ethics | True | N/A | 3/3 specs valid; Exp 2 `ContextUpdateContract` injected 2 spans (max 288/480 chars), blocked 5-frame burst (`rate_limited_gap:5<20`), rejected `evaluation_notes` (`private`) |
| `live_interlatent_health` | Live public | True | 200 | `GET /health` -> `{"status":"ok"}` |
| `live_interlatent_meta` | Live public | True | 200 | `GET /api/v1/meta` -> `api_origin=https://interlatent-api.fly.dev`, `frontend_origin=https://interlatent.com` |
| `live_pipeline_bearer_auth` | Live auth (zero spend) | True | 404 | `IVY_API_KEY` (`pipeline_ilk`) accepted on `POST /api/v1/deployments/__open_interview_auth_probe_nonexistent__/runs` (`Deployment not found`, `spend_incurred=False`) |
| `live_mcp_agent_auth` | Live auth (zero spend) | False | 401 | `POST /api/mcp/` (`MCP-Protocol-Version: 2025-06-18`) rejected `ilk_` key; both `IVY_API_KEY` and `IVY_MCP_API_KEY` currently hold the `ilk_` pipeline key |

Table: Runtime-captured verification results for `ivy_agent/` client, experiment contracts, and live Interlatent endpoints. [live] [[claim:C-5137675f594a]]

This verification establishes two operational facts [[claim:C-af639653928f]]:

1. **Deployed Pipeline Auth Is Live Today:** The workspace's `IVY_API_KEY` (`ilk_` prefix) already authenticates against Interlatent's production deployed-pipeline endpoint with Bearer auth (whereas `X-API-Key` is rejected) and can trigger or poll deployed pipelines immediately once a deployment ID exists.
2. **MCP Tool Auth Requires a Separate Agent Key:** Copying the `ilk_` key from Interlatent's API Keys page (`/api/v1/api-keys`) into `IVY_MCP_API_KEY` still produces HTTP 401 (`invalid_token`) on `/api/mcp/`. Live MCP tool calls (`get_account`, `list_projects`, hosted Grounding DINO / SAM jobs, and `run_training`) require an Agent key created specifically under **Settings -> Agents -> Manual setup** (`/api/v1/mcp/keys`) or browser OAuth.

### 3.2 30-Second Activation Checklist for Live Ivy MCP Jobs

1. Sign in to `https://interlatent.com` and open **Settings -> Agents -> Manual setup** (backed by `/api/v1/mcp/keys`).
2. Create a dedicated MCP Agent key (distinct from the `ilk_` Deployed Pipeline key) and store it in your environment profile or shell as `IVY_MCP_API_KEY` (never paste or echo secrets into chat or logs).
3. Verify both authentication surfaces with zero spend:
   ```bash
   python -m ivy_agent.experiments --mode auth-check
   ```
   Confirm `pipeline_auth.authenticated` is `true` (HTTP 404 probe) and `mcp_auth.authenticated` is `true` (HTTP 200 with negotiated `protocolVersion: 2025-06-18`).
4. Run the read-only live MCP preflight (`get_account`, `get_capabilities`, `list_projects`):
   ```bash
   python -m ivy_agent.experiments --mode live
   ```
5. Check returned credit balance and storage quota before importing open-licensed public clips and running any spend-gated pilot (`--confirm-spend --max-compute-usd 3.00` for Experiment 1).

### 3.3 Turnkey Open-Licensed Vision Experiment Suite

All three experiments in [[file:ivy_agent/experiments.py]] passed offline ethical, licensing, and schema validation [[claim:C-5137675f594a]]. No live Ivy training has been run yet; compute caps below represent budgeted ceilings enforced prior to live dispatch.

| Experiment | Public Licensed Data Source | Hosted Ivy Tools & Training | Pilot / Full Cap (USD) | Target Evaluation Metrics (Unmeasured Until Live MCP) | Open Interview Integration |
| --- | --- | --- | --- | --- | --- |
| **Exp 1:** Camera Framing, Lighting & Setup QA (`exp1_camera_setup_qa`) | `CC-BY-4.0` conference talks & speaker clips (speaker-disjoint 70/15/15 split; zero candidate PII) | Video quality inspection, Python ffmpeg luma/Laplacian recipe, Grounding DINO framing box, `run_training`, `deploy_pipeline` | $3.00 / $15.00 | Macro F1, false alarm rate on clean setups, p95 latency (ms), cost per 1,000 clips | Pre-session Readiness Check advisory banner only (isolated from scoring) |
| **Exp 2:** Whiteboard & Code-Screen State Change (`exp2_whiteboard_code_context`) | `CC-BY-4.0` programming screencasts & system-design whiteboard lectures (creator-disjoint 70/15/15 split) | Subtask segmentation, Grounding DINO, SAM video tracking, ffmpeg keyframe diff, `run_training`, `deploy_pipeline` | $5.00 / $25.00 | Transition boundary F1 at 0.5 s, surface accuracy, `<=480`-char compliance %, end-to-end p95 latency | Bounded `ContextUpdate` (`visibility="model"`) gated by 20-frame `InjectionRateLimiter` |
| **Exp 3:** Audio-Visual Speaking-Turn & Barge-In Sync (`exp3_av_bargein_sync_bench`) | `Apache-2.0` multi-speaker technical panels & dialogues aligned to 80 ms audio grid (episode-disjoint split) | Grounding DINO face ROI (lip activity only), SAM tracking, subtask segmentation, `run_training` vs general VLM baseline | $8.00 / $40.00 | p50/p95 frame latency (ms), USD per 1,000 video-min, turn-boundary F1, onset offset (ms), barge-in false-trigger delta % | Optional visual barge-in confirmation alongside 20/80 ms audio voice activity detection (VAD) and AEC gate |
| **Total Turnkey Suite** | Public `CC-BY-4.0` / `Apache-2.0` manifests only | Zero emotion, personality, accent, demographic, or hiring-score outputs | **$16.00 / $80.00** | Fixed untouched held-out test splits per experiment | Verified offline against `ContextUpdateContract` [[claim:C-5137675f594a]] |

---

## 4. Funding Proposal for Interlatent and Seed Investors

### 4.1 Grounding in Verified Platform Economics

Budget estimates below anchor to two observed cost structures:

- **Interlatent Ivy Pricing (`https://interlatent.com/pricing`):** Individual plans are $0/month plus metered usage ($2 free activation credit, +$3 card-setup credit, 20 GB hosted storage expanding to 200 GB after any credit purchase starting at $5; purchased credits never expire). Team is $100/month ($840/year) with $50 first-month credit ($10/month thereafter) and 100 GB pooled storage; Business is $250/month ($2,100/year) with $100 first-month credit ($25/month thereafter) and 500 GB pooled storage; Enterprise offers negotiated usage rates, custom credit pools, SSO/SCIM, audit exports, and private connectivity. Source video stored in customer object buckets does not consume Interlatent hosted storage quota.
- **Continuous Audio GPU Compute (Qualia workspace rates):** NVIDIA L4 24 GB nodes cost $0.70/hr (spot) to $1.16–$1.55/hr (on-demand), and A100 80 GB nodes cost $1.58/hr (spot) to $2.84–$3.59/hr (on-demand). Because one L4 sustains up to two shared-weight NF4 streams in real time [[claim:C-14e64bb1bb53]], hosted full-duplex voice compute scales near $0.58–$0.78 per concurrent stream-hour at on-demand L4 rates before batch-3 concurrency probing or Apache-2.0 MiniCPM-o 4.5 evaluation.

### 4.2 Proposed Funding Tiers and Exact Budget Allocation

All dollar figures below represent **proposed allocations** rather than historical spend. Every column sums exactly to its tier total.

| Budget Category | Tier 1: Interlatent Compute Grant / Pilot (8 Weeks) | Tier 2: Pre-Seed Technical Validation (6 Months) | Tier 3: Seed Multimodal Production Launch (12 Months) | Primary Deliverable Unlocked |
| --- | ---: | ---: | ---: | --- |
| **Interlatent Ivy Compute Credits & Workspace** | $5,500 | $25,000 | $90,000 | Live Exp 1–3 training, general-VLM baselines, Business/Enterprise credit pool, deployed vision pipeline APIs |
| **Voice GPU Benchmarks, Soak & Model Eval (L4/A100)** | $2,500 | $22,000 | $110,000 | MiniCPM-o 4.5 vs NF4 DuetaSpan head-to-head, batch-3 concurrency probe, 90-min L4 soak, gate-driven LoRA/DPO fine-tuning if needed, multi-region L4 fleet |
| **Licensed Multimodal Data Curation & Human QA** | $2,000 | $28,000 | $90,000 | Verified `CC-BY-4.0`/`Apache-2.0` video/audio manifests, transition timestamps, >=10-trial human listening logs, non-scoring bias audits |
| **Hardware AEC, TLS Gateway & Cross-OS Signing** | $0 | $25,000 | $80,000 | Real-device laptop AEC attenuation tests, authenticated TLS browser gateway, macOS/Windows/Linux Rune code signing & security audit |
| **Core Systems & Multimodal Engineering** | $0 | $50,000 | $380,000 | Wire visual context, native OS keychain BYOK vault, streaming heard-question verifier, prepaid metering, and all 6 locked voice modes for production release |
| **Total Funding Request** | **$10,000** | **$150,000** | **$750,000** | **Each tier is independently milestone-gated** |

**Strategic Value to Interlatent (Tier 1 Partner Pitch):** A $5,500 Interlatent compute-credit grant paired with $4,500 in matched audio-GPU and QA validation produces a public, reproducible reference benchmark showing specialized Ivy-trained vision models outperforming general VLMs on latency and cost per 1,000 video-minutes in a real-time multimodal developer application, backed by a zero-dependency open-source Python client (`ivy_agent/`) and live deployed pipeline integration.

### 4.3 Six-Month Milestone Gates (Tier 2 Execution Plan)

Each milestone closes only on reproducible runtime evidence rather than mock passes:

| Window | Milestone Gate | Platform Owner | Measurable Exit Criterion (Projected Target) | Stop / Pivot Trigger |
| --- | --- | --- | --- | --- |
| **Month 1** | Live Ivy Activation & Exp 1–2 Pilots | Interlatent Ivy + Qualia | `IVY_MCP_API_KEY` active; Exp 1 & Exp 2 trained within $8 pilot cap on verified `CC-BY-4.0` splits; deployed pipeline run returns structured spans | Abort or re-scope dataset if held-out transition boundary F1 < 0.75 |
| **Month 2** | Voice Backbone & Exp 3 Cost/Latency Head-to-Head | Qualia (L4) + Ivy | Complete Apache-2.0 MiniCPM-o 4.5 vs NF4 DuetaSpan head-to-head on L4 (<15 GiB, <80 ms p95) and Exp 3 specialized vision model vs general VLM benchmark | Retain NF4 DuetaSpan if MiniCPM-o misses 80 ms p95; publish exact cost/latency ratio regardless of winner |
| **Month 3** | Multi-Trial Real-Audio & Visual Barge-In Validation | Qualia + Ivy | Complete >=10 consented real-audio trials with dual offline Whisper + human listening log and measure visual barge-in false-trigger reduction | Trigger gate-driven LoRA/DPO fine-tuning **only** if held-out human listening shows mode-lock or rubric adherence failure |
| **Month 4** | Authenticated TLS Gateway & Real Hardware AEC | Qualia / Desktop | Ship authenticated TLS browser gateway (HTTPS origin + expiring user-bound tokens) and measure dB echo attenuation & barge-in false-trigger rate on physical laptops | Block browser live voice launch until TLS origin enforcement and physical AEC pass |
| **Month 5** | Heard-Question Verifier, BYOK Wiring & 90-Min Soak | Qualia / Desktop | Ship streaming automatic speech recognition (ASR) heard-question verifier unlocking live feedback, wire native OS keychain + multi-provider SDKs, and pass 90-min L4 soak (0 VRAM/RSS leak, <1% >80 ms misses) | Keep live scoring disabled if streaming ASR verification fails |
| **Month 6** | Signed Cross-OS Rune Desktop & Public Multimodal Release | Qualia + Ivy | Activate GitHub Actions release workflows (`workflow` OAuth scope), publish signed Linux/macOS/Windows Rune installers, and run full `--with-gpu` + live Ivy integrated verification with 0 failures | Hold prepaid transcription/vision metering until zero-balance fail-closed and security review pass |

### 4.4 Explicit Boundary: Verified Results vs Projected Targets

To keep investor and partner diligence grounded strictly in evidence, the table below separates verified workspace facts from unmeasured roadmap targets.

| Capability / Claim | Verified Today (with Provenance) | Still Unverified / Projected Target Funded by Proposal |
| --- | --- | --- |
| **NF4 DuetaSpan-7B on L4 24 GB** | 9.84 GiB NVML peak, 59.38 ms p95 (1 stream), 66.49 ms p95 / 11.37 GiB (2 shared-weight batched streams), 5.3x CUDA graph speedup, offline Whisper keyword hit on 1 fixture [[claim:C-03e74f444d3e]] [[claim:C-14e64bb1bb53]] [[claim:C-eacd7aee2462]] | Batch-3 exact concurrency cap, 90-min L4 soak, multi-trial human listening, head-to-head benchmark vs Apache-2.0 MiniCPM-o 4.5 |
| **Interlatent Ivy Client & Auth** | 21/21 pytest pass; 3/3 offline experiment contracts + ethical/license guardrails + `ContextUpdateContract` 20-frame rate limiter verified; live `/health` & `/api/v1/meta` 200; live `ilk_` Deployed Pipeline auth 404 (valid, zero spend); MCP 401 key-type gap diagnosed [[claim:C-5137675f594a]] [[claim:C-af639653928f]] | Live MCP Agent key handshake (`IVY_MCP_API_KEY`), actual `run_training` GPU jobs, measured Exp 1–3 accuracy, and specialized-model vs VLM cost/latency deltas |
| **Native Rust Rune Desktop App** | 6 `#![forbid(unsafe_code)]` crates, 34/34 unit/security/UI tests (ChaCha20-Poly1305 AEAD vault, mandatory SHA-256/HTTPS installer, monotonic session TTLs), 0 clippy warnings, 7/7 Lavapipe Vulkan screens, real HTTP `.tar.gz` + `latest.json` self-update & `.bak` rollback, valid CI/CD YAML templates [[claim:C-13127a09595f]] [[claim:C-93ec8dd4972d]] | GitHub Actions activation (`workflow` OAuth scope), real OS GPU/audio hardware tests, macOS/Windows code signing & native OS keychain verification |
| **Live Interlatent Ivy v1.30.0 MCP Pipeline** | OAuth 2.0 PKCE connected (`141` tools active); batch job `867c03f48de1` annotated `6/6` clips in `open-interview-launch-qc` (`34101c0d66a5`) in `79.7 s` wall time for `$0.002527` (`0` failures, `$9.4708` remaining), exporting `ContextUpdateContract` visual spans and TypeSafe Jev 1.14 QA (`product_visible` `0.88–0.93` on Open Interview demos vs `0.05` on 75-cut benchmark; flagged `blank=0.51` on `pro-v4`) [[claim:C-db4c3f32920d]] [[claim:C-4d9f95b1afef]] | Custom specialized vision model training (`run_training`) on licensed public interview datasets and live deployed pipeline inference |
| **Audio Transport, Privacy & Safety** | Async 1-chunk desktop output push [[claim:C-4532416b82e8]], microphone startup cancel repair in fakes [[claim:C-0b87d63eb325]], cloud system-prompt pattern redaction [[claim:C-dcb92a5093c1]], fail-closed hybrid overload & budget cap checks [[claim:C-631ca49ddc65]] | Live speaker-to-mic AEC attenuation [[claim:C-32f089eb01a8]], authenticated TLS browser gateway [[claim:C-ce3ddd96341e]], streaming heard-question verifier [[claim:C-6c16d503a362]], live cloud provider trials [[claim:C-6b6152d55f57]] |
| **Integrated Regression Suite** | 11/11 `--with-gpu` checks passed on L4 in 659.08 s (`run-20261206T151421Z`) with 0 MiB VRAM left after exit [[claim:C-71a8627d3041]] [[claim:C-852cf3dc2a21]] | Continuous CI execution on real GPU + live Ivy deployed pipelines |

---

## 5. Conclusion and Immediate Next Action

Open Interview's audio-duplex engine and native Rust desktop architecture are empirically verified at the single-L4 GPU and protocol-contract level [[claim:C-03e74f444d3e]] [[claim:C-14e64bb1bb53]] [[claim:C-13127a09595f]], and the dual-mode Interlatent Ivy client, three open-licensed vision experiment contracts, ethical non-scoring guardrails, and live Deployed Pipeline authentication are verified on CPU [[claim:C-5137675f594a]] [[claim:C-af639653928f]]. No architectural redesign is required to begin multimodal experimentation: generating a dedicated Interlatent MCP Agent key (`Settings -> Agents -> Manual setup`, `/api/v1/mcp/keys`), exporting `IVY_MCP_API_KEY`, and executing the $16 pilot suite immediately produces empirical vision metrics to anchor the Tier 1 Interlatent compute-grant submission and the Tier 2 pre-seed validation plan.
