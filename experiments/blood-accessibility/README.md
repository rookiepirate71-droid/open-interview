# Self-paced interview captions

Review a fictional question and answer without playing sound or racing a timer.
The Blood executable prints a stable transcript. An optional Bash reader presents
one cue at a time, with its position, speaker and estimated time in milliseconds.
It never clears the terminal, changes focus or requires a mouse.

## Run on Linux x86-64

Use glibc 2.27+, a Haswell/Zen or newer CPU, Bash 4+, curl, tar, sha256sum,
awk, diff and Clang 16+ on PATH. On Ubuntu 24.04 install `clang` with apt.
From the repository root:

```sh
cd experiments/blood-accessibility
./setup.sh
./check.sh
./captions
./review.sh
```

Setup downloads the [official v0.0.25 archive](https://github.com/anomalyco/blood/releases/tag/v0.0.25)
once and verifies its pinned SHA-256 before extracting into ignored
`.toolchain/`. Checks and playback can then run offline. No dependencies
on the site, Rust, audio devices, user files or services. The reader accepts
navigation commands only. No transcript input or storage.

Press Enter to advance. Type **p** to go back, **r** to hear or read the
current cue again, or **q** to exit, then press Enter. At either boundary
the reader identifies the boundary and repeats the cue. EOF also exits.
For quieter terminal review, use the complete output from `./captions`
with your usual screen reader's review commands.

## How to change it

Edit only synthetic turns in `interview()`. The pure Blood function `render`
splits on spaces, skips empty fields and greedily packs whole words into
18 ASCII bytes excluding the label. An oversized word stays intact. Each word
adds 400 ms (150 words/minute). The second turn starts at 3000 ms, leaving
600 ms after the question. Check for overlap when editing start times.
These are illustrative estimates. Audio alignment, Unicode display width,
sentence-aware breaks and long streaming inputs are outside this experiment.
Repeated string concatenation can be expensive for longer turns.

Run `./check.sh` after edits. It forces native tests, builds a release
executable, compares the full transcript with [expected.txt](expected.txt)
and replays keyboard commands including both boundaries. Review any fixture
changes manually. The path-filtered GitHub workflow runs the same scripts.

Run `.toolchain/blood bench --samples 15` to measure both turns together.
On a Linux x86-64 workspace with Intel Xeon 6975P-C and Clang 19, Blood
0.0.25 (-O3) reported **525.8 ns median, 529.2 ns p95, 2.0 MiB peak RSS**.
Each iteration consumes the formatted byte count for 11 words in four cues.
This measures local formatting, excluding startup, printing and assistive
technology. Repeat on your CPU before drawing performance conclusions.

## Platform and accessibility evidence

[Upstream at v0.0.25](https://github.com/anomalyco/blood/tree/v0.0.25#get-started)
ships Linux x86-64 and arm64, Apple Silicon macOS 15+ and experimental
Windows 10/11 x86-64 binaries. Blood is pre-alpha. Only Linux x86-64 was
run here. Elsewhere install the matching release and try `blood test` and
`blood run` from this directory. The Bash scripts target Linux.

Blood's optional [UI package](https://github.com/anomalyco/blood/blob/v0.0.25/pkg/ui/a11y.blood)
derives a semantic tree with roles, labels, values and focus. It includes
[macOS NSAccessibility](https://github.com/anomalyco/blood/blob/v0.0.25/pkg/ui/mac/a11y_mac.m)
and [Windows UI Automation](https://github.com/anomalyco/blood/blob/v0.0.25/pkg/ui/win/uia_win.c)
code. The [Linux shell](https://github.com/anomalyco/blood/blob/v0.0.25/pkg/ui/linux/shell_linux.h)
disables AT-SPI by default. This CLI relies on the terminal's accessibility
support. The site's [Bloodshot animation](../../site/scripts/signal.blood)
draws panels and provides no caption or assistive technology integration.

Before considering integration, test with Orca, VoiceOver and NVDA in their
respective terminals. Verify that each step announces one complete cue,
repeat works without changing position, and quit returns to the shell.
Record terminal and reader versions and any missed or duplicate speech.
No screen reader, Windows speech or device checks have been performed.
