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

## Independent inference gates

On an offline Windows x64 test account with English (US) recognition and a default
Windows voice, run from the repository root with Python 3.10+ and both extracted
binaries. Keep the test machine free of personal profiles and credentials. Record
the source revisions, machine, speech pack and build options alongside the JSONL.

```powershell
python scripts/desktop_inference.py --rune .\rune\voice2voice-rune.exe --blood .\blood\voice2voice-blood.exe --runs 5 > inference.jsonl
if ($LASTEXITCODE) { throw 'Inspect failed inference gates' }
```

* **replay** drives both packaged agents with injected speech. Require ordered
  replies, an inactive session after stop, rejection of a late answer, recovery
  from worker error, two answers, completion and clear. The deliberate rejection
  makes exit 1 mandatory. No speech engine or model runs here.
* **corrupt** supplies an invalid second WAV. Require one answer, an error,
  failure exit and no completion or feedback file. **voice** then starts fresh
  processes using identical synthesized answers. Require all words (allow 2/two,
  case and punctuation), the verification question, matching spoken and completed
  feedback events, and recognizable audio in all three output files. Recognition
  of output audio checks intelligibility only at the nonempty transcript level.
  These paths exercise Windows Speech and scripted branching. Neither runs an LLM.
* Require every row including warmup to pass. Keep failures visible. Per-case
  summaries exclude warmup and failed samples. Timings cover process creation
  through exit, excluding fixture generation and output re-recognition. Rune
  buffers speech events until worker exit. Do not use stdout arrival for turn
  latency. Compare only equivalent passing runs. No speed threshold is assumed.

The runner uses disposable directories and reports hashes, counts, timings and
failure codes. This does not prove absence of egress, retained OS state or orphan
workers. Verify those separately with OS tracing on the isolated machine.
Other modes, UI interaction, physical devices and stale events during a new
session remain separate gates. Run `python scripts/test_desktop_inference.py`
on any platform to test the validator against synthetic replies.

### Rune live selector

With a trusted, offline, already loaded Ollama model on loopback port 11434,
set `OI_QA_MODEL` to the installed tag. From `rune-desktop` run

```powershell
cargo test --locked -p voice2voice-rune --bin voice2voice-rune installed_model_selects_a_probe -- --ignored --nocapture
```

Require one executed test. Check the local server's loaded model and generation
activity independently. Record model digest and hardware. The test times metadata
and generation together, requires a valid label and one grounded follow-up, and
rejects reuse of the turn. It cannot authenticate a server or judge whether the
label was optimal. The ordinary selector test uses a mock HTTP listener. Blood
has no equivalent model selector in this revision.

### Reading speech failures

Keep the system default trial. Repeat with `--voice "Microsoft David Desktop"`
and `--voice "Microsoft Zira Desktop"` to identify voice-dependent errors.
The worker gives Windows the spoken question as context for the numeric
follow-up. It never supplies expected answers. The independent control uses
the same WAVs with plain en-US dictation for both turns. Compare
the fixture hashes and control results to the desktop rows. The control is
diagnostic and never changes the expected text or selects different audio.

Each voice row reports per-answer exact and semantic flags, event routing and
output audio separately when available. The semantic diagnostic accepts only
the observed present-tense variants of “saved” and “checked” in these otherwise
identical answers. It cannot establish equivalent meaning for arbitrary speech.
A changed tense still fails strict recognition and returns a nonzero exit.
The suffix in recognition_2 or recognition_5 is the zero-based event index.
Summary passes count measured sessions satisfying each check. Missing evidence
contributes no passes. Only strict successes enter latency percentiles.

### First-turn diagnostic without desktop launches

On the offline Windows test account, run `python scripts/first_turn_diagnostic.py`.
Compare its WAV digest to `fixture_sha256["answer-1.wav"]` in the paired evidence.
Use only matching inputs for direct comparison. This generates the original
fixture and decodes it twice with separate en-US dictation engines. The first
uses default settings. The second requests up to ten alternatives. Neither
reader receives a prompt, answer list or transcript. Python compares the
returned text after both readers finish and emits no transcript.

Exit 1 means the baseline missed the exact sentence even if an alternative
matched. Exit 2 means the diagnostic failed. Check `top_changed` before
interpreting `exact_position` (one-based, selected result first, repeated
normalized phrases counted once). A null position means the reference was
absent from the returned list. This cannot distinguish acoustic from language
model errors. Never substitute an alternative into an interview or count it
toward the strict gate.

Use `--matrix` for the standalone Windows diagnostic job. This mode logs only
generated synthetic speech hypotheses, normalized for comparison, for David
and Zira at rates 0, −1, +1, −2 and +2. The one-based `verb_positions` list
identifies “saved” anywhere in a candidate. `stem_positions` tracks “save”.
Neither proves a complete match. The job checks that all trials ran and warns
on baseline misses. It never runs a desktop or changes paired test results.

An independent reader also requests the highest [SAPI CPU budget](https://learn.microsoft.com/en-us/previous-versions/windows/desktop/ms717035%28v%3Dvs.85%29).
`high_effort_exact` is null when the installed recognizer cannot honor that setting.
This probe changes no shared settings and cannot promote a failed baseline.

## Windows preview acceptance

The [paired build](../.github/workflows/windows-preview.yml) packages both
clients from one checkout and checks the extracted binaries against the builds.
PR jobs verify the ZIPs on the build runner and discard the staged files.
Non-PR reusable calls retain the ZIPs, checksums and `measurements.json`
in a GitHub artifact. The measurements file contains 20 alternating agent
runs per app and separate speech trials
with the system default, David and Zira. The default can duplicate a named voice.
Each trial has one warmup and five measured runs per app and case.

The strict speech verdict requires every trial to pass. For an **unsigned
experimental preview** only, a tense substitution may remain if plain Windows
dictation also missed that turn. The JSON keeps the failure and excludes it
from timing summaries. At least one named voice must pass every step on both
desktops. Missing output, broken routing, changed quantities and replay or
recovery failures always block packaging. No result changes the stable updater.
