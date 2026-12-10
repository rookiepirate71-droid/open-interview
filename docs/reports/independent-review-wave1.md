---
qualia: writeup
---

# Independent Wave 1 Verification Audit

## Verdict

The three parallel Wave 1 workstreams (Phase 1 Rust desktop security hardening in `open-interview/rune-desktop/`, branch and workspace legacy cleanup on `open-interview` branch `qualia/duplex-live-integration-20261202` plus top-level Python and Node modules, and the Interlatent Ivy integration and funding report in `ivy_agent/` and `research/ivy-qualia-work-division-and-funding-report.md`) **pass the independent CPU verification gate with four non-blocking integration hygiene items** [[claim:C-5e0dd2428691]] [[claim:C-f0aacc0a6dab]].

No blocking cryptographic defects, test regressions, broken baseline desktop paths, ethical guardrail violations, or leaked environment credentials were found across 429 scanned workspace files and 18 passing runtime checks [[claim:C-f0aacc0a6dab]]. Four minor issues should be resolved or noted before integrating and committing Wave 1:

1. **Direct CLI script import error (`ivy_agent/experiments.py`):** Running `python3 ivy_agent/experiments.py --mode dry-run` directly without `PYTHONPATH=.` exits with code 1 (`ModuleNotFoundError: No module named 'context_contract'`), whereas `python3 -m ivy_agent.experiments --mode dry-run` and `PYTHONPATH=. python3 ivy_agent/experiments.py --mode dry-run` pass [[claim:C-f0aacc0a6dab]].
2. **Root bare `pytest` discovery error:** Running bare `pytest tests/ live_context_runtime/ voice_sdk/ runs/audio_verification/ ivy_agent/` produces 20 collection errors (`ModuleNotFoundError: No module named 'voice_harness'`) because no workspace-root `pytest.ini` or `pyproject.toml` adds `.` to `sys.path`; running `python3 -m pytest` on the same five directories passes 124/124 tests [[claim:C-f0aacc0a6dab]].
3. **Untracked Python bytecode caches in `open-interview`:** `open-interview/.gitignore` does not ignore `__pycache__/` or `*.pyc`, so executing `verify-e2e-self-update.py` and `validate-workflows.py` leaves untracked `rune-desktop/scripts/__pycache__/` and `rune-desktop/apps/desktop/scripts/__pycache__/` directories in `git status`.
4. **Parallel-wave Rust test-count staleness in two reports:** Both `research/ivy-qualia-work-division-and-funding-report.md` and `research/branch-cleanup-audit.md` (and their `open-interview/docs/reports/` mirrors) still cite the pre-hardening Rust test count of 20/20 [[claim:C-13127a09595f]] rather than the post-hardening 34/34 workspace test count [[claim:C-93ec8dd4972d]] [[claim:C-f0aacc0a6dab]].

---

## Consolidated Independent Verification Matrix

Every check below was executed independently in this audit session on the workspace CPU host and written directly from runtime into canonical table `orchestration-wave1-verification` [[claim:C-f0aacc0a6dab]].

