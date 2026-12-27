"""Run from the paired preview workflow root, with trusted pinned inputs only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile
import time
import zipfile

STAGE = Path("stage")
APPS = ("rune", "blood")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def unpack(app, folder):
    archive, = (STAGE / app).glob("*.zip")
    checksum, = (STAGE / app).glob("SHA256SUMS" if app == "rune" else "*.sha256")
    if checksum.read_text().split() != [digest(archive), archive.name]:
        raise ValueError("Archive digest mismatch")
    binary = f"open-interview-{app}.exe"
    with zipfile.ZipFile(archive) as package:
        names = package.namelist()
        if len(set(names)) != len(names) or any(Path(n).name != n for n in names):
            raise ValueError("Unexpected archive layout")
        docs = {"rune": {"WINDOWS.md", "MediaPipe-LICENSE.txt"},
                "blood": {"README.txt", "Blood-LICENSE.txt"}}
        if set(names) != docs[app] | {binary}:
            raise ValueError(names)
        package.extractall(folder)
    exe = folder / binary
    built = Path("src") / ("rune-desktop/target/release" if app == "rune" else "blood-desktop/target")
    if digest(exe) != digest(built / binary):
        raise ValueError("Packaged EXE changed")
    return exe, dict(archive=archive.name, bytes=archive.stat().st_size, sha256=digest(archive),
                     payload={name: digest(folder / name) for name in names})


def voice(exe, fixtures):
    with tempfile.TemporaryDirectory() as tmp:
        for wav in fixtures.glob("answer-*.wav"):
            shutil.copy(wav, tmp)
        env = dict(os.environ, LOCALAPPDATA=tmp, APPDATA=tmp, TEMP=tmp, TMP=tmp, USERPROFILE=tmp)
        start = time.perf_counter_ns()
        proc = sp.run([exe, "--voice-check", tmp], cwd=tmp, env=env, capture_output=True, timeout=90)
        duration = (time.perf_counter_ns() - start) / 1e6
        events = [s for s in proc.stdout.decode("utf8").splitlines()
                  if s.startswith(("Speaking|", "Answer|", "Complete|"))]
        sizes = [(Path(tmp) / f"{key}.wav").stat().st_size for key in ("question", "followup", "feedback")]
        ok = (proc.returncode == 0 and min(sizes) >= 16000 and
              [s.split("|")[0] for s in events] == ["Speaking", "Answer"] * 2 + ["Speaking", "Complete"]
              and re.search(r"\b(2|two) hours\b", events[1], re.I)
              and events[2].startswith("Speaking|You mentioned a number.")
              and "numbers" in events[3].lower())
        return dict(ms=duration, events=events, wav_bytes=sizes, passed=bool(ok))


def main():
    result = dict(source=os.environ["SOURCE"], harness=os.environ["GITHUB_SHA"],
                  run=os.environ["GITHUB_RUN_ID"], archives={}, voice={a: [] for a in APPS})
    output = STAGE / "measurements.json"

    def save():
        output.write_text(json.dumps(result, indent=2), encoding="utf8")

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        exes = {}
        for app in APPS:
            exes[app], result["archives"][app] = unpack(app, root / app)
            save()
        script = Path(__file__).with_name("compare.py")
        result["agent"] = json.loads(sp.check_output([sys.executable, script, *exes.values()]))
        save()
        fixtures = root / "fixtures"
        fixtures.mkdir()
        sp.run(["powershell", "-NoProfile", "-File", script.with_name("fixtures.ps1"), fixtures], check=True)
        result["fixtures"] = {p.name: digest(p) for p in fixtures.glob("*.wav")}
        for i in range(-1, 6):
            for app in APPS if i % 2 == 0 else reversed(APPS):
                try:
                    row = voice(exes[app], fixtures)
                except (OSError, sp.TimeoutExpired) as error:
                    row = dict(passed=False, error=type(error).__name__)
                if i >= 0:
                    result["voice"][app].append(row)
                else:
                    result.setdefault("warmup", {})[app] = row
                save()
        if not all(row["passed"] for row in result["warmup"].values()):
            raise SystemExit("Speech warmup failed")
        if not all(row["passed"] for rows in result["voice"].values() for row in rows):
            raise SystemExit("Speech parity failed")


if __name__ == "__main__":
    main()
