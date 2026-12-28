"""Refresh WINDOWS.md in the measured ZIP without rebuilding either EXE.

Run python experiments/desktop/repack.py ORIGINAL_STAGE NEW_STAGE on Linux.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def repack(source, dest):
    raw = (source / "measurements.json").read_bytes()
    if sha(raw) != "3a424ffb68aad2786a0b44f91e1050a819f1324a02d5502e2016a2af497f170e":
        raise ValueError("Expected original measurements from 52125277196")
    report = json.loads(raw)
    dest.mkdir()
    report["original_archives"] = json.loads(raw)["archives"]
    for client, record in report["archives"].items():
        folder = dest / client
        folder.mkdir()
        archive = source / client / record["archive"]
        if sha(archive.read_bytes()) != record["sha256"]:
            raise ValueError("Unexpected original archive")
        if client == "blood":
            shutil.copyfile(archive, folder / archive.name)
            continue
        new = folder / archive.name.replace("-x64.zip", "-guide2-x64.zip")
        # Keep the verified baseline independent of subsequent guide edits.
        guide = subprocess.check_output(
            ["git", "show", "665f466e599d334d4208a62b444cf9f12a0d76a1:rune-desktop/WINDOWS.md"],
            cwd=Path(__file__).resolve().parents[2],
        )
        with zipfile.ZipFile(archive) as old, zipfile.ZipFile(new, "x") as out:
            for name, expected in record["payload"].items():
                data = old.read(name)
                if sha(data) != expected:
                    raise ValueError(name)
                if name == "WINDOWS.md":
                    data = guide.replace(b"\n", b"\r\n")
                    record["payload"][name] = sha(data)
                out.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED)
        record.update(archive=new.name, bytes=new.stat().st_size, sha256=sha(new.read_bytes()))
    (dest / "measurements.json").write_bytes(json.dumps(report, indent=2).encode())


if __name__ == "__main__":
    repack(Path(sys.argv[1]), Path(sys.argv[2]))