| Check ID | Audit Area | Passed | Exit Code | Counts (Pass / Fail / Skip) | Elapsed (ms) | Independent Observation |
| --- | --- | --- | ---: | --- | ---: | --- |
| `rust_fmt_check` | Rust security | True | 0 | 1 / 0 / 0 | 368.07 | `cargo fmt --all -- --check` clean |
| `rust_clippy_deny_warnings` | Rust security | True | 0 | 1 / 0 / 0 | 680.99 | `cargo clippy --workspace --all-targets -- -D warnings` (0 warnings) |
| `rust_workspace_tests` | Rust security | True | 0 | 34 / 0 / 0 | 1342.71 | All 7 workspace crates pass (oi-vault 10, oi-installer 7, oi-hardware 5, oi-voice-core 5, open-interview-rune 4, oi-updater 2, oi-theme 1) |
| `rust_build_desktop` | Rust security | True | 0 | 1 / 0 / 0 | 558.33 | `cargo build -p open-interview-rune` clean |
| `rust_e2e_self_update` | Rust security | True | 0 | 1 / 0 / 0 | 14862.67 | HTTP `.tar.gz` + `latest.json` v0.2.0 swap verified; tamper rejected; `.bak` rollback verified; headless PNG 280,371 bytes |
| `rust_validate_workflows` | Rust security | True | 0 | 8 / 0 / 0 | 285.41 | 2 CI/CD workflow YAML templates, 8 jobs valid |
| `rust_forbid_unsafe_static` | Rust security | True | 0 | 7 / 0 / 0 | 37.05 | Workspace `unsafe_code = "forbid"` inherited via `[lints] workspace = true` in 7/7 member crates plus `#![forbid(unsafe_code)]` in 3/3 hardened crates |
| `python_m_pytest_all` | Branch cleanup & Ivy | True | 0 | 124 / 0 / 0 | 8694.92 | `python3 -m pytest` across `tests/`, `live_context_runtime/`, `voice_sdk/`, `runs/audio_verification/`, `ivy_agent/` (103 core + 21 Ivy) |
| `bare_pytest_all_discovery_defect` | Branch cleanup | **False** | 2 | 0 / 20 / 0 | 2649.61 | Bare `pytest` fails collection without `PYTHONPATH=.` or `python3 -m pytest` (`No module named 'voice_harness'`) |
| `final_verification_runner_cpu` | Branch cleanup | True | 0 | 9 / 0 / 2 | 13132.43 | `runs/final_verification/run_all_checks.py` CPU stages pass; 2 L4 GPU stages intentionally skipped without `--with-gpu` |
| `open_interview_vitest_branch_7` | Branch cleanup | True | 0 | 67 / 0 / 0 | 3671.46 | 6 branch-modified Vitest files (57 tests) + `liveFeedback.test.ts` (10 tests) pass |
| `open_interview_node_integration` | Branch cleanup | True | 0 | 2 / 0 / 0 | 606.72 | Electron duplex session and transport integration tests against `interview_server.py` pass |
| `echo_diagnostics_node` | Branch cleanup | True | 0 | 18 / 0 / 0 | 166.61 | `echo_diagnostics/echo-diagnostic.test.mjs` fake-device checks pass |
| `public_interview_data_unittest` | Branch cleanup | True | 0 | 4 / 0 / 0 | 110.52 | `public_interview_data` license and PII filter unit tests pass |
| `ivy_bare_pytest` | Ivy integration | True | 0 | 21 / 0 / 0 | 556.70 | `pytest ivy_agent/test_ivy_agent.py` passes (21/21) |
| `ivy_direct_script_dry_run_defect` | Ivy integration | **False** | 1 | 0 / 1 / 0 | 93.43 | Direct `python3 ivy_agent/experiments.py --mode dry-run` fails (`No module named 'context_contract'`) |
| `ivy_module_dry_run` | Ivy integration | True | 0 | 3 / 0 / 0 | 203.57 | `python3 -m ivy_agent.experiments --mode dry-run` passes 3/3 specs, ethics/license checks, and `ContextUpdateContract` 20-frame rate limiter |
| `ivy_live_auth_check_matches_claims` | Ivy integration | True | 0 | 1 / 0 / 0 | 590.75 | Zero-spend live probe confirms `/health` 200, `/api/v1/meta` 200, pipeline `ilk_` Bearer auth 404 (valid), MCP `/api/mcp/` 401 (`pipeline_ilk` mismatch) |
| `secret_leak_scan` | Security scan | True | 0 | 429 / 0 / 0 | 714.71 | 0 exact matches against 5 live env secrets (`IVY_API_KEY`, `IVY_MCP_API_KEY`, `HF_TOKEN`, `MONID_API_KEY`, `QUALIA_GITHUB_BASIC`) and token-prefix scans |
| `report_mirrors_byte_identical` | Integration hygiene | True | 0 | 2 / 0 / 0 | 7.49 | Both `research/` reports match their `open-interview/docs/reports/` mirrors byte-for-byte |

