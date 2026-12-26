$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    $setup = 'Windows Speech could not load. Check the English (US) speech pack.'
    Add-Type -AssemblyName System.Speech
    Add-Type -ReferencedAssemblies ([System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location) -TypeDefinition @'
LIVE_SOURCE
'@
    $setup = 'Speech output could not start. Check your default playback device and installed voice.'
    $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $voice.Rate = [int]$env:OI_RATE
    $voice.SetOutputToDefaultAudioDevice()
    $setup = 'Speech recognition could not start. Check the English (US) speech pack.'
    $reader = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    $reader.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $setup = $null
    [LiveSpeech]::Run($reader, $voice)
} catch {
    $message = $_.Exception.GetBaseException().Message -replace '[\r\n]+',' '
    if ($setup) {
        [Console]::Error.WriteLine($message)
        $message = $setup
    }
    [Console]::WriteLine("Error|$message")
    exit 1
} finally {
    if ($reader) { $reader.Dispose() }
    if ($voice) { $voice.Dispose() }
}
