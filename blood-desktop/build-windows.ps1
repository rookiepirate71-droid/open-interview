# Run in a fresh Windows x64 build directory with the MSVC desktop tools and LLVM installed.
param([Parameter(Mandatory)][string]$BloodSource)
$ErrorActionPreference = 'Stop'
$version = '0.0.23'
$expected = '5db3eb5c56217271f373b0000e5e6f8943a2eb22bf043af9d9da8aa95a2869dc'
$base = Join-Path ([IO.Path]::GetTempPath()) ('oi-compiler-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $base | Out-Null
$zip = Join-Path $base 'blood.zip'
Invoke-WebRequest "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-windows-x86_64.zip" -OutFile $zip
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $expected) { throw 'Blood compiler checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath $base
$compiler = @(Get-ChildItem -LiteralPath $base -Recurse -File -Filter blood.exe)
if ($compiler.Count -ne 1) { throw 'Unexpected Blood archive layout' }
$bin = $compiler[0].Directory
$env:BLOOD_STD_STORE = Join-Path $bin.Parent.FullName 'share\blood\std-store'
if (!(Test-Path -LiteralPath "$env:BLOOD_STD_STORE\sysroot.k2")) { throw 'Missing standard library' }
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install the MSVC x64 desktop tools and Windows SDK' }
$env:BLOOD_CC = (Get-Command clang.exe -CommandType Application).Source
Import-Module "$vs\Common7\Tools\Microsoft.VisualStudio.DevShell.dll"
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64'
$env:PATH = "$($bin.FullName);$env:PATH"
python "$PSScriptRoot\build.py" --source $BloodSource
if ($LASTEXITCODE) { throw 'Blood desktop build failed' }