Table: Independent Wave 1 verification checks executed on CPU and recorded directly from runtime. [live] [[claim:C-f0aacc0a6dab]]

---

## 1. Phase 1 Rust Security Audit (`open-interview/rune-desktop/`)

Code inspection of `Cargo.toml`, `Cargo.lock`, `crates/oi-vault/src/lib.rs`, `crates/oi-installer/src/lib.rs`, `crates/oi-voice-core/src/lib.rs`, and `apps/desktop/src/state.rs` confirms all four Phase 1 security requirements are satisfied [[claim:C-93ec8dd4972d]] [[claim:C-f0aacc0a6dab]]:

- **Authenticated Encryption and Secret Wiping (`oi-vault`):** The previous custom SHA-256 XOR stream cipher has been completely removed (only a unit test naming `legacy_unauthenticated_xor_entry_fails_closed` references XOR, verifying legacy v1 entries fail closed). Secrets are encrypted with `chacha20poly1305` (verified in the Cargo registry to enable `chacha20` with the `zeroize` feature) using `Hkdf<Sha256>` per-provider key derivation over a random 256-bit per-vault salt, fresh 96-bit per-secret nonces from `getrandom`, and associated authenticated data (AAD) binding the vault version, canonical provider ID, and vault salt. `SecretKey` derives `Zeroize` and `ZeroizeOnDrop`, derived key material and decrypted byte buffers use `Zeroizing`, `Debug` and `Display` redact secrets, and persistence writes atomically via a `0600` temp file with `sync_all`. Adversarial unit tests verify failure on wrong nonce, flipped ciphertext bit, cross-provider AAD swap, tampered salt, truncated nonce, and legacy unauthenticated entries.
- **Mandatory Integrity and Transport Enforcement (`oi-installer`):** `InstallSecurityPolicy::default()` and `::strict()` set both `allow_unverified_dev_override` and `allow_insecure_http_dev_override` to `false`. `validate_sha256_requirement` rejects missing or non-64-hex digests; `validate_download_url` permits only `https://` and local `file://` mirrors while rejecting plain `http://` and unsupported schemes; `ureq::Agent::config_builder().https_only(true)` blocks HTTPS-to-HTTP downgrade redirects; and `validate_relative_path` blocks absolute paths and `..` traversal. All curated `DirectFile` catalog items pass strict HTTPS and SHA-256 checks.
- **Explicit Session Lifecycle and Context-Span Expiration (`oi-voice-core`):** `SessionLifecycle` enforces explicit legal transitions across `Idle`, `Active`, `Draining`, and `Closed`. Context injections are accepted only in `Active` state, require `ttl_frames >= 1` and the hardware-calibrated 20-frame cooldown, attach monotonic `expires_at_frame` bounds, and prune automatically on frame/turn advance or close. `set_monotonic_frame` rejects frame-clock regressions so expired spans cannot revive. Minimal call-site handling in `apps/desktop/src/state.rs` resets `Closed -> Idle` cleanly on restart and fails closed if called during `Draining`.
- **Workspace Memory Safety:** `Cargo.toml` sets `[workspace.lints.rust] unsafe_code = "forbid"`, every one of the 7 workspace member `Cargo.toml` files sets `[lints] workspace = true`, and all 3 hardened crates also carry `#![forbid(unsafe_code)]` at line 1 [[claim:C-f0aacc0a6dab]].

**Confirmed Phase 2 Security Residuals (Accurately Disclosed, Non-Blocking for Phase 1):**
1. `derive_machine_ikm` in `oi-vault` still derives root machine key material from host metadata (`OS`, `USER`, and vault file path), which protects against accidental plaintext exposure, cross-provider substitution, and disk tampering, but does not prevent offline recovery by a local attacker who knows those values until OS keychain/TPM master-key storage lands in Phase 2.
2. `oi-installer` SHA-256 and HTTPS enforcement governs `DirectFile` artifacts; `OllamaModel`, `PythonPackage`, and `HfWeights` continue to delegate to external tools (`ollama pull`, `python3`, and Hugging Face download flows).

