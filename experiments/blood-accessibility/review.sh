#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
text=$(./captions)
mapfile -t cues <<< "$text"
i=0
echo "Enter for next, p for previous, r to repeat, q to quit. Press Enter after each command."
while true; do
    printf 'Cue %d of %d. %s\n' "$((i+1))" "${#cues[@]}" "${cues[i]}"
    # Keep command echo out of the announcement. Only replay on request.
    while true; do
        IFS= read -rs key || exit 0
        key=${key%$'\r'} # Windows pipes send CRLF.
        case "$key" in
            '') if ((i+1 < ${#cues[@]})); then i=$((i+1)); break; fi
                echo "Last cue. Type p to go back, r to repeat or q to quit." ;;
            p) if ((i)); then i=$((i-1)); break; fi
               echo "First cue. Press Enter to advance or type r to repeat." ;;
            r) break ;;
            q) echo "Review ended."; exit 0 ;;
            *) echo "Unknown command. Press Enter for next, p for previous, r to repeat or q to quit." ;;
        esac
    done
done
