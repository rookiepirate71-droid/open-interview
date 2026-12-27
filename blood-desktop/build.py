"""Build the native Windows trial against the Blood 0.0.23 source tree."""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parent
target = root / "target"
version = "0.0.23"
packages = ("abi", "ui/authority", "ui/doc", "ui/handoff", "ui/render_plan", "ui/tokens", "ui")


def prepare(source, work):
    # Work on private copies. Blood's compiler maintains a store in the workspace.
    # Bloodshot's runtime-only snapshot omits UI tests and their verify package.
    extra = ("verify",) if (source / "pkg/verify/package.blood").is_file() else ()
    for pkg in ("abi", "ui", *extra):
        folder = source / "pkg" / pkg
        if not (folder / "package.blood").is_file():
            raise SystemExit(f"Missing Blood package at {folder}")
        shutil.copytree(folder, work / "pkg" / pkg)
    members = [f'"pkg/{pkg}"' for pkg in (*packages, *extra)] + ['"src"']
    (work / "workspace.blood").write_text(
        'Workspace { toolchain: "' + version + '", members: [' + ", ".join(members) + '] }\n',
        encoding="utf-8",
    )
    shutil.copytree(root / "src", work / "src")
    # Both clients execute the same speech worker. Quote it as one Windows argument.
    shared = root.parent / "rune-desktop/apps/desktop/src"
    script = (shared / "speech.ps1").read_text(encoding="utf-8")
    assert script.count("METER_SOURCE") == 1
    script = script.replace("METER_SOURCE", (shared / "meter.cs").read_text(encoding="utf-8"))
    command = subprocess.list2cmdline(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script])
    if "\0" in command or len(command.encode("utf-16-le")) >= 65534:
        raise SystemExit("Voice worker exceeds the Windows command limit")
    (work / "src/worker-command.bin").write_bytes((command + "\0").encode("utf-16-le"))


def check_agent(binary):
    # No speech service is provided to the agent, even for toggle-session.
    def run(data, status):
        result = subprocess.run([binary, "--agent"], cwd=binary.parent, input=data, capture_output=True, timeout=10)
        assert result.returncode == status, (result.returncode, result.stderr[:300])
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        assert [r["n"] for r in replies] == list(range(1, len(replies) + 1))
        return replies

    clicks = ["mode-" + m for m in ("study", "language", "social_skills", "speech_practice",
                                    "free_conversation", "interview")] + ["speed--2", "toggle-session"]
    steps = [{"op": "click", "key": key} for key in clicks]
    steps.extend({"op": "speech", "line": line} for line in (
        "Speaking|Café?", "Listening|1", "Answer|Two hours", "Listening|2", "Answer|I checked", "Complete|Done"))
    steps.append({"op": "click", "key": "clear-transcript"})
    data = "".join(json.dumps(step, ensure_ascii=False) + "\r\n" for step in steps).encode()
    replies = run(data, 0)
    assert len(replies) == len(steps) and all(r["ok"] for r in replies)
    states = [r["state"] for r in replies]
    assert [s["mode"] for s in states[:6]] == [key[5:] for key in clicks[:6]]
    assert states[8]["active"] and states[8]["rate"] == -2 and states[8]["prompt"] == "Café?"
    assert states[-2]["answers"] == 2 and not states[-2]["active"]
    assert states[-1]["answers"] == 0 and states[-1]["prompt"] == ""
    bad = b'bad\n{"op":"state","extra":1}\n{"op":"click","key":"download"}\n{"op":"state"}\n'
    assert [r["ok"] for r in run(bad, 1)] == [False, False, False, True]
    stop = b'{"op":"click","key":"toggle-session"}\n'
    refused = b'{"op":"click","key":"mode-study"}\n{"op":"speech","line":"Other|no"}\n'
    replies = run(stop + refused + stop + b'{"op":"speech","line":"Answer|late"}\n', 1)
    assert [r["ok"] for r in replies] == [True, False, False, True, False]
    assert replies[-1]["state"]["answers"] == 0 and not replies[-1]["state"]["active"]
    assert not run(b"x" * 16385 + b"\n", 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="Trusted Blood v0.0.23 checkout")
    args = parser.parse_args()
    if not subprocess.check_output(["blood", "--version"], text=True).startswith("blood " + version + " "):
        raise SystemExit("Expected Blood " + version)
    target.mkdir(exist_ok=True)
    name = "open-interview-blood.exe"
    with TemporaryDirectory(dir=target) as directory:
        work = Path(directory)
        prepare(args.source.resolve(strict=True), work)
        for command in (["test", "src", "--engine", "native"], ["check", "src"], ["lint", "src"],
                        ["build", "--release", "interview.main", "-o", name]):
            subprocess.run(["blood", *command], cwd=work, check=True)
        subprocess.run(["editbin", "/SUBSYSTEM:WINDOWS", name], cwd=work, check=True)
        binary = work / name
        if subprocess.check_output([binary, "--replay"], timeout=10).strip() != b"Complete|2":
            raise SystemExit("Unexpected offline replay result")
        check_agent(binary)
        binary.replace(target / name)


if __name__ == "__main__":
    main()
