---
qualia: writeup
---

# Bounded audio frame pipelining on a local duplex WebSocket

## Abstract

We tested whether a client that sends up to two ordered audio frames before receiving a response can finish a fixed local transport workload faster than an otherwise identical client that sends one frame at a time. The experiment used the interview server's real WebSocket protocol, a prerecorded waveform, and a fake engine that copies each input frame to its output. In the unpaced 164-frame comparison, median warm wall time was 29.75 ms at depth two and 32.37 ms across the depth-one controls, an 8.1% reduction; the median of per-run 95th-percentile frame latency rose from 0.197–0.203 ms across the two control blocks to 0.381 ms at depth two. All exercised correctness checks passed. The short paced probe processed each frame before the next submission and therefore did not test two overlapping frames under live capture. The result supports an unpaced throughput gain on this fixture and does not justify changing the live preview. [[claim:C-7d018cfef77f]] [[claim:C-2441fabbce05]]

## Question and comparison

An in-flight frame is an input sent on the socket for which the client has not yet consumed the corresponding audio response. At depth one, the client must consume the previous frame response before submitting the next input. At depth two, it can send one more input before waiting, but still matches responses in submission order. The hypothesis was that overlap reduces wait overhead in a stream with ready-to-send data. The application decision depends on a separate question: whether the change can reduce the time from capture to usable audio without relaxing state, expiry or interruption guarantees.

The comparison changes only the allowed in-flight depth within the benchmark client. It leaves the interview server and wire format alone. The historical CPU streaming profile used the same 164-frame fixture and a separate client implementation with stage instrumentation. Its warm end-to-end median was 48.28 ms; that value contextualizes the earlier profiling and is not the causal comparator for depth two. The comparator is the contemporaneous depth-one configuration of the same test client. [[claim:C-7d018cfef77f]]

## Methods

### Fixture, engine and timing

The benchmark reuses the 24 kHz mono 16-bit WAV and its decoder from the earlier CPU profile. Each frame holds 1,920 float32 samples after decoding, equal to 80 ms of source audio. The client sends little-endian float32 bytes. The server runs on localhost in the same process as the client and permits one connection at a time for this test. The fake engine echoes its input, emits no model text and does not perform inference. No microphone, playback device, candidate transcript, speech recognition or remote service is involved. See the [[file:runs/cpu_stream_profile/profile_stream.py:baseline fixture and fake engine]], [[file:runs/cpu_stream_pipeline/pipeline_client.py:bounded test client]] and [[file:runs/cpu_stream_pipeline/evaluate_pipeline.py:benchmark driver]].

The harness warms both depths with a short exchange, then measures six depth-one connections, six depth-two connections, and six more depth-one connections. Every run opens a fresh connection. A monotonic clock measures end-to-end time from just before client creation to after connection teardown, including handshake, context exchange, frame transmission and verification. It excludes server startup, fixture decoding, and table publication. Per-frame time begins just before the send and ends when the client verifies or suppresses the matching response; it includes any time waiting in the client receive queue, so it is a client delivery measurement rather than a server computation metric. Groups are summarized by medians and observed ranges. Runs were not randomized and no statistical confidence interval is inferred from them. [[claim:C-7d018cfef77f]]

In the paced probe the harness sends one frame at each nominal 80 ms interval and drains pending responses each time. The single 12-frame trial per depth is a cadence check under an idle fake engine. It is not a test of what happens if a slow server takes longer than one capture interval or if capture and receive advance independently. [[claim:C-7d018cfef77f]]

### Correctness gate

In the localhost runs the client verifies session, turn and version for each received audio response, checks context injection acknowledgements, compares accepted audio bytes with the input in order, and checks that an expired final context results in no audio. The fake engine also records how many frame steps and injections occurred. Before advancing state the client drains pending frame responses; in its interrupt path it drains without delivering old audio. An unexpected response closes the client to further use. The exchange uses ordered matching because the wire format does not carry a per-frame response identifier; it assumes exactly one corresponding audio response per accepted frame. This is a test-only implementation, not a change to the desktop client. [[file:runs/cpu_stream_pipeline/pipeline_client.py:client implementation]]

Separate socket-double checks fill the two-frame queue and verify that the third submission is rejected before sending. They also verify that an interrupt discards both old responses before advancing state, that locally expired audio is not delivered even when the response says output is allowed, and that stale-version, cancelled-receive and disconnected cases fail closed. These cases verify the test client under explicit stimulus; the mock interrupt and disconnect cases do not establish real-device or actual network-failure behavior. [[file:runs/cpu_stream_pipeline/evaluate_pipeline.py:correctness checks]]

## Results

| Arm | Warm connections | Median wall time (ms) | Observed range (ms) | Median of within-run frame p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Depth one, before | 6 | 32.614 | 32.189–35.256 | 0.203 |
| Depth two | 6 | 29.746 | 28.675–30.043 | 0.381 |
| Depth one, after | 6 | 32.139 | 31.791–33.083 | 0.197 |

