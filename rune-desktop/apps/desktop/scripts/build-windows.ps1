# Run with Rust 1.100.0 GNU x64 and MSYS2 UCRT64 on PATH.
$ErrorActionPreference = 'Stop'
$env:RUSTUP_TOOLCHAIN = '1.100.0-x86_64-pc-windows-gnu'
$env:CARGO_PROFILE_RELEASE_QUICK_OPT_LEVEL = '2'
Push-Location (Join-Path $PSScriptRoot '../../..')
try {
    cargo build --profile release-quick --locked
    if ($LASTEXITCODE) { throw 'Build failed' }
    cargo test --workspace --profile release-quick --locked
    if ($LASTEXITCODE) { throw 'Tests failed' }
} finally {
    Pop-Location
}
