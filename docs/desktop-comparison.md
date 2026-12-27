# Desktop comparison plan

Compare the Windows x64 Rune desktop with an experimental Blood desktop. The starting point is the [Rune client](../rune-desktop/WINDOWS.md) plus [Blood's offline caption experiment](../experiments/blood-accessibility/README.md). A transcript formatter alone cannot stand in for a voice interview. Keep both apps available until comparable measurements and use on real hardware support a change.

## Run the same job

Use a fresh, separate test profile per app. Start with Interview at normal speed. Use the two synthetic WAV answers from [the Windows voice check](../rune-desktop/apps/desktop/scripts/test-windows.ps1). The first mentions two hours, so the second question should ask how the result was verified. Require two recognized answers, spoken feedback, and a completed session. Look for missing words and incorrect follow-ups before interpreting timing. Test the remaining modes separately. Use the same speech pack, input files, display size and machine for both apps.

Never put a real interview, microphone recording, credential, profile or private path in a benchmark artifact. Keep fixtures offline. An automated replay cannot establish microphone quality, actual speaker latency or listening comfort.

## Work through the list in order

| Order | Measure | Evidence for a change |
| --- | --- | --- |
| 1. Voice and controls | Available modes, prompt, two answers, adaptive follow-up, feedback, stop, retry, clear, late events | Compare the actual event sequences. Count dropped or duplicate answers, stale output after stop and incorrect transitions. |
| 2. Captions | Breaks, word order, speaker, time estimates, review keys and boundary feedback | Compare full output at narrow and wide widths. Test empty, repeated-space, oversized and non-ASCII words. Time formatting apart from synthesis and input. |
| 3. Launch | Process start to ready, first usable screen, repeat launch, clean shutdown | Report median and p95 in ms. Identify what the timer actually stops on. Measure cold boot separately when available. |
| 4. Turn timing | Start to first prompt, end of answer to follow-up, time to completion and cancel | Use one clock per run. Split speech engine and UI costs where available. Report p50, p95 and failures. Do not infer audible latency from an event timestamp. |
| 5. Resources | CPU time, peak working set including the speech worker, idle wakeups, memory growth after repeated sessions and GPU use | Separate idle, active and headless runs. Track bytes or MiB and CPU ms. Compare the same process boundary on both sides. |
| 6. Interaction | Frame time, render stalls, keyboard focus, smaller windows, scaling, contrast, reduced motion and assistive announcements | Compare the same screen and transcript length. Capture frames and keyboard paths. Mark listening and physical-device checks separately. |
| 7. Distribution | Clean and incremental build time, EXE and ZIP bytes, native prerequisites, missing DLLs, install and rollback | Extract each archive to a fresh folder, verify checksums, invoke the packaged program and inspect the archive allowlist. |
| 8. Reliability and privacy | Failed launches, worker exit, repeated starts, offline behavior, permissions, clear on exit, opt-in network access | Count failures and timeouts over repeated runs. Check for leftover workers, unexpected files and network requests. Preserve the existing stable release. |

## Decide from evidence

Record OS, CPU, RAM, tool versions, source commits, fixture, build flags, run count and exclusions. Warm up once per implementation. Alternate the order and keep raw samples. Use nearest-rank p95. For small samples show the individual observations. Do not combine results from different machines or turn a missing measurement into zero.

Change one bottleneck at a time. Rerun the same checks against the original and the candidate. Keep a change only if it improves a measured cost without breaking the voice or privacy checks. A faster build does not establish a faster conversation. List unavailable features alongside the measurements and retain the baseline when the comparison is inconclusive.

Ship parallel previews with distinct filenames, a commit reference and SHA-256 checksums. Do not redirect the stable updater. The [source prereleases](../.github/workflows/integration-release.yml) remain independent of desktop downloads.
