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

## 3. L4 24 GB GPU Load, Edge Cases & 100% Saturation (In Progress)

- **Baseline Single-Session NF4 L4 (Completed):** 9.84 GiB NVML peak (~41% of 24 GB VRAM), 57.22 ms p50, 59.38 ms p95, 3 cold frames >80 ms, 77.64 ms injection prefill. [[claim:C-03e74f444d3e]] [[claim:C-c1d9eafd6d74]]
- **Active GPU Stress & 100% Saturation Runs (on warm L4 `7b229bdc51054552b991c9f51f388bd0`):**
  - `T-d666a25860da` (`GPU L4 load edge cases`): 80 ms-paced steady-state, 5x burst mid-stream injections, 2-session admission/OOM boundary, teardown VRAM leak check, and 320+ frame KV stability.
  - `T-fe1bd25b521a` (`L4 100% saturation sweep`): Shared-weight batched concurrency sweep (`batch_size = 1, 2, 4, 8`) + NVML SM compute/memory utilization + power/thermal + max real-time concurrent sessions <=80 ms p95.

*This report will be updated automatically with the final L4 GPU stress and 100% saturation numbers once both GPU tasks finish.*
