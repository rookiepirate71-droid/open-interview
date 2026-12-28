# Rune live-engine performance metrics

This report separates measurements that the current Rust live policy can provide from voice-path measurements that require a real Windows audio device. The benchmark and report add local diagnostics only. They do not record transcripts, audio, or send telemetry.

## Percentiles

For each latency distribution, report p50, p80, p90, p95, p99, maximum, and sample count. The benchmark uses nearest rank, with rank equal to the ceiling of percentile times sample count.

| Percentile | Interpretation |
| --- | --- |
| p50 | Median. Half the observations are at or below this value. |
| p80 | Four out of five observations are at or below this value. Useful for the common-to-tail transition. |
| p90 | Nine out of ten observations are at or below this value. |
| p95 | Tail-latency checkpoint. |
| p99 | Severe-tail checkpoint. Collect enough samples before using it as an acceptance gate. |

p80 is included for product trend analysis. p95 and p99 make stalls visible. Keep cold-start and warm-session samples separate, and never combine measurements from different devices, models, audio routes, or operating systems.

## Rust live-policy baseline

Run the optimized, deterministic local policy benchmark from rune-desktop.

~~~bash
cargo bench --locked -p oi-voice-core --bench live_policy
~~~

Each scenario warms up for 2,000 iterations and measures 20,000 complete in-memory operations. The table reports the median of the pXX values across three consecutive runs on this Linux VM.

| Scenario | p50 | p80 | p90 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Normal finalized answer and follow-up | 583 ns | 596 ns | 607 ns | 619 ns | 679 ns |
| Spoken correction during capture | 771 ns | 792 ns | 806 ns | 821 ns | 1,019 ns |
| Withdrawn choice and clarification | 708 ns | 728 ns | 737 ns | 745 ns | 791 ns |

These measurements include LiveInterview setup, short string allocation, state transitions, and deterministic question generation. They exclude Windows speech recognition, the audio device, Ollama inference, UI scheduling, TTS, and playback. They establish that pure policy work is currently microsecond-scale on this host. The next voice-latency work should measure the recognizer, selector, TTS, and audio buffers separately.

Per-run maximums ranged from about 20 microseconds to 2.6 milliseconds. Those outliers are consistent with host scheduling noise, but this benchmark does not diagnose their cause. Treat the maximum as an outlier diagnostic. It is not a substitute for microphone-to-speaker latency.

## Voice-path metrics

Capture timestamps from one monotonic clock wherever possible. Measure separate milestones instead of reporting one combined number.

| Priority | Metric | Start and end | Target or gate |
| --- | --- | --- | --- |
| P0 | Barge-in to playback stop | Speech onset event to the last sample from the interrupted prompt on loopback audio | Provisional first-study goal of p95 at or below 100 ms for a warm local session. This is a target to validate, not a measured result. Report p50 through p99 and maximum. |
| P0 | Stale audio after cancellation | Samples from an invalidated prompt heard after interruption, brief revision, or Stop | Zero samples after the cancellation boundary. |
| P0 | End of human speech to first response audio | Last input speech sample to first output sample of the next response | Record warm and cold distributions first. Set a device-backed p95 goal after measuring Windows Speech and TTS. |
| P1 | Speech onset to first partial | First input speech sample to the first recognition hypothesis | Report p50, p80, p90, p95, p99, and partial-update intervals. |
| P1 | Speech endpoint to final transcript | Last input speech sample to the final recognition event | Keep endpointing delay separate from transcription time. |
| P1 | Final transcript to follow-up selection | Final recognition event to an approved probe label or local fallback | The current selector has an 800 ms deadline. Report cold Ollama, warm Ollama, timeout, and fallback separately. |
| P1 | Follow-up selection to first output sample | Probe selection or fallback to the first audible synthesized sample | This isolates speech synthesis and playback startup from model selection. |
| P1 | Capture and playback buffering | Queue age in milliseconds, queue high-water mark, dropped frames, underruns, and overruns | Report counts and queue time. A frame count alone hides the effect of different frame durations. |
| P2 | Live event processing | Event receive time to completed LiveInterview policy operation | The benchmark above supplies the isolated CPU baseline. |
| P2 | Frame deadline misses | Processing time per scheduled audio frame and number of frames exceeding their deadline | An 80 ms frame budget applies only to an implementation that actually processes 80 ms streaming frames. It is not a Windows Speech result. |

For an end-to-end interruption test, capture microphone input and system loopback on separate synchronized tracks. Exercise headset and speaker routes separately. Include a human overlap, a short acknowledgment, an echo-only prompt, a goal edit, and Stop. Use synthetic speech or consented fixtures. Do not write transcript text into the metrics file.

## Memory, CPU, and device metrics

