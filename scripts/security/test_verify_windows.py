import io
import os
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from verify_windows import digest, launch_environment, manifest, verify


def fixture(client):
    image = bytearray(512)
    image[:2] = b"MZ"
    image[60] = 128
    image[128:134] = b"PE\0\0\x64\x86"
    image[152:154] = b"\x0b\x02"
    image[220] = 2
    files = {f"voice2voice-{client}.exe": bytes(image), "WINDOWS.md": b"guide"}
    if client == "rune":
        files["MediaPipe-LICENSE.txt"] = b"license"
    else:
        files["README.txt"] = files.pop("WINDOWS.md")
        files["Blood-LICENSE.txt"] = b"license"
    return files


def pack(files, mode=0o100644):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as bundle:
        for name, data in files.items():
            info = zipfile.ZipInfo(name)
            info.external_attr = mode << 16
            bundle.writestr(info, data)
    return buf.getvalue()


def hashes(files):
    return manifest([f"{digest(data)}  {name}" for name, data in files.items()])


class WindowsReview(unittest.TestCase):
    @patch.dict("os.environ", {"PSModulePath": "user-modules", "PATH": "user-tools",
                               "SYNTHETIC_SECRET": "never forward"})
    def test_isolated_launch_environment(self):
        env = launch_environment("scratch", "Windows", "Program Files")
        system = Path("Windows") / "System32"
        self.assertEqual(env["PATH"], str(system))
        self.assertEqual(env["PSModulePath"].split(os.pathsep), [
            str(system / "WindowsPowerShell" / "v1.0" / "Modules"),
            str(Path("Program Files") / "WindowsPowerShell" / "Modules"),
        ])
        self.assertNotIn("SYNTHETIC_SECRET", env)
        for key in ("TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"):
            self.assertEqual(env[key], "scratch")

    def test_profiles(self):
        for client in ("rune", "blood"):
            files = fixture(client)
            archive = pack(files)
            self.assertEqual(verify(client, archive, digest(archive), hashes(files)), files)

    def test_unknown_client(self):
        with self.assertRaisesRegex(ValueError, "unknown client"):
            verify("other", b"", "", {})

    def test_checksums(self):
        files = fixture("rune")
        archive = pack(files)
        with self.assertRaisesRegex(ValueError, "archive"):
            verify("rune", archive, "0" * 64, hashes(files))
        files["WINDOWS.md"] = b"other"
        with self.assertRaisesRegex(ValueError, "member SHA"):
            verify("rune", archive, digest(archive), hashes(files))

    def test_exclusions(self):
        files = fixture("blood")
        for extra in (".env", "studio.json", "answer-1.wav", "compiler.dll"):
            archive = pack({**files, extra: b"synthetic"})
            with self.assertRaisesRegex(ValueError, "unexpected"):
                verify("blood", archive, digest(archive), hashes(files))

    def test_permissions_and_architecture(self):
        files = fixture("blood")
        for mode in (0o100666, 0o120755):
            archive = pack(files, mode)
            with self.assertRaisesRegex(ValueError, "attributes"):
                verify("blood", archive, digest(archive), hashes(files))
        files["voice2voice-blood.exe"] = b"wrong format"
        archive = pack(files)
        with self.assertRaisesRegex(ValueError, "x64"):
            verify("blood", archive, digest(archive), hashes(files))

    def test_duplicate_manifest(self):
        with self.assertRaises(ValueError):
            manifest(["0" * 64 + "  WINDOWS.md"] * 2)


class PairedReview(unittest.TestCase):
    def test_stage(self):
        from contextlib import redirect_stdout
        import json
        from tempfile import TemporaryDirectory
        from fresh_windows import inspect_stage

        with TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()):
            root = Path(tmp)
            report = {"source": "a" * 40, "run": "123", "archives": {}}
            for client in ("rune", "blood"):
                files = fixture(client)
                if client == "blood":
                    files["README.txt"] = b"Requires VCRUNTIME140.dll"
                archive = pack(files)
                (root / client).mkdir()
                (root / client / "candidate.zip").write_bytes(archive)
                report["archives"][client] = dict(archive="candidate.zip", bytes=len(archive),
                                                   sha256=digest(archive), payload=hashes(files))
            (root / "measurements.json").write_text(json.dumps(report))
            pins = {name: item["sha256"] for name, item in report["archives"].items()}
            with self.assertRaisesRegex(ValueError, "candidate digest"):
                inspect_stage(root, "a" * 40, "123", {**pins, "blood": "0" * 64})
            self.assertEqual(set(inspect_stage(root, "a" * 40, "123", pins)), {"blood", "rune"})
            with self.assertRaisesRegex(ValueError, "provenance"):
                inspect_stage(root, "a" * 40, "124", pins)
            with self.assertRaisesRegex(ValueError, "provenance"):
                inspect_stage(root, "b" * 40, "123", pins)
            (root / "blood" / "candidate.zip").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "metadata"):
                inspect_stage(root, "a" * 40, "123", pins)
