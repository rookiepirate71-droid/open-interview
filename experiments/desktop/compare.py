"""Compare two trusted Windows preview EXEs without a microphone or personal profile."""
import argparse
import ctypes as c
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import statistics
import struct
import subprocess as sp
import tempfile
import threading
import time

MODES = ("language", "social_skills", "study", "speech_practice", "free_conversation", "interview")
EVENTS = (
    "Speaking|Tell me about a problem you solved for a team.", "Listening|1", "Input|80",
    "Answer|I saved my team two hours every week.",
    "Speaking|You mentioned a number. How did you verify it?", "Listening|2",
    "Answer|I checked the numbers every day.", "Speaking|Review your answer.", "Complete|Done",
)


class Memory(c.Structure):
    _fields_ = [("cb", c.c_ulong), ("faults", c.c_ulong)] + [
        (key, c.c_size_t) for key in ("peak", "rss", "q1", "q2", "q3", "q4", "page", "peak_page")
    ]


def resources(process):
    # Query only the process we launched. Child processes and GPU memory are outside these counters.
    handle = c.c_void_p(int(process._handle))
    mem = Memory()
    mem.cb = c.sizeof(mem)
    times = [c.c_ulonglong() for _ in range(4)]
    if not c.windll.psapi.GetProcessMemoryInfo(handle, c.byref(mem), mem.cb):
        raise c.WinError()
    if not c.windll.kernel32.GetProcessTimes(handle, *map(c.byref, times)):
        raise c.WinError()
    return {"peak_kib": mem.peak // 1024, "rss_kib": mem.rss // 1024,
            "cpu_ms": (times[2].value + times[3].value) / 10_000}


def elapsed(start):
    return round((time.perf_counter_ns() - start) / 1e6, 4)


def sample(exe, rune, frames):
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, LOCALAPPDATA=tmp, APPDATA=tmp, TEMP=tmp, TMP=tmp, USERPROFILE=tmp)
        options = dict(cwd=tmp, env=env, creationflags=sp.CREATE_NO_WINDOW)
        t = time.perf_counter_ns()
        version = sp.check_output([exe, "--version"], timeout=15, **options)
        row = {"version_ms": elapsed(t)}
        assert version.startswith(b"open-interview-rune " if rune else b"open-interview-blood ")
        t = time.perf_counter_ns()
        with sp.Popen([exe, "--agent"], stdin=sp.PIPE, stdout=sp.PIPE, **options) as p:
            timer = threading.Timer(30, p.kill)
            timer.start()
            n = 0

            def step(op, **fields):
                nonlocal n
                n += 1
                p.stdin.write((json.dumps(dict(op=op, **fields)) + "\n").encode())
                p.stdin.flush()
                reply = json.loads(p.stdout.readline())
                assert reply["n"] == n and reply["ok"], reply
                return reply["state"]

            def click(key):
                return step("click", key=key)

            try:
                state = step("state")
                row["ready_ms"] = elapsed(t)
                if rune:
                    row["ram_mib"] = state["ramMiB"]
                    assert not state["fixtureRam"] and not state["scoring"]
                assert not state["active"] and state["answers"] == 0
                for mode in MODES:
                    assert click("mode-" + mode)["mode"] == mode
                if rune:
                    click("open-settings")
                for speed in (-2, 2, 0):
                    click(f"speed-{speed}")
                if rune:
                    click("nav-studio")
                t = time.perf_counter_ns()
                assert click("toggle-session")["active"]
                for i, event in enumerate(EVENTS):
                    state = step("speech", line=event)
                    if i == 0:
                        row["prompt_ms"] = elapsed(t)
                    if i == 3:
                        answer = time.perf_counter_ns()
                    if i == 4:
                        row["followup_ms"] = elapsed(answer)
                    expected = int(i >= 3) + int(i >= 6)
                    assert state["answers"] == expected and state["active"] == (i < len(EVENTS) - 1)
                row["replay_ms"] = elapsed(t)
                assert state["locked"] == (not rune)  # Blood requires clearing before the next mode.
                cleared = click("clear-transcript")
                assert cleared["answers"] == 0 and not cleared["locked"]
                assert click("toggle-session")["active"]
                t = time.perf_counter_ns()
                assert not click("toggle-session")["active"]
                row["stop_ms"] = elapsed(t)
                row.update(resources(p))
                t = time.perf_counter_ns()
                p.stdin.close()
                assert p.wait(timeout=5) == 0
                row["exit_ms"] = elapsed(t)
            finally:
                timer.cancel()
                if p.poll() is None:
                    p.kill()
        if frames:
            t = time.perf_counter_ns()
            if rune:
                data = b'{"op":"resize","width":2080,"height":1440}\n{"op":"snapshot"}\n'
                replies = sp.check_output([exe, "--agent"], input=data, timeout=45, **options)
                resize, shot = map(json.loads, replies.splitlines())
                assert resize["ok"] and shot["ok"]
                png = Path(tmp) / shot["png"]
            else:
                png = Path(tmp) / "frame.png"
                sp.run([exe, "--headless-render", png, "--frames", "2"], timeout=45, check=True, **options)
            row["png_ms"] = elapsed(t)
            with png.open("rb") as image:
                header = image.read(24)
            assert header[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", header[16:]) == (2080, 1440)
        return row

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("first", type=Path)
    parser.add_argument("second", type=Path)
    parser.add_argument("--rounds", type=int, default=20)
    parser.add_argument("--frames", type=int, default=0, help="Include 2080x1440 PNG exports in this many rounds")
    args = parser.parse_args()
    if not __debug__ or os.name != "nt" or args.rounds < 1 or not 0 <= args.frames <= args.rounds:
        parser.error("Use unoptimized Python on Windows and 0 <= frames <= rounds")
    paths = [p.resolve(strict=True) for p in (args.first, args.second)]
    runs = []
    for exe in paths:
        version = sp.check_output([exe, "--version"], timeout=15, creationflags=sp.CREATE_NO_WINDOW).decode().strip()
        runs.append(dict(version=version, bytes=exe.stat().st_size,
                         sha256=hashlib.sha256(exe.read_bytes()).hexdigest(), samples=[]))
    for i in range(-1, args.rounds):
        for index in ((0, 1) if i % 2 == 0 else (1, 0)):
            run = runs[index]
            row = sample(paths[index], run["version"].startswith("open-interview-rune "),
                         bool(args.frames) and i < args.frames)
            if i >= 0:
                run["samples"].append(row)
    for run in runs:
        run["summary"] = {}
        for metric in run["samples"][0]:
            values = sorted(r[metric] for r in run["samples"] if metric in r)
            run["summary"][metric] = {"n": len(values), "p50": round(statistics.median(values), 4),
                                      "p95": values[math.ceil(len(values) * .95) - 1]}
    print(json.dumps({"windows": platform.version(), "python": platform.python_version(), "runs": runs}))


if __name__ == "__main__":
    main()
