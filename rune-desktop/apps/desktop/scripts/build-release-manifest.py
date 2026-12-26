#!/usr/bin/env python3
"""Generate the auto-updater latest.json manifest from packaged platform artifacts.

Matches the schema consumed by `crates/oi-updater`:
{
  "schema_version": 1,
  "version": "0.1.0",
  "channel": "stable",
  "published_at": "2026-12-06T00:00:00Z",
  "release_notes": "...",
  "min_updater_version": "0.1.0",
  "targets": {
    "x86_64-unknown-linux-gnu": { "url": "...", "sha256": "...", "size_bytes": 12345, "archive_kind": "tar.gz" },
    ...
  }
}
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path

SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")

PLATFORM_MAP = {
    ("linux", "x64", ".tar.gz"): ("x86_64-unknown-linux-gnu", "tar.gz"),
    ("linux", "arm64", ".tar.gz"): ("aarch64-unknown-linux-gnu", "tar.gz"),
    ("macos", "arm64", ".tar.gz"): ("aarch64-apple-darwin", "tar.gz"),
    ("macos", "x64", ".tar.gz"): ("x86_64-apple-darwin", "tar.gz"),
    ("windows", "x64", ".zip"): ("x86_64-pc-windows-msvc", "zip"),
}

FILENAME_RE = re.compile(
    r"^open-interview-rune-v?(?P<ver>[^-]+(?:-[a-z0-9.]+)?)-(?P<os>linux|macos|windows)-(?P<arch>x64|arm64)(?P<ext>\.tar\.gz|\.zip)$"
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_manifest(
    artifacts_dir: Path,
    version: str,
    channel: str,
    base_url: str,
    notes: str,
    min_updater_version: str = "0.1.0",
) -> dict:
    clean_ver = version.lstrip("v")
    if not SEMVER_RE.match(clean_ver):
        raise ValueError(f"Invalid semver version: {version!r}")
    if channel not in {"stable", "beta", "nightly"}:
        raise ValueError(f"Invalid channel: {channel!r}")

    targets: dict[str, dict] = {}
    for path in sorted(artifacts_dir.rglob("*")):
        if not path.is_file():
            continue
        m = FILENAME_RE.match(path.name)
        if not m:
            continue
        key = (m.group("os"), m.group("arch"), m.group("ext"))
        if key not in PLATFORM_MAP:
            continue
        triple, archive_kind = PLATFORM_MAP[key]
        targets[triple] = {
            "url": f"{base_url.rstrip('/')}/{path.name}",
            "sha256": sha256_file(path),
            "size_bytes": path.stat().st_size,
            "archive_kind": archive_kind,
            "file_name": path.name,
        }

    if not targets:
        raise ValueError(f"No recognized release archives found under {artifacts_dir}")

    return {
        "schema_version": 1,
        "version": clean_ver,
        "channel": channel,
        "published_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "release_notes": notes,
        "min_updater_version": min_updater_version,
        "targets": targets,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Open Interview Rune auto-updater manifest.")
    parser.add_argument("--artifacts-dir", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--channel", default="stable", choices=["stable", "beta", "nightly"])
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--notes", default="Automated Open Interview (Rune) release.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    manifest = build_manifest(
        artifacts_dir=args.artifacts_dir,
        version=args.version,
        channel=args.channel,
        base_url=args.base_url,
        notes=args.notes,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote manifest {args.output} for {len(manifest['targets'])} target(s).")


if __name__ == "__main__":
    main()
