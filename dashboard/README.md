# Practice dashboard

Use Node.js 24, npm, PowerShell 7.4+, Git and the signed-in Neon CLI. The deployment command runs [database setup](../database/README.md) first if needed. It uses a matching Neon project or creates an Open Interview project in AWS Singapore. For a specific project, run database setup with its ID first.

```powershell
pwsh -File ./dashboard/deploy.ps1 -CreateIfMissing -Publish
```

The command installs the locked dependencies, deploys the `oistats` Neon Function to the configured branch, checks the signed-out response and builds the public files. With `-Publish`, it requires the default Neon branch and write access to the GitHub repository. It pushes the three dashboard files and a navigation link to `gh-pages`. It leaves the custom domain and desktop downloads in place. Omit `-Publish` to deploy the backend and build locally without updating GitHub Pages.

Publishing uses your configured Git identity. Missing author fields fall back to `Open Interview Pages` and `pages@open-interview.invalid` for the deployment commit only. The script leaves your Git configuration unchanged.

Before a public launch, configure a verified sender in Neon Auth. Check email delivery and sign in at [the dashboard](https://voice-voice.online/dashboard/). The first verified email code creates an account. Sign out and confirm that a second account cannot see the first account's history.

## Desktop sync

Use a Windows build from this branch. Finish a two-turn practice, choose **Sync statistics** in Session review, check the account shown in the browser and choose **Save session**. The desktop sends only the finish time, mode, duration, answer count and word count in the URL fragment. The dashboard removes the fragment and waits for confirmation before saving. A repeat save is ignored. Existing downloads need a new release to offer this button.

The API checks the origin, token signature, issuer, audience, expiration, role and verified email. The token subject owns every saved record. A separate account check prevents another tab from silently changing the destination. Audio, transcripts and feedback stay out of this database. Practice counts are self-reported. Scoring remains disabled.

## Local checks

In `dashboard/`, run `npm ci` and `npm test`. Set `OI_TEST_DATABASE_URL` to a disposable PostgreSQL database on localhost with schema creation privileges to include the two-account integration test. It creates the practice schema and removes its temporary rows. Never point the test at a deployed database.

For a static build alone, set `NEON_AUTH_BASE_URL` and `OI_STATS_URL` to the public branch URLs, then run `npm run build`. Only publish the three files under `dist/`. Never put a database URL, API key or private token in the site.
