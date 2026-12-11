# Open Interview Rune for Windows x64

Windows Preview 2 brings the six guided exercises into a single voice studio. The orb uses the synthesized question’s audio levels and the Windows recognizer’s microphone levels. The studio is turn-based. Feedback uses local rules and does not grade candidates.

## Run

1. Extract the whole ZIP into a writable folder. Start `open-interview-rune.exe`. This preview has no Authenticode signature. Check the ZIP against SHA256SUMS before running.
2. Use Windows 10 or 11 x64 with a current graphics driver, Windows PowerShell 5.1, .NET Framework, an English (US) speech pack, speakers and a microphone. The speech pack is under Windows language options. Allow microphone access for desktop apps in Windows privacy settings.
3. Select a mode and press **Start with microphone**. Listen to the question, then answer when the status says **Your turn**. A pause ends your turn. Answer the follow-up to hear feedback. **Stop practice** or Escape releases the microphone early.
4. Review the recognized words below the orb. The recognizer can make mistakes. Clear the session, change profiles, start another practice or quit to discard the in-memory transcript. Normal practice does not save audio files.

## Profiles and controls

Use **Profiles** to create, edit, switch or remove local profiles. Each has its own name, goal, card color, most recent mode and speaking speed. Removing the last profile restores Guest. Profiles are not password protected. They share the Windows login, device preferences, provider permissions and key vault. Settings are saved in %LOCALAPPDATA%\\open-interview-rune\\studio.json.

Use **Settings** for speed, reduced avatar motion, light or dark appearance, privacy controls, terms of use, provider keys and device tools. The API key vault does not use Windows Credential Manager. Avoid production keys. No key is required for Windows Speech. Use GitHub Releases for manual updates. Optional feed checks need a compatible update manifest.

## Models

The built-in practice uses English (US) Windows Speech. Study uses the included Raft example. The optional gateway, model installer and cloud provider settings do not power this loop.

In **Models**, set a local Ollama port and model tag. **Save and test** checks the list of installed models. **Send answers to local coach** sends both transcribed answers to the saved HTTP endpoint on 127.0.0.1 for a written tip. Use a service you trust. It can store or forward text. Clearing the transcript in the app does not retract a request. No audio goes to this endpoint.

## Build and verify

Run from `rune-desktop` in PowerShell 7 with Git, Rust 1.100.0 GNU x64 and MSYS2 UCRT64 development tools installed.

```powershell
$env:Path = "C:\msys64\ucrt64\bin;" + $env:Path
rustup toolchain install 1.100.0-x86_64-pc-windows-gnu --profile minimal
./apps/desktop/scripts/build-windows.ps1
./apps/desktop/scripts/package-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe -OutDir dist -Version 0.2.1-windows.2
./apps/desktop/scripts/test-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe
```

The diagnostic command `--voice-check <folder>` reads two existing short, mono 16-bit PCM, single-utterance files named `answer-1.wav` and `answer-2.wav`. It writes `question.wav`, `followup.wav` and `feedback.wav` and reports transcripts on stdout. Use a fresh folder and synthetic speech for testing. The diagnostic never opens a microphone.
