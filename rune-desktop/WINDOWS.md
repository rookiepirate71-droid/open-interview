# Open Interview Rune for Windows x64

This preview adds local, two-turn guided practice to the native Rune desktop. It uses the Windows speech synthesizer and English (United States) speech recognizer. Questions and follow-ups use local rules. It does not run the full-duplex model, send your answers to a cloud provider, or grade them.

## Run

1. Extract the whole ZIP into a writable folder. Start `open-interview-rune.exe`. This preview has no Authenticode signature. Check the ZIP against SHA256SUMS before running.
2. Use Windows 10 or 11 x64 with a current graphics driver, Windows PowerShell 5.1, .NET Framework, an English (US) speech pack, speakers and a microphone. The speech pack is under Windows language options. Allow microphone access for desktop apps in Windows privacy settings.
3. Select a mode and press **Start with microphone**. Listen to the question, then answer when the status says **Listening**. A pause ends your turn. Answer the follow-up to hear feedback. **Stop practice** or Escape releases the microphone early.
4. Check the recognized words in the practice panel. Recognition can make mistakes. Start another session to clear the previous transcript. The practice loop keeps transcripts in memory and does not save audio files.

This is an early preview. Leave the optional BYOK vault empty. OS-native key storage isn't integrated.

The six modes are guided exercises. Study uses the included Raft example. The gateway, cloud provider settings and optional model installer do not power this loop. No API key, model download or separate Rust installation is needed to practise. Use GitHub Releases for manual updates on Windows.

## Build and verify

Run from `rune-desktop` in PowerShell 7 with Git, Rust 1.100.0 GNU x64 and MSYS2 UCRT64 development tools installed.

```powershell
$env:Path = "C:\msys64\ucrt64\bin;" + $env:Path
rustup toolchain install 1.100.0-x86_64-pc-windows-gnu --profile minimal
./apps/desktop/scripts/build-windows.ps1
./apps/desktop/scripts/package-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe -OutDir dist -Version 0.2.1-windows.1
./apps/desktop/scripts/test-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe
```

The diagnostic command `--voice-check <folder>` reads two existing short, single-utterance files named `answer-1.wav` and `answer-2.wav`. It writes `question.wav`, `followup.wav` and `feedback.wav` and reports transcripts on stdout. Use a fresh folder and synthetic speech for testing. The diagnostic never opens a microphone.
