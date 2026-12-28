# Isolate Windows Speech from both UIs. Only generated audio is read or written.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$prompts = @(
    'Tell me about a problem you solved for a team. What did you do?',
    'You mentioned a number. How did you verify it, and which part was your own contribution?'
)
$answers = @('I saved my team two hours every week.', 'I checked the numbers every day.')

function Measure-Dictation([string[]]$Files, [string]$Context) {
    $reader = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    try {
        $grammar = [System.Speech.Recognition.DictationGrammar]::new()
        $reader.LoadGrammar($grammar)
        $reader.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(850)
        $reader.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)
        foreach ($i in 0,1) {
            if ($Context -eq 'last') {
                $question = ($prompts[$i] -split '\. ')[-1]
                $grammar.SetDictationContext($question + ' ', $null)
            }
            if ($Context -eq 'both' -or ($Context -eq 'followup' -and $i -eq 1)) {
                $grammar.SetDictationContext($prompts[$i] + ' ', $null)
            }
            $reader.SetInputToWaveFile($Files[$i])
            $result = $reader.Recognize([TimeSpan]::FromSeconds(15))
            $reader.SetInputToNull()
            [string]$result.Text
        }
    } finally { $reader.Dispose() }
}

$dir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('dictation-' + [guid]::NewGuid()))
$paths = @((Join-Path $dir 'first.wav'), (Join-Path $dir 'second.wav'))
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $default = $voice.Voice.Name
    $names = @($voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-US' } | ForEach-Object { $_.VoiceInfo.Name })
    if ($names -notcontains $default) { throw 'Expected a default US English voice.' }
    foreach ($name in $names) {
        $voice.SelectVoice($name)
        foreach ($rate in 0,-1,1,-2,2) {
            $voice.Rate = $rate
            foreach ($i in 0,1) {
                $voice.SetOutputToWaveFile($paths[$i])
                $voice.Speak($answers[$i])
                $voice.SetOutputToNull()
            }
            $plain = @(Measure-Dictation $paths 'none')
            $context = @(Measure-Dictation $paths 'both')
            $followup = @(Measure-Dictation $paths 'followup')
            $last = @(Measure-Dictation $paths 'last')
            if ($plain.Count -ne 2 -or $context.Count -ne 2 -or $followup.Count -ne 2 -or $last.Count -ne 2) {
                throw 'Incomplete trial'
            }
            [ordered]@{
                voice = $name
                default = $name -eq $default
                rate = $rate
                dictation = $plain
                with_prompt = $context
                followup_only = $followup
                last_sentence = $last
            } | ConvertTo-Json -Compress
        }
    }
} finally {
    $voice.Dispose()
    foreach ($file in $paths) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    Remove-Item -LiteralPath $dir.FullName
}
