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


def smoke(client,payload):
    import time
    for variant in [Path("mode").read_text().strip()]:
        print("mode",variant,flush=True)
        start=time.monotonic()
        try:
            trial(client,payload,variant)
        except Exception as e:
            print(type(e).__name__,str(e) if isinstance(e,ReviewFailure) else "-",flush=True)
            raise
        finally:
            print("elapsed",round(time.monotonic()-start,3),flush=True)

def trial(client, payload,variant):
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
        env = dict.fromkeys(("TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"), profile)
        env["SystemRoot"] = env["WINDIR"] = os.environ["SystemRoot"]
        env["PATH"] = str(Path(env["SystemRoot"]) / "System32")
        variant=Path("mode").read_text().strip()
        builtin=Path(env["PATH"])/"WindowsPowerShell/v1.0/Modules"
        machine=Path(os.environ["ProgramFiles"])/"WindowsPowerShell/Modules"
        empty=Path(profile)/"WindowsPowerShell/Modules"
        empty.mkdir(parents=True)
        print("trusted path availability",builtin.is_dir(),machine.is_dir())
        paths={"empty": [empty,builtin], "machine": [machine,builtin], "default": [empty,machine,builtin]}
        if variant in paths:
            env["PSModulePath"]=os.pathsep.join(map(str,paths[variant]))
        if variant=="control" and client=="rune":
            import time
            ps=Path(env["PATH"])/"WindowsPowerShell/v1.0/powershell.exe"
            t=time.monotonic()
            result=subprocess.run([ps,"-NoProfile","-NonInteractive","-Command","Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.Devices.ComputerInfo]::new().TotalPhysicalMemory"],cwd=folder,env=env,capture_output=True,timeout=50)
            print("PowerShell only",round(time.monotonic()-t,3),result.returncode,"unexpected entries",len(set(os.listdir(folder))-payload.keys()),"relative PowerShell tree",(Path(folder)/"Microsoft/Windows/PowerShell").is_dir(),"Rune has not launched")
            print("folder components", [f.name.lower() for f in Path(folder).rglob("*") if f.is_dir() and f.name.lower() in {"windows","powershell","microsoft","windows powershell","moduleanalysiscache","local","appdata","roaming"}])
            require(set(os.listdir(folder))==payload.keys(),"PowerShell control changed folder before Rune")
        print(client, "checking version", flush=True)
        version = subprocess.run([str(exe), "--version"], cwd=folder, env=env, timeout=15,
                                 capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        require(version.stdout.startswith(f"voice2voice-{client} ".encode()), "wrong product")
        print(client, "checking synthetic session", flush=True)
        try:
            result = subprocess.run([str(exe), "--agent"], cwd=folder, env=env, timeout=30,
                                input=b"".join(json.dumps(r).encode() + b"\n" for r in requests),
                                capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        finally:
            print("unexpected directories",sum(f.is_dir() for f in Path(folder).iterdir()))
            print("directory labels", [f.name for f in Path(folder).rglob("*") if f.is_dir() and f.name.lower() in {"microsoft","windows","powershell","system32","programdata","application data","cache","appdata","temp","fonts","fontconfig","program files","local","roaming","common files","packages","en-us","cryptneturlcache","crypto","assembly","systemcertificates","psreadline","moduleanalysiscache"}])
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
            print("extra class",[(n if n.lower() in {"microsoft","appdata","windows","programdata","local","temp","powershell","fonts","cache","program files","system32","public","users","documents","logs","models","packages","fontconfig"} else "redacted") for n in added])
            print("extra children", [f.name.lower() for f in Path(folder).rglob("*") if f.name.lower() in {"microsoft","powershell","windows","fontcache","fonts","cache","cryptneturlcache","fontconfig","crypto","systemcertificates","network","temp","packages","appdata","local","roaming","clr_v4.0"}])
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
