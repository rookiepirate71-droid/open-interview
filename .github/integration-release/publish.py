"""Publish a verified source-only prerelease for an integration PR merge.

Uses only the Python standard library, git, and gh.
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
import os
import re
import subprocess
import sys
import unicodedata

REPO = "rookiepirate71-droid/open-interview"
BRANCH = "qualia/duplex-live-integration-20261202"
URL = f"https://github.com/{REPO}"
CI_PATH = ".github/workflows/voice.yml"
CI_NAME = "Voice and privacy"
SELF_PATH = ".github/workflows/integration-release.yml"
CLOUDFLARE_APP_SLUG = "cloudflare-workers-and-pages"
REQUIRED_JOBS = frozenset({
    "rust",
    "voice",
    "web (test)",
    "web (test:orb)",
    "web (test:cards)",
})
SHA_RE = re.compile(r"[a-f0-9]{40}")
RUN_ID_RE = re.compile(r"[1-9][0-9]*")
CONVENTIONAL_PREFIX_RE = re.compile(r"^[a-z]+(?:\([^)]+\))?!?:\s+")
RELEASE_NOTE_RE = re.compile(r"(?im)^release note:[ \t]*(.+)$")
UNSAFE_CHAR_RE = re.compile(r"[<>&@#\[\]()*_~`:/!|\\{}=$^%+\"]")
LEADING_BULLET_RE = re.compile(r"^[-+]")
LEADING_ORDERED_RE = re.compile(r"^(\d+)\.(?=\s|$)")
WWW_RE = re.compile(r"\bwww\.", re.IGNORECASE)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def api(path: str, *, paginate: bool = False, payload: dict | None = None):
    args = ["gh", "api", f"repos/{REPO}/{path}"]
    if paginate:
        args.extend(["--paginate", "--slurp"])
    if payload is not None:
        args.extend(["--method", "POST", "--input", "-"])
    output = subprocess.check_output(
        args,
        input=json.dumps(payload) if payload is not None else None,
        text=True,
    )
    return json.loads(output)


def first_parent_tag(sha: str, integration_ref: str = "HEAD") -> str:
    shallow = subprocess.check_output(
        ["git", "rev-parse", "--is-shallow-repository"], text=True
    ).strip()
    require(shallow == "false", "Full integration history required")
    history = subprocess.check_output(
        ["git", "rev-list", "--first-parent", "--reverse", integration_ref],
        text=True,
    ).splitlines()
    require(sha in history, "Merge is outside integration first-parent history")
    return f"integration-{history.index(sha) + 1:06d}"


def merged_pr(sha: str) -> dict | None:
    pages = api(f"commits/{sha}/pulls?per_page=100", paginate=True)
    matches = [
        pr
        for page in pages
        for pr in page
        if pr.get("merged_at")
        and pr.get("merge_commit_sha") == sha
        and (pr.get("base") or {}).get("ref") == BRANCH
        and ((pr.get("base") or {}).get("repo") or {}).get("full_name") == REPO
    ]
    require(len(matches) <= 1, "Ambiguous merged PR for commit")
    return matches[0] if matches else None


def _html_escape_match(match: re.Match[str]) -> str:
    ch = match.group(0)
    return f"&#{ord(ch)};"


def escape_note_text(text: str) -> str:
    text = UNSAFE_CHAR_RE.sub(_html_escape_match, text)
    text = WWW_RE.sub(lambda m: f"{m.group(0)[:-1]}&#46;", text)
    text = LEADING_BULLET_RE.sub(_html_escape_match, text)
    text = LEADING_ORDERED_RE.sub(r"\1&#46;", text)
    return text


def change_summary(pr: dict) -> str:
    # Accept one plain-text line. Never evaluate PR text or copy a whole PR body.
    note = RELEASE_NOTE_RE.search(pr.get("body") or "")
    title = CONVENTIONAL_PREFIX_RE.sub("", pr.get("title") or "")
    text = note.group(1) if note and note.group(1).strip() else title
    text = "".join(c if unicodedata.category(c)[0] != "C" else " " for c in text)
    text = " ".join(text.split())[:400]
    require(bool(text), "Missing release summary")
    return escape_note_text(text)


def release_data(tag: str, sha: str, pr: dict, run_id: str) -> dict:
    number = int(pr["number"])
    body = (
        f"## What changed\n\n{change_summary(pr)}\n\n"
        "This preview includes source code only. It does not include an installer "
        "or update your installed Windows app.\n\n"
        f"[Pull request #{number}]({URL}/pull/{number}) · "
        f"[Verified checks]({URL}/actions/runs/{run_id}) · "
        f"[Commit `{sha}`]({URL}/commit/{sha})"
    )
    return {
        "tag_name": tag,
        "target_commitish": sha,
        "name": f"Open Interview {tag}",
        "body": body,
        "draft": False,
        "prerelease": True,
        "make_latest": "false",
    }


def _verify_run_sha_binding(run: dict, sha: str, manual: bool) -> str:
    event = run.get("event")
    if event == "push":
        require(run.get("head_sha") == sha, "CI run head_sha does not match merge SHA")
        return event
    if manual and event == "workflow_dispatch":
        display_title = str(run.get("display_title") or "")
        pattern = re.compile(rf"(?<![a-f0-9]){re.escape(sha)}(?![a-f0-9])")
        require(
            bool(pattern.search(display_title)),
            "Manual CI replay run display_title does not contain exact merge SHA",
        )
        return event
    raise ValueError(f"Unsupported CI trigger event: {event!r}")


def _workflow_runs_for_sha(sha: str) -> list[dict]:
    pages = api(f"actions/runs?head_sha={sha}&per_page=100", paginate=True)
    return [run for page in pages for run in page.get("workflow_runs", [])]


def _other_target_replay(run: dict, sha: str, ci_run: dict) -> bool:
    # GitHub records the dispatch ref tip as head_sha. voice.yml names the
    # actual checkout from inputs.sha and verifies it in every job.
    workflow_id = ci_run.get("workflow_id")
    title = run.get("display_title")
    if not isinstance(title, str):
        return False
    match = re.fullmatch(rf"{re.escape(CI_NAME)} \(({SHA_RE.pattern})\)", title)
    return bool(
        match and match[1] != sha
        and type(workflow_id) is int and workflow_id > 0
        and type(run.get("workflow_id")) is int and run["workflow_id"] == workflow_id
        and type(run.get("id")) is int and run["id"] > 0 and run["id"] != ci_run["id"]
        and run.get("event") == "workflow_dispatch"
        and run.get("path") == CI_PATH
        and run.get("name") in (CI_NAME, title)
        and run.get("head_branch") == BRANCH
        and run.get("head_sha") == sha
        and (run.get("repository") or {}).get("full_name") == REPO
        and (run.get("head_repository") or {}).get("full_name") == REPO
        and run.get("check_suite_id") != ci_run.get("check_suite_id")
    )


def _verify_other_check_runs(
    sha: str,
    ci_run: dict,
    manual: bool,
    current_run_id: str | None,
) -> None:
    self_suite_ids: set[int] = set()
    if current_run_id is not None:
        require(bool(RUN_ID_RE.fullmatch(current_run_id)), "Expected a numeric current run ID")
        current_run = api(f"actions/runs/{current_run_id}")
        if current_run.get("check_suite_id") is not None:
            self_suite_ids.add(int(current_run["check_suite_id"]))

    superseded_suite_ids: set[int] = set()
    ci_event = ci_run.get("event")
    ci_run_num = int(ci_run["id"])
    runs = _workflow_runs_for_sha(sha)
    suite_counts = Counter(run.get("check_suite_id") for run in runs)
    replay_suites: set[int] = set()
    for wr in runs:
        suite_id = wr.get("check_suite_id")
        if suite_id is None:
            continue
        if (
            type(suite_id) is int and suite_id > 0 and suite_counts[suite_id] == 1
            and _other_target_replay(wr, sha, ci_run)
        ):
            replay_suites.add(suite_id)
        if wr.get("path") == SELF_PATH:
            self_suite_ids.add(int(suite_id))
        elif (
            manual
            and ci_event == "workflow_dispatch"
            and wr.get("path") == CI_PATH
            and int(wr.get("id", 0)) < ci_run_num
        ):
            superseded_suite_ids.add(int(suite_id))

    pages = api(f"commits/{sha}/check-runs?per_page=100&filter=latest", paginate=True)
    check_runs = [cr for page in pages for cr in page.get("check_runs", [])]
    for cr in check_runs:
        app_slug = (cr.get("app") or {}).get("slug")
        if app_slug == CLOUDFLARE_APP_SLUG:
            continue
        suite_id = (cr.get("check_suite") or {}).get("id")
        if (
            app_slug == "github-actions" and type(suite_id) is int
            and suite_id in replay_suites and cr.get("head_sha") == sha
        ):
            continue
        if suite_id is not None and int(suite_id) in self_suite_ids:
            continue
        if suite_id is not None and int(suite_id) in superseded_suite_ids:
            continue
        name = cr.get("name") or "<unnamed>"
        require(
            cr.get("status") == "completed" and cr.get("conclusion") == "success",
            f"Non-Cloudflare check run did not succeed: {name} "
            f"({cr.get('status')}/{cr.get('conclusion')})",
        )


def verify_ci(
    sha: str,
    run_id: str,
    manual: bool,
    current_run_id: str | None = None,
) -> dict:
    run = api(f"actions/runs/{run_id}")
    require(int(run.get("id", 0)) == int(run_id), "CI run ID mismatch")
    require((run.get("repository") or {}).get("full_name") == REPO, "CI run repository mismatch")
    require(
        (run.get("head_repository") or {}).get("full_name") == REPO,
        "Refusing CI run from a fork",
    )
    require(run.get("path") == CI_PATH, f"Expected CI workflow {CI_PATH}")
    require(
        run.get("name") in (CI_NAME, f"{CI_NAME} ({sha})"),
        f"Expected CI workflow name {CI_NAME!r} or its exact SHA-qualified run name",
    )
    require(run.get("head_branch") == BRANCH, f"Expected CI run on {BRANCH}")
    require(run.get("status") == "completed", "CI run has not completed")
    require(run.get("conclusion") == "success", "CI run did not succeed")

    _verify_run_sha_binding(run, sha, manual)

    job_pages = api(f"actions/runs/{run_id}/jobs?per_page=100&filter=latest", paginate=True)
    jobs = [job for page in job_pages for job in page.get("jobs", [])]
    require(bool(jobs), "CI run contains no jobs")
    for job in jobs:
        job_name = job.get("name") or "<unnamed>"
        require(
            job.get("status") == "completed" and job.get("conclusion") == "success",
            f"CI job did not succeed: {job_name} ({job.get('status')}/{job.get('conclusion')})",
        )
    seen_jobs = {job.get("name") for job in jobs}
    missing = sorted(REQUIRED_JOBS - seen_jobs)
    require(not missing, f"CI run missing required jobs: {', '.join(missing)}")

    _verify_other_check_runs(sha, run, manual, current_run_id)
    return run


def existing(tag: str, sha: str) -> bool:
    refs = api(f"git/matching-refs/tags/{tag}")
    exact = [r["object"] for r in refs if r.get("ref") == f"refs/tags/{tag}"]
    if not exact:
        return False
    require(
        len(exact) == 1 and exact[0].get("type") == "commit" and exact[0].get("sha") == sha,
        "Conflicting tag. Refusing to change it",
    )
    release = api(f"releases/tags/{tag}")
    require(
        release.get("tag_name") == tag
        and release.get("prerelease") is True
        and release.get("draft") is False
        and release.get("assets") == [],
        "Expected a published source-only prerelease",
    )
    return True


def verify_not_latest(tag: str) -> None:
    latest = api("releases/latest")
    require(
        latest.get("tag_name") != tag,
        f"Prerelease {tag} unexpectedly became the latest release",
    )


def publish(
    sha: str,
    run_id: str,
    *,
    manual: bool = False,
    preview: bool = False,
    current_run_id: str | None = None,
    integration_ref: str = "HEAD",
) -> str | None:
    sha = sha.strip()
    run_id = run_id.strip()
    require(bool(SHA_RE.fullmatch(sha)), "Expected a full 40-character lowercase merge SHA")
    require(bool(RUN_ID_RE.fullmatch(run_id)), "Expected a numeric CI run ID")

    tag = first_parent_tag(sha, integration_ref=integration_ref)
    pr = merged_pr(sha)
    if not pr:
        require(not manual, "No matching merged integration PR for SHA")
        print("Skipping non-PR push")
        return None

    verify_ci(sha, run_id, manual, current_run_id=current_run_id)

    if existing(tag, sha):
        print(f"Already published {tag}")
        return f"{URL}/releases/tag/{tag}"

    data = release_data(tag, sha, pr, run_id)
    if preview:
        print(json.dumps(data, indent=2))
        return None

    api("releases", payload=data)
    require(existing(tag, sha), "Could not verify created release")
    verify_not_latest(tag)
    release_url = f"{URL}/releases/tag/{tag}"
    print(release_url)
    return release_url


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sha", default=os.environ.get("MERGE_SHA", ""))
    parser.add_argument("--ci-run-id", default=os.environ.get("CI_RUN_ID", ""))
    parser.add_argument("--current-run-id", default=os.environ.get("CURRENT_RUN_ID"))
    parser.add_argument("--integration-ref", default="HEAD")
    parser.add_argument("--manual", action="store_true")
    parser.add_argument("--preview", action="store_true")
    args = parser.parse_args(argv)

    current_run_id = args.current_run_id or None
    publish(
        args.sha,
        args.ci_run_id,
        manual=args.manual,
        preview=args.preview,
        current_run_id=current_run_id,
        integration_ref=args.integration_ref,
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1)
