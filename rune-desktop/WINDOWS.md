# Open Interview Rune for Windows x64

Windows Preview 4 opens with two particle portraits that fold into the Open Interview mark. Click or press Escape, Enter or Space to go straight to Studio. To skip future openings, use **Settings → General → Reduce motion**. The orb uses the synthesized question’s audio levels and the Windows recognizer’s microphone levels. The studio is turn-based. Feedback uses local rules and does not grade candidates.

[Open the documentation](https://rookiepirate71-droid.github.io/open-interview/docs/) or use the book icon at the bottom of the sidebar.

## Run

1. Extract the whole ZIP into a writable folder. Start `open-interview-rune.exe`. This preview has no Authenticode signature. Check the ZIP against SHA256SUMS before running.
2. Use Windows 10 or 11 x64 with a current graphics driver, Windows PowerShell 5.1, .NET Framework, an English (US) speech pack, speakers and a microphone. The speech pack is under Windows language options. Allow microphone access for desktop apps in Windows privacy settings.
3. Select a mode and press **Start with microphone**. Listen to the question, then answer when the status says **Your turn**. A pause ends your turn. Answer the follow-up to hear feedback. **Stop practice** or Escape releases the microphone early.
4. Review the recognized words below the orb. The recognizer can make mistakes. Clear the session, change profiles, start another practice or quit to discard the in-memory transcript. Normal practice does not save audio files.

## Sync a completed session

In builds with **Sync statistics**, finish both turns and choose that button in Session review. Your browser opens [your dashboard](https://voice-voice.online/dashboard/). Sign in with an email code, check the account and review the summary, then select **Save session**. On a shared device, sign out when you finish.

The summary includes the practice mode, completion time, total session duration, number of answers and recognized word count. It excludes names, goals, recordings, transcripts, feedback and keys. Reopening the same summary for the same account counts it once. Clearing a local session does not remove a summary you already saved. The existing Preview 4 download predates this feature.

## Profiles and controls

Ctrl+1 returns to Studio, Ctrl+3 opens the model library and Ctrl+4 opens Settings. Escape closes a mode search or stops an active session.

Select your initials at the top right or press **Ctrl+2** to create, edit, switch or remove local profiles. Each has its own name, goal, card color, pinned modes, most recent mode and speaking speed. Use the pin beside the mode title to keep a favourite at the top. The panel icon hides or restores the sidebar. Use the magnifier to filter modes and New to prepare a fresh session. Confirm before clearing previous answers. Removing the last profile restores Guest. Profiles are not password protected. They share the Windows login, device preferences, provider permissions and key vault. Settings are saved in %LOCALAPPDATA%\open-interview-rune\studio.json.

Use **Settings** for speed, reduced motion, light or dark appearance, privacy controls, terms of use, provider keys and device tools. New keys use ChaCha20-Poly1305 and a random vault seed protected through Windows DPAPI. Re-save legacy keys to upgrade them. Preserve vault.json and vault.dpapi together under the original Windows account. No key is required for Windows Speech. Use GitHub Releases for manual updates. Optional feed checks need a compatible update manifest.

## Models

The built-in practice uses English (US) Windows Speech. Study uses the included Raft example. The optional gateway, model installer and cloud provider settings do not power this loop.

In **Model library**, set a local Ollama port and model tag. **Save and test** checks the list of installed models. **Send answers to local coach** sends both transcribed answers to the saved HTTP endpoint on 127.0.0.1 for a written tip. Use a service you trust. It can store or forward text. Clearing the transcript in the app does not retract a request. No audio goes to this endpoint.

Use Refresh to see installed tags and sizes. Use selects the coach. Download, Pull tag and Update request an Ollama pull. Delete removes a tag for every client of that service. Review the saved port and confirm the change. An installed model must support text generation to supply a tip.

## API checks and encryption

Settings → API keys → Check API measures a model-list request in milliseconds. The cloud options require consent and send a saved or environment key to the selected provider. A successful list does not verify realtime voice support. Ollama and the custom loopback check use local HTTP.

Settings → Privacy & security → Check GitHub TLS or `--tls-check` reports the negotiated group for a direct connection to github.com. Rustls with AWS-LC prefers X25519MLKEM768. The peer may select a classical group instead. This check says nothing about the encryption of other connections.

## Build and verify

Run from `rune-desktop` in PowerShell 7 with Git, Rust 1.100.0 GNU x64 and MSYS2 UCRT64 development tools installed.

```powershell
$env:Path = "C:\msys64\ucrt64\bin;" + $env:Path
rustup toolchain install 1.100.0-x86_64-pc-windows-gnu --profile minimal
./apps/desktop/scripts/build-windows.ps1
./apps/desktop/scripts/package-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe -OutDir dist -Version 0.2.1-windows.4
./apps/desktop/scripts/test-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe
```

The diagnostic command `--voice-check <folder>` reads two existing short, mono 16-bit PCM, single-utterance files named `answer-1.wav` and `answer-2.wav`. It writes `question.wav`, `followup.wav` and `feedback.wav` and reports transcripts on stdout. Use a fresh folder and synthetic speech for testing. The diagnostic never opens a microphone.

## Experimental live interview

On the live engine branch, use headphones, select Interview in Studio, and choose
**Start live interview (experimental)**. The microphone remains active during
playback. Speech detection preempts the current prompt. Try saying “can you
clarify,” “can you repeat,” or “does that make sense” to invite an immediate
response. Press Escape or **Stop practice** to close the audio worker.

The engine starts from the active profile’s goal and remembers up to six recent
recognized contributions. **Apply goal** changes the session brief immediately
and invalidates pending replies. An installed Ollama model at the saved
loopback endpoint can select a follow-up from the engine’s approved probes.
Use a local service you trust with your goal and recent words. The engine
uses a built-in probe when the service is unavailable or misses its deadline.
Speech capture and synthesis use English (US) Windows Speech. Final scoring
requires a separate heard-question verifier.

To check this path on Windows, set a profile goal of “cut costs.” Start live
practice with a headset and interrupt the opening question. Start an answer
that mentions a rollback and change the goal to “restore service in 17 minutes”
while speaking. The next audible question should reflect the changed goal
and the rollback. Repeat with Ollama stopped and then with a warm local model.
Check that a second interruption immediately clears playback and that Stop
releases the microphone. Measure interruption latency and test speaker echo
separately before enabling speakerphone use.

## Opening artwork

The particle portraits use a modified [MediaPipe canonical face mesh](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj), distributed under Apache 2.0. See MediaPipe-LICENSE.txt in the ZIP. Open Interview samples the mesh into two moving point clouds in Blender. No camera, face scan or microphone is used during startup. [Rendering source and instructions](https://github.com/rookiepirate71-droid/open-interview/blob/gh-pages/tools/MOTION.md).
