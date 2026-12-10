---
qualia: writeup
---

# Engineering a Local-First, Mode-Locked Full-Duplex Voice Agent: Architecture, Small-GPU Quantization, Load Saturation, and Failure Analysis

## Abstract

We investigate transforming Open Interview—an existing desktop mock-interview application built on a segmented, turn-based Whisper–Ollama–Piper pipeline—into a continuous, non-turn-based, mode-locked voice-to-voice system capable of running locally on a single small GPU (<= 15 GiB VRAM) alongside opt-in Bring-Your-Own-Key (BYOK) cloud voice APIs. Because the existing application submits completed WAV recordings sequentially rather than streaming audio frames, full-duplex speech requires a separate frame-streaming transport, a serialized external-controller context protocol, and a deterministic personalization harness. [[claim:C-2d7bf60d2dc9]]

Across controlled CPU and GPU experiments on pinned DuetaSpan-7B (a PersonaPlex-derived 7B full-duplex speech model operating on 80 ms audio frames at 24 kHz), unmodified BF16 inference reserved 19.54 GiB on an A100, exceeding our 15 GiB target. [[claim:C-65b7aa3e11dc]] Two early memory-reduction attempts failed: quantizing only the output heads raised peak reserved memory to 19.89 GiB [[claim:C-020b79ec423c]], and upstream CPU offloading suffered a checkpoint-after-dispatch weight-retention bug [[claim:C-232a976042e4]] followed by a meta-tensor warmup crash after loading order was fixed [[claim:C-e09143f1669e]]. Refactoring the main transformer's raw-weight attention and gating paths for CPU-first NF4 quantization (128 packed linears, BF16 depth transformer and codec) reduced device-wide NVML peak memory on a single NVIDIA L4 24 GB GPU to **9.84 GiB** with **59.38 ms p95** frame latency (< 80 ms frame interval) and audible post-injection speech (-30.47 dBFS) in which offline `faster-whisper-tiny.en` detected the injected keyword (`expected_hits: [0]`, `forbidden_hits: []`). [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]] [[claim:C-c2aaa3096da0]]

Under load-saturation testing on the same L4 24 GB GPU, compute saturated before VRAM: shared-weight batched inference sustained **1 stream (56.20 ms p95, 9.84 GiB)** and **2 synchronized streams (66.49 ms p95, 11.37 GiB)** with 0% deadline misses, whereas batches of 4 and 8 fit in VRAM (14.58 GiB and 20.68 GiB; 100% peak NVML GPU utilization at batch 8) but accumulated 100% >80 ms deadline backlog. [[claim:C-14e64bb1bb53]] Disabling CUDA graphs increased batch-1 unpaced p95 from 56.08 ms to 296.97 ms (~5.3x slower). [[claim:C-eacd7aee2462]] On CPU, the personalization harness scaled to 16 concurrent 80 ms streams with 0% >80 ms misses (10.78 ms p99) while enforcing fail-closed privacy under local overload, budget caps, session affinity, and circuit breakers. [[claim:C-d1c1640cc955]] [[claim:C-631ca49ddc65]] Multi-trial human listening, real-microphone acoustic echo cancellation (AEC), an authenticated TLS browser gateway, and a head-to-head L4 benchmark against Apache-2.0 MiniCPM-o 4.5 remain required before production deployment.

---

## 1. Problem Statement and System Architecture

### 1.1 Why the Existing Desktop Application Is Not a Drop-In Duplex Engine

Auditing the connected `open-interview` repository (base commit `d6585cab03283ccebfbf8b171ee17cbc436f7577`) established that the desktop voice path records completed candidate turns into WAV segments and submits them sequentially through Whisper (speech-to-text), Ollama or a cloud LLM (text response), and Piper (text-to-speech). [[claim:C-2d7bf60d2dc9]] Furthermore, the engine serializes competency evaluation and starts its turn-latency timer only after transcription finishes, so existing turn logs cannot identify end-to-end voice bottlenecks. [[claim:C-2bc1c2ce3c3b]] In addition, the application derives a confidence-like routing cue from audio energy and speaking pace, meaning that disabling trait-based scoring alone does not eliminate delivery-based question routing. [[claim:C-d43c3a053331]]

To preserve the working sequential desktop path while enabling live streaming, all duplex work was isolated behind opt-in protocols and developer-gated modules.

