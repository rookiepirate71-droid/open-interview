#!/usr/bin/env python3
"""Locally validate GitHub Actions CI and Release workflow templates for Open Interview (Rune)."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

import yaml

SCRIPT_DIR = Path(__file__).resolve().parent
RUNE_DIR = SCRIPT_DIR.parent
REPO_DIR = RUNE_DIR.parent
TEMPLATES_DIR = RUNE_DIR / "ci-templates"

SCRIPT_REF_RE = re.compile(r"(?:rune-desktop/)?(?:apps/desktop/)?scripts/[A-Za-z0-9._-]+\.(?:sh|py|ps1)")


def validate_workflow(path: Path) -> dict:
    raw = path.read_text(encoding="utf-8")
    doc = yaml.safe_load(raw)
    assert isinstance(doc, dict), f"{path.name}: top-level YAML is not a mapping"
    assert "name" in doc and isinstance(doc["name"], str), f"{path.name}: missing name"
    # PyYAML 1.1 parses bare `on:` as boolean True
    assert ("on" in doc or True in doc), f"{path.name}: missing trigger `on:` block"
    jobs = doc.get("jobs")
    assert isinstance(jobs, dict) and len(jobs) >= 1, f"{path.name}: missing jobs"

    job_ids = set(jobs.keys())
    referenced_scripts: set[str] = set()
    for jid, jdef in jobs.items():
        assert isinstance(jdef, dict), f"{path.name}: job {jid} not a mapping"
        assert "runs-on" in jdef, f"{path.name}: job {jid} missing runs-on"
        needs = jdef.get("needs", [])
        if isinstance(needs, str):
            needs = [needs]
        for dep in needs:
            assert dep in job_ids, f"{path.name}: job {jid} depends on unknown job {dep}"
        steps = jdef.get("steps", [])
        assert isinstance(steps, list) and len(steps) >= 1, f"{path.name}: job {jid} has no steps"
        for st in steps:
            run_body = st.get("run", "") if isinstance(st, dict) else ""
            for match in SCRIPT_REF_RE.findall(run_body):
                referenced_scripts.add(match)

    # Verify every referenced script exists relative to repo root or rune-desktop
    missing_scripts = []
    for ref in sorted(referenced_scripts):
        p1 = REPO_DIR / ref
        p2 = RUNE_DIR / ref
        if not p1.is_file() and not p2.is_file():
            missing_scripts.append(ref)
    assert not missing_scripts, f"{path.name}: missing scripts referenced: {missing_scripts}"

    return {
        "file": path.name,
        "workflow_name": doc["name"],
        "job_count": len(jobs),
        "jobs": list(jobs.keys()),
        "referenced_scripts": sorted(referenced_scripts),
        "valid": True,
    }


def main() -> None:
    results = []
    for name in ["rune-desktop-ci.yml", "rune-desktop-release.yml"]:
        results.append(validate_workflow(TEMPLATES_DIR / name))

    # Syntax-check all shell and Python scripts
    for sh in [
        RUNE_DIR / "apps/desktop/scripts/package-linux.sh",
        RUNE_DIR / "apps/desktop/scripts/package-macos.sh",
        RUNE_DIR / "scripts/install-github-workflows.sh",
    ]:
        subprocess.run(["bash", "-n", str(sh)], check=True)
    for py in [
        RUNE_DIR / "apps/desktop/scripts/build-release-manifest.py",
        RUNE_DIR / "scripts/verify-e2e-self-update.py",
    ]:
        subprocess.run([sys.executable, "-m", "py_compile", str(py)], check=True)

    print(json.dumps({"workflows_validated": results, "all_valid": True}, indent=2))


if __name__ == "__main__":
    main()