Table: Unpaced comparison on 164 frames per fresh localhost connection. All observations passed the benchmark protocol checks. [[claim:C-7d018cfef77f]]

The pooled depth-one wall median was 32.369 ms; depth two saved approximately 2.62 ms per 164-frame unpaced connection. All six depth-two wall times were below the observed ranges of both control blocks, although both blocks shared the same host and fixture. The rise in frame p95 shows why elapsed time for an unpaced batch and time to consume a single response should be judged separately. [[claim:C-7d018cfef77f]] [[claim:C-2441fabbce05]]

| Pace | Frame count | Depth | Frame p95 (ms) |
| --- | ---: | ---: | ---: |
| 80 ms per frame | 12 | 1 | 0.758 |
| 80 ms per frame | 12 | 2 | 1.077 |

Table: Single paced probe at each depth. Both passed the wire and audio checks. The observations cannot establish a repeatable latency difference. [[claim:C-7d018cfef77f]]

The complete [[file:runs/cpu_stream_pipeline/results.json:run record]] preserves the individual wall times, frame p50 and p95, maximum observed pending frames, reported operating-system load at each run boundary, correctness and block labels. It also keeps the paced probe separate from the unpaced data. The candidate reached two pending frames in the unpaced runs; each paced case reached only one. The operating system reported a one-minute load of 0.0 at the recorded endpoints, which is not proof that transient contention was absent. The [[file:runs/cpu_stream_pipeline/verify_pipeline.py:verification script]] recomputes summaries from the canonical rows and checks the candidate aggregate against the local artifact. [[claim:C-7d018cfef77f]]

## Failures, mistakes and corrections

1. **Paced design did not exercise the second slot.** The harness explicitly drains after each paced submission. That avoids an artificial policy of holding a ready response until the next capture, but also prevents the workload from accumulating two outstanding frames. Calling this a test of live two-frame overlap would be incorrect. A subsequent test would need independently scheduled capture and receive, runs with controlled delays or real inference, and checks of frame age, overflow and interruption while two frames are outstanding. [[file:runs/cpu_stream_pipeline/evaluate_pipeline.py:paced scheduling code]]
2. **Historical profiling was not a matched control.** The original stage profiler used different client instrumentation, and the comparison documents no isolated estimate of what caused the historical-to-current depth-one difference. Reusing 48.28 ms as the control would mix configuration and measurement changes. The 8.1% result uses only the bracketed depth-one controls. [[claim:C-7d018cfef77f]]
3. **An attempted full run stopped before measurement.** The Python environment for that invocation could not import `aiohttp`, despite an earlier smoke run having succeeded. The error arose during import, so no repetition from the failed invocation belongs in the timing data. Installing the version allowed by the project requirements restored the dependency, and the repeated full invocation completed. [[claim:C-223f79783286]]
4. **A fake-engine pass does not validate conversational timing.** Wakeups and verification are included in frame latency, but model scheduling, network jitter, remote buffering, device callback delays, playback and real barge-in behavior are not. The results also do not cover multiple clients or unsolicited text events. These gaps preclude selecting depth two for the live preview from this experiment alone. [[claim:C-2441fabbce05]]

## Log and artifact appendix

The [[file:research/open-interview-knowledge.json:research journal]] records experiment start, guard checks, smoke blocks, dependency recovery, full blocks, paced trial, publication and verification. The [[file:runs/cpu_stream_pipeline/smoke.json:smoke results]] retains the measurements from the short four-frame pass, including its separate paced checks; smoke measurements were excluded from the headline comparison. The [[file:runs/cpu_stream_pipeline/pipeline-benchmark-run-log.txt:experiment console log]] retains the scientific console lines and the startup error. The original JSON artifacts preserve full numerical precision and the canonical comparison table contains the full-run wall and p95 observations. [[claim:C-7d018cfef77f]]

### Reproduce locally

Run these commands from the workspace root, using fresh output filenames. The first installs the project dependencies and the benchmark's progress-bar package. The next two run without writing comparison rows. Inspect the JSON results alongside the console output. The published run used Python 3.12 with aiohttp 3.14.5; using another allowed version is a reproduction on a different software environment.

```sh
python -m pip install -r requirements.txt tqdm
python runs/cpu_stream_pipeline/evaluate_pipeline.py --smoke --output runs/cpu_stream_pipeline/reproduced-smoke.json
python runs/cpu_stream_pipeline/evaluate_pipeline.py --no-publish --output runs/cpu_stream_pipeline/reproduced-full.json
```

## Conclusion

Two outstanding frames reduced unpaced completion time under a local fake echo, at the cost of a higher measured frame-latency tail. The paced probe does not establish any benefit under overlapping live traffic. Retain one outstanding frame for the live preview unless a representative paced test shows an improvement while preserving frame-age, correctness and interruption guarantees. [[claim:C-2441fabbce05]]
