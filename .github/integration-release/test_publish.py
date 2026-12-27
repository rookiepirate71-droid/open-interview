"""Unit tests for .github/integration-release/publish.py."""

from __future__ import annotations

import copy
import html
import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

MODULE_PATH = Path(__file__).with_name("publish.py")
SPEC = importlib.util.spec_from_file_location("publish", MODULE_PATH)
assert SPEC and SPEC.loader
publish = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publish)

SHA_A = "a" * 40
SHA_B = "b" * 40
SHA_C = "c" * 40
RUN_ID = "123456789"
CURRENT_RUN_ID = "987654321"


def make_pr(
    *,
    number: int = 21,
    sha: str = SHA_A,
    title: str = "feat(voice): Record the merged voice baseline",
    body: str | None = "",
    base_ref: str = publish.BRANCH,
    base_repo: str = publish.REPO,
    merged_at: str | None = "2026-12-26T19:18:44Z",
) -> dict:
    return {
        "number": number,
        "merge_commit_sha": sha,
        "title": title,
        "body": body,
        "merged_at": merged_at,
        "base": {"ref": base_ref, "repo": {"full_name": base_repo}},
    }


def make_run(
    *,
    run_id: int = 123456789,
    sha: str = SHA_A,
    event: str = "push",
    status: str = "completed",
    conclusion: str = "success",
    path: str = publish.CI_PATH,
    name: str = publish.CI_NAME,
    head_branch: str = publish.BRANCH,
    repo: str = publish.REPO,
    head_repo: str = publish.REPO,
    display_title: str | None = None,
    check_suite_id: int = 500,
) -> dict:
    return {
        "id": run_id,
        "head_sha": sha,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "path": path,
        "name": name,
        "head_branch": head_branch,
        "repository": {"full_name": repo},
        "head_repository": {"full_name": head_repo},
        "display_title": display_title or f"CI for {sha}",
        "check_suite_id": check_suite_id,
    }


def make_jobs(names=None, *, status="completed", conclusion="success") -> list[dict]:
    if names is None:
        names = sorted(publish.REQUIRED_JOBS)
    return [
        {"name": name, "status": status, "conclusion": conclusion}
        for name in names
    ]


