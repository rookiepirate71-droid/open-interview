param(
    [Parameter(Mandatory)][string]$BinaryPath,
    [Parameter(Mandatory)][string]$OutDir,
    [Parameter(Mandatory)][ValidatePattern('^v?[0-9][0-9a-zA-Z.-]*$')][string]$Version,
    [ValidateSet("x64","arm64")][string]$Arch = "x64"
)
$ErrorActionPreference = "Stop"
$exe = (Resolve-Path -LiteralPath $BinaryPath).Path
$guide = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../../../WINDOWS.md")).Path
$artLicense = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../assets/MediaPipe-LICENSE.txt")).Path
$directory = New-Item -ItemType Directory -Force -Path $OutDir
$label = $Version.TrimStart('v')
if ($label -notlike '*-windows.*') { $label += '-windows' }
$name = "open-interview-rune-$label-$Arch.zip"
$zipPath = Join-Path $directory.FullName $name
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($zipPath, 'Create')
try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $exe, "open-interview-rune.exe") | Out-Null
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $guide, "WINDOWS.md") | Out-Null
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $artLicense, "MediaPipe-LICENSE.txt") | Out-Null
} finally {
    $zip.Dispose()
}
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
"$hash  $name" | Set-Content -Encoding Ascii (Join-Path $directory.FullName "SHA256SUMS")
Write-Output "Packaged $zipPath ($hash)"