### 1.2 External-Controller Streaming Protocol and Serialization

DuetaSpan-7B (pinned upstream commit `79df302fa2820cae10c61bb2b7f302c52edb6ed2`) steps audio continuously in 80 ms frames (1,920 samples at 24 kHz) and exposes `Engine.step(user_pcm)` and `Engine.inject_context_span(reference)`. Because concurrent calls into a stateful neural engine corrupt KV-cache state, we separated state management into three layers:

1. **Session-Scoped Context Contract (**`context_contract.py`**):** Accepts controller-authored `ContextUpdate` records carrying `session_id`, monotonic `turn_id` and `version`, finite Unix-second `expires_at`, and `visibility` (`"model"` or `"private"`). Updates with wrong session IDs, stale or future versions, expired deadlines, private visibility, or attached `evaluation_notes` are rejected before reaching the engine.
2. **Serialized Coordinator (**`interview_coordinator.py`**):** `ExternalInterviewCoordinator` owns the single frame loop, draining at most one valid context update between engine steps and gating output if a deadline expires before or during `step()`. Ordinary partial transcripts do not mute output; explicit interruptions or stage transitions advance the version and signal queued playback cancellation.
3. **Personalization & Mode-Lock Harness (**`voice_harness/`**):** Implements a strict finite-state machine for six voice modes (`interview`, `language`, `social_skills`, `study`, `speech_practice`, `free_conversation` in `voice_harness/modes.py`), a deterministic CPU signal extractor (`voice_harness/live_signals.py`) computing speaking pace (WPM), pause ratio, longest pause, RMS energy variability, zero-crossing proxy, lexical job-description/rubric coverage, and seniority scope cues, and a prefix-cache-friendly compiler (`voice_harness/context_compiler.py`) that separates an immutable, content-hashed static system lock from bounded, deduplicated dynamic deltas (<= 480 chars) while stripping private rubric scores. `voice_harness/server_bridge.py` connects this harness to `ExternalInterviewCoordinator`.

Acoustic delivery cues are explicitly tagged as observable proxies (`acoustic_proxy_only_not_emotion_or_score`) for pacing and follow-up steering; the harness never scores accent, pitch, disability, or inferred personality.

---

## 2. Experimental Methodology and Evaluation Guardrails

All experiments enforced four methodological rules:

1. **Separation of Fake-Engine Protocol Tests from Real-Model Evidence:** Unit tests using fake engines or simulated audio devices verify protocol ordering, expiry, cancellation, and privacy invariants only; they are never cited as evidence of real GPU latency, acoustic echo suppression, or spoken model quality.
2. **Nonfinal Model Text Is Not Proof of Spoken Compliance:** During generation, DuetaSpan emits decoded text tokens alongside audio tokens. Earlier runs showed that a successful `inject_context_span` call and nonfinal model text do not prove audible speech followed the instruction. [[claim:C-c506d7aa8c1c]] Post-injection verification therefore requires waveform level measurement and independent offline automatic speech recognition (ASR), with human listening still required for final quality claims.
3. **Complete-Lifecycle Memory Accounting:** GPU memory checks start an NVML device-wide monitor before CUDA initialization and supplement it with PyTorch allocator peaks (`max_memory_allocated` and `max_memory_reserved`) across checkpoint loading, codec setup, warmup, prefixing, mid-stream injection, streaming, and teardown.
4. **Data Minimization and Licensing:** No candidate resumes, private transcripts, raw user audio, or credentials are written into shared logs or the exportable knowledge journal (`research/open-interview-knowledge.json`). Local fixture runs used a short technical audio fixture (`runs/duplex_inference/agent_smoke_bf16.wav`, 13.12 s, 164 frames at 24 kHz) rather than candidate recordings.

---

## 3. GPU Memory Reduction and L4 24 GB Load Saturation

### 3.1 Evolution from BF16 (> 19.5 GiB) to CPU-First NF4 (< 10 GiB)

Table 1 summarizes every GPU configuration tested on the 164-frame DuetaSpan-7B technical fixture.

