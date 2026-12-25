# Accounts for voice-voice.online

Run the setup from a signed-in Neon CLI profile with PowerShell 7 and Neon CLI 9.22.5.

```powershell
pwsh -File ./database/setup.ps1 -CreateIfMissing
```

This reuses a single owned Open Interview or voice-voice project. If there is no match, it creates `open-interview` in AWS Singapore. To select an existing project and test on its development branch first, pass the IDs explicitly.

```powershell
pwsh -File ./database/setup.ps1 -ProjectId <project-id> -Branch <development-branch-id>
pwsh -File ./database/setup.ps1 -ProjectId <project-id>
```

The target is `neondb` on the project's default branch unless you supply `-Branch`. Setup leaves network restrictions and existing identity settings intact. A new Managed Better Auth integration requires email verification by code and disables localhost. Setup checks the user, account, session and verification tables, applies `schema.sql` in a transaction, then adds the exact HTTPS origin. Re-running it keeps user data.

Neon owns the `neon_auth` tables. The app stores only the verified user's ID, finish time, practice mode, duration and counts in `open_interview.practice`. Only the backend queries that table. Keep the database URL and API keys out of GitHub Pages.

The ignored `.env.neon.json` records the project, branch ID and public Auth endpoint for the next deployment step. Setup leaves the website unchanged. Before going live, check [Neon's production checklist](https://neon.com/docs/auth/production-checklist), configure a verified SMTP sender and test email delivery, sign-in and sign-out from the site.
