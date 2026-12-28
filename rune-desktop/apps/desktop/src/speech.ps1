# Embedded in the Windows binary. No user text is executed or passed on the command line.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$fixture = $env:OI_TEST_INPUT
function Publish([string]$kind, [string]$message) {
    [Console]::WriteLine("$kind|$message")
}
function Speak([string]$name, [string]$message) {
    Publish 'Speaking' $message
    $audio = [IO.MemoryStream]::new()
    try {
        $voice.SetOutputToWaveStream($audio)
        $voice.Speak($message)
        $voice.SetOutputToNull()
        if ($fixture) { [IO.File]::WriteAllBytes((Join-Path $fixture "$name.wav"), $audio.ToArray()) }
        [Meter]::Play($audio, [bool]$fixture, $false)
    } finally { $audio.Dispose() }
}
function Listen([int]$turn) {
    if ($fixture) {
        $reader.SetInputToWaveFile((Join-Path $fixture "answer-$turn.wav"))
    } else {
        $reader.SetInputToDefaultAudioDevice()
    }
    try {
        Publish 'Listening' "Answer $turn of 2. Speak now, then pause to finish."
        if ($fixture) {
            # Windows exposes device levels only for live recognition.
            $wav = [IO.MemoryStream]::new([IO.File]::ReadAllBytes((Join-Path $fixture "answer-$turn.wav")))
            try { [Meter]::Play($wav, $true, $true) } finally { $wav.Dispose() }
        }
        $words = [Collections.Generic.List[string]]::new()
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            $wait = if ($words.Count) { 2 } else { 15 }
            $result = $reader.Recognize([TimeSpan]::FromSeconds($wait))
            if (-not $result) { break }
            if ($result.Text.Trim()) { $words.Add($result.Text) }
        } while (-not $fixture -and $timer.Elapsed.TotalSeconds -lt 90)
        if (-not $words.Count) { throw 'No speech recognized. Check your default microphone and try again.' }
        $text = $words -join ' '
        Publish 'Answer' $text
        return $text
    } finally {
        $reader.SetInputToNull()
    }
}

try {
    $setup = 'Windows Speech could not load. Check the English (US) speech pack.'
    Add-Type -AssemblyName System.Speech
    Add-Type -ReferencedAssemblies ([System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location) -TypeDefinition @'
METER_SOURCE
'@
    $setup = 'Speech output could not start. Check your default playback device and installed voice.'
    $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $voice.Rate = [int]$env:OI_RATE
    $setup = 'Speech recognition could not start. Check the English (US) speech pack.'
    $reader = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    $grammar = [System.Speech.Recognition.DictationGrammar]::new()
    $reader.LoadGrammar($grammar)
    $reader.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(850)
    $reader.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)
    [Meter]::Attach($reader)
    $setup = $null
    $prompts = switch ($env:OI_MODE) {
        interview { 'Tell me about a problem you solved for a team. What did you do?'; 'What changed as a result, and how did you measure it?' }
        language { 'In English, describe a place you like to visit.'; 'How would you invite a friend to visit that place with you?' }
        social_skills { 'Imagine I am a new colleague. How would you introduce yourself?'; 'What open question could you ask to learn about my work?' }
        study { 'From the Raft notes on screen, what do randomized election timeouts prevent?'; 'What timeout range do the notes specify?' }
        speech_practice { 'Explain a familiar idea in two sentences.'; 'Now give the main point in one short sentence.' }
        free_conversation { 'What did you enjoy doing this week?'; 'What made that experience memorable?' }
        default { throw 'Select a practice mode.' }
    }
    Speak question $prompts[0]
    $first = Listen 1
    $measure = '\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|percent|hours?|minutes?)\b'
    $next = $prompts[1]
    if ($env:OI_MODE -eq 'interview' -and $first -match $measure) {
        $next = 'You mentioned a number. How did you verify it, and which part was your own contribution?'
        # Supply the spoken follow-up, never an expected answer. Keep plain dictation on older engines.
        try { $grammar.SetDictationContext($next + ' ', $null) }
        catch [System.Management.Automation.MethodInvocationException] {
            [Console]::Error.WriteLine('Dictation context unavailable. Continuing with plain recognition.')
        }
    }
    Speak followup $next
    $second = Listen 2
    $feedback = switch ($env:OI_MODE) {
        interview {
            if ("$first $second" -notmatch $measure) { 'Try adding a before and after measurement to show the impact.' }
            elseif ("$first $second" -notmatch '\bI\b') { 'I heard a quantity. Next time, explain what you personally did.' }
            else { 'I heard a quantity and a first person statement. Check the transcript and connect your action to the result.' }
        }
        study { 'Compare your answer with the notes. Randomized timeouts of 150 to 300 milliseconds help prevent split votes.' }
        speech_practice { "Your first answer had $(($first -split ' ').Count) words. Your second had $(($second -split ' ').Count). Compare the two for clarity." }
        social_skills { 'For the next introduction, try following a detail about yourself with a question about the other person.' }
        language { 'Listen for the difference between describing the place and inviting someone to join you.' }
        default { 'For another round, try sharing one vivid detail about the experience.' }
    }
    Speak feedback $feedback
    Publish 'Complete' $feedback
} catch {
    $message = $_.Exception.GetBaseException().Message -replace '[\r\n]+',' '
    if ($setup) {
        [Console]::Error.WriteLine($message)
        $message = $setup
    }
    Publish 'Error' $message
    exit 1
} finally {
    if ($reader) { $reader.Dispose() }
    if ($voice) { $voice.Dispose() }
}