| Configuration                      | GPU          | Peak Memory                               | Frame Timing                                     | Outcome & Evidence                                                                                                                                                                    |
| ---------------------------------- | ------------ | ----------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unmodified FP32                    | A100 80 GB   | > BF16 control                            | Single cold smoke                                | Generated audio; exceeded 15 GiB cap. [[claim:C-65b7aa3e11dc]]                                                                                                                        |
| Unmodified BF16                    | A100 80 GB   | 19.54 GiB PyTorch reserved                | 10.64 s total (cold)                             | Generated audio; exceeded 15 GiB cap; post-injection audio near-silent. [[claim:C-65b7aa3e11dc]] [[claim:C-1ca61cea5343]]                                                             |
| Output-head-only INT8              | A100 80 GB   | 19.89 GiB PyTorch reserved                | Single cold smoke                                | Worse reserved peak than BF16; did not convert raw-weight main transformer. [[claim:C-020b79ec423c]]                                                                                  |
| Upstream CPU Offload (v1 & v2)     | A100 80 GB   | Invalid (failed)                          | Failed warmup                                    | v1 dispatched before checkpoint load (silent base weights) [[claim:C-232a976042e4]]; v2 crashed on meta tensor in warmup [[claim:C-e09143f1669e]].                                    |
| **CPU-First Main-Transformer NF4** | **L4 24 GB** | **9.84 GiB NVML** (8.84 alloc / 9.06 res) | **57.22 ms p50 / 59.38 ms p95** (3 cold > 80 ms) | **Passed < 15 GiB gate**; 77.64 ms injection prefill; audible post-injection speech (-30.47 dBFS) with offline Whisper keyword hit. [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]] |

Table: DuetaSpan-7B GPU memory reduction progression across A100 and L4 fixtures. [[claim:C-d3c5f71006cc]] [[claim:C-c1d9eafd6d74]]

**Why CPU-First NF4 Succeeded:** Inspecting upstream `moshi/modules/transformer.py` and `moshi/modules/gating.py` revealed two raw-weight forward paths that break naive `nn.Linear` quantization: `ActivationGating.forward` passed `.weight` directly into a compiled `F.linear` kernel, and `StreamingMultiheadAttention` called `F.linear(query, self.in_proj_weight)` while allocating `RingKVCache` using `self.in_proj_weight.dtype` (which becomes `torch.uint8` for packed 4-bit weights). In `runs/duplex_inference/nf4_main_transformer.py`, we refactored both paths for main-transformer layers (`weights_per_step == 0`) to call module forwards and allocate KV caches in explicit `compute_dtype` (`bfloat16`), leaving the depth transformer (`weights_per_step > 0`), embeddings, codec, and output heads in BF16. Four CPU equivalence unit tests (`tests/test_nf4_adapter_cpu.py`) verified max absolute difference < 1e-6 against the original upstream modules before any GPU run. Loading the fine-tuned DuetaSpan checkpoint on CPU first and streaming-quantizing 128 main-transformer linears layer-by-layer onto the L4 avoided both checkpoint-order loss and BF16 GPU materialization spikes.

### 3.2 L4 24 GB Edge-Case Stress and 100% Batched Saturation

Using the warm L4 24 GB GPU, we ran a five-scenario edge-case stress suite (`runs/load_edge_cases/gpu_l4_load_test.py`) followed by a shared-weight batched saturation sweep and CUDA-graph control (`runs/load_edge_cases/gpu_l4_saturation.py`).

| Scenario / Batch                | Concurrency | Paced p95 (ms) | > 80 ms Misses | Peak VRAM (GiB) | Notes                                                                                                                                          |
| ------------------------------- | ----------- | -------------- | -------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm paced steady-state (164f)  | 1           | 59.11          | 0.0%           | 9.84            | Pass; stable pacing. [[claim:C-58384f314591]]                                                                                                  |
| Long-window KV stability (384f) | 1           | 59.34          | 0.0%           | 9.84            | Pass; no KV drift over 30.7 s. [[claim:C-58384f314591]]                                                                                        |
| Burst 5x injections (16f apart) | 1           | 107.33         | 9.15%          | 9.84            | Prefill bursts exceed 80 ms frame budget. [[claim:C-ea6b023a84d1]]                                                                             |
| 2 independent unbatched models  | 2           | 2,710.0        | 99.375%        | 18.83           | Fits VRAM; serial round-robin collapses deadlines. [[claim:C-ea6b023a84d1]]                                                                    |
| Shared-weight batched `B=1`     | 1           | 56.20          | 0.0%           | 9.84            | Pass. [[claim:C-14e64bb1bb53]]                                                                                                                 |
| Shared-weight batched `B=2`     | 2           | 66.49          | 0.0%           | 11.37           | **Pass (tested max real-time capacity; **`B=3`** untested).** [[claim:C-14e64bb1bb53]]                                                         |
| Shared-weight batched `B=4`     | 4           | 536.25         | 100.0%         | 14.58           | Fits VRAM; compute backlog. [[claim:C-14e64bb1bb53]]                                                                                           |
| Shared-weight batched `B=8`     | 8           | 3,629.55       | 100.0%         | 20.68           | Fits VRAM; **100% peak NVML GPU util (93.81% mean)**, 83.63% mem-ctrl util, 71.51 W, 64.69 °C; unpaced p95 120.63 ms. [[claim:C-14e64bb1bb53]] |

