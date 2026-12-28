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

Run 52261838782 tested merge 04608a78 with PR head 5c899b2. The source in measurements.json
and the checkout log identify the merge. Use only that run’s windows-pair-1 for this snapshot.
Keep each app null until a reviewer confirms the public Windows x64 ZIP, downloads it
without credentials, checks its SHA-256 against the approved artifact and tests extraction
and launch. Then supply url (versioned repository release asset), sha256 (lowercase hex)
and verified (true). The generator checks format and attestation, not network availability.

Download the private artifact outside the repository and compare the generated JSON.

```sh
pair=$(mktemp -d)
gh run download 52261838782 --name windows-pair-1 --dir "$pair"
python3 site/chooser/import_run.py "$pair" > "$pair/generated.json"
cmp "$pair/generated.json" site/chooser/data.json
python3 site/chooser/check_import.py "$pair"
```

The importer reads measurements.json plus the rune/ and blood/ ZIPs and checksum files.
It checks the voice2voice EXEs against each speech header and headless sample group.
The workflow can succeed when one named voice passes. Overall strict recognition failed.
Default and David each passed zero of five exact trials per app. Zira passed all five.
Speech timing is excluded. Review the per-answer tests and explanatory copy together
before changing the pinned run.

The ebbe1ff snapshot and its checksums are preserved separately in history/ebbe1ff.json.
For that run only, use import_run.py from eb62fd7 with measurements, inference JSONL,
site JSON, Rune HTML and Blood HTML in that order. Its single-voice results never enter
the current comparison.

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
