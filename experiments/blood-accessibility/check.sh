#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$PWD/.toolchain:$PATH"
blood --version | grep -F 'blood 0.0.25 '
blood check
BLOOD_NO_VERDICT_CACHE=1 blood test --engine native
blood build --release
./captions | diff -u expected.txt -
printf 'p\n\nr\np\n\n\n\n\nq\n' | ./review.sh | awk '/^Cue / {print $2}' |
    diff -u <(printf '%s\n' 1 1 2 2 1 2 3 4 4) -
