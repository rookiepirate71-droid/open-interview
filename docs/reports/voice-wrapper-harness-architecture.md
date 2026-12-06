---
qualia: writeup
---

# Voice-to-Voice Wrapper & Personalization Harness Architecture

## 1. Product Strategy & Y Combinator Assessment

**Direct answer on YC:** A multi-mode "voice wrapper around many APIs" with a sponsor marquee is a weak YC application by itself because YC partners immediately flag thin wrappers with diffuse use cases. What *is* YC-fundable is a **sharp, defensible wedge** built on the same underlying engine:

- **Pick one wedge for the application:** e.g. *real-time full-duplex spoken interview & high-stakes speech coaching* (where interruptions, rubric state-locking, live delivery cues, and grounded follow-ups genuinely fail on generic ChatGPT voice). Frame the other modes (language, study partner, social roleplay) as expansion modes unlocked by the same state-locked voice harness, not 6 equal products on day one.
- **Defensibility:** Not the API wrapper, but (1) the **deterministic mode-lock + live-context harness** that keeps any voice model strictly in role and synced to rubrics/sources, (2) **sub-80 ms local-first duplex runtime** running on consumer/small GPUs, and (3) **closed-loop evaluation data** showing measurable gains in interruption handling and rubric adherence over raw models.
- **Monetization:** Skip the scrolling sponsor bar in early product/YC demos — it undermines credibility with high-intent users and investors. Best early model: **Local + BYOK free** (maximizes open-source adoption and zero COGS while bootstrapped), plus **prepaid usage credits** for hosted convenience (managed transcription + managed voice APIs) once users want zero-setup cloud access. Move to a small subscription only when recurring retention justifies it.
- **Brand (Brutalism + Historical/Old-Ages):** Distinctive and memorable if executed with restraint (high-contrast monochrome/parchment typography, stark borders, zero visual clutter during live voice calls). Avoid heavy motion or marquee ads that distract from speaking.

## 2. Model Landscape for Small GPUs & BYOK (Late 2026)

### Local Small-GPU Candidates (Zero API Cost)
| Model | Duplex Type | VRAM Target | License | Best Fit |
| --- | --- | --- | --- | --- |
| **MiniCPM-o 4.5** | Native full-duplex (audio + vision) | ~12 GB (`llama.cpp-omni` / Ollama) | Apache-2.0 | Best overall small-GPU local candidate right now; permissive commercial license. |
| **Haru-4B** | Native full-duplex (9 languages) | ~12 GB | Apache-2.0 | Strong multilingual local candidate for Language Practice mode. |
| **DuetaSpan-7B** (PersonaPlex base) | Native full-duplex + mid-stream span injection | ~19.5 GiB BF16 measured [[claim:C-65b7aa3e11dc]]; <15 GiB requires NF4 main-transformer quantization | NVIDIA Open Model License | Best existing external-context injection architecture; needs NF4 port to fit L4/16 GB. |
| **Ollama + Local STT/TTS** | Cascaded (turn-based) | 4–8 GB | Model-dependent | Fallback for laptops; pairs auto-detected Ollama with Whisper/Nemotron ASR + Kokoro/Piper TTS. |

### Cloud BYOK Voice-to-Voice Providers
- **OpenAI Realtime (`gpt-realtime-2.1` / `gpt-live-1`)**: Canonical WebSocket/WebRTC Realtime protocol; already prototyped in `voice_sdk/` with explicit consent [[claim:C-6b6152d55f57]].
- **ElevenLabs Realtime v1 Mini / Max**: Implements the **exact OpenAI Realtime WebSocket protocol** (endpoint + model swap), 90+ languages.
- **Gemini 3.8 Live**: Lowest published cloud audio rates (~$0.005/min in, $0.018/min out), 70 languages.
- **Sarvam AI**: Pay-as-you-go INR pricing for Indian-language STT, TTS, Translate, and LLM.

## 3. How Far a Harness Can Personalize & Mode-Lock Without Fine-Tuning

A harness can enforce **four layers** without touching model weights:

1. **Strict Mode-Lock State Machine (`voice_harness/modes.py`)**: Locks each session to one of the 6 modes (`interview`, `language`, `social_skills`, `study`, `speech_practice`, `free_conversation`), rejects cross-mode drift, enforces allowed stage transitions, and emits an immutable `[MODE_LOCK:...]` role/rule/forbidden prefix.
2. **Prefix-Cache-Friendly Context Compilation (`voice_harness/context_compiler.py`)**: Separates the **static prefix** (mode lock + rubric + JD + candidate brief, content-hashed for KV-cache reuse) from a **bounded dynamic delta** (<= 480 chars / ~120 tokens) emitted only when live state changes. Private scores and evaluation notes are stripped before emission.
3. **Deterministic Live Signal Math (`voice_harness/live_signals.py`)**: Extracts speaking pace (WPM), pause/speech ratio, longest pause, RMS energy variability, zero-crossing proxy, lexical JD/rubric coverage, and seniority scope cues on CPU in sub-millisecond time. Acoustic cues are explicitly labeled as observable delivery proxies — never hiring scores or psychological emotion truth, and never grading accent or disability.
4. **Serialized Async Context Delivery (`live_context_runtime/`, `context_contract.py`)**: Keeps audio capture and playback running while retrieval/scoring runs off the audio loop, injecting versioned, non-expired updates between frames.

### Where the Harness Stops and Fine-Tuning Begins
A harness can *deliver* the right context and lock the state machine, but **cannot force a base model to obey mid-stream injections if its weights ignore them**. Our earlier DuetaSpan smoke tests showed that a successful `inject_context_span` call does not guarantee audible spoken compliance [[claim:C-1ca61cea5343]]. Therefore, the empirical decision gate for fine-tuning is:
1. Run the harness on **MiniCPM-o 4.5** and **NF4-quantized DuetaSpan-7B** on a single small GPU (L4 24 GB).
2. Measure (a) steady-state frame/turn latency, (b) interruption yield accuracy, and (c) spoken mode-lock + rubric-probe adherence on held-out audio.
3. Fine-tune (LoRA/DPO on consented role-locked duplex dialogues) **only** on the specific failure modes measured in step 2.

## 4. Latency Budget Math (Per Component)

For natural full-duplex interaction (~200–300 ms perceived response), every component must stay inside a hard budget:
- **Audio frame capture + AEC + ring buffer:** 20–80 ms (frame size bound; DuetaSpan uses 80 ms frames).
- **CPU harness (signal extraction + delta compile):** target < 2 ms per update (local script `voice_harness/benchmark_cpu.py` runs on `runs/duplex_inference/agent_smoke_bf16.wav`).
- **Local WebSocket transport:** 48.3 ms median for 164 unpaced frames (~0.29 ms/frame) on localhost fake engine [[claim:C-7d018cfef77f]].
- **Model forward step / TTFA:** must stay < 80 ms/frame for native duplex (or < 180 ms TTFA for cascaded/turn-based).
- **Playback jitter buffer:** 20–40 ms.