class FakeGitHub:
    """In-memory mock for publish.api calls."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict | None]] = []
        self.prs: list[dict] = [make_pr()]
        self.runs: dict[str, dict] = {
            RUN_ID: make_run(),
            CURRENT_RUN_ID: make_run(
                run_id=int(CURRENT_RUN_ID),
                path=publish.SELF_PATH,
                name="Integration prerelease",
                check_suite_id=999,
            ),
        }
        self.jobs: list[dict] = make_jobs()
        self.sha_runs: list[dict] = []
        self.check_runs: list[dict] = [
            {
                "name": "Workers Builds: open-interview",
                "status": "completed",
                "conclusion": "failure",
                "app": {"slug": publish.CLOUDFLARE_APP_SLUG},
                "check_suite": {"id": 111},
            }
        ]
        self.tag_refs: list[dict] = []
        self.releases: dict[str, dict] = {}
        self.latest_tag: str = "v0.2.0-rune"

    def __call__(self, path: str, *, paginate: bool = False, payload: dict | None = None):
        self.calls.append((path, copy.deepcopy(payload)))
        if path.startswith("commits/") and "/pulls" in path:
            return [self.prs] if paginate else self.prs
        if path.startswith("actions/runs/") and "/jobs" in path:
            body = {"total_count": len(self.jobs), "jobs": self.jobs}
            return [body] if paginate else body
        if path.startswith("actions/runs?head_sha="):
            body = {"total_count": len(self.sha_runs), "workflow_runs": self.sha_runs}
            return [body] if paginate else body
        if path.startswith("actions/runs/"):
            rid = path.removeprefix("actions/runs/")
            return self.runs[rid]
        if path.startswith("commits/") and "/check-runs" in path:
            body = {"total_count": len(self.check_runs), "check_runs": self.check_runs}
            return [body] if paginate else body
        if path.startswith("git/matching-refs/tags/"):
            prefix = f"refs/{path.removeprefix('git/matching-refs/')}"
            return [r for r in self.tag_refs if r["ref"].startswith(prefix)]
        if path.startswith("releases/tags/"):
            tag = path.removeprefix("releases/tags/")
            if tag not in self.releases:
                raise subprocess.CalledProcessError(1, "gh")
            return self.releases[tag]
        if path == "releases/latest":
            return {"tag_name": self.latest_tag}
        if path == "releases" and payload is not None:
            tag = payload["tag_name"]
            self.tag_refs.append({
                "ref": f"refs/tags/{tag}",
                "object": {"type": "commit", "sha": payload["target_commitish"]},
            })
            self.releases[tag] = {
                "tag_name": tag,
                "prerelease": payload["prerelease"],
                "draft": payload["draft"],
                "assets": [],
            }
            return self.releases[tag]
        raise AssertionError(f"Unexpected API call: {path}")


class FirstParentTagTests(unittest.TestCase):
    def _init_repo(self, root: Path) -> tuple[str, str, str]:
        def git(*args: str, cwd: Path = root) -> str:
            return subprocess.check_output(
                ["git", *args], cwd=cwd, text=True
            ).strip()

        git("init", "-b", publish.BRANCH)
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.com")

        def commit(msg: str, filename: str) -> str:
            (root / filename).write_text(msg, encoding="utf-8")
            git("add", filename)
            git("commit", "-m", msg)
            return git("rev-parse", "HEAD")

        c1 = commit("first", "a.txt")
        git("checkout", "-b", "feature")
        commit("side-1", "side1.txt")
        commit("side-2", "side2.txt")
        git("checkout", publish.BRANCH)
        git("merge", "--no-ff", "feature", "-m", "merge feature")
        c2 = git("rev-parse", "HEAD")
        c3 = commit("third", "c.txt")
        return c1, c2, c3

    def test_first_parent_numbering_is_invariant_for_backfills(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            c1, c2, c3 = self._init_repo(root)
            side = subprocess.check_output(
                ["git", "rev-parse", "feature"], cwd=root, text=True
            ).strip()

            old_cwd = Path.cwd()
            try:
                import os
                os.chdir(root)
                self.assertEqual(publish.first_parent_tag(c1), "integration-000001")
                self.assertEqual(publish.first_parent_tag(c2), "integration-000002")
                self.assertEqual(publish.first_parent_tag(c3), "integration-000003")
                with self.assertRaisesRegex(ValueError, "outside integration first-parent"):
                    publish.first_parent_tag(side)
            finally:
                import os
                os.chdir(old_cwd)

    def test_rejects_shallow_repository(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            origin = Path(tmp) / "origin"
            origin.mkdir()
            _, _, c3 = self._init_repo(origin)
            shallow = Path(tmp) / "shallow"
            subprocess.check_call(
                ["git", "clone", "--depth", "1", origin.as_uri(), str(shallow)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            import os
            old_cwd = Path.cwd()
            try:
                os.chdir(shallow)
                with self.assertRaisesRegex(ValueError, "Full integration history required"):
                    publish.first_parent_tag(c3)
            finally:
                os.chdir(old_cwd)


class ReleaseNoteTests(unittest.TestCase):
    def test_explicit_release_note_wins_and_is_single_line(self) -> None:
        pr = make_pr(
            title="feat: ignored title",
            body="Summary\nRelease note:   Share offline Tiny captions.\nSecond line ignored\n",
        )
        self.assertEqual(publish.change_summary(pr), "Share offline Tiny captions.")

    def test_falls_back_to_stripped_conventional_title(self) -> None:
        pr = make_pr(title="fix(audio)!: Stop duplicate playback", body="")
        self.assertEqual(publish.change_summary(pr), "Stop duplicate playback")

    def test_blank_release_note_falls_back_to_title(self) -> None:
        pr = make_pr(title="chore: Clean up docs", body="Release note:    \nMore text")
        self.assertEqual(publish.change_summary(pr), "Clean up docs")

    def test_escapes_html_markdown_mentions_autolinks_and_bidi(self) -> None:
        pr = make_pr(
            body=(
                "Release note: \u202e<script>alert(1)</script> @all #123 "
                "[link](https://evil.test) **bold** www.example.com"
            )
        )
        summary = publish.change_summary(pr)
        self.assertNotIn("\u202e", summary)
        self.assertNotIn("<", summary)
        self.assertNotIn(">", summary)
        self.assertNotIn("@", summary)
        self.assertNotIn("#123", summary)
        self.assertIn("&#35;123", summary)
        self.assertNotIn("[", summary)
        self.assertNotIn("(", summary)
        self.assertNotIn("https://", summary)
        self.assertNotIn("**", summary)
        self.assertNotIn("www.", summary)
        self.assertEqual(
            html.unescape(summary),
            "<script>alert(1)</script> @all #123 [link](https://evil.test) **bold** www.example.com",
        )

    def test_escapes_leading_markdown_list_markers(self) -> None:
        self.assertTrue(publish.change_summary(make_pr(title="- item")).startswith("&#45;"))
        self.assertTrue(publish.change_summary(make_pr(title="---")).startswith("&#45;"))
        self.assertEqual(publish.change_summary(make_pr(title="12. Fix bug")), "12&#46; Fix bug")

    def test_truncates_to_400_chars_before_escaping(self) -> None:
        pr = make_pr(body="Release note: " + ("<>" * 300))
        summary = publish.change_summary(pr)
        # 400 raw chars of '<' and '>' each expand to a complete 5-char entity '&#60;' / '&#62;'
        self.assertEqual(len(summary), 400 * 5)
        self.assertFalse(summary.endswith("&"))


class VerifyAndPublishTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fake = FakeGitHub()

    def _run_publish(self, **kwargs):
        buf = io.StringIO()
        with (
            mock.patch.object(publish, "api", self.fake),
            mock.patch.object(publish, "first_parent_tag", return_value="integration-000043"),
            redirect_stdout(buf),
        ):
            result = publish.publish(
                kwargs.pop("sha", SHA_A),
                kwargs.pop("run_id", RUN_ID),
                **kwargs,
            )
        return result, buf.getvalue()

    def test_publishes_source_only_prerelease_excluding_cloudflare_failure(self) -> None:
        url, out = self._run_publish(current_run_id=CURRENT_RUN_ID)
        self.assertEqual(url, f"{publish.URL}/releases/tag/integration-000043")
        self.assertIn(url, out)
        posts = [payload for path, payload in self.fake.calls if path == "releases"]
        self.assertEqual(len(posts), 1)
        payload = posts[0]
        self.assertEqual(payload["tag_name"], "integration-000043")
        self.assertEqual(payload["target_commitish"], SHA_A)
        self.assertTrue(payload["prerelease"])
        self.assertFalse(payload["draft"])
        self.assertEqual(payload["make_latest"], "false")
        self.assertIn("source code only", payload["body"])
        self.assertIn("does not include an installer", payload["body"])
        self.assertIn(f"/pull/21", payload["body"])
        self.assertIn(f"/actions/runs/{RUN_ID}", payload["body"])
        self.assertIn(SHA_A, payload["body"])

    def test_preview_does_not_create_release(self) -> None:
        result, out = self._run_publish(preview=True, current_run_id=CURRENT_RUN_ID)
        self.assertIsNone(result)
        self.assertFalse(any(path == "releases" for path, _ in self.fake.calls))
        parsed = json.loads(out)
        self.assertEqual(parsed["tag_name"], "integration-000043")
        self.assertTrue(parsed["prerelease"])
        self.assertEqual(parsed["make_latest"], "false")

    def test_idempotent_when_matching_prerelease_already_exists(self) -> None:
        self.fake.tag_refs = [
            {"ref": "refs/tags/integration-000043", "object": {"type": "commit", "sha": SHA_A}}
        ]
        self.fake.releases["integration-000043"] = {
            "tag_name": "integration-000043",
            "prerelease": True,
            "draft": False,
            "assets": [],
        }
        url, out = self._run_publish(current_run_id=CURRENT_RUN_ID)
        self.assertEqual(url, f"{publish.URL}/releases/tag/integration-000043")
        self.assertIn("Already published", out)
        self.assertFalse(any(path == "releases" for path, _ in self.fake.calls))

    def test_fails_on_conflicting_tag_sha(self) -> None:
        self.fake.tag_refs = [
            {"ref": "refs/tags/integration-000043", "object": {"type": "commit", "sha": SHA_B}}
        ]
        with self.assertRaisesRegex(ValueError, "Conflicting tag"):
            self._run_publish(current_run_id=CURRENT_RUN_ID)

    def test_fails_on_annotated_tag(self) -> None:
        self.fake.tag_refs = [
            {"ref": "refs/tags/integration-000043", "object": {"type": "tag", "sha": SHA_A}}
        ]
        with self.assertRaisesRegex(ValueError, "Conflicting tag"):
            self._run_publish(current_run_id=CURRENT_RUN_ID)

    def test_fails_if_existing_release_has_assets_or_is_stable(self) -> None:
        self.fake.tag_refs = [
            {"ref": "refs/tags/integration-000043", "object": {"type": "commit", "sha": SHA_A}}
        ]
        for bad in (
            {"prerelease": False, "draft": False, "assets": []},
            {"prerelease": True, "draft": True, "assets": []},
            {"prerelease": True, "draft": False, "assets": [{"name": "app.exe"}]},
        ):
            self.fake.releases["integration-000043"] = {"tag_name": "integration-000043", **bad}
            with self.assertRaisesRegex(ValueError, "Expected a published source-only prerelease"):
                self._run_publish(current_run_id=CURRENT_RUN_ID)

    def test_skips_non_pr_push_but_rejects_manual(self) -> None:
        self.fake.prs = []
        result, out = self._run_publish(manual=False)
        self.assertIsNone(result)
        self.assertIn("Skipping non-PR push", out)
        with self.assertRaisesRegex(ValueError, "No matching merged integration PR"):
            self._run_publish(manual=True)

    def test_ignores_pr_targeting_other_branch(self) -> None:
        self.fake.prs = [make_pr(base_ref="voice/02-personalization-research")]
        result, out = self._run_publish(manual=False)
        self.assertIsNone(result)
        self.assertIn("Skipping non-PR push", out)

    def test_rejects_fork_ci_run_and_wrong_workflow(self) -> None:
        self.fake.runs[RUN_ID] = make_run(head_repo="evil/open-interview")
        with self.assertRaisesRegex(ValueError, "fork"):
            self._run_publish()

        self.fake.runs[RUN_ID] = make_run(path=".github/workflows/other.yml")
        with self.assertRaisesRegex(ValueError, "Expected CI workflow"):
            self._run_publish()

        self.fake.runs[RUN_ID] = make_run(head_branch="main")
        with self.assertRaisesRegex(ValueError, "Expected CI run on"):
            self._run_publish()

    def test_run_name_can_include_only_the_verified_commit(self) -> None:
        # The REST response for push run 52015973933 returned the rendered run-name.
        self.fake.runs[RUN_ID] = make_run(name=f"{publish.CI_NAME} ({SHA_A})")
        _, output = self._run_publish(preview=True)
        self.assertEqual(json.loads(output)["target_commitish"], SHA_A)
        self.fake.runs[RUN_ID] = make_run(name=f"{publish.CI_NAME} ({SHA_B})")
        with self.assertRaisesRegex(ValueError, "Expected CI workflow name"):
            self._run_publish(preview=True)

    def test_rejects_missing_or_failed_job(self) -> None:
        self.fake.jobs = make_jobs(["rust", "voice"])
        with self.assertRaisesRegex(ValueError, "missing required jobs"):
            self._run_publish()

        self.fake.jobs = make_jobs()
        self.fake.jobs[0]["conclusion"] = "skipped"
        with self.assertRaisesRegex(ValueError, "CI job did not succeed"):
            self._run_publish()

    def test_rejects_non_cloudflare_failed_check_run_but_ignores_self(self) -> None:
        self.fake.check_runs.append({
            "name": "Publish source-only prerelease",
            "status": "in_progress",
            "conclusion": None,
            "app": {"slug": "github-actions"},
            "check_suite": {"id": 999},
        })
        url, _ = self._run_publish(current_run_id=CURRENT_RUN_ID)
        self.assertIsNotNone(url)

        self.fake.check_runs.append({
            "name": "security-scan",
            "status": "completed",
            "conclusion": "failure",
            "app": {"slug": "github-actions"},
            "check_suite": {"id": 777},
        })
        with self.assertRaisesRegex(ValueError, "Non-Cloudflare check run did not succeed"):
            self._run_publish(current_run_id=CURRENT_RUN_ID)

    def test_only_unambiguous_other_target_replay_is_separate(self) -> None:
        self.fake.runs[RUN_ID]["workflow_id"] = 42
        title = f"{publish.CI_NAME} ({SHA_C})"
        replay = make_run(
            run_id=200, event="workflow_dispatch", display_title=title,
            name=title, conclusion="failure", check_suite_id=600,
        )
        replay["workflow_id"] = 42
        check = {
            "name": "voice", "head_sha": SHA_A, "status": "completed",
            "conclusion": "failure", "app": {"slug": "github-actions"},
            "check_suite": {"id": 600},
        }
        self.fake.sha_runs = [replay]
        self.fake.check_runs = [check]
        self._run_publish(preview=True)

        del self.fake.runs[RUN_ID]["workflow_id"]
        with self.assertRaisesRegex(ValueError, "did not succeed"):
            self._run_publish(preview=True)
        self.fake.runs[RUN_ID]["workflow_id"] = 42

        for change in (
            {"display_title": title + " extra", "name": publish.CI_NAME},
            {"event": "push"}, {"path": "other.yml"}, {"head_branch": "main"},
            {"repository": None}, {"head_repository": {"full_name": "fork/repo"}},
            {"workflow_id": None}, {"workflow_id": 43}, {"head_sha": SHA_C},
            {"check_suite_id": 601}, {"check_suite_id": None}, {"name": "other"},
            {"id": int(RUN_ID)}, {"id": None},
        ):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "did not succeed"):
                self.fake.sha_runs = [replay | change]
                self._run_publish(preview=True)

        for target in (SHA_A, SHA_C[:7], SHA_C.upper(), SHA_C + "0", ""):
            bad_title = f"{publish.CI_NAME} ({target})"
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, "did not succeed"):
                self.fake.sha_runs = [dict(replay, display_title=bad_title, name=bad_title)]
                self._run_publish(preview=True)

        self.fake.sha_runs = [dict(
            replay, display_title=f"{publish.CI_NAME} ({SHA_A})", name=publish.CI_NAME,
        )]
        self.fake.check_runs = [dict(check, status="in_progress", conclusion=None)]
        with self.assertRaisesRegex(ValueError, "did not succeed"):
            self._run_publish(preview=True)
        self.fake.check_runs = [check]

        self.fake.sha_runs = [replay, dict(replay, id=201, event="push")]
        with self.assertRaisesRegex(ValueError, "did not succeed"):
            self._run_publish(preview=True)

        self.fake.sha_runs = [replay]
        for change in (
            {"app": {"slug": "other"}}, {"head_sha": SHA_C}, {"check_suite": {}},
            {"check_suite": {"id": 700}, "status": "in_progress", "conclusion": None},
        ):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "did not succeed"):
                self.fake.check_runs = [check | change]
                self._run_publish(preview=True)

    def test_manual_workflow_dispatch_replay_binds_exact_sha_and_supersedes_old_ci(self) -> None:
        self.fake.runs["200"] = make_run(
            run_id=200,
            sha=SHA_C,  # branch tip at dispatch time
            event="workflow_dispatch",
            display_title=f"Voice and privacy ({SHA_A})",
            check_suite_id=600,
        )
        self.fake.sha_runs = [
            {
                "id": 100,
                "path": publish.CI_PATH,
                "check_suite_id": 500,
            }
        ]
        self.fake.check_runs.append({
            "name": "rust",
            "status": "completed",
            "conclusion": "failure",
            "app": {"slug": "github-actions"},
            "check_suite": {"id": 500},
        })

        # Automatic mode must reject workflow_dispatch CI runs.
        with self.assertRaisesRegex(ValueError, "Unsupported CI trigger event"):
            self._run_publish(manual=False, run_id="200")

        # Manual mode succeeds because run 200 binds SHA_A and supersedes earlier CI run 100.
        url, _ = self._run_publish(manual=True, run_id="200", current_run_id=CURRENT_RUN_ID)
        self.assertEqual(url, f"{publish.URL}/releases/tag/integration-000043")

        # Wrong SHA in display_title must fail closed.
        self.fake.runs["200"] = make_run(
            run_id=200,
            sha=SHA_C,
            event="workflow_dispatch",
            display_title=f"Voice and privacy ({SHA_B})",
            check_suite_id=600,
        )
        with self.assertRaisesRegex(ValueError, "does not contain exact merge SHA"):
            self._run_publish(manual=True, run_id="200", current_run_id=CURRENT_RUN_ID)

    def test_manual_dispatch_does_not_ignore_later_failed_ci_run(self) -> None:
        self.fake.runs["200"] = make_run(
            run_id=200,
            sha=SHA_C,
            event="workflow_dispatch",
            display_title=f"Voice and privacy ({SHA_A})",
            check_suite_id=600,
        )
        self.fake.sha_runs = [
            {
                "id": 300,
                "path": publish.CI_PATH,
                "check_suite_id": 700,
            }
        ]
        self.fake.check_runs.append({
            "name": "rust",
            "status": "completed",
            "conclusion": "failure",
            "app": {"slug": "github-actions"},
            "check_suite": {"id": 700},
        })
        with self.assertRaisesRegex(ValueError, "Non-Cloudflare check run did not succeed"):
            self._run_publish(manual=True, run_id="200", current_run_id=CURRENT_RUN_ID)


if __name__ == "__main__":
    unittest.main()
