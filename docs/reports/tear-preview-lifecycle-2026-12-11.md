# Tear preview lifecycle pass

Target: `qualia/duplex-live-integration-20261202`, starting revision
`fe4a550b1242e6468140daa2de7a8970b3cc953c`.

Tear is a deterministic test toolkit. It does not run LLM agents or need API
credentials. No live model requests were made, and the external credential file
was not copied into this repository. The renderer controller is the real app code;
the desktop IPC backend and microphone/playback device are test boundaries.

## Installed tools and reproduction

`@anomaly/tear` is pinned to the published `0.3.0` in the pnpm lockfile. The source
checkout inspected at `ab8703c1ab15d3626a98dd42e90226ad270f20b1` advertises `0.3.1`,
which was not published when this pass ran. Bun `1.4.5` ran the TypeScript host.
Install Bun on PATH, then:

```sh
pnpm install --frozen-lockfile
pnpm exec tear doctor
pnpm test:tear
node --experimental-transform-types --test apps/desktop/renderer/duplexPreview.test.mjs
pnpm typecheck
```

On this Windows workspace Bun was installed separately in
`../tear-runtime/node_modules/bun/bin`, rather than changing the project's package
manager. For this local installation, first run in PowerShell:

```powershell
$env:PATH = (Resolve-Path '../tear-runtime/node_modules/bun/bin').Path + ';' + $env:PATH
```

## Coverage and observed results

`apps/desktop/renderer/duplexPreview.tear.ts` imports `createDuplexPreview` and
generates concurrent pairs of fresh, expired, stale-version and foreign-session
audio events, interruption, and repeated shutdown. It checks these named invariants:

- `fresh-audio-plays`: a valid initial chunk reaches the audio device.
- `only-current-live-audio`: invalid or stopped chunks never reach playback.
- `device-stops-once`: repeated shutdown releases the device once.
- `normal-actions-do-not-fail`: normal transitions report no failure.
- `stop-releases-audio`: shutdown removes subscriptions, aborts capture and closes
  the device.

The clock is fixed during each host lifetime. Seed `11`, 200 trials, and 12 steps
per trial passed: 2,400 generated rounds, with concurrency 2. The existing four
preview Node tests and the repository TypeScript check also passed.

## Detection proof

The source expiry guard `output.expiresAtMs <= Date.now()` was temporarily replaced
with `false`, then restored byte-for-byte in a `finally` block. The model caught
`only-current-live-audio` and shrank its 12-step trace to one concurrent round:
`fresh | expired`. Replaying twice reported `identical: true` and
`reproducedFailure: true`.

```sh
pnpm exec tear test apps/desktop/renderer/duplexPreview.tear.ts --replay tpbt1_VFBCVAEBLIIycXmBvhwBAAAGAAAAAgECAAIGALgi0yc --twice
```

This token demonstrates failure only while the planted expiry defect is present.
With the original production guard restored, another 200 trials passed. Raw local
reports are in the ignored `.tear-results/` directory. No planted defect remains
and no production controller changes were needed.

## Limits

This is a bounded renderer lifecycle pass. It does not validate real microphones,
speakers, model inference, heard speech, the backend transport, full context
injection, or packaged applications. There is no scheduler inside the IPC stand-in;
the concurrent rounds exercise the renderer's actual awaits with immediately
settling IPC responses. Delayed-response schedules, startup races and resume
sequences remain separate targets. Passing this pass does not establish that the
complete voice product is correct.
