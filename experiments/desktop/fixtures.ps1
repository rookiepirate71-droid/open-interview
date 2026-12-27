param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfLogicalProcessors
Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
Add-Type -AssemblyName System.Speech
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $voice.Voice.Name
    $turn = 0
    foreach ($answer in @('I saved my team two hours every week.', 'I checked the numbers every day.')) {
        $turn++
        $voice.SetOutputToWaveFile((Join-Path $Folder "answer-$turn.wav"))
        $voice.Speak($answer)
        $voice.SetOutputToNull()
    }
} finally { $voice.Dispose() }
