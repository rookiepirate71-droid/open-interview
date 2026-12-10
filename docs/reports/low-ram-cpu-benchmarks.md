---
qualia: writeup
---

# Low-memory Open Interview profiles

Open Interview can use a cascaded voice stack (local speech recognition, a text model, and speech synthesis) or a realtime voice provider. For low-RAM laptops, the proposed default is a single session with the smallest local model that passes the interview quality gate, with a consented cloud option where local inference is impractical. These are trial configurations, not hardware certifications.

## What the host benchmark covers

The Linux x86 VM exposes Intel family 6, model 63 and AVX2, but reports its CPU name as `unknown`. It is not a measured Core i5/i7 laptop. Restricting a process to 1, 2, or 4 logical CPUs controls scheduling and thread pools; it does not reproduce laptop cooling, memory bandwidth, OS load or available RAM. [[claim:C-b846841f6be1]]

The two workloads use the same generated WAV. The study control loop calls the real `VoiceWrapperApp` in-process, loads a `StudyContainer` excerpt, submits 80 ms PCM frames, and checks matching citations on periodic live updates. It uses the default null loopback engine: there is no actual LLM, HTTP transport, microphone or playback path in these timings. The second workload is cached offline faster-whisper `tiny.en` on CPU with INT8, beam 5, fixed English, temperature 0 and VAD off. It resamples the fixture once to 16 kHz float32 using SciPy, outside the timer, to avoid the installed PyAV version’s incompatible file-decoding API. It exhausts the transcription generator and checks stable nonempty output across trials without storing the text. This tests repeatability, not recognition accuracy.

Each condition uses a fresh Linux process and CPU affinity, with OpenMP, MKL, OpenBLAS and CTranslate2 limits configured before imports. Peak RSS is the process-lifetime Linux high-water mark, including imports, model initialization and inference, and reported in MiB. Mean wall time and real-time factor (RTF: elapsed time divided by WAV duration) are per clip and exclude imports, fixture preparation and Whisper initialization. Control-loop percentiles are per frame and exclude the separately timed StudyContainer updates; Whisper percentiles are per complete clip and include the first decode. The workloads ran unpaced; an RTF below one does not establish streaming or playback latency.

## Host results

| Component | CPU threads | Peak RSS (MiB) | Mean wall per clip (s) | RTF | p50 (ms) | p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Study control loop, per frame percentiles | 1 | 90.48 | 0.00557 | 0.000424 | 0.00589 | 0.00915 |
| Study control loop, per frame percentiles | 2 | 92.62 | 0.00579 | 0.000442 | 0.00591 | 0.00933 |
| Study control loop, per frame percentiles | 4 | 97.75 | 0.00576 | 0.000439 | 0.00585 | 0.00929 |
| Whisper tiny.en INT8, per clip percentiles | 1 | 695.09 | 0.673 | 0.0513 | 655.59 | 767.13 |
| Whisper tiny.en INT8, per clip percentiles | 2 | 711.08 | 0.391 | 0.0298 | 386.69 | 412.07 |
| Whisper tiny.en INT8, per clip percentiles | 4 | 735.11 | 0.277 | 0.0211 | 271.06 | 309.94 |

Table: 20 replays of the 13.12-second generated clip per condition. Each control condition includes 3,280 frames and 100 separately timed updates. p95 uses nearest rank; p50, initialization timings and update timings are in the [[file:runs/low_ram_bench/cpu_metrics.json:full result artifact]]. [[claim:C-bdc46524810c]]

Four CPU threads lowered offline ASR p95 versus one, with higher peak RSS. The null-engine control loop had similar frame p95 across thread counts; these results do not measure browser capture, Piper, the text model or cloud connectivity. [[claim:C-4d2bddf558c7]] [[claim:C-bdc46524810c]]

## Published reference points