Table: Real-time L4 24 GB NF4 DuetaSpan stress and saturation results. [[claim:C-58384f314591]] [[claim:C-ea6b023a84d1]] [[claim:C-14e64bb1bb53]]

Three hardware findings govern deployment on L4 24 GB:

1. **Compute saturates before VRAM:** Even 8 batched streams fit within 20.68 GiB VRAM, but real-time 80 ms pacing caps at **2 synchronized shared-weight streams** (66.49 ms p95) or **1 independent unbatched stream**. [[claim:C-14e64bb1bb53]] [[claim:C-ea6b023a84d1]]
2. **CUDA graphs are mandatory:** In matched batch-1 unpaced runs (graph ON / OFF / ON), p95 frame time jumped from **56.08 ms** to **296.97 ms** and returned to **55.94 ms** (~5.3x speedup). [[claim:C-eacd7aee2462]]
3. **Teardown behavior:** Three consecutive session closes returned cleanly to resident-model VRAM; full in-process teardown retained 16.25 MiB PyTorch allocated and 430 MiB NVML context overhead; process exit returned the driver to 0 MiB with no lingering GPU processes. [[claim:C-58384f314591]]

---

## 4. Independent Audio and Spoken-Compliance Verification

In the earlier A100 BF16 and INT8-head fixture runs, two offline `faster-whisper` models (`tiny.en` and `base.en`) detected no speech after the 5.12 s injection timestamp, and post-injection waveform amplitudes were near-silent. [[claim:C-1ca61cea5343]] A timing audit placed the last recognized speech segment endpoints at 3.92–5.00 s (before injection), leaving causality unproven. [[claim:C-596e6c0fd0ed]]

We built a reusable offline diagnostic screen (`runs/audio_verification/compliance_grader.py`, 6/6 unit tests passed) that crops at the exact injection timestamp, checks DC-removed post-injection RMS against a -55 dBFS low-level gate, runs offline Whisper, and reports zero-based expected/forbidden hit indices without writing transcript text into shared logs. Running this grader on the L4 NF4 output (`runs/small_gpu_bench/duetaspan_nf4_l4.wav`, injection at 5.12 s) measured **-71.42 dBFS** pre-injection RMS and **-30.47 dBFS** post-injection RMS (`signal_status: ok`), with offline `faster-whisper-tiny.en` detecting 1 speech segment from 5.12 s to 10.40 s (66% post-audio coverage, 7 tokens) and returning `verdict: expected_phrases_detected`, `expected_hits: [0]`, `forbidden_hits: []`. [[claim:C-c2aaa3096da0]] [[claim:C-8e29fc83db9b]]

This single cold fixture result does not prove general mode-lock adherence, absence of privacy leaks, or human-perceived audio quality; multi-trial human listening on consented real audio remains necessary. [[claim:C-03e74f444d3e]]

---

## 5. CPU Transport, Frame Pipelining, Live Audio Pipeline, and Hybrid Load Distribution

### 5.1 Local WebSocket Transport Baseline and 2-Frame Pipelining (Negative Live Result)

Profiling the real external-controller WebSocket path in `interview_server.py` with a fake echo engine over 164 unpaced 24 kHz frames yielded a warm median of **48.28 ms** across 5 repetitions (range 39.96–53.61 ms; cold connection 40.08 ms), with median inclusive client receive wait of 30.20 ms. [[claim:C-7d018cfef77f]] [[claim:C-3147df0ccf49]]

