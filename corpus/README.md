# Open Interview Quality Corpus

This folder holds the job-posting corpus for Q-01 and the rubric quality work
that depends on it.

## What is tracked

| Path | Tracked | Purpose |
| --- | --- | --- |
| `corpus/sources.json` | Yes | The allowlisted public job boards and category targets |
| `corpus/manifest.json` | Yes | Provenance, category, seniority, URL, retrieval date, SHA-256, and local text path for every posting |
| `corpus/adversarial/*.json` | Yes | Five synthetic postings that test vague scope, contradictory seniority, bias language, duplicate competencies, and unstructured length |
| `corpus/jds/*.json` | No | Full extracted text for the real postings. Kept local to avoid republishing third-party content. Re-run the collector to hydrate. |

The manifest is the index. A fresh clone can validate the metadata without the
full text by running the validator with `--metadata-only`.

## Source policy

- Use public, first-party job boards. The current collector uses the public
  Greenhouse job-board API for the companies in `sources.json`.
- Do not bypass authentication, paywalls, robots rules, or rate limits.
- Do not scrape job boards whose terms prohibit it. If a board is not on the
  allowlist, add it only after checking its terms.
- Identify the collector with the user agent in `sources.json`.
- Fetch one board at a time with a delay. Do not run parallel crawlers.
- Do not store candidate data, recruiter contact details, or anything from an
  application.
- Redact email addresses and phone numbers before writing text.
- Keep the source URL and retrieval date for every posting.
- Do not republish the full text. The local text is for internal quality
  evaluation; the manifest is the citable artifact.

## Commands

Collect or refresh the corpus:

```bash
node scripts/corpus/collect-jds.mjs
```

The collector replaces the generated `gh-*.json` files in `corpus/jds/` so the
folder matches the new manifest. It does not touch other files.

Dry run, no files written:

```bash
node scripts/corpus/collect-jds.mjs --dry-run
```

Validate the manifest and local text:

```bash
node scripts/corpus/validate-corpus.mjs
```

Validate metadata only, without the local text:

```bash
node scripts/corpus/validate-corpus.mjs --metadata-only
```

## What Q-01 requires

- 25 real postings across backend, frontend, data/ML, ops, and non-technical
  roles.
- 5 adversarial postings.
- Each posting has a source URL, retrieval date, company, title, category, and
  expected seniority.
- The manifest counts and category coverage validate.

## Refresh policy

- Re-run the collector when a source expires or when the corpus needs new
  coverage.
- Keep the previous manifest under `corpus/archive/` if you need a historical
  baseline.
- Do not silently overwrite a manifest that a quality report cites.
- A posting that disappears from the source stays in the manifest with its last
  retrieval date until the CTO retires it.

## Ownership

The corpus curator owns collection, provenance, redaction, and manifest
validation. The CTO owns the quality criteria and the baseline. QA reviews the
reproducibility of the corpus and the resulting quality report.

## Current status

- 25 real postings and 5 adversarial fixtures.
- 5 real postings in each category: backend, frontend, data/ML, ops, and
  non-technical.
- The full-mode validator passes with no errors and no warnings.
- The manifest was generated on 2026-11-01.
- Seniority is inferred from the title and marked with a basis. The CTO
  confirms or corrects it during the Q-03 baseline.
- Q-01 is Done with QA sign-off. Q-03 is not started.
