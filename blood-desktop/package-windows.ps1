param([Parameter(Mandatory)][string]$BloodSource)
$ErrorActionPreference = 'Stop'
if ($env:PYTHONOPTIMIZE) { throw 'Unset PYTHONOPTIMIZE to enable agent assertions' }
& "$PSScriptRoot/build-windows.ps1" -BloodSource $BloodSource
python "$PSScriptRoot/package_windows.py"
if ($LASTEXITCODE) { throw 'Blood desktop packaging or smoke test failed' }