We tested whether allowing 2 ordered frames in flight (with a strict context-change barrier) improved transport performance (`runs/cpu_stream_pipeline/`). Across 6 candidate repetitions bracketed by 6+6 matched serial controls, unpaced end-to-end median fell by **8.1%** (29.75 ms vs 32.37 ms pooled control), **but** per-frame p95 nearly doubled (0.381 ms vs 0.197–0.203 ms), and a paced 12-frame live check deliberately drained each capture before the next arrived without filling slot two, so it cannot establish a live pipelining benefit under backlog. [[claim:C-2441fabbce05]] [[claim:C-7d018cfef77f]] We therefore **retained serial depth (1 in flight)** for live preview. Full methodology, statistical units, raw JSON, and sanitized console logs appear in the self-contained appendix [[file:runs/cpu_stream_pipeline/duplex-frame-pipelining-study.md]] and [[file:runs/cpu_stream_pipeline/pipeline-benchmark-run-log.txt]].

### 5.2 Live Audio-Only Pipeline Simulation (20 ms vs 80 ms Framing)

To isolate capture, resampling/DC removal, VAD/echo-leakage/barge-in processing, bounded storage, and jitter-buffered output without an LLM, we simulated 24/48 kHz × 20/80 ms × nominal/stress conditions across 5 repetitions (56 canonical stage rows in `C-f9b925af4e60`; `runs/audio_pipeline_sim/audio-pipeline-report.md`). Under 48 kHz stress, 20 ms framing reduced virtual delivered-packet p95 from **160 ms to 100 ms** and barge-in clear latency from **80 ms to 20 ms**, and both lost 240 ms of playout (12 vs 3 underruns). However, a fixed 3-frame capture queue dropped **12 capture frames at 20 ms vs 1 at 80 ms** because 3 frames hold only 60 ms at 20 ms framing versus 240 ms at 80 ms. [[claim:C-c3f37ab1c918]] Capture and jitter queues must therefore be sized in **milliseconds**, not fixed frame counts. Default storage remained memory-only, with an opt-in temporary AES-GCM WAV-chunk spool supporting virtual TTL expiry and tamper rejection.

### 5.3 CPU Harness Concurrency and Hybrid Local/BYOK Load Distribution

Benchmarking `voice_harness` on 8 workspace vCPUs (128.86 MiB peak RSS; `runs/load_edge_cases/cpu_load_sim.py`) across 1, 4, 8, and 16 concurrent 80 ms streams produced 0.0% >80 ms deadline misses and 100% private-note isolation at every level:

- **1 stream:** 0.0063 ms p50, 0.2816 ms p95, 0.4946 ms p99.
- **4 streams:** 0.0219 ms p50, 0.7543 ms p95, 2.6196 ms p99.
- **8 streams:** 0.0360 ms p50, 1.3158 ms p95, 4.5197 ms p99.
- **16 streams:** 0.0342 ms p50, 1.8021 ms p95, **10.7763 ms p99**. [[claim:C-d1c1640cc955]]

Because Python GIL/thread contention amplified p99 by 4.1x between 4 and 16 threads, live audio workers should be capped at <= 8 streams per Python process (or sharded across processes), which we enforced in `voice_harness/admission.py`. All four hybrid routing edge-case invariants passed: local overload failed closed when `cloud_consent=False` (zero silent cloud leak), authorized BYOK overflow enforced hard per-session budget caps, stateful sessions stayed pinned to their assigned worker without silent mid-stream migration, and a 3-failure circuit breaker fast-failed during cooldown and recovered cleanly afterward. [[claim:C-631ca49ddc65]]

### 5.4 Low-RAM Devices (4, 8, 12, 16 GB) and Intel i5/i7 Lowest-Settings Benchmarks

To assess everyday laptop feasibility without a datacenter GPU, we benchmarked thread-constrained x86 CPU execution (1, 2, and 4 threads; 20 repetitions per condition on the 13.12 s 24 kHz fixture; virtual Intel x86 family 6 model 63) and compiled a 4/8/12/16 GB RAM lowest-settings matrix in [[file:research/low-ram-cpu-benchmarks.md]]. [[claim:C-bdc46524810c]] [[claim:C-4d2bddf558c7]]

