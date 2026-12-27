# Drive the Windows desktop without a window

Use `open-interview-rune.exe --agent` with redirected input and output in the Windows preview. This starts an isolated Rune runtime with the desktop's Studio, profiles, settings, session state and live interview engine. No microphone, speaker, account login, model server or cloud credentials are required.

From the extracted directory, check that the Studio is idle.

```powershell
'{"op":"expect","state":{"active":false,"answers":0}}' | .\open-interview-rune.exe --agent | Out-String
if ($LASTEXITCODE) { throw 'Desktop agent check failed' }
```

Use `--agent` as the first argument. A controller should start the executable directly with pipes. The GUI build does not open a console. All example requests below work through those pipes or the standalone `oi-agent.exe` console example.

## First run

From `rune-desktop` on Windows, use the desktop's Rust toolchain.

```powershell
cargo build --locked -p open-interview-rune --example oi-agent
$agent = (Resolve-Path .\target\debug\examples\oi-agent.exe).Path
@'
{"op":"click","key":"toggle-session"}
{"op":"expect","state":{"active":true,"locked":true,"scoring":false}}
{"op":"speech","line":"Listening|Answer one"}
{"op":"speech","line":"Input|85"}
{"op":"speech","line":"Answer|We reduced processing time."}
{"op":"speech","line":"Answer|I verified the daily totals."}
{"op":"speech","line":"Complete|Review both answers."}
{"op":"expect","state":{"active":false,"answers":2,"locked":false}}
{"op":"click","key":"clear-transcript"}
{"op":"expect","state":{"answers":0}}
'@ | & $agent
if ($LASTEXITCODE) { throw 'Headless check failed' }
```

A controller can also keep the process open. Write one UTF-8 JSON object and a newline to stdin, then read one line from stdout. Each response includes the 1-based request number `n`, `ok`, the current `state` and a list of outgoing speech `commands`. Diagnostics go to stderr. A failed request includes `error` and the next line can still run. Close stdin when done. A clean run exits 0, a failed check or request exits 1, and invalid launch options exit 2. Keep each input line within 16 KiB including its line ending.

## Find and operate controls

| Request | What to check |
| --- | --- |
| `{"op":"state"}` | Read the screen, mode, profile index, active and locked flags, speech status, meter level, turn, answer count, refusal count, notices and scoring guard. |
| `{"op":"tree"}` | Inspect keyed controls and displayed text in `tree`. Positions use x, y, width and height in points. `allowed` marks controls permitted by the driver. A disabled or clipped control may still appear. |
| `{"op":"click","key":"toggle-theme"}` | Rune finds a visible point and dispatches actual pointer input. Check the resulting state, since a disabled button can ignore a click. |
| `{"op":"type","key":"mode-filter","text":"study"}` | Click `search-modes` first. This inserts text into a visible field at the click position. Other supported fields are `live-brief`, `name` and `goal`. |
| `{"op":"resize","width":960,"height":620}` | Exercise the minimum desktop layout. The default is 1160 × 760. The largest test viewport is 3840 × 2160. |
| `{"op":"scroll","key":"page-Privacy","dy":-240}` | Send a wheel event at the named element. Open Settings and then `nav-privacy` first. |
| `{"op":"snapshot"}` | Render the current state offscreen. Read the relative `png` path under the new `oi-frames-<pid>` directory in the working directory. Only snapshots require a graphics adapter. |
| `{"op":"expect","state":{"mode":"interview","active":true}}` | Check exact values of one or more state fields. Unknown fields or empty expectations fail. |

## Interrupt and replay

Use the normal detected RAM by default. `--fixture-ram-mib 16384` simulates a machine eligible for live practice in this process only. The response reports `fixtureRam`. Test 12288 to confirm live practice stays unavailable at the boundary.

```powershell
@'
{"op":"click","key":"start-live"}
{"op":"speech","line":"Ready|"}
{"op":"speech","line":"Begin|1|0"}
{"op":"speech","line":"Partial|1|I chose migration."}
{"op":"speech","line":"Final|1|I chose migration."}
{"op":"speech","line":"Begin|2|1"}
{"op":"speech","line":"Final|1|This late answer must be ignored."}
{"op":"expect","state":{"answers":1,"live":true}}
{"op":"speech","line":"Final|2|We checked throughput."}
{"op":"expect","state":{"answers":2,"scoring":false}}
{"op":"click","key":"toggle-session"}
'@ | & $agent --fixture-ram-mib 16384
```

`Begin|epoch|1` means the speaker interrupted playback. `0` means a normal turn. Reuse that epoch for partial results and the final transcript. The outgoing commands show what the native engine would say or cancel. With no model service, the desktop uses its deterministic fallback probe. To test playback state, feed back `Speaking|text` or `Listening|text`. Both practice paths accept `Error|message` and meter events such as `Input|70` and `Output|40`.

## Boundaries and regression checks

Use synthetic data. Replies, screenshots and any captured stdout may contain the text you supply. The app uses a new temporary profile directory and removes it on normal exit. Screenshots are kept. The driver permits selected local actions and excludes provider keys, model operations, downloads, browser handoff and remote sync. Replaying recognizer output exercises the native event handlers. Test physical input, Windows Speech and actual playback separately with the Windows voice check.

Run the CLI integration checks with Node from `rune-desktop`. Set `OI_DESKTOP_EXE` to the full path of the packaged application to test `--agent`. Otherwise use `OI_AGENT_EXE` for the standalone example.

```powershell
$env:OI_AGENT_EXE = $agent
$env:OI_TEST_AGENT_PNG = '1'  # optional GPU check
node --test .\apps\desktop\scripts\test-agent.mjs
```
