# Open Interview · integration handoff

## Recovery point · 23 December 2026

Work on `qualia/duplex-live-integration-20261202`, not `main` or the deployment branches. Fetch first and use a normal push. This merge joins `41360c4` (Tear coverage, site cards and orb fixes) with `edcea43` (Windows Preview 4) at base `378d8f9`. The newer Studio lives in `views/studio.rs`; do not restore the duplicate in `screens_a.rs`. Keep the voice-core state API and both sets of local-artifact exclusions. The deployed site on `gh-pages` is a separate artifact, not a branch to merge into source.

This first checkpoint is not a release. Git object checks passed on the shallow checkout. No unresolved entries remain. Run `cd rune-desktop && cargo test --locked --workspace` and follow [Windows verification](rune-desktop/WINDOWS.md) on Windows. The Preview 4 binary uses English Windows Speech; the model library is not an automatic microphone backend.

## Work in progress

1. Wire hardware and locale to practice launch. Require turn-based operation through 12 GiB, including exactly 12. Never infer duplex readiness from advertised GPU capacity alone. Keep explicit local fallback and no cloud escalation.
2. Check the CPU and duplex worker setup independently of the UI. Verify speech quality, latency, memory, cancellation and language coverage on real devices before changing defaults or publishing binaries.
3. Review community materials, organization, licensing and sponsor eligibility with the owner. No permission to publish private data, accept terms, transfer ownership or grant a license follows from this checkpoint.
4. Keep any transformer recurrence experiments offline, separate from user sessions. Never collect private interviews or modify installed model weights. Keep final scoring off until the question heard can be verified.