---

## 2. Branch Cleanup and Desktop Regression Audit

Independent execution confirms zero functional regressions across all active CPU suites after the cleanup performed on `open-interview` and top-level modules [[claim:C-06f66a10ac75]] [[claim:C-f0aacc0a6dab]]:

- **Python and Master-Runner Suites:** `python3 -m pytest` passed 124/124 tests (plus 39 subtests) across `tests/` (including the renamed `tests/test_context_contract.py`), `live_context_runtime/`, `voice_sdk/`, `runs/audio_verification/`, and `ivy_agent/`. `runs/final_verification/run_all_checks.py` passed 9/9 CPU stages with 0 failures (2 GPU stages skipped without `--with-gpu`) [[claim:C-f0aacc0a6dab]].
- **Electron Sequential `main` Path Integrity:** Inspecting `git diff --stat main..HEAD -- apps/desktop packages/` confirmed all 15 modified baseline files preserve the default sequential Whisper-Ollama-Piper desktop path with developer-only duplex gating (`!app.isPackaged && OPEN_INTERVIEW_DEV_DUPLEX === "1"`). Running Vitest passed 67/67 tests across the 7 branch/engine Vitest suites (`register.test.ts`, `preload/index.test.ts`, `duplexPreview.integration.test.ts`, `openaiCompat.test.ts`, `roleRouter.test.ts`, `hybridLoadBalancer.test.ts`, `liveFeedback.test.ts`) [[claim:C-f0aacc0a6dab]]; an additional repository-wide Vitest pass also executed 105/105 non-Electron baseline Vitest files (975/975 tests, including `session.test.ts`, `runVoiceTurn.test.ts`, `interviewFlow.test.ts`, `scoreInterview.test.ts`, and `localProviders.test.ts`) cleanly (the only 15 errors in that broad sweep were `node:test` `.mjs` files and 2 files requiring the `electron` runtime package). Node integration (`2/2`), `echo_diagnostics` (`18/18`), and `public_interview_data` (`4/4`) all passed [[claim:C-f0aacc0a6dab]].
- **Defect Flagged (Root `pytest` Discovery):** Invoking bare `pytest tests/ ...` from the workspace root without `PYTHONPATH=.` or `python3 -m pytest` fails with 20 collection errors (`No module named 'voice_harness'`) because `tests/` lacks `__init__.py` and the root directory has no `pytest.ini` or `pyproject.toml` setting `pythonpath = .` [[claim:C-f0aacc0a6dab]]. Adding a minimal `pytest.ini` or standardizing commands on `python3 -m pytest` resolves this cleanly.

---

## 3. Interlatent Ivy Integration and Funding Report Audit

Independent testing and manual audit of `ivy_agent/` (`client.py`, `experiments.py`, `test_ivy_agent.py`, `README.md`) and `research/ivy-qualia-work-division-and-funding-report.md` confirmed accuracy, honest scope separation, and ethical compliance [[claim:C-af639653928f]] [[claim:C-f0aacc0a6dab]]:

