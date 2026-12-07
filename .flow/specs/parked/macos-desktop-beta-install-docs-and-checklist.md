---
id: macos-desktop-beta-install-docs-and-checklist
title: macOS desktop beta install docs and clean-install checklist
---

# macos-desktop-beta-install-docs-and-checklist macOS desktop beta install docs and clean-install checklist

## Goal & Context
<!-- scope: business -->

Testers can install the macOS desktop beta from the shipped artifact without tribal knowledge, and each beta gets an operational validation pass before it is promoted. This is what was left of fn-57 (Mac and Linux packaging matrix and support tiers) when the repository moved to Flow: its task 4, plus two docs criteria of its task 3. The release pipeline itself already ships the notarized DMG.

From fn-57 task 4: "Create the operational validation pass for the macOS desktop beta after the build/release path exists. Use the clean-machine notarized-release validation patterns in `~/work/transcribe` as the model, but adapt them to GNO's desktop shell and local-runtime behavior."

## Acceptance Criteria
<!-- scope: both -->

- **R1:** The release docs say where testers download the macOS desktop beta artifact and what is versioned and immutable (fn-57 task 3). No error surface beyond the doc being wrong.
- **R2:** `docs/DESKTOP-BETA-ROLLOUT.md` and related install docs describe the real macOS beta release path (fn-57 task 3). No error surface beyond the doc being wrong.
- **R3:** A macOS desktop-beta manual QA / clean-install checklist exists in-repo and validates the shipped artifact, not just source checkout behavior. Errors: the checklist states what counts as a failed install (Gatekeeper rejection, launch crash, missing runtime) and points to R5.
- **R4:** The checklist includes Gatekeeper/notarization validation steps and covers core desktop flows: first-run onboarding, add-folder, indexing, search, presets, deep links, singleton / second-launch handoff, and file actions. No error surface beyond R3.
- **R5:** The rollout doc includes explicit rollback/support notes for beta failures. No error surface beyond the doc being wrong.

## Boundaries
<!-- scope: business -->

- Linux desktop work is the separate parked spec `linux-x64-desktop-runtime-proof`.
- No new release automation: the signed, notarized and launch-tested DMG pipeline already exists.
- No Sparkle/appcast updater.

## Decision Context
<!-- scope: both -->

Already in place on 2026-12-08 (inferred from reading the repo, not re-run):

- The `package-macos-desktop` job in `.github/workflows/publish.yml` signs, notarizes and staples the DMG, then launches it in self-test mode from the mounted DMG on a clean Apple Silicon runner (fn-116). Release v2.19.0 ships `gno-desktop-beta-2.19.0.dmg` as a GitHub release asset.
- `docs/DESKTOP-BETA-ROLLOUT.md` already has a rollback checklist and a support handoff section, so R5 may need only a check and small additions.
- On 2026-12-08 the stale "still missing" items (Apple signing identity, notarization credentials, the installer and artifact pipeline) were deleted from `docs/DESKTOP-BETA-ROLLOUT.md`. The doc still does not describe the release path itself.
- `docs/WINDOWS.md` names the Windows desktop asset on the latest GitHub release. No macOS doc does the same yet.

The automated clean-runner launch check proves the artifact starts. It does not exercise onboarding, indexing, search, deep links or second-launch handoff, which is why R3 and R4 stay manual.
