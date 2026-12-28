"""Read an unpacked windows-pair artifact without executing either application."""
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys
import zipfile

names = ("Rune", "Blood")
voices = {"default": "system default", "Microsoft David Desktop": "Microsoft David Desktop",
          "Microsoft Zira Desktop": "Microsoft Zira Desktop"}
docs = {"rune": {"WINDOWS.md", "MediaPipe-LICENSE.txt"},
        "blood": {"README.txt", "Blood-LICENSE.txt"}}


def verify_package(folder, key, archive, run):
    package, = folder.glob("*.zip")
    checksum, = folder.glob("SHA256SUMS" if key == "rune" else "*.zip.sha256")
    digest = hashlib.sha256(package.read_bytes()).hexdigest()
    if (package.name != archive["archive"] or not package.name.startswith(f"voice2voice-{key}-")
            or package.stat().st_size != archive["bytes"] or digest != archive["sha256"]
            or checksum.read_text(encoding="utf-8").split() != [digest, package.name]):
        raise ValueError("ZIP metadata or checksum mismatch")
    binary = f"voice2voice-{key}.exe"
    with zipfile.ZipFile(package) as files:
        expected = docs[key] | {binary}
        if (set(files.namelist()) != expected or len(files.namelist()) != len(expected)
                or any(f.file_size > 256 * 1024**2 for f in files.infolist())):
            raise ValueError("Unexpected ZIP contents")
        payload = {f: hashlib.sha256(files.read(f)).hexdigest() for f in expected}
        if payload != archive["payload"] or files.getinfo(binary).file_size != run["bytes"]:
            raise ValueError("Unexpected payload or executable size")
    if (run["sha256"] != payload[binary] or len(run["samples"]) != 20
            or not run["version"].startswith(f"voice2voice-{key} ")):
        raise ValueError("Wrong agent samples")
    return payload[binary]


def speech_results(raw, hashes):
    if set(raw["speech"]) != set(voices):
        raise ValueError("Expected default, David and Zira trials")
    results = {}
    for key, label in voices.items():
        trial = raw["speech"][key]
        if len(trial["rows"]) < 2:
            raise ValueError("Missing speech rows")
        header, control, *rows = trial["rows"]
        if header["voice"] != label or header["sha256"] != hashes or "dictation" not in control:
            raise ValueError("Wrong voice, control or executables")
        results[key] = {}
        for app in hashes:
            tests = [r for r in rows if r["app"] == app and r["kind"] == "voice"]
            samples = [r for r in tests if r.get("warmup") is False]
            summary, = (r for r in tests if "passed" in r)
            # Bind the explanatory copy to the per-answer evidence, not only the job result.
            passed = key == "Microsoft Zira Desktop"
            if (sorted(r["run"] for r in samples) != list(range(1, 6))
                    or any(r["exact"] != [passed, True] or r["semantic"] != [True, True]
                           or not r["routing"] or not r["audio"]
                           or r.get("failure") != (None if passed else "recognition_2")
                           for r in samples)):
                raise ValueError("Review the speech disclosure")
            count = sum(all(r["exact"]) for r in samples)
            if (summary["passed"], summary["failed"]) != (count, 5 - count):
                raise ValueError("Inconsistent voice summary")
            results[key][app] = count
        if trial["passed"] is not all(n == 5 for n in results[key].values()):
            raise ValueError("Inconsistent voice verdict")
    if raw["strict_voice_passed"] is not all(t["passed"] for t in raw["speech"].values()):
        raise ValueError("Inconsistent strict verdict")
    return results


root = Path(sys.argv[1])
raw = json.loads((root / "measurements.json").read_bytes())
if (raw["run"] != "52261838782"
        or raw["source"] != "04608a78fdc6f0b83296e2de332a1c1bd7fcdcdd"):
    raise ValueError("Review the source and run before updating the snapshot")
runs = raw["agent"]["runs"]
archives = raw["archives"]
hashes = {}
for name, run in zip(names, runs, strict=True):
    app = name.lower()
    hashes[app] = verify_package(root / app, app, archives[app], run)


def row(metric, unit, values, method):
    return dict(metric=metric, unit=unit, verified=True, method=method,
                **dict(zip(names, values, strict=True)))


def process(metric, unit, field, divisor, method):
    medians, tails = [], []
    for run in runs:
        samples = sorted(s[field] for s in run["samples"])
        median = statistics.median(samples)
        tail = samples[math.ceil(.95 * len(samples)) - 1]
        if run["summary"][field] != dict(n=len(samples), p50=round(median, 4), p95=tail):
            raise ValueError("Summary mismatch")
        medians.append(round(median / divisor, 2))
        tails.append(round(tail / divisor, 2))
    return row(metric, unit, medians,
               f"{method} 95th percentile · Rune {tails[0]} {unit} "
               f"· Blood {tails[1]} {unit}.")


data = {
    "Rune": None, "Blood": None,
    "run": raw["run"],
    "source": raw["source"],
    "speech": speech_results(raw, hashes),
    "archives": {n: archives[n.lower()]["sha256"] for n in names},
    "measurements": [
        row("Download size", "MiB", [round(archives[n.lower()]["bytes"] / 2**20, 2)
                                    for n in names], "Compressed Windows x64 ZIP."),
        row("Executable size", "MiB", [round(r["bytes"] / 2**20, 2) for r in runs],
            "Extracted application file alone."),
        process("Median headless startup", "ms", "ready_ms", 1,
                "Process start to the first state response in headless mode."),
        process("Median peak memory", "MiB", "peak_kib", 1024,
                "Peak working set of the main process only."),
    ],
}
print(json.dumps(data, indent=2))
