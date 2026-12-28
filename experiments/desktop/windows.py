"""Measure locally built Windows previews on a disposable Actions runner."""
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import sys
import tempfile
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
    binary = f"voice2voice-{app}.exe"
    with zipfile.ZipFile(archive) as package:
        names = package.namelist()
        if len(set(names)) != len(names) or any(e.orig_filename != e.filename or e.file_size > 256 * 1024**2
                                               for e in package.infolist()):
            raise ValueError("Unexpected archive layout")
        docs = {"rune": {"WINDOWS.md", "MediaPipe-LICENSE.txt"},
                "blood": {"README.txt", "Blood-LICENSE.txt"}}
        if set(names) != docs[app] | {binary}:
            raise ValueError(names)
        package.extractall(folder)
    exe = folder / binary
    built = Path("rune-desktop/target/release" if app == "rune" else "blood-desktop/target")
    if digest(exe) != digest(built / binary):
        raise ValueError("Packaged EXE changed")
    return exe, dict(archive=archive.name, bytes=archive.stat().st_size, sha256=digest(archive),
                     payload={name: digest(folder / name) for name in names})


RUNS = 5


def validate(rows, hashes, code):
    header, control, *samples = rows
    if header["sha256"] != hashes or "dictation" not in control:
        raise ValueError("Missing control or wrong executables")
    expected = {(a, kind, i) for a in APPS for kind in ("voice", "corrupt", "replay")
                for i in range(RUNS + 1)}
    missed = False
    for row in samples:
        if "run" not in row:  # summaries are for display only
            continue
        expected.remove((row["app"], row["kind"], row["run"]))
        failure = row.get("failure")
        if row["kind"] != "voice":
            if failure:
                raise ValueError(failure)
            continue
        if not row["audio"] or not row["routing"] or row["semantic"] != [True, True]:
            raise ValueError("Speech, routing or output failed")
        # Never count a substitution as a pass. Allow an experimental ZIP only
        # for a miss also observed in the independent Windows control.
        exact = row["exact"]
        baseline = control["dictation"]["exact"]
        if len(exact) != 2 or any(b and not a for a, b in zip(exact, baseline, strict=True)):
            raise ValueError("Recognition regression against plain dictation")
        required = None if all(exact) else ("recognition_5" if exact[0] else "recognition_2")
        if failure != required:
            raise ValueError("Inconsistent speech verdict")
        missed |= not all(exact)
    if expected or code != int(missed):
        raise ValueError("Incomplete trial or unexpected validator exit")
    return not missed


def measurement_environment():
    # Both harnesses pass their environment to the binaries. Keep CI command
    # files, credentials and repository settings out of those child processes.
    keys = ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATH", "PATHEXT",
            "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PROGRAMDATA",
            "ALLUSERSPROFILE", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
            "TEMP", "TMP", "PSMODULEPATH", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS")
    return {key: os.environ[key] for key in keys if key in os.environ}


def inference(exes, hashes, voice):
    command = [sys.executable, "scripts/desktop_inference.py", "--runs", str(RUNS),
               "--rune", exes["rune"], "--blood", exes["blood"]]
    if voice:
        command += ["--voice", voice]
    proc = sp.run(command, capture_output=True, text=True, timeout=900, env=measurement_environment())
    rows = [json.loads(line) for line in proc.stdout.splitlines()]
    for row in rows:
        if "failure" in row or "run" not in row:
            print(json.dumps(row), flush=True)
    passed = validate(rows, hashes, proc.returncode)
    if not passed:
        print(f"::warning::Strict speech failed for {rows[0]['voice']}. See measurements.json.")
    return {"passed": passed, "rows": rows}


def main():
    result = dict(source=os.environ["GITHUB_SHA"], run=os.environ["GITHUB_RUN_ID"],
                  archives={}, speech={})
    with tempfile.TemporaryDirectory() as tmp:
        exes = {}
        for app in APPS:
            exes[app], result["archives"][app] = unpack(app, Path(tmp) / app)
        hashes = {app: digest(path) for app, path in exes.items()}
        compare = Path(__file__).with_name("compare.py")
        result["agent"] = json.loads(sp.check_output(
            [sys.executable, compare, *exes.values()], timeout=300, env=measurement_environment()))
        for app, run in zip(APPS, result["agent"]["runs"], strict=True):
            if run["sha256"] != hashes[app] or len(run["samples"]) != 20:
                raise ValueError("Wrong agent sample")
            print(app, json.dumps(run["summary"]))
        for voice in (None, "Microsoft David Desktop", "Microsoft Zira Desktop"):
            result["speech"][voice or "default"] = inference(exes, hashes, voice)
        trials = result["speech"]
        result["strict_voice_passed"] = all(t["passed"] for t in trials.values())
        if not any(trials[v]["passed"] for v in trials if v != "default"):
            raise ValueError("No named voice passed every strict trial on both desktops")
    (STAGE / "measurements.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        for app, entry in result["archives"].items():
            print(f"{app}={entry['sha256']}", file=output)


if __name__ == "__main__":
    main()
