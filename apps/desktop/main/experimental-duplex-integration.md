# Experimental developer duplex preview

This is a developer-only preview, not a completed interview mode. The existing Whisper–Ollama–Piper interview remains the default and cannot run concurrently with the preview. Packaged builds always disable the preview. The optional Tiny worker transcribes local speech. The preview has no verified interviewer transcript, scoring or saved report. The model's rolling text is not proof of what was actually spoken. The session rejects every final answer rather than scoring it against an unverified question.

## Running the preview

1. Run the parent workspace's experimental server on `127.0.0.1:8081` using a real compatible model and its required dependencies. Model inference, latency and hardware have not been validated by these changes.
2. Provide a **trusted** local ASR plugin as an absolute path to an ES module. Use the optional Tiny worker below or your own implementation. The original experimental-duplex-asr.mjs fixture still returns empty results. The plugin is arbitrary code running in the main process and can access local files and the network. Review and restrict it yourself. The app cannot enforce that it remains local.
3. In an unpackaged development run only, set `OPEN_INTERVIEW_DEV_DUPLEX=1` and `OPEN_INTERVIEW_DEV_DUPLEX_ASR` to the absolute plugin path before starting Electron. Create and approve a rubric, open Home, read the developer-preview warning, check the per-run consent box and start the preview.
4. Use Interrupt to clear queued output while keeping input live; Resume advances to a new context version. Stop, focus loss, window destruction, device error, server failure or ASR failure tears the preview down. The negotiated sample rate must be supported by the audio device; no implicit resampling is done. Stopping during microphone or AudioWorklet setup cancels the preview without waiting for setup to finish. A native microphone permission prompt may remain open; if it later grants access, the preview stops the returned tracks before continuing setup. The cancellation checks were verified with fake devices, not real permission prompts or hardware.

The loopback server is **unauthenticated** and accessible to other local processes. Do not use private interview data. Private rubric anchors, red flags and source text are not intentionally sent, but the approved question text must also be checked for private material: the adapter cannot detect secrets embedded in public text. Neither the ASR plugin nor local server provides a production security boundary. Audio already handed to the operating system or already heard cannot be retracted.

### Optional local speech worker

For development only, set `OPEN_INTERVIEW_DEV_DUPLEX_ASR` to the absolute path of
`test-fixtures/local-tiny-asr.mjs`. Use a Python environment on PATH with
`faster-whisper==1.2.1` and the Systran faster-whisper-tiny model already
cached. The worker runs in offline mode and never downloads weights. It accepts
mono float32 frames at 16, 24 or 48 kHz on little-endian machines.

Silero VAD checks 320 ms blocks while a single CPU INT8 Tiny recognizer handles
completed English speech. Results arrive on a subsequent frame after a pause or
a 12.16-second segment limit. These are chunk transcripts, not live captions.
Stopping discards unfinished speech. Missing dependencies, a slow startup or
recognition backlog stop the preview. The packaged Windows app still uses
Windows Speech.

Run `node --test apps/desktop/main/localTinyAsr.test.mjs` from the repository
root. Set `OI_TEST_TINY_ASR=1` to include real offline recognition with FFmpeg's
flite source. The check uses synthetic audio without opening a microphone.

### Replay real speech recognition in Studio

Build the Windows console agent described in `rune-desktop/HEADLESS.md` first.
With the same local dependencies, run this from the repository root.
Use a trusted local binary. Tested with Node 24.22.

```powershell
$env:OI_AGENT_EXE = (Resolve-Path .\rune-desktop\target\debug\examples\oi-agent.exe).Path
node test-fixtures/agent-audio.mjs 24000
```

Choose 16000, 24000 or 48000 Hz. The fixture generates speech with FFmpeg,
feeds 20 ms frames through the Tiny worker, then replays its actual final text
in a new headless interview. It checks the follow-up, disabled scoring and
the transcript rendered in Session review. The JSON result includes the
number of speech frames, excluding leading and trailing silence. The agent
uses a 16 GiB admission fixture. No model loads in Studio and no audio is saved.

### ASR plugin contract

The ES module exports `createAsr({sampleRateHz, frameSize}, signal)`. The optional second argument is the same abort signal passed to each frame. Listen during initialization to release a worker if the session closes before capture starts. Return an object, or a promise for an object, with:

