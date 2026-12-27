# Open Interview · integration handoff

For compiler changes, start with the [native build guide for contributors and agents](docs/native-builds.md).

## Voice rooms · 26 December 2026

The voice room stack starts at [239446c](https://github.com/rookiepirate71-droid/open-interview/commit/239446cabf5b9b7345b320849f9a40f1262c1a20) on `qualia/duplex-live-integration-20261202`. A clean checkout contains 34 commits beyond the earlier `41360c4` snapshot. The default head includes the live corrections, cancellation, hardware checks, headless driver, audio replay and Windows diagnostics from PRs #2–6, #8 and #13–20. Some arrived through nested merges.

| Surface | Baseline | Integration boundary |
| --- | --- | --- |
| Rune desktop | [Windows Preview 4](rune-desktop/WINDOWS.md) and [the agent](rune-desktop/HEADLESS.md) | Keep local practice available, including the 12 GiB guard. A replayed recognizer event cannot qualify a microphone or a voice model. |
| Browser | [Published site](https://voice-voice.online/) on [gh-pages](https://github.com/rookiepirate71-droid/open-interview/tree/af0fc7a7de5d25a618700c88caac923f78c67e83) | Preserve the domain, docs, dashboard and release links at publication. Pages is a separate artifact. |
| Private history | [Account sync](https://github.com/rookiepirate71-droid/open-interview/tree/21f9a3c34681) | PRs #9–12 landed on the account branch. Keep that work separate. A voice session must never imply consent to sync history. |

The product expands from interview practice to spoken conversations. The six existing [modes](https://voice-voice.online/docs/modes/) keep their IDs. A user chooses the mode, the bot or group, and the voice model before joining. Audio must reach the selected speech model directly. Local captions and personalization can run independently. A failed provider must release the microphone and explain the failure without switching services.

Each checkpoint targets the branch immediately below it. Review the smallest diff first. Merge from the bottom of the stack upward, retargeting each child to the default branch after its parent lands. Keep the parent branches until the next PR has the correct base.

## Recovery point · 23 December 2026

Work on `qualia/duplex-live-integration-20261202`, not `main` or the deployment branches. Fetch first and use a normal push. This merge joins `41360c4` (Tear coverage, site cards and orb fixes) with `edcea43` (Windows Preview 4) at base `378d8f9`. The newer Studio lives in `views/studio.rs`; do not restore the duplicate in `screens_a.rs`. Keep the voice-core state API and both sets of local-artifact exclusions. The deployed site on `gh-pages` is a separate artifact, not a branch to merge into source.

This first checkpoint is not a release. Git object checks passed on the shallow checkout. No unresolved entries remain. Run `cd rune-desktop && cargo test --locked --workspace` and follow [Windows verification](rune-desktop/WINDOWS.md) on Windows. The Preview 4 binary uses English Windows Speech; the model library is not an automatic microphone backend.

## Work in progress

1. Wire hardware and locale to practice launch. Require turn-based operation through 12 GiB, including exactly 12. Never infer duplex readiness from advertised GPU capacity alone. Keep explicit local fallback and no cloud escalation.
2. Check the CPU and duplex worker setup independently of the UI. Verify speech quality, latency, memory, cancellation and language coverage on real devices before changing defaults or publishing binaries.
3. Review community materials, organization, licensing and sponsor eligibility with the owner. No permission to publish private data, accept terms, transfer ownership or grant a license follows from this checkpoint.
4. Keep any transformer recurrence experiments offline, separate from user sessions. Never collect private interviews or modify installed model weights. Keep final scoring off until the question heard can be verified.
