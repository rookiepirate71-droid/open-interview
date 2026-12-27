import io
import unittest
import zipfile

from verify_windows import digest, manifest, verify


def fixture(client):
    image = bytearray(512)
    image[:2] = b"MZ"
    image[60] = 128
    image[128:134] = b"PE\0\0\x64\x86"
    image[152:154] = b"\x0b\x02"
    image[220] = 2
    files = {f"open-interview-{client}.exe": bytes(image), "WINDOWS.md": b"guide"}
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
    def test_profiles(self):
        for client in ("rune", "blood"):
            files = fixture(client)
            archive = pack(files)
            self.assertEqual(verify(client, archive, digest(archive), hashes(files)), files)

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
        files["open-interview-blood.exe"] = b"wrong format"
        archive = pack(files)
        with self.assertRaisesRegex(ValueError, "x64"):
            verify("blood", archive, digest(archive), hashes(files))

    def test_duplicate_manifest(self):
        with self.assertRaises(ValueError):
            manifest(["0" * 64 + "  WINDOWS.md"] * 2)
