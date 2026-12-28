# Reviewing the voice2voice Windows x64 previews

Review Rune and Blood separately. A new build, repackage or signature needs a new review.
Record the exact ZIP SHA-256, commit, target, builder, timestamp and evidence links in the
review record. Use synthetic data only. Standard-user CI is a preview check.
Complete the separate physical-device checks before a stable release.

## Build evidence

- Compare the clean checkout SHA with the reviewed integration commit. Review any diff,
  packaging script and build log including post-link steps. Require a controlled build
  without personal configuration, tokens or test output. Compare an independent rebuild
  where possible and account for differences. Record signer and Authenticode status.
- Rune uses the locked Cargo graph and a pinned Rune revision. Record Cargo.lock hash,
  Rust GNU toolchain, MSYS2 inputs, profile and test results. Compare WINDOWS.md and
  MediaPipe-LICENSE.txt with the reviewed sources, accounting for checkout line endings.
  The packaging script accepts an arbitrary executable path. Trace it to the build.
- Blood's build-windows.ps1 checks the 0.0.23 compiler ZIP. Separately verify the clean
  BloodSource commit and package tree used by build.py (abi, ui and optional verify).
  Record clang, SDK, MSVC and editbin versions and the final post-editbin executable hash.
  Reject missing provenance. The caption CLI is outside this review.
- Review dependency inventory, licenses and dated advisory results including native
  imports and runtime DLLs. Inspect staged documents and binaries with a local redacting
  secret scanner. Check for private paths, embedded credentials, recordings and user data.
  Keep findings private. A file allowlist cannot detect secrets inside an allowed file.

## Offline preflight

Use Python 3.10+ from a trusted checkout. Obtain the expected archive digest and
reviewed member hashes through authenticated task evidence independent of the download.
Supply a UTF-8 file with one lowercase or uppercase SHA-256, two spaces and exact
root filename per line. Never generate expectations from the ZIP under review.
Review the Blood file list explicitly with the builder before use. Its layout
requires the desktop executable, README.txt and Blood-LICENSE.txt.
Stop on layout changes and review before updating the profile.

```powershell
python scripts/security/verify_windows.py rune $RuneZip $RuneSha $RuneMembers
python scripts/security/verify_windows.py blood $BloodZip $BloodSha $BloodMembers
python -B -m unittest discover -s scripts/security -p test_verify_windows.py
```

The verifier reads ZIP members in memory, checks hashes, metadata, size limits and
basic x64 GUI header fields. It does not authenticate the builder or validate all PE
structures. It writes and executes nothing from the archive by default.

## Windows validation for each digest

Use a fresh disposable standard-user Windows x64 VM per client, with networking
disabled, no developer tools on the app PATH, no accounts or credentials and a clean
profile. Record OS build, Defender result, signature, downloaded-file warnings and
runtime dependencies. Stop on security warnings for review. Never bypass protection.

After static review, append `--launch` to the matching command. This runs the exact
verified executable via redirected --agent pipes from a fresh temporary folder,
checks idle, two synthetic answers, completion, clear and installation integrity, then
removes the folder. It does not sandbox the executable or test the GUI.

Separately recheck the downloaded digest, extract normally into an empty directory
and launch via Explorer. Confirm no elevation, unexpected child processes, network
attempts, microphone activity before Start or writes outside expected locations.
Inspect file and process activity during use and after exit. Rune can save profile
names and goals in studio.json and supports optional local inference and updates.
Blood's native worker can spawn Windows PowerShell despite the narrow Blood package
capabilities. Both embed a speech worker. Verify denial handling, Stop and exit
release the worker and microphone, and clear/relaunch leaves no synthetic answers.
Check fixture-only WAV writes separately in an isolated test folder. Record speech,
physical device, GUI and agent results separately. Remove the portable folder and
inventory remaining profile files. Withhold signoff for missing evidence or failures.

### Paired Actions check

For changes to either client, the measurement harness or the security checks,
the [review workflow](../.github/workflows/windows-review.yml) calls the
[paired build](../.github/workflows/windows-preview.yml) on the current PR
merge revision. One disposable Windows job builds, packages and measures both
clients. It passes the two measured ZIP hashes directly to the standard-user
step. Before launch the verifier checks the commit and run ID, both hashes
and all declared members. The job removes staging directories even on failure.
PRs do not save the Rust cache or upload archives. Logs retain synthetic trial
summaries and digests. The full measurements file expires with the job.

A separate account isolates permissions and first-use profile state. The build
and review share a host and trust the same checkout. This cannot establish
independent provenance, a clean consumer install or offline operation.

Non-PR reusable callers retain the rune, blood and artifact outputs. That path
still uploads the paired artifact. Callers of the review workflow also get a
second runner that downloads it by ID. Do not invoke that path while uploads
are on hold. For PRs the artifact output is empty.

The runner creates a temporary Windows account outside the Administrators
group. The account gets read-only access to the test scripts and archives
and a separate writable scratch directory. The script refuses to create
an account outside GitHub-hosted Windows. No cloud credentials are needed.

This records runner image, administrator status and installed System32 runtime
versions before checking both ZIPs and launching --version and --agent. A hosted
runner can mask missing dependencies. It has development tools and network access
and does not replicate a clean consumer device. The manual checks above still apply.

### Diagnosing a slow first session

Rune's hardware probe starts Windows PowerShell before the first agent reply.
On a fresh standard account, stripping the module search path can delay that
reply and leave a Microsoft/Windows/PowerShell directory under the working
directory. To check attribution, run the capacity query alone in a separate
empty directory with the same environment and a new account. Inventory the
directory before starting any client. Keep the launch test cold by using
another fresh account. A fast second launch cannot establish first-use behavior.

Keep the 30-second agent timeout and reject every change to installed files
and directories. Record failures separately for the stripped control and the
isolated launch. Never copy a developer's module search path into the verifier.
