#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$PWD/.toolchain:$PATH"
blood --version | grep -F 'blood 0.0.25 '
blood check
BLOOD_NO_VERDICT_CACHE=1 blood test --engine native
blood build --release
./captions | diff -u expected.txt -
# Check feedback and cue order, including no unsolicited replay on errors.
printf 'p\nx\n\nr\np\n\n\n\n\nq\n' | ./review.sh | awk 'NR>1 {print $1, $2}' |
    diff -u <(cat <<'EXPECTED'
Cue 1
First cue.
Unknown command.
Cue 2
Cue 2
Cue 1
Cue 2
Cue 3
Cue 4
Last cue.
Review ended.
EXPECTED
    ) -
./review.sh </dev/null | grep -F 'Cue 1 of 4.'
printf '\r\np\r\nq\r\n' | ./review.sh | awk 'NR>1 {print $1, $2}' |
    diff -u <(printf 'Cue 1\nCue 2\nCue 1\nReview ended.\n') -