| Resource | Capture | Conditions |
| --- | --- | --- |
| Rune process memory | Private bytes, working set, peak working set, thread count | Startup, Studio idle, active listening, active playback, Stop, then a 30-minute soak |
| Speech worker memory | Separate process private bytes and working set | Worker start, steady capture, playback, cancellation, and worker exit |
| Local model memory | Ollama process RSS or working set, model load duration, and model residency | Cold load, warm turns, idle retention, and model switch |
| System memory headroom | Total and available system RAM at each run boundary | Record the hardware tier. Machines at or below 12 GiB remain turn-based under the existing admission gate. |
| GPU memory and utilization | Dedicated/shared GPU memory, utilization, and model allocation | Record GPU, driver, model, quantization, and batch size. VRAM capacity alone does not qualify duplex support. |
| CPU load | Process CPU time, host utilization, thread count, and context switches | Separate idle, recognition, selector, synthesis, and concurrent desktop load |
| Startup and shutdown | Process launch to UI ready, worker ready, first audio, and microphone release after Stop | Record fresh launch and subsequent sessions separately |

The app, PowerShell speech worker, and Ollama process must remain separate in memory reports. A process working set is not the model's total system footprint, and a model's memory must not be attributed to Rune.

## Correctness and reliability metrics

- Stale selection accepted after an epoch or brief revision change. Target zero.
- Old audio samples emitted after cancellation. Target zero.
- Missed human interruptions and false interruptions caused by speaker echo. Report counts over labeled cases, split by headset and speakers.
- Recognition word error rate on a fixed synthetic corpus. Keep accuracy results separate from latency.
- Audio queue drops, underruns, worker restarts, speech-device errors, and Stop-to-microphone-release time.
- Selector deadline misses, local-model denials, built-in fallback frequency, and canceled-result completions.
- Correction accuracy for paired-choice utterances such as “migration, not rollback,” plus clarification rate when the speaker withdraws a choice without naming a replacement.

Use synthetic fixtures for repeatable performance runs. Normal practice should keep metrics local and avoid collecting raw voice or transcript content.

## Developer-environment metrics

| Metric | How to measure | Why it matters |
| --- | --- | --- |
| First workspace build wall time | Timed cargo test with a fresh target directory | Shows the cost of a clean setup on a specific machine |
| Warm test wall time | Timed workspace test run with the same target cache | Shows the normal edit-test loop |
| Incremental check time | Change one Rust source file and time cargo check --workspace | Shows the feedback loop for routine edits |
| Clippy wall time and warnings | Timed cargo clippy --locked --workspace --all-targets | Separates linter cost from test cost and tracks baseline warnings |
| Build process-tree peak memory | Cgroup/job peak or a sampler that includes Cargo, rustc, and linker children | A time -v cargo maximum RSS alone excludes child processes |
| Target-cache disk use | du -sh rune-desktop/target | Tracks disk cost of debug and release artifacts |
| Toolchain and parallelism | Rust/Cargo versions, CPU count, RAM, CARGO_BUILD_JOBS, and RUSTC_WRAPPER | Makes build comparisons reproducible |
| Dependency fetch and link time | Cargo build timing report and network/cache state | Identifies whether clean builds spend time downloading, compiling, or linking |

### Current development-host reference

These numbers describe this session's 2-vCPU Linux VM with 7.7 GiB RAM and Rust/Cargo 1.100.0. They are host observations, not project-wide guarantees.

- The first full workspace test build took 14 minutes 39 seconds while compiling the pinned Rune dependency graph.
- A warm cargo test --locked --workspace run took 1.64 seconds and passed 52 tests.
- A warm cargo clippy --locked --workspace --all-targets run took 2.05 seconds. Existing warnings remain in the Rune UI and voice core.
- The Cargo target directory used 5.8 GiB after the optimized benchmark build.
- CARGO_BUILD_JOBS and RUSTC_WRAPPER were unset. Cargo used the VM's two available CPUs.

The warm edit-test loop is already short on this host. Keep the target cache between sessions. Measure clean build memory across the entire process tree before changing job limits or installing a compilation cache. No environment tool or runtime dependency was added for this report.

## Initial optimization gates

- Preserve turn-based recommendation on machines with 12 GiB of system RAM or less.
- Keep the current 800 ms local-selector deadline and verify the built-in fallback is delivered only for the current session revision.
- Keep stale follow-ups and post-cancel audio at zero.
- Use p50, p80, p90, p95, and p99 distributions for microphone-to-speaker stages. Set final Windows latency thresholds after device measurements.
- Treat p95 below 80 ms as a frame-processing target only for an actual 80 ms streaming model. Do not use the existing L4 model benchmark as evidence for Windows Speech or a 12 GiB laptop.
- Set per-process memory budgets after recording cold and warm Windows baselines for Rune, its speech worker, and Ollama.

The next high-value measurement is Windows interruption-to-last-audible-sample on synchronized microphone and loopback tracks. Pure policy time is already far below the speech and audio stages that this measurement needs to isolate.
