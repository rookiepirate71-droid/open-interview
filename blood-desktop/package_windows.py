"""Package the fresh build and exercise only files extracted from the ZIP."""

from hashlib import sha256
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from build import check_agent, root, target

exe = "open-interview-blood.exe"
archive = "open-interview-blood-windows-x64.zip"


def pack(destination, binary):
    files = {exe: binary, "README.txt": root / "preview.txt",
             "Blood-LICENSE.txt": root / "Blood-LICENSE.txt"}
    # Fixed order, DOS epoch and platform-independent metadata.
    with ZipFile(destination, "w") as bundle:
        for name, path in files.items():
            entry = ZipInfo(name)
            entry.create_system = 0
            bundle.writestr(entry, path.read_bytes(), ZIP_DEFLATED, compresslevel=9)


def main():
    if not __debug__:
        raise SystemExit("Agent smoke tests require Python assertions")
    output = target / "preview"
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=target) as temp:
        folder = Path(temp)
        package = folder / archive
        pack(package, target / exe)
        with ZipFile(package) as bundle:
            bundle.extractall(folder)
        binary = folder / exe
        if subprocess.check_output([binary, "--replay"], cwd=folder, timeout=10).strip() != b"Complete|2":
            raise SystemExit("Packaged replay failed")
        check_agent(binary)
        speech = root.parent / "rune-desktop/apps/desktop/scripts/test-windows.ps1"
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-File",
                        speech, "-BinaryPath", binary], cwd=folder, check=True, timeout=180)
        digest = sha256(package.read_bytes()).hexdigest()
        checksum = archive + ".sha256"
        (folder / checksum).write_bytes(f"{digest}  {archive}\n".encode("ascii"))
        package.replace(output / archive)
        (folder / checksum).replace(output / checksum)
        print(f"{archive} SHA256 {digest}")


if __name__ == "__main__":
    main()
