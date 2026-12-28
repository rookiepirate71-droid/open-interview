"""Reproduce the matched Windows snapshot from measurements, retest and private packages."""
import base64
import hashlib
import io
import zipfile
import json
import math
import statistics
import sys
from pathlib import Path

raw = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
strict = [json.loads(line) for line in Path(sys.argv[2]).read_text(encoding="utf-8").splitlines()]
site = json.loads(Path(sys.argv[3]).read_text(encoding="utf-8"))
if (raw["run"] != "52192671778"
        or raw["source"] != "ebbe1ffa05cc14d3237966b79c3ad50a3fd4cf94"
        or raw["harness"] != "513219b1cbe508dd1666a289d29196b38b724140"
        or any(site[k] != v for k, v in raw.items())
        or site["strict_inference"] != strict
        or strict[1]["fixture_sha256"] != raw["fixtures"]
        or site["strict_voice_passed"] is not False):
    raise ValueError("Expected the matched Windows pair and strict retest")

names = ("Rune", "Blood")
runs = raw["agent"]["runs"]
archives = raw["archives"]
for name, run, path in zip(names, runs, sys.argv[4:], strict=True):
    key = name.lower()
    page = Path(path).read_text(encoding="utf-8")
    blob = base64.b64decode(page.split("base64,", 1)[1].split('"', 1)[0], validate=True)
    archive = archives[key]
    if len(blob) != archive["bytes"] or hashlib.sha256(blob).hexdigest() != archive["sha256"]:
        raise ValueError("ZIP mismatch")
    with zipfile.ZipFile(io.BytesIO(blob)) as files:
        payload = {f: hashlib.sha256(files.read(f)).hexdigest() for f in files.namelist()}
        if payload != archive["payload"] or len(payload) != len(files.namelist()):
            raise ValueError("Unexpected ZIP contents")
        if files.getinfo(f"open-interview-{key}.exe").file_size != run["bytes"]:
            raise ValueError("Executable size mismatch")
    digest = archives[key]["payload"][f"open-interview-{key}.exe"]
    if strict[0]["sha256"][key] != digest or run["sha256"] != digest or len(run["samples"]) != 20:
        raise ValueError("Unexpected executable or sample count")
    trials = [r for r in strict if r.get("kind") == "voice" and r["app"] == key
              and r.get("warmup") is False]
    result, = (r for r in strict if "passed" in r and r.get("kind") == "voice" and r["app"] == key)
    if (result != site["strict_summary"][key] or (result["passed"], result["failed"]) != (0, 5)
            or [r["run"] for r in trials] != list(range(1, 6))
            or any(r["exact"] != [False, True] or r["semantic"] != [True, True]
                   or not r["routing"] or not r["audio"] for r in trials)):
        raise ValueError("Review the speech warning")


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
