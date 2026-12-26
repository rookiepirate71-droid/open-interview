# Run the packaged Windows executable against two synthetic spoken answers.
param([Parameter(Mandatory)][string]$BinaryPath)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $BinaryPath).Path
$folder = Join-Path ([IO.Path]::GetTempPath()) ("Open Interview " + [guid]::NewGuid())
New-Item -Type Directory -Path $folder | Out-Null
try {
    Add-Type -AssemblyName System.Speech
    $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $turn = 0
    foreach ($answer in @('I saved my team two hours every week.', 'I checked the numbers every day.')) {
        $turn++
        $voice.SetOutputToWaveFile((Join-Path $folder "answer-$turn.wav"))
        $voice.Speak($answer)
        $voice.SetOutputToNull()
    }
} catch {
    throw "Could not synthesize the test answers. Check the default playback device and Windows voice. $($_.Exception.GetBaseException().Message)"
} finally { if ($voice) { $voice.Dispose() } }
$log = Join-Path $folder 'events.txt'
$process = Start-Process -FilePath $exe -ArgumentList '--voice-check', ('"' + $folder + '"') -RedirectStandardOutput $log -RedirectStandardError (Join-Path $folder 'errors.txt') -WindowStyle Hidden -PassThru
$null = $process.Handle
if (-not $process.WaitForExit(90000)) {
    $process.Kill()
    throw "Voice test timed out. See $folder"
}
$process.WaitForExit()
$events = Get-Content -LiteralPath $log -Encoding UTF8
$events
if ($process.ExitCode -ne 0 -or ($events -match '^Answer\|.+').Count -ne 2 -or -not ($events -match '^Complete\|')) {
    throw "Voice test failed (exit $($process.ExitCode)). See $folder"
}
if (-not ($events -match '^Answer\|.*\b(2|two) hours\b') -or
    -not ($events -match '^Answer\|.*\bnumbers\b') -or
    -not ($events -match '^Speaking\|You mentioned a number\.')) {
    throw "The recognizer missed the test answers or routed to the wrong follow-up. See $folder"
}
foreach ($name in 'question','followup','feedback') {
    $wav = Join-Path $folder "$name.wav"
    if ((Get-Item -LiteralPath $wav).Length -lt 16000) {throw "Missing speech in $wav"}
    $reader = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    try {
        $reader.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
        $reader.SetInputToWaveFile($wav)
        $text = $reader.Recognize().Text
        if (-not $text) {throw "No recognizable speech in $wav"}
        Write-Output "$name -> $text"
    } finally { $reader.Dispose() }
}
Write-Output "Verified local WAV turn loop in $folder"
