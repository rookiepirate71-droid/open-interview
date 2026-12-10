---
qualia: writeup
---

# Load Capabilities, Distribution & Edge-Case Report (CPU + L4 GPU)

## Executive Summary

- **Small-GPU Duplex Backbone Proven (<10 GiB VRAM):** CPU-first NF4 main-transformer quantization of DuetaSpan-7B ran on a single **NVIDIA L4 24 GB** at **9.84 GiB** device-wide NVML peak (8.84 GiB PyTorch allocated / 9.06 GiB reserved), **57.22 ms p50** and **59.38 ms p95** frame latency (<80 ms real-time frame interval), and produced audible post-injection speech (-30.47 dBFS) in which offline `faster-whisper-tiny.en` detected the injected keyword (`expected_hits: [0]`, `forbidden_hits: []`). [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]] [[claim:C-c2aaa3096da0]]
- **CPU Harness & Hybrid Routing Scales Cleanly to 16 Concurrent Streams:** On 8 workspace vCPUs (128.86 MiB peak RSS), the live voice harness + coordinator loop handled 16 concurrent 80 ms streams with **0.0% >80 ms deadline misses**, **0.034 ms p50**, **1.80 ms p95**, and **10.78 ms p99** frame latency, while blocking silent cloud leaks under local overload, enforcing budget caps, preserving stateful session affinity, and tripping/recovering circuit breakers. [[claim:C-d1c1640cc955]] [[claim:C-631ca49ddc65]]
- **Live Audio Pipeline Tradeoff Identified (20 ms vs 80 ms):** Under 48 kHz stress simulation, 20 ms frames cut delivered-packet p95 from 160 ms to 100 ms and barge-in clear latency from 80 ms to 20 ms, but a fixed 3-frame capture queue dropped 12 capture frames at 20 ms vs 1 at 80 ms, proving capture queues must be sized in milliseconds (not fixed frame counts). [[claim:C-f9b925af4e60]] [[claim:C-c3f37ab1c918]]

## 1. CPU & Hybrid Load-Distribution Edge Cases (Verified)

Measured in `runs/load_edge_cases/cpu_load_sim.py` (`runs/load_edge_cases/cpu_load_metrics.json`, 100% pass in `tests/test_load_edge_cases.py`) using real 24 kHz PCM frames (`runs/duplex_inference/agent_smoke_bf16.wav`):

| Scenario | Concurrency | p50 (ms) | p95 (ms) | p99 (ms) | >80 ms Misses | Private Isolation |
| --- | --- | --- | --- | --- | --- | --- |
| `cpu_concurrency_1` | 1 | 0.0063 | 0.2816 | 0.4946 | 0.0% | Pass |
| `cpu_concurrency_4` | 4 | 0.0219 | 0.7543 | 2.6196 | 0.0% | Pass |
| `cpu_concurrency_8` | 8 | 0.0360 | 1.3158 | 4.5197 | 0.0% | Pass |
| `cpu_concurrency_16` | 16 | 0.0342 | 1.8021 | 10.7763 | 0.0% | Pass |

Table: CPU harness concurrency scaling on 8 vCPUs with fake echo engine. [[claim:C-d1c1640cc955]]

### Edge Cases Verified on CPU
1. **GIL / Thread Tail Amplification (16x Concurrency):** p99 jumped from 2.62 ms (4 threads) to 10.78 ms (16 threads) under Python thread contention. Mitigation: keep <= 8 live audio workers per Python process or shard across processes. [[claim:C-d1c1640cc955]]
2. **Local Overload Fail-Closed Privacy:** When both local GPU slots are saturated and `cloud_consent=False`, the 3rd session fails closed (`rejected_local_saturated_no_cloud_consent`) with zero silent overflow to cloud BYOK. [[claim:C-631ca49ddc65]]
3. **Authorized BYOK Overflow & Hard Budget Cap:** With `cloud_consent=True` and a BYOK key, overflow routes to cloud only while remaining session budget covers estimated request cost; requests exceeding budget fail closed (`rejected_budget_exhausted`). [[claim:C-631ca49ddc65]]
4. **Stateful Session Affinity & Bounded Backpressure:** Active duplex sessions pinned to `local_l4_0` never silently migrate mid-stream; excess frames past `max_queue` shed cleanly (`affinity_saturated_no_migration:local_l4_0`). [[claim:C-631ca49ddc65]]
5. **Circuit Breaker Trip & Recovery:** 3 consecutive worker failures open the circuit (`affinity_circuit_open`), fast-failing during cooldown and admitting again cleanly after cooldown expiry. [[claim:C-631ca49ddc65]]
6. **Desktop Capture Cancellation Race (Fixed):** Late `getUserMedia` / `AudioContext.resume` / worklet setup after preview stop is now cancelled cleanly in 60/60 fake-device tests. [[claim:C-0b87d63eb325]] [[claim:C-817d1cba13d3]]

## 2. Live Audio-Only Pipeline Edge Cases (Verified on CPU)