- **Offline ASR (**`faster-whisper-tiny.en`** INT8 on CPU):** p95 transcription wall time was **767 ms (1 CPU)**, **412 ms (2 CPUs)**, and **310 ms (4 CPUs)** with peak RSS of **695 / 711 / 735 MiB**—well faster than real time for a 13.12 s clip, though still subject to physical laptop thermal and background-OS overhead. [[claim:C-bdc46524810c]]
- **Study Null-Engine Harness Control Loop:** p95 **0.0092–0.0093 ms/frame** with peak RSS of **90–98 MiB**. [[claim:C-bdc46524810c]]
- **RAM-Tier Recommendations & Discovered Blockers:** Because the OS plus Electron/browser consume ~1.5–2.5 GB before models load, 4 GB laptops should run the local harness with BYOK cloud voice; 8–12 GB Intel i5/i7 machines can run lightweight cascaded local STT/TTS + 1B–3B Q4 LLMs; 16 GB+ machines support 7B–8B Q4 cascaded models (or local native duplex when paired with >= 12 GB discrete VRAM). Auditing this path uncovered two concrete defects: (1) `voice_harness/provider_registry.py` previously rejected `local_ollama_cascaded` when `available_vram_gb=0.0` [[claim:C-f85c6c7f6049]] (now fixed to `min_vram_gb=None` with regression test), and (2) the desktop client currently hardcodes an 8K Ollama context window, requiring a client configuration change before 8 GB laptops can lower `num_ctx` (`BUG-08`). [[claim:C-5cac60ca8046]]

---

## 6. Product Modules, Security, Privacy, and Data Provenance

Several standalone product components were implemented and tested on CPU while preserving existing sequential defaults:

- **Desktop Capture Cancellation Repair:** Fixed a reproduced race where stopping the preview while `getUserMedia`, `AudioContext.resume`, or worklet loading was pending could leave a late microphone track active; 60/60 focused fake-device tests passed (real browser permission prompts and hardware remain untested). [[claim:C-0b87d63eb325]] [[claim:C-817d1cba13d3]]
- **BYOK Credential Vault (**`open-interview/apps/desktop/main/byokVault.ts`**):** Main-process credential boundary failing closed on unsafe backends (including Linux basic-text fallback) with 16/16 Node tests on simulated OS backends.
- **Voice SDK Adapter (**`voice_sdk/`**):** Isolated Python OpenAI Realtime PCM WebSocket client requiring explicit cloud-audio consent and BYOK key; passes fake-socket tests, unwired and untested against live providers. [[claim:C-6b6152d55f57]]
- **Brutalist 6-Mode Wrapper UI (**`voice_preview/wrapper-ui.html`**):** Standalone field-manual-style preview covering all 6 modes and 8 local/BYOK providers, keeping live audio disabled until an authenticated TLS gateway exists. [[claim:C-ce3ddd96341e]]
- **Study Mode Source Container (**`voice_harness/study_container.py`**):** Ingests local text/Markdown/PDF sources with SHA-256 hashes and bounded exact citations, plus an opt-in policy-gated public fetcher (7/7 tests passed).
- **Live Public Question Connector & Selector (**`public_interview_data/live_questions.py`**, **`open-interview/packages/engine/src/questionSuggestions.ts`**):** Fetches live public GitHub sources on demand with exact commit hashes and verified license checks, explicitly labeling material as unverified rather than employer-certified PYQs.
- **Detached Live Feedback Controller (**`open-interview/packages/engine/src/liveFeedback.ts`**):** Passed 10/10 mock tests but remains disabled because the duplex session does not yet supply trustworthy proof of the heard question. [[claim:C-6c16d503a362]]
- **Closed Privacy & Transport Defects:** (1) The desktop gateway now pushes queued server audio asynchronously with a bounded 1-chunk in-flight ACK credit while preserving legacy pull compatibility (`BUG-02`, 65 Node + 12 IPC/preload tests passed) [[claim:C-4532416b82e8]]; (2) the cloud interviewer router and external OpenAI-compatible path now apply pattern redaction to system prompts while preserving local profiles (`BUG-03`, 65/65 tests passed, commit `8ca968f`; pattern redaction does not guarantee full anonymization) [[claim:C-dcb92a5093c1]] [[claim:C-a630081aa8d4]].

---

## 7. Failures, Mistakes, and Lessons Learned

Documenting what failed and why prevents repeating dead ends:

