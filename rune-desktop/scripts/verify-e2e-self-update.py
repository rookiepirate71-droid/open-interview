#!/usr/bin/env python3
"""End-to-end verification of Open Interview (Rune) auto-updater against a real local HTTP feed.

Proves:
1. `package-linux.sh` + `build-release-manifest.py` produce a valid `.tar.gz` + `latest.json` feed.
2. Tampered SHA-256 manifests fail closed and leave the installed binary unmodified.
3. `open-interview-rune --self-update-from <http://127.0.0.1:port/latest.json>` fetches the manifest,
   verifies semver (`0.2.0 > 0.1.0`), downloads the `.tar.gz`, verifies SHA-256, extracts the binary,
   atomically swaps `<target_exe>` keeping `<target_exe>.bak`, and the updated binary starts and
   renders a headless Rune PNG frame cleanly.
"""

from __future__ import annotations

import functools
import hashlib
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
RUNE_DIR = SCRIPT_DIR.parent
REPO_DIR = RUNE_DIR.parent


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        pass


def start_http_server(directory: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def main() -> None:
    target_dir = Path(
        os.environ.get("CARGO_TARGET_DIR", str(Path.home() / ".cache" / "open-interview-rune-target"))
    )
    compiled_bin = target_dir / "debug" / "open-interview-rune"
    if not compiled_bin.is_file():
        compiled_bin = RUNE_DIR / "target" / "debug" / "open-interview-rune"
    if not compiled_bin.is_file():
        print(f"ERROR: compiled binary not found at {compiled_bin}", file=sys.stderr)
        sys.exit(2)

    expected_bin_sha = sha256_file(compiled_bin)
    tmp_root = Path(tempfile.mkdtemp(prefix="oi_rune_e2e_update_"))
    httpd = None
    try:
        feed_dir = tmp_root / "feed"
        install_dir = tmp_root / "install"
        staging_dir = tmp_root / "staging"
        feed_dir.mkdir()
        install_dir.mkdir()

        # 1. Package real compiled binary as v0.2.0 Linux release
        subprocess.run(
            [
                "bash",
                str(RUNE_DIR / "apps/desktop/scripts/package-linux.sh"),
                str(compiled_bin),
                str(feed_dir),
                "0.2.0",
                "x64",
            ],
            check=True,
        )

        httpd, port = start_http_server(feed_dir)
        base_url = f"http://127.0.0.1:{port}"

        # 2. Generate valid latest.json via build-release-manifest.py
        valid_manifest_path = feed_dir / "latest.json"
        subprocess.run(
            [
                sys.executable,
                str(RUNE_DIR / "apps/desktop/scripts/build-release-manifest.py"),
                "--artifacts-dir",
                str(feed_dir),
                "--version",
                "0.2.0",
                "--channel",
                "stable",
                "--base-url",
                base_url,
                "--notes",
                "E2E verified v0.2.0 update",
                "--output",
                str(valid_manifest_path),
            ],
            check=True,
        )

        # Create tampered manifest to prove fail-closed SHA-256 verification
        tampered = json.loads(valid_manifest_path.read_text(encoding="utf-8"))
        tampered["targets"]["x86_64-unknown-linux-gnu"]["sha256"] = "0" * 64
        tampered_path = feed_dir / "tampered.json"
        tampered_path.write_text(json.dumps(tampered, indent=2), encoding="utf-8")

        # Simulate installed v0.1.0 binary on user machine
        installed_exe = install_dir / "open-interview-rune"
        old_bytes = b"#!/bin/sh\necho old-v0.1.0-placeholder\n"
        installed_exe.write_bytes(old_bytes)
        installed_exe.chmod(0o755)

        # 3. Negative tamper check: must reject and preserve old binary untouched
        bad_run = subprocess.run(
            [
                str(compiled_bin),
                "--self-update-from",
                f"{base_url}/tampered.json",
                "--current-version",
                "0.1.0",
                "--target-exe",
                str(installed_exe),
                "--staging-dir",
                str(staging_dir / "tamper"),
            ],
            capture_output=True,
            text=True,
        )
        assert bad_run.returncode != 0, "Tampered SHA-256 manifest unexpectedly succeeded!"
        assert "SHA-256" in bad_run.stderr, f"Expected SHA-256 error, got: {bad_run.stderr}"
        assert installed_exe.read_bytes() == old_bytes, "Installed binary was mutated on tampered update!"

        # 4. Positive E2E self-update check over real HTTP
        ok_run = subprocess.run(
            [
                str(compiled_bin),
                "--self-update-from",
                f"{base_url}/latest.json",
                "--current-version",
                "0.1.0",
                "--target-exe",
                str(installed_exe),
                "--staging-dir",
                str(staging_dir / "valid"),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        receipt = json.loads(ok_run.stdout.strip())
        assert receipt["status"] == "updated", f"Unexpected receipt: {receipt}"
        assert receipt["version"] == "0.2.0"

        backup_exe = Path(receipt["backup_exe"])
        assert backup_exe.is_file(), "Rollback .bak backup missing!"
        assert backup_exe.read_bytes() == old_bytes, "Rollback .bak backup contents mismatch!"
        assert sha256_file(installed_exe) == expected_bin_sha, "Swapped executable SHA-256 mismatch!"

        # 5. Launch the UPDATED binary itself (--version AND headless Rune --snap)
        ver_run = subprocess.run(
            [str(installed_exe), "--version"],
            capture_output=True,
            text=True,
            check=True,
        )
        assert "open-interview-rune" in ver_run.stdout

        snap_out = tmp_root / "updated_launch.png"
        snap_run = subprocess.run(
            [str(installed_exe), "--scene", "updates", "--snap", str(snap_out)],
            capture_output=True,
            text=True,
            check=True,
        )
        assert snap_out.is_file() and snap_out.stat().st_size > 10_000, "Updated binary failed headless render!"

        summary = {
            "e2e_status": "passed",
            "tamper_rejected": True,
            "updated_version": receipt["version"],
            "archive_sha256": receipt["sha256"],
            "swapped_exe_sha256_matches_build": True,
            "rollback_backup_verified": True,
            "updated_binary_version_output": ver_run.stdout.strip(),
            "updated_binary_headless_snap_bytes": snap_out.stat().st_size,
        }
        print(json.dumps(summary, indent=2))
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    main()