Measured in [[file:runs/audio_pipeline_sim/audio-pipeline-report.md]] across 56 canonical stage rows (`C-f9b925af4e60`):
- **Capture queue sizing:** Fixed 3-frame queues hold only 60 ms at 20 ms framing vs 240 ms at 80 ms framing, causing 12 vs 1 capture drops under stress. Always size capture/jitter buffers by **time (ms)**, not frame count. [[claim:C-c3f37ab1c918]]
- **Barge-in flush speed:** 20 ms frames clear playout 4x faster (20 ms vs 80 ms) after onset. [[claim:C-c3f37ab1c918]]
- **Storage safety:** Default storage is bounded in-memory ring buffer only; opt-in AES-GCM WAV-chunk spool enforces TTL expiry and tamper rejection.

## 3. L4 24 GB GPU Load, Edge Cases & 100% Saturation (Verified)

Measured on a single **NVIDIA L4 24 GB** running CPU-first NF4 main-transformer DuetaSpan-7B (`runs/load_edge_cases/gpu_l4_load_metrics.json`, `runs/load_edge_cases/gpu_l4_saturation_metrics.json`, canonical table `C-58384f314591`):

### Single-Session, Burst & Unbatched Edge Cases
| Scenario | Concurrency | Paced p95 (ms) | >80 ms Misses | Peak VRAM (GiB) | Outcome |
| --- | --- | --- | --- | --- | --- |
| Warm paced steady-state (164f) | 1 | 59.11 | 0.0% | 9.84 | Pass |
| Long-window KV stability (384f) | 1 | 59.34 | 0.0% | 9.84 | Pass |
| Burst 5x mid-stream injections (16f apart) | 1 | 107.33 | 9.15% | 9.84 | Misses during prefill bursts |
| 2 independent unbatched models (round-robin) | 2 | 2,710.0 | 99.375% | 18.83 | Compute-saturated (no OOM) |

Table: L4 24 GB NF4 DuetaSpan single-session, burst, and unbatched edge cases. [[claim:C-58384f314591]] [[claim:C-ea6b023a84d1]]

- **Teardown & leak check:** Three consecutive session closes returned cleanly to resident-model allocation; full in-process teardown retained 16.25 MiB PyTorch allocated / 430 MiB NVML context overhead; process exit returned to 0 MiB with no lingering GPU processes. [[claim:C-58384f314591]]
- **CUDA graph control (Batch 1, unpaced p95):** **56.08 ms (ON) -> 296.97 ms (OFF) -> 55.94 ms (ON)** (~5.3x faster), proving CUDA graph capture is mandatory to stay inside the 80 ms real-time frame interval on L4. [[claim:C-eacd7aee2462]]

### Shared-Weight Batched 100% Saturation Sweep (Powers of Two)
| Batch Size | Paced p95 (ms) | >80 ms Misses | Peak VRAM (GiB) | Real-Time <=80 ms Gate |
| --- | --- | --- | --- | --- |
| `B=1` | 56.20 | 0.0% | 9.84 | Pass |
| `B=2` | 66.49 | 0.0% | 11.37 | **Pass (tested max real-time capacity)** |
| `B=4` | 536.25 | 100.0% | 14.58 | Fail (compute backlog, no OOM) |
| `B=8` | 3,629.55 | 100.0% | 20.68 | Fail (100% NVML peak / 93.81% mean GPU util, 83.63% mem-ctrl util, 71.51 W, 64.69 °C; unpaced p95 120.63 ms) |

Table: Shared-weight batched NF4 DuetaSpan saturation sweep on 1x L4 24 GB (`B=3` untested). [[claim:C-58384f314591]] [[claim:C-14e64bb1bb53]]

### Key Engineering Conclusions
1. **Compute saturates before VRAM on L4 24 GB:** Shared-weight `B=8` still fits in 20.68 GiB VRAM and hits 100% peak NVML GPU utilization (93.81% mean), but real-time 80 ms pacing caps out at **2 synchronized batched streams** (66.49 ms p95, 11.37 GiB, 0% misses) vs **1 stream** when unbatched (`B=3` untested). [[claim:C-14e64bb1bb53]] [[claim:C-ea6b023a84d1]]
2. **Rate-limit mid-stream injections:** Back-to-back prefill bursts (every 16 frames) caused 9.15% >80 ms misses (107.33 ms p95), validating `ContextCompiler` delta deduplication and minimum spacing between live injections. [[claim:C-ea6b023a84d1]]
3. **Production admission policy per L4 24 GB:** Admit **1 stream** for independent unbatched serving or **up to 2 synchronized streams** for shared-weight batched serving, keep CUDA graphs enabled, cap Python CPU audio workers at <=8 per process, size capture queues in milliseconds, and fail closed when local capacity is full unless explicit BYOK cloud consent + budget are present. [[claim:C-14e64bb1bb53]] [[claim:C-d1c1640cc955]] [[claim:C-631ca49ddc65]]
