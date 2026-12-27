#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
text=$(./captions)
mapfile -t cues <<< "$text"
i=0
echo "Enter for next, p for previous, r to repeat, q to quit. Press Enter after each command."
while true; do
    printf 'Cue %d of %d. %s\n' "$((i+1))" "${#cues[@]}" "${cues[i]}"
    IFS= read -r key || exit 0
    case "$key" in
        '') if ((i+1 < ${#cues[@]})); then i=$((i+1)); else echo "Last cue."; fi ;;
        p) if ((i)); then i=$((i-1)); else echo "First cue."; fi ;;
        r) ;;
        q) exit 0 ;;
        *) echo "Use Enter, p, r or q." ;;
    esac
done