- `onFrame(frame, signal)`: an asynchronous function accepting a mono `Float32Array` of exactly `frameSize` samples and an `AbortSignal`, returning a promise of an array of up to 16 `{kind: "partial" | "final", text: string}` observations. Text is limited to 8,000 characters. The plugin must honor abort, avoid blocking the main event loop, and keep audio and text local. The gateway bounds the backlog and stops the preview on invalid output, overflow or failure.
- `close()`: releases plugin resources. It is called during teardown; plugin code must cooperate with cancellation.

Partial and final ASR observations remain local observations. Neither advances the server state, clears playback, produces an answer record or invokes the existing evaluator. Explicit interruption advances the version and invalidates output; an accepted state acknowledgement is required before Resume completes. The initial public context expires after 60 seconds. After expiration use Interrupt and Resume to publish a fresh version, or stop the preview.

## Transport and device boundaries

The main process generates the session ID and owns turn and version. It connects the approved question, external protocol transport and ASR plugin through guarded IPC. The renderer sends captured `Float32Array` frames with a bounded, awaited request and subscribes to server audio once its playback device opens. The main process pushes audio independently of the capture requests to the initiating trusted frame. At most one pushed chunk awaits acknowledgment; the transport retains a bounded queue and closes the preview if the renderer does not acknowledge in time. Acknowledgment means the renderer accepted or discarded a chunk, not that it reached the speaker. Older clients without a subscription still pull output with `duplex:frame`; subscribed clients get `null` from that request. State changes and expiry clear scheduled output; disconnect and stop release the microphone and close the session. Frames are filtered by session, turn, version and expiration. Client timers and the audio worklet enforce expiry, but scheduling can be delayed and already rendered audio cannot be recalled.

The preview requests browser echo cancellation and fails closed unless its actual microphone track reports `echoCancellation: true` or `all`. A missing or false setting, `remote-only`, an ended or disabled track, multiple tracks, or an explicit browser/capability contradiction prevents startup. A separate probe is not used to authorize the preview. The setting is rechecked before forwarding a completed input frame, before accepting output, and during the periodic stall check; losing it stops the device and reports an error. Optional capability data may be unavailable and is not taken as proof of support. Because checks run outside the audio worklet and a browser setting is not an acoustic measurement, the check cannot guarantee suppression or immediately recall audio already rendered. Real speaker/microphone leakage, feedback and interruption behavior still require target-device testing.

The initial context `accepted` acknowledgement indicates only publication; audio is gated until `injected`. Injection does not prove model adherence. The server rejects browser origins, but other local processes can connect. The preview does not reconnect, persist state, or verify real-time operation.

## Remaining work before a product interview

A production integration needs an authenticated transport and plugin isolation, a validated streaming ASR, exact spoken-question evidence, the existing rubric flow and evaluator, final-answer and transcript policies, report persistence, consent and accessibility review, recovery and reconnect behavior, and end-to-end real-model and device testing. Acoustic interruption, model adherence and latency have not been established.

## Focused checks

From `open-interview`, use Node with `--experimental-transform-types` and a Python environment with NumPy and aiohttp. For example, on Linux:

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install numpy aiohttp
node --experimental-transform-types --test apps/desktop/main/experimentalDuplex*.test.mjs apps/desktop/renderer/duplex*.test.mjs
```

The session and transport tests connect to a loopback WebSocket with a fake engine. In a standalone checkout the fixture implements the external handshake, state changes, context injection and frame exchange. If `../interview_server.py` exists, the tests use that server instead and require its Python dependencies. Import errors there fail the tests. The standalone checks cannot verify compatibility with changes in that external server.

To also exercise local transcription, install `faster-whisper`, cache the Systran faster-whisper Tiny model locally, and use FFmpeg with the flite filter:

```sh
OI_TEST_TINY_ASR=1 node --experimental-transform-types --test apps/desktop/main/localTinyAsr.test.mjs
```

The Vitest IPC integration uses fake Electron, ASR, socket and audio devices. These checks do not exercise a real duplex model, microphone, speakers, packaged app or actual latency.
