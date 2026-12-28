# Windows chooser

GitHub Pages serves the root of gh-pages (legacy build, voice-voice.online).
The latest successful build checked was c23dce69a8491fbf762bb8f1ff93f64120dd0995.
The integration branch's site/index.html is a different site. Never copy it over Pages.

## Stage locally

From the repository root with Python 3.12, uv and Chrome installed, use a new directory each time.

```sh
git fetch origin gh-pages
preview=$(mktemp -d)
git worktree add --detach "$preview" origin/gh-pages
uv run --with matplotlib==3.11.2 python site/chooser/stage.py "$preview"
git -C "$preview" diff --check
git -C "$preview" diff --stat
uv run --with matplotlib==3.11.2 --with playwright==1.66.1 python site/chooser/check.py "$preview"
```

The home and desktop hashes and the full asset manifest guard against drift. Inspect upstream changes before updating it.
Review desktop.html#install and both screenshots in the system temporary directory. The browser fixture
is synthetic and stays in memory.

## Data gates

Results for dcde6ea are historical. Wait for matched post-#70 Windows archives and results before replacing this baseline.
Keep each app null until a reviewer confirms the public Windows x64 ZIP, downloads it
without credentials, checks its SHA-256 against the approved artifact and tests extraction
and launch. Then supply url (versioned repository release asset), sha256 (lowercase hex)
and verified (true). The generator checks format and attestation, not network availability.

Reproduce the revised snapshot with `python3 site/chooser/import_run.py results.json revision.json rune.html blood.html`
and compare stdout with data.json. Keep all private inputs outside the tree.
The importer checks the ZIP bytes and contents, executable identities, speech failures and
summary statistics. It excludes speech timings. The strict test failed on the second
answer in every measured attempt for both apps. Routing success does not establish
recognition accuracy. Review the warning, run link, hardware and build IDs in chooser.html
when changing runs. Follow [the comparison protocol](../../docs/desktop-comparison.md).
Charts use a zero baseline with exact values in HTML.

## Publication and rollback

Hold until explicit approval. Recheck GitHub Pages settings, latest successful build
and remote head. Restage on that exact commit. Confirm only desktop.html (chooser), index.html (legacy bookmarks)
and their two manifest entries changed. Check legacy assets, checksums, docs, dashboard, CNAME and .nojekyll.
Submit those three files as a separate single-commit Pages change for review.
Merging to gh-pages publishes immediately. Record the old and new SHAs.
Verify the successful Pages build matches the new SHA and smoke-test the custom domain,
downloads and hashes. On failure revert the publication commit via reviewed PR on
gh-pages, preserving later changes. Verify the rollback build and legacy links again.