1. **Output-Head-Only INT8 Quantization Did Not Save Memory:** Quantizing only callable output heads left the 7B main transformer in BF16 and increased peak reserved memory from 19.54 GiB to 19.89 GiB due to conversion overhead. [[claim:C-020b79ec423c]] *Lesson:* Inspect raw functional weight calls (`F.linear`) before quantizing; main-transformer projections dominate memory.
2. **Upstream CPU Offload Checkpoint-Order Bug and Meta-Tensor Crash:** Dispatching modules before loading the DuetaSpan fine-tuned checkpoint silently left offloaded parameters at base PersonaPlex weights [[claim:C-232a976042e4]]; reversing the order eliminated silent weight loss but failed on a meta tensor during warmup [[claim:C-e09143f1669e]]. *Lesson:* Load fine-tuned weights on CPU first, verify tensor/module equivalence on CPU, and prefer NF4 quantization over fragile CPU offload for 80 ms real-time loops.
3. **Treating Nonfinal Model Text or Injection ACKs as Spoken Proof:** Initial A100 BF16 and INT8 runs returned successful injection acknowledgments and text tokens, yet independent offline Whisper detected no post-injection speech in near-silent audio. [[claim:C-1ca61cea5343]] *Lesson:* Always gate spoken-compliance claims on waveform RMS + independent ASR + human listening.
4. **2-Frame WebSocket Pipelining Hurt Tail Latency:** While unpaced 164-frame throughput improved by 8.1%, per-frame p95 doubled and paced live capture never used the second slot. *Lesson:* Benchmark paced real-time behavior, not only unpaced bulk throughput.
5. **Fixed Frame-Count Capture Queues Fail Under Shorter Frames:** A 3-frame queue dropped 12x more frames at 20 ms than at 80 ms under stress. [[claim:C-c3f37ab1c918]] *Lesson:* Always configure audio ring buffers by duration (ms).
6. **Two Unbatched Models Fit in L4 VRAM but Collapse Real-Time Deadlines:** Running two independent NF4 instances on one L4 stayed at 18.83 GiB VRAM (< 24 GB) yet missed 99.375% of 80 ms deadlines. [[claim:C-ea6b023a84d1]] *Lesson:* VRAM fit != real-time concurrency; use shared-weight batching (up to 2 streams on L4) and verify with paced arrival-to-completion metrics.
7. **Loopback Server Unreachable from Cloud Browser:** A local `127.0.0.1` server returned HTTP 200 inside the runtime but `ERR_CONNECTION_REFUSED` from the Qualia cloud browser, and a sandboxed Chromium opaque origin was rejected by the loopback gateway. [[claim:C-ce3ddd96341e]] *Lesson:* Browser voice preview requires an authenticated TLS gateway with explicit origin/token policy.
8. **Node Strip-Only TypeScript Flag Failure on Parameter Properties:** Running `byokVault.test.mjs` with `--experimental-strip-types` failed on `constructor(readonly code: ErrorCode)`; switching to `--experimental-transform-types` passed all 48/48 tests.
9. **GitHub Push Blocked by Token Scope (**`HTTP 403`**):** Commits `09385a7`, `2c6b383`, and `9512b95` are verified locally on branch `qualia/duplex-live-integration-20261202`, but pushing to `rookiepirate71-droid/open-interview` returned `403` because the connected GitHub token lacks write permission.

---

## 8. Reproducibility, Artifact Index, and Provenance

- **Common Exportable Knowledge Journal:** `research/open-interview-knowledge.json` (append-safe atomic writer: `research/knowledge_log.py`).
- **Kanban Board & Bug/Spike Tracker:** `research/kanban-backlog.md` (mirrored in `open-interview/docs/reports/kanban-backlog.md`).
- **Architecture & Load Reports:** `research/voice-wrapper-harness-architecture.md`, `research/load-distribution-edge-cases-report.md`, `runs/audio_pipeline_sim/audio-pipeline-report.md`, `runs/cpu_stream_profile/cpu-stream-profile.md`, and `runs/cpu_stream_pipeline/`.
- **Core Code & Verification Suites:**

  - `voice_harness/` (`modes.py`, `live_signals.py`, `context_compiler.py`, `provider_registry.py`, `server_bridge.py`, `eval_suite.py`, `study_container.py`) — verified via `PYTHONPATH=. python -m unittest tests/test_voice_harness.py tests/test_voice_harness_bridge.py tests/test_voice_harness_eval.py tests/test_study_container.py -v`.
  - `runs/duplex_inference/nf4_main_transformer.py` — CPU equivalence verified via `PYTHONPATH=. python -m unittest tests/test_nf4_adapter_cpu.py -v` (4/4 pass).
  - `runs/load_edge_cases/` (`cpu_load_sim.py`, `gpu_l4_load_test.py`, `gpu_l4_saturation.py`, `*_metrics.json`) — CPU suite verified via `PYTHONPATH=. python -m unittest tests/test_load_edge_cases.py -v`.
  - `runs/audio_verification/compliance_grader.py` — verified via `python -m unittest discover -s tests -p test_compliance_grader.py -v` (6/6 pass).
  - `open-interview` branch `qualia/duplex-live-integration-20261202` — 48/48 focused Node tests (`byokVault`, `duplexAudio`, `duplexPreview`) + 61/61 duplex/suggestion Node tests passing.
