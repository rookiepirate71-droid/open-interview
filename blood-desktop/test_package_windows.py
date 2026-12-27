import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZIP_DEFLATED, ZipFile

from package_windows import exe, pack, root


class PackageTests(unittest.TestCase):
    def test_fixed_contents_and_metadata(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            binary = folder / exe
            binary.write_bytes(b"synthetic")
            (folder / "transcript.txt").write_text("excluded")
            first, second = folder / "one.zip", folder / "two.zip"
            pack(first, binary)
            os.utime(binary, (1000000000, 1000000000))
            pack(second, binary)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            with ZipFile(first) as bundle:
                self.assertEqual(bundle.namelist(), [exe, "README.txt", "Blood-LICENSE.txt"])
                self.assertEqual(bundle.read(exe), b"synthetic")
                self.assertEqual(bundle.read("Blood-LICENSE.txt"), (root / "Blood-LICENSE.txt").read_bytes())
                guide = bundle.read("README.txt")
                for item in (b"Voice2Voice", b"--replay", b"open-interview-blood.exe is unsigned",
                             b"VCRUNTIME140.dll", b"https://aka.ms/vc14/vc_redist.x64.exe"):
                    self.assertIn(item, guide)
                for entry in bundle.infolist():
                    self.assertEqual(entry.compress_type, ZIP_DEFLATED)
                    self.assertEqual(entry.date_time, (1980, 1, 1, 0, 0, 0))


if __name__ == "__main__":
    unittest.main()
