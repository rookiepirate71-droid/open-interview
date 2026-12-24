$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    Add-Type -AssemblyName System.Speech
    Add-Type -ReferencedAssemblies ([System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location) -TypeDefinition @'
LIVE_SOURCE
'@
    $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $voice.Rate = [int]$env:OI_RATE
    $voice.SetOutputToDefaultAudioDevice()
    $reader = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    $reader.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    [LiveSpeech]::Run($reader, $voice)
} catch {
    [Console]::WriteLine('Error|' + ($_.Exception.GetBaseException().Message -replace '[\r\n]+',' '))
    exit 1
} finally {
    if ($reader) { $reader.Dispose() }
    if ($voice) { $voice.Dispose() }
}