- **Ollama weights:** Q4_K_M downloads are [808 MB for Llama 3.2 1B](https://ollama.com/library/llama3.2:1b-instruct-q4_K_M) and [986 MB, 1.9 GB, and 4.7 GB for Qwen2.5 1.5B, 3B, and 7B](https://ollama.com/library/qwen2.5/tags). These are model files, not process RSS; context cache, compute buffers and model residency add memory. [Ollama documents](https://docs.ollama.com/faq) single-model and single-request controls and `ollama ps` for inspecting offload.
- **Intel LLM speed reference:** In a [published llama.cpp community benchmark](https://www.mgroeber.de/benchmarking-llamacpp-on-legacy-hardware-2.html), Llama 7B Q4_0 generated 1.90 ± 0.10 tokens/s on an i7-2640M laptop, 2.46 ± 0.01 on an i5-3470T mini PC, and 5.64 ± 0.14 on an i7-8550U laptop, all at four CPU threads (`tg128`). These are different models, quantization, runtime and workload from the proposed Ollama profiles, so use them only to illustrate CPU-generation variation.
- **Whisper:** [whisper.cpp](https://github.com/ggml-org/whisper.cpp) lists tiny at 75 MiB disk and ~273 MB memory and base at 142 MiB disk and ~388 MB memory. These are separate from faster-whisper RSS. [SYSTRAN](https://github.com/SYSTRAN/faster-whisper) reports CPU INT8 *small* at 102 s and 1,477 MB RAM for a 13-minute clip on a desktop i7-12700K at eight threads and beam 5. This is not a tiny/base laptop throughput estimate.
- **TTS:** [Piper en_US-lessac-low](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/lessac/low) is 63.2 MB ONNX on disk. [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) has 82M parameters. Neither cited model card establishes CPU RSS or synthesis RTF. A [third-party Xeon VM test](https://computingforgeeks.com/best-voice-assistant-home-assistant/) measured Piper `lessac-medium` at ~314–315 MiB resident container memory after inference and 0.240/0.504 s to render 8.4 s of speech at 4/2 CPU limits, respectively. That is a different voice and a post-run memory snapshot, not laptop peak RSS. Piper is the default here because the existing desktop stack already supports it. [[claim:C-0638763d052f]]
- **Full duplex:** The [MiniCPM-o 4.5 model card](https://huggingface.co/openbmb/MiniCPM-o-4_5) lists 12 GB NVIDIA VRAM for quantized llama.cpp-omni full duplex and 28 GB for the PyTorch local realtime web demo; its separate inference-efficiency table lists 11.0 GB and 212.3 tokens/s for INT4, not full-duplex frame latency. The tested NF4 DuetaSpan-7B pilot on L4 achieved 9.84 GiB peak device memory and 59.38 ms p95 on a technical fixture; this does not qualify a 12 GB laptop GPU. [[claim:C-03e74f444d3e]]
- **Cloud voice:** [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime) supports browser WebRTC with ephemeral credentials and server WebSocket. Cloud inference avoids local voice-model weights, but browser, network and service latency still need measuring. This workspace’s isolated adapter is consent-gated and has not been validated live or wired into the desktop app. [[claim:C-6b6152d55f57]]

## Lowest Settings by system RAM

Budget **~1.5–2.5 GB for OS plus Electron/browser** as a planning assumption, not a measured limit. It may be too low on a typical loaded desktop. Check machine-wide free memory, swap and iGPU shared-memory reservation with the actual app running. System RAM and discrete VRAM are separate budgets.

| System RAM | Lowest Settings to try | Fallback and acceptance gate |
| --- | --- | --- |
| 4 GB | No local voice weights. Use text mode first, or consented BYOK cloud voice plus the local harness where an approved provider is wired. Use one browser tab or Electron instance. | Cloud voice requires live validation and approved audio egress. Keep BYOK credentials server-side; use ephemeral browser credentials. Close other apps and reject sustained swap or dropped audio. |
| 8 GB | whisper.cpp `tiny.en` + Piper `en_US-lessac-low` + Llama 3.2 1B or Qwen2.5 1.5B Q4_K_M. Single loaded model, one request/session, start with a 2K context only if the full prompt fits. | Use consented BYOK or text mode if latency, memory or output validity fails. Verify the opening, follow-up and grounded scoring; the smallest model is not guaranteed to comply. |
| 12 GB | Qwen2.5 3B Q4_K_M + whisper.cpp `tiny.en`; try `base.en` only if accuracy warrants it. Keep Piper low and one session; start with 4K context after a fit check. | Fall back to the 8 GB profile if the machine swaps or report latency grows. |
| 16 GB | Qwen2.5 7B Q4_K_M as the initial 7B–8B class model + whisper.cpp tiny/base + Piper low; one loaded model/session and 4K context initially. With a separate 12 GB NVIDIA GPU, evaluate quantized MiniCPM-o via llama.cpp-omni or pilot NF4 DuetaSpan separately. | CPU 7B may be slow even if it fits. Do not enable duplex merely because the GPU has 12 GB; require device-wide memory headroom, paced frame tests, and verified audible behavior. |

For local tiers set `OLLAMA_MAX_LOADED_MODELS=1` and `OLLAMA_NUM_PARALLEL=1` before starting the server. In the audited desktop source, the client explicitly sends `num_ctx=8192`; a lower server default alone will not give the 2K/4K profiles. [[claim:C-5cac60ca8046]] The Python wrapper also rejected a cascade request with explicit 0 GB available VRAM because its provider registry requires 4 GB VRAM. The benchmark’s null-engine session omitted the VRAM input; deploy a CPU-specific capability policy before using the wrapper on a no-GPU laptop. This check does not apply to the desktop’s separate cascaded path. [[claim:C-f85c6c7f6049]] Expose or override the client setting in a test build, or measure the existing 8K build as-is. Keep the existing validation, follow-up, abort and scoring logic. Trial short and long interviews on representative Intel U-series i5 and i7 laptops on AC and battery. Record model-fit failures, swap, end-of-answer to first playable output, report completion, and correctness, before shipping defaults.

## Reproduction

From the workspace root: `python runs/low_ram_bench/bench_low_spec.py`. Use `--smoke` for a one-pass preflight. The run requires the repository WAV, the cached pinned Systran snapshot, NumPy, SciPy, tqdm, faster-whisper and CTranslate2. The run does not emulate a whole-machine memory cap. The benchmark saves a machine-readable result with the WAV hash, counts and load time under [[file:runs/low_ram_bench/cpu_metrics.json]].
