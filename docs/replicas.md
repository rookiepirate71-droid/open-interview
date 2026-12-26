# Developing Open Interview in Replicas

Use Replicas to reproduce a voice or privacy regression in a Linux workspace. The checks exercise Rust policy with synthetic inputs. They need no microphone, model server, provider keys or real interview transcripts. The desktop app has no Replicas connection, MCP server or sign-in step.

## Start a workspace

1. In [Replicas Environments](https://app.replicas.dev/environment), select an environment that includes your Open Interview repository or fork. Use **App + repo files** for the setup source so repository hooks can run. Review the hooks on branches you trust before running them.
2. Start a fresh workspace with a checkout containing [replicas.json](../replicas.json) at the repository root. The Linux image needs Git, rustup with stable Rust, a C compiler, Make and CMake. The first build needs network access to Rust distribution servers, crates.io and the pinned Rune dependency on GitHub.
3. Check the startup log for passing test results from both crates. In an already open workspace, run the commands below manually. Editing the config does not rerun startup.

## What runs

The [repository configuration](https://docs.replicas.dev/features/workspaces/repository-configuration) keeps setup local to this project. During pre-warming, `warmHook` compiles the tests with `--no-run` so Cargo can reuse the build. At startup, `startHook` builds any missing targets and runs the tests. A cold workspace can skip pre-warming. Both commands use the committed lockfile. The agent prompt asks for a fresh run after relevant edits.

| When investigating | Start here |
| --- | --- |
| Interruptions, stale follow-ups and corrections | [Live interview tests](../rune-desktop/crates/oi-voice-core/src/live.rs) |
| Mode changes, session boundaries and question verification before scoring | [Voice policy tests](../rune-desktop/crates/oi-voice-core/src/lib.rs) |
| Cloud consent, budgets and prompt redaction | [Vault tests](../rune-desktop/crates/oi-vault/src/lib.rs) |

## Reproduce a failure

From the repository root, run the same baseline as the startup hook.

```bash
cd rune-desktop
cargo test --locked -p oi-voice-core -p oi-vault
```

Stay in `rune-desktop` to narrow the failure. Substitute the failing test name from the log and check that Cargo ran at least one matching test.

```bash
cargo test --locked -p oi-voice-core interrupted_work_and_old_brief_cannot_speak
cargo test --locked -p oi-vault cloud_calls_fail_closed_without_explicit_consent
```

For example, ask the workspace agent to “Reproduce a stale follow-up after an interruption using synthetic answers. Add a regression test in live.rs, show the failure before the fix, then rerun both crates.” Include the test names and results in the review.

If startup fails before tests run, check `rustup show` from `rune-desktop` and retry the baseline to see the first Cargo error. If Cargo reports a lockfile mismatch, check the manifest and lockfile changes together. Keep `--locked` enabled. If no hook ran, check the setup source and the checked-out branch.

## Before release

These checks do not exercise the desktop UI, Windows Speech, physical audio devices or real provider calls. Follow the [full workspace checks](../README.md#build-and-test), [Windows headless replay](../rune-desktop/HEADLESS.md) and [Windows device guide](../rune-desktop/WINDOWS.md) as appropriate. Keep recordings, personal transcripts and credentials out of shared logs.
