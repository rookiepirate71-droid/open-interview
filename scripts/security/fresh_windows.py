"""Run on an independent Windows runner with authenticated #59 stage evidence."""

import argparse
import json
import os
from pathlib import Path
import subprocess

from verify_windows import require, smoke, verify


def inspect_stage(stage, source, run, expected):
    report = json.loads((stage / "measurements.json").read_text(encoding="utf-8"))
    require(report["source"] == source and report["run"] == run, "wrong build provenance")
    results = {}
    for client in ("rune", "blood"):
        record = report["archives"][client]
        require(record["sha256"] == expected[client].lower(), "unexpected candidate digest")
        archive, = (stage / client).glob("*.zip")
        require(archive.name == record["archive"] and archive.stat().st_size == record["bytes"]
                and record["bytes"] <= 300 * 1024**2, "archive metadata mismatch")
        contents = verify(client, archive.read_bytes(), record["sha256"], record["payload"])
        if client == "blood":
            require(b"VCRUNTIME140.dll" in contents["README.txt"], "missing runtime notice")
        print(client, record["sha256"], "verified", json.dumps(record["payload"], sort_keys=True))
        results[client] = contents
    return results


def inventory():
    require(os.name == "nt", "Windows runner required")
    print("Hosted runner with preinstalled software. No build setup. This cannot establish "
          "stock Windows compatibility, SmartScreen behavior, GUI or physical device support.",
          flush=True)
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", r"""
        $ErrorActionPreference = 'Stop'
        Write-Output "Image $env:ImageOS $env:ImageVersion OS $([Environment]::OSVersion.Version)"
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = [Security.Principal.WindowsPrincipal]::new($identity)
        Write-Output "Administrator $($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"
        if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or
            ($identity.Groups.Value -contains "S-1-5-32-544")) { throw "Standard user required" }
        foreach ($dll in 'vcruntime140.dll','vcruntime140_1.dll','msvcp140.dll','ucrtbase.dll') {
            $path = Join-Path "$env:SystemRoot\System32" $dll
            if (Test-Path -LiteralPath $path) {
                Write-Output "$dll preinstalled $((Get-Item -LiteralPath $path).VersionInfo.FileVersion)"
            } else { Write-Output "$dll absent in System32" }
        }
    """], check=True, timeout=30)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("source")
    parser.add_argument("run")
    parser.add_argument("--rune-sha256", required=True)
    parser.add_argument("--blood-sha256", required=True)
    args = parser.parse_args()
    pins = {"rune": args.rune_sha256, "blood": args.blood_sha256}
    inventory()
    for client, payload in inspect_stage(args.stage, args.source, args.run, pins).items():
        smoke(client, payload)
        print(client, "fresh folder version and synthetic agent session passed")