- **Client, Contract, and Live Zero-Spend Verification:** `pytest ivy_agent/test_ivy_agent.py` passed 21/21 tests, `python3 -m ivy_agent.experiments --mode dry-run` passed all 3 open-licensed experiment contracts and verified `ContextUpdateContract` + 20-frame `InjectionRateLimiter` enforcement, and `python3 -m ivy_agent.experiments --mode auth-check` independently reproduced HTTP 200 on `/health` and `/api/v1/meta`, HTTP 404 (authenticated, zero spend) for `IVY_API_KEY` (`ilk_`) on Deployed Pipelines, and HTTP 401 on `/api/mcp/` with an accurate diagnostic separating `ilk_` pipeline keys from MCP Agent keys (`/api/v1/mcp/keys`) [[claim:C-f0aacc0a6dab]].
- **Ethics, Licensing, and Report Arithmetic:** `ripgrep` inspection of `ivy_agent/` and the funding report confirmed zero emotion, personality, accent, demographic, or hiring-score claims; those terms appear solely inside programmatic exclusion lists (`FORBIDDEN_INFERENCE_TERMS`), negative test assertions, and explicit non-responsibility boundaries. Every funding table column sums exactly ($10,000 Tier 1; $150,000 Tier 2; $750,000 Tier 3; $16 pilot / $80 full experiment caps), and Section 4.4 explicitly separates verified workspace metrics from unmeasured roadmap targets. Both report mirrors are byte-identical [[claim:C-f0aacc0a6dab]].
- **Defect Flagged (Direct Script Invocation):** Running `python3 ivy_agent/experiments.py --mode dry-run` fails with `ModuleNotFoundError: No module named 'context_contract'` because `experiments.py` places `ivy_agent/` rather than the workspace root on `sys.path` when run as a direct script [[claim:C-f0aacc0a6dab]]. Adding a 2-line repo-root `sys.path` bootstrap in `ivy_agent/experiments.py` (matching its `#!/usr/bin/env python3` shebang) will make both `python3 ivy_agent/experiments.py` and `python3 -m ivy_agent.experiments` work identically.

---

## 4. Security Secret-Leak Scan and Pre-Commit Checklist

A deterministic scan of 429 text files across `ivy_agent/`, `research/`, `open-interview/rune-desktop/`, `open-interview/docs/reports/`, `open-interview/apps/`, `open-interview/packages/`, `tests/`, `voice_harness/`, `voice_app/`, `live_context_runtime/`, `voice_sdk/`, `runs/final_verification/`, `runs/load_edge_cases/`, `inference_optimisation/`, `voice_preview/`, and `evaluation/` found **0 matches** against all five active environment secrets (`IVY_API_KEY`, `IVY_MCP_API_KEY`, `HF_TOKEN`, `MONID_API_KEY`, `QUALIA_GITHUB_BASIC`) [[claim:C-f0aacc0a6dab]]. Regex scanning for `ilk_`, `hf_`, `sk-`, `ghp_`, and `gho_` surfaced only documented prefix strings (`ilk_`) and synthetic unit-test fixtures (`sk-test-...`, `ilk_dummy_...`).

**Recommended Pre-Commit Actions for Wave 1 Integration:**
1. Remove `open-interview/rune-desktop/scripts/__pycache__/` and `open-interview/rune-desktop/apps/desktop/scripts/__pycache__/` and add `__pycache__/` and `*.pyc` to `open-interview/.gitignore` before staging changes.
2. Add a repo-root `sys.path` bootstrap to `ivy_agent/experiments.py` so direct `python3 ivy_agent/experiments.py --mode dry-run` succeeds without `PYTHONPATH=.`.
3. Optionally add a root `pytest.ini` (`[pytest]` with `pythonpath = .`) so bare `pytest tests/ ...` matches `python3 -m pytest`.
4. Optionally update the stale `20/20` Rust desktop test count references in both mirrors of `ivy-qualia-work-division-and-funding-report.md` and `branch-cleanup-audit.md` to `34/34` [[claim:C-93ec8dd4972d]] before publishing externally.

## Scope Limitations

This verification gate ran on the workspace CPU host without a GPU. It did not re-run CUDA/L4 GPU benchmarks (`--with-gpu`, last verified in `run-20261206T151421Z` [[claim:C-71a8627d3041]]), physical microphone/speaker acoustic echo cancellation, live OS Vulkan windowing, or live spend-bearing Interlatent Ivy MCP training jobs (which remain blocked on exporting a dedicated Agent key in `IVY_MCP_API_KEY` [[claim:C-af639653928f]]). No `git commit` or `git push` commands were executed.
