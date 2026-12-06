param(
    [Parameter(Mandatory = $true)][string]$BinaryPath,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$Version = "0.1.0",
    [string]$Arch = "x64"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BinaryPath)) {
    throw "Binary not found: $BinaryPath"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$CleanVersion = $Version.TrimStart("v")
$Stem = "open-interview-rune-$CleanVersion-windows-$Arch"
$Stage = Join-Path ([System.IO.Path]::GetTempPath()) ("oi-rune-stage-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $Stage | Out-Null

try {
    Copy-Item $BinaryPath (Join-Path $Stage "open-interview-rune.exe")
    $ZipPath = Join-Path $OutDir "$Stem.zip"
    if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
    Compress-Archive -Path (Join-Path $Stage "*") -DestinationPath $ZipPath -CompressionLevel Optimal

    $Hash = (Get-FileHash -Algorithm SHA256 -Path $ZipPath).Hash.ToLowerInvariant()
    "$Hash  $Stem.zip" | Set-Content -Encoding Ascii (Join-Path $OutDir "SHA256SUMS")
    Write-Host "Packaged Windows artifact: $ZipPath ($Hash)"
}
finally {
    if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
}
