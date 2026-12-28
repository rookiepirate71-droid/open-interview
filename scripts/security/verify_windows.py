"""Offline x64 desktop ZIP preflight. See docs/windows-candidate-review.md."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import zipfile


class ReviewFailure(ValueError):
    """Only fixed diagnostic labels belong in the public build log."""


def require(condition, message):
    if not condition:
        raise ReviewFailure(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def manifest(lines):
    files = {}
    for line in lines:
        match = re.fullmatch(r"([0-9a-fA-F]{64})  (\S+)", line)
        require(match and match[2] not in files, "invalid or duplicate manifest entry")
        files[match[2]] = match[1].lower()
    return files


def verify(client, archive, expected, files):
    require(client in ("rune", "blood"), "unknown client")
    require(len(archive) <= 300 * 1024**2, "oversized ZIP")
    require(digest(archive) == expected.lower(), "archive SHA-256 mismatch")
    exe = f"voice2voice-{client}.exe"
    if client == "rune":
        require(set(files) == {exe, "WINDOWS.md", "MediaPipe-LICENSE.txt"}, "unexpected Rune layout")
    else:
        require(set(files) == {exe, "README.txt", "Blood-LICENSE.txt"},
                "unexpected Blood layout")

    payload = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        require(not bundle.comment, "unexpected ZIP comment")
        for entry in bundle.infolist():
            name = entry.orig_filename
            require(name == entry.filename and name in files and name not in payload,
                    "unexpected or duplicate ZIP member")
            mode = entry.external_attr >> 16
            require(stat.S_IFMT(mode) in (0, stat.S_IFREG) and not mode & 0o7022
                    and not entry.external_attr & 0x410 and not entry.flag_bits & 1
                    and not entry.comment, "unsafe ZIP attributes")
            limit = (256 if name == exe else 2) * 1024**2
            require(0 < entry.file_size <= limit, "unexpected member size")
            data = bundle.read(entry)
            require(digest(data) == files[name], "member SHA-256 mismatch")
            if name == exe:
                offset = int.from_bytes(data[60:64], "little")
                require(data.startswith(b"MZ") and 64 <= offset <= len(data) - 94
                        and data[offset:offset+6] == b"PE\0\0\x64\x86"
                        and data[offset+24:offset+26] == b"\x0b\x02"
                        and data[offset+92:offset+94] == b"\x02\0",
                        "expected x64 PE32+ GUI header")
            else:
                require("\0" not in data.decode("utf-8"), "unexpected binary document")
            payload[name] = data
    require(payload.keys() == files.keys(), "missing ZIP member")
    return payload


def launch_environment(profile, system_root, program_files):
    env = dict.fromkeys(("TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"), profile)
    env["SystemRoot"] = env["WINDIR"] = system_root
    system32 = Path(system_root) / "System32"
    env["PATH"] = str(system32)
    # Rune's capacity probe starts Windows PowerShell. Without a module path,
    # first-use discovery can write Microsoft/Windows/PowerShell into the cwd.
    builtin = system32 / "WindowsPowerShell" / "v1.0" / "Modules"
    machine = Path(program_files) / "WindowsPowerShell" / "Modules"
    env["PSModulePath"] = os.pathsep.join((str(builtin), str(machine)))
    return env


def smoke(client, payload):
    require(os.name == "nt", "launch requires a clean Windows host")
    requests = [{"op": "state"}, {"op": "click", "key": "toggle-session"},
                {"op": "speech", "line": "Listening|1"},
                {"op": "speech", "line": "Answer|Synthetic response"},
                {"op": "speech", "line": "Listening|2"},
                {"op": "speech", "line": "Answer|Synthetic follow-up"},
                {"op": "speech", "line": "Complete|Done"},
                {"op": "click", "key": "clear-transcript"}]
    print(client, "preparing clean install", flush=True)
    with (tempfile.TemporaryDirectory(prefix="Desktop review ") as folder,
          tempfile.TemporaryDirectory(prefix="Test profile ") as profile):
        for name, data in payload.items():
            (Path(folder) / name).write_bytes(data)
        exe = Path(folder) / f"voice2voice-{client}.exe"
        env = launch_environment(profile, os.environ["SystemRoot"], os.environ["ProgramFiles"])
        print(client, "checking version", flush=True)
        version = subprocess.run([str(exe), "--version"], cwd=folder, env=env, timeout=15,
                                 capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        require(version.stdout.startswith(f"voice2voice-{client} ".encode()), "wrong product")
        print(client, "checking synthetic session", flush=True)
        result = subprocess.run([str(exe), "--agent"], cwd=folder, env=env, timeout=30,
                                input=b"".join(json.dumps(r).encode() + b"\n" for r in requests),
                                capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        require(len(replies) == len(requests), "unexpected reply count")
        for n, reply in enumerate(replies, 1):
            require(reply["n"] == n and reply["ok"] is True, "agent rejected step")
        states = [reply["state"] for reply in replies]
        require(states[0]["active"] is False and states[0]["answers"] == 0, "expected idle state")
        require(states[1]["active"] is True, "start did not activate session")
        require(states[-2]["active"] is False, "session did not finish")
        require(states[-2]["answers"] == 2, "answer count before clear")
        require(states[-1]["answers"] == 0, "answer count after clear")
        added = set(os.listdir(folder)) - payload.keys()
        # Restrict output to extensions. Never log user names or absolute paths.
        if added:
            print(client, "extra entries", len(added), "directories",
                  sum((Path(folder) / k).is_dir() for k in added),
                  "known extensions", sorted({Path(k).suffix.lower() for k in added}
                                             & {".log", ".json", ".txt", ".tmp", ".dmp"}))
        require(set(os.listdir(folder)) == payload.keys(), "installation file list changed")
        require(all((Path(folder) / k).read_bytes() == v for k, v in payload.items()),
                "installation file contents changed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("client", choices=["rune", "blood"])
    parser.add_argument("archive", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("members", type=Path)
    parser.add_argument("--launch", action="store_true", help="execute verified agent on Windows")
    args = parser.parse_args()
    require(args.archive.stat().st_size <= 300 * 1024**2, "oversized ZIP")
    hashes = manifest(args.members.read_text(encoding="utf-8-sig").splitlines())
    contents = verify(args.client, args.archive.read_bytes(), args.sha256, hashes)
    print(args.client, args.sha256, "static checks passed")
    if args.launch:
        smoke(args.client, contents)
        print("Windows agent smoke passed")
