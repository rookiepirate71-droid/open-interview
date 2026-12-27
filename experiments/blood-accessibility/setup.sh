#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $(uname -sm) == "Linux x86_64" ]] || { echo "See README for other platforms" >&2; exit 1; }
command -v clang >/dev/null || { echo "Put Clang 16+ on PATH" >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 https://github.com/anomalyco/blood/releases/download/v0.0.25/blood-0.0.25-linux-x86_64.tar.gz -o "$tmp/archive"
echo "0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84  $tmp/archive" | sha256sum -c -
mkdir -p .toolchain
tar xzf "$tmp/archive" -C .toolchain
.toolchain/blood --version
