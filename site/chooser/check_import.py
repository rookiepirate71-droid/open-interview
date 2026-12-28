"""Exercise the importer against a private windows-pair directory and altered copies."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).parent
source = Path(sys.argv[1]).resolve()


def generate(folder):
    return subprocess.run([sys.executable, HERE / "import_run.py", folder],
                          capture_output=True, text=True, check=False)


result = generate(source)
assert result.returncode == 0, result.stderr
assert result.stdout == (HERE / "data.json").read_text(encoding="utf-8")

# Only mutate temporary copies of the measurements. Keep the original evidence untouched.
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    for app in ("rune", "blood"):
        shutil.copytree(source / app, root / app)
    for keys, replacement, error in [
        (("source",), "ebbe1ff", "Review the source"),
        (("archives", "blood", "sha256"), "", "ZIP metadata"),
        (("agent", "runs", 0, "sha256"), "", "Wrong agent samples"),
        (("speech", "default", "rows", 0, "sha256", "blood"), "", "Wrong voice"),
        (("speech", "Microsoft David Desktop", "rows"), [], "Missing speech rows"),
        (("speech", "Microsoft Zira Desktop", "passed"), False, "voice verdict"),
        (("strict_voice_passed",), True, "strict verdict"),
    ]:
        data = json.loads((source / "measurements.json").read_bytes())
        target = data
        for key in keys[:-1]:
            target = target[key]
        target[keys[-1]] = replacement
        (root / "measurements.json").write_text(json.dumps(data), encoding="utf-8")
        result = generate(root)
        assert result.returncode and error in result.stderr, (keys, result.stderr)
print("Matched snapshot reproduced and seven mismatches rejected")
