"""Build the native Windows trial against the Blood 0.0.23 source tree."""

import argparse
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
        binary.replace(target / name)


if __name__ == "__main__":
    main()