- **Full Integrated **`--with-gpu`** Verification Re-Run (**`run-20261206T151421Z`**):** Executed `python runs/final_verification/run_all_checks.py --with-gpu` on a fresh L4 24 GB node; **11/11 stages passed (0 failed, 0 skipped, 659.08 s)** with verified atomic `final_verification_report.json` == `live_monitor.jsonl` agreement, 11 live stage rows (`C-2a04c81c303d`), 9 run-namespaced L4 GPU rows (`C-58384f314591` rev 4), and `nvidia-smi` confirmed 0 MiB / 0 GPU processes after exit. Process pass does not imply every stress threshold passed or validate live cloud/hardware AEC. [[claim:C-71a8627d3041]] [[claim:C-852cf3dc2a21]]
- **Canonical Runtime Tables:** `C-d3c5f71006cc` (A100 inference smoke), `C-c1d9eafd6d74` (L4 NF4 pilot), `C-58384f314591` (L4 edge cases & 100% batched saturation, rev 4), `C-2a04c81c303d` (11-stage live verification monitor), `C-26c008bb592d` (CPU voice-harness micro-benchmark), `C-bdc46524810c` (Low-RAM / 1–4 thread x86 CPU benchmark), `C-7d018cfef77f` (CPU transport baseline & pipelining), `C-f9b925af4e60` (live audio-only pipeline simulation), `C-35fe5856ba91` / `C-ac645140af86` / `C-1de6b5e672f2` (A100 ASR & timing audits).

---

## 9. Conclusion and Remaining Decision Gates

CPU-first NF4 main-transformer quantization makes full-duplex DuetaSpan-7B viable on a single 24 GB NVIDIA L4 GPU at 9.84 GiB VRAM (1 stream) or 11.37 GiB VRAM (2 synchronized batched streams) inside the 80 ms real-time frame interval, provided CUDA graphs stay enabled and mid-stream context injections are rate-limited. [[claim:C-03e74f444d3e]] [[claim:C-14e64bb1bb53]] [[claim:C-eacd7aee2462]] Coupled with the sub-millisecond CPU mode-lock and live-signal harness, the core engineering foundation for a local-first + BYOK voice-to-voice wrapper is verified at the component and single-GPU fixture level.

Five concrete gates separate this prototype from production and a fine-tuning decision:

1. **MiniCPM-o 4.5 Head-to-Head on L4 24 GB (**`SPIKE-01`**):** Compare Apache-2.0 MiniCPM-o 4.5 against NF4 DuetaSpan-7B on VRAM, latency, interruption yield, and mode-lock adherence.
2. **Multi-Trial Real-Audio A/B with Human Listening (**`SPIKE-02`**):** Validate spoken rubric/mode-lock compliance across >= 10 consented real-audio trials; trigger LoRA/DPO fine-tuning (`FT-01`) only on measured adherence failures.
3. **Authenticated TLS Gateway & Real Hardware AEC (**`PROD-01`**, **`PROD-03`**):** Replace the loopback-only gateway and verify real speaker-to-microphone echo cancellation.
4. **Desktop & Cloud Privacy Repairs (**`BUG-02`**, **`BUG-03`**):** Decouple async server audio delivery from input-frame IPC and close the cloud system-prompt redaction gap. [[claim:C-4532416b82e8]] [[claim:C-dcb92a5093c1]]
5. **Remote Repository Sync (**`BUG-01`**):** Enable GitHub write access and push `qualia/duplex-live-integration-20261202`.
