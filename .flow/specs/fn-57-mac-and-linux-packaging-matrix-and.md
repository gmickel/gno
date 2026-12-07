---
id: fn-57-mac-and-linux-packaging-matrix-and
title: Mac and Linux packaging matrix and support tiers
after: [fn-52-desktop-beta-signed-distribution, fn-51-desktop-beta-shell-packaging-and-os]
---

# fn-57-mac-and-linux-packaging-matrix-and Mac and Linux packaging matrix and support tiers

## Overview

Decide what GNO should actually ship on macOS and Linux, in what order, and with what support level.

Right now the repo has enough pieces to plausibly ship multiple packaging shapes, but the support promise is still fuzzy. This epic defines the packaging matrix, target artifacts, support tiers, and what "supported" means per platform.

## Scope

- define packaging targets separately for:
  - CLI
  - desktop app shell
- define support tiers per OS:
  - supported
  - beta
  - experimental
  - unsupported
- define recommended artifact shapes per OS
- define which architectures are in-scope vs explicitly deferred
- capture the SQLite/runtime assumptions that affect packaging choices

## Approach

1. Split the matrix by product surface:
   - CLI distribution
   - desktop-shell distribution
2. For macOS, decide:
   - signed desktop app bundle
   - dmg/pkg path
   - whether standalone CLI artifacts are also first-class
3. For Linux, decide separately for:
   - CLI support tier
   - desktop support tier
   - distro baseline (for example Ubuntu 22.04+ first)
4. Record what must be bundled vs assumed present:
   - Bun runtime
   - SQLite runtime/extension path
   - `sqlite-vec`
   - FTS stemmer binary
5. Make the support matrix user-facing enough for docs/releases.

## Quick commands

- `gno doctor --json`
- `desktop/electrobun-shell: bun run build`
- `mise exec ruby@3.3.6 -- make build`

## Acceptance

- [x] macOS and Linux packaging targets are defined separately for CLI and desktop.
- [x] Support tiers are explicit by OS/architecture.
- [x] Artifact recommendations are recorded (tarball/dmg/pkg/AppImage/etc.).
- [x] Runtime bundling assumptions are documented.
- [x] Docs/release planning can reference the matrix without guesswork.

Verified 2026-12-08: `docs/PACKAGING.md` holds the matrix, support tiers, artifact guidance and bundling assumptions, and `docs/INSTALLATION.md` and `docs/DESKTOP-BETA-ROLLOUT.md` link to it.

## References

- `/Users/gordon/work/gno/docs/DESKTOP-BETA-ROLLOUT.md`
- `/Users/gordon/work/gno/desktop/electrobun-shell/README.md`
- `/Users/gordon/work/gno/src/store/sqlite/setup.ts`
- `/Users/gordon/work/gno/src/store/vector/sqlite-vec.ts`
- `/Users/gordon/work/gno/src/store/sqlite/fts5-snowball.ts`

## Tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels. Tasks 1 and 2 are done. Task 3 is done except for its docs. The open docs criteria and tasks 4 and 5 went to new parked specs on 2026-12-08 (see the end of this section).

### Task 1: Define packaging targets and support tiers by platform

_Classic status: todo (task file). Verified done 2026-12-08: `docs/PACKAGING.md`._

#### Description

Define the packaging/support matrix for macOS and Linux.

This is the decision-making task that turns the current hand-wavy packaging conversation into an explicit product/support contract. It should answer what is shipped for CLI vs desktop, what is supported vs beta vs experimental, and what runtime pieces must be bundled for each platform.

Focus on:

- mac desktop support target
- mac CLI distribution target
- linux CLI support target
- linux desktop support target
- architecture and distro boundaries
- runtime bundling assumptions for SQLite + extensions

#### Acceptance

- [x] Platform matrix is written down for macOS and Linux.
- [x] CLI and desktop are treated as separate support surfaces.
- [x] Artifact recommendations are explicit.
- [x] Runtime dependency assumptions are explicit.
- [x] Result is concrete enough to drive docs and release work.

#### Done summary

Defined the macOS/Linux packaging matrix and support tiers.

Changes:

- added a user-facing packaging matrix doc for CLI vs desktop surfaces
- clarified macOS/Linux support tiers, artifact shapes, and runtime bundling assumptions
- linked install and desktop rollout docs to the new matrix
- documented Linux desktop as experimental and macOS desktop as the primary beta target

### Task 2: Build macOS signed/notarized desktop beta pipeline

_Classic status: todo (task file). Verified done 2026-12-08: `desktop/electrobun-shell/scripts/release-macos.ts` signs, notarizes, staples and checks with `codesign`, `stapler` and `spctl`; prerequisites are in `desktop/electrobun-shell/distribution/macos-signing-checklist.md`._

#### Description

Build the first real macOS desktop-beta release pipeline for GNO.

Use the existing `desktop/electrobun-shell/` scaffold plus the release/notarization patterns already proven in `~/work/transcribe`.

Scope:

- create a repeatable local release path for a macOS desktop beta
- produce the right signed artifacts from the packaged shell/runtime
- require hardened runtime signing
- notarize with `notarytool`
- staple the notarization ticket
- verify the signed/stapled result before considering it distributable
- document exactly which credentials, env vars, and local setup are required

Carry over the transcribe-style proof points where they fit:

- `codesign --verify --deep --strict`
- `xcrun stapler validate`
- `spctl --assess`
- zip/dmg artifacts must come from the stapled app, not a pre-staple build

Keep the output focused on the current GNO desktop shell/runtime, not Sparkle or a generic updater path.

#### Acceptance

- [x] A repo-local macOS desktop release path exists (script or equivalent documented command path) for `desktop/electrobun-shell`.
- [x] The path signs with Developer ID + hardened runtime.
- [x] The path submits the app for notarization and staples the result.
- [x] The path verifies the final app or archive with `codesign`, `stapler validate`, and `spctl`.
- [x] Output artifact shape is explicit (`.zip`, `.dmg`, or both) and matches the packaging matrix.
- [x] Required signing/notarization prerequisites are documented in-repo.

#### Done summary

Implemented the first real macOS desktop-beta release pipeline for GNO.

Changes:

- added `desktop/electrobun-shell/scripts/release-macos.ts`
- added `bun run release:macos`
- signs nested native binaries and app bundle with Developer ID + hardened runtime
- notarizes and staples the app and optional DMG
- verifies the final stapled app/zip with `codesign`, `stapler validate`, and `spctl`
- writes versioned zip/dmg/json artifacts under `desktop/electrobun-shell/artifacts/release-macos/`
- documented local and CI credential/setup requirements

Local proof was run successfully with real Apple credentials and produced notarized/stapled macOS artifacts.

### Task 3: Ship macOS desktop beta artifacts and release workflow

_Classic status: todo (task file); after task 2. Verified 2026-12-08: the `package-macos-desktop` job in `.github/workflows/publish.yml` builds, notarizes and launch-tests the DMG, and release v2.19.0 ships `gno-desktop-beta-2.19.0.dmg`. Not met: no doc tells testers where to download the macOS artifact, and `docs/DESKTOP-BETA-ROLLOUT.md` does not describe the release path (its stale "missing signing, notarization and artifact pipeline" lines were deleted the same day). Both moved to `macos-desktop-beta-install-docs-and-checklist`._

#### Description

Turn the macOS desktop-beta release path into something shippable through GitHub release automation.

Use the release-environment/checklist patterns in `~/work/transcribe` as the reference for:

- release environment secrets/vars
- CI stages
- artifact upload
- immutable versioned artifacts
- release-day validation expectations

Scope:

- add or adapt a GitHub Actions workflow for macOS desktop beta release work
- wire the workflow to build the signed/notarized artifact from the release path
- upload desktop beta artifacts to the chosen public distribution surface
- make the release process concrete enough that a tagged release can ship macOS desktop without tribal knowledge
- update rollout/install docs for the chosen artifact path

Do not overreach into a full Sparkle/appcast updater unless GNO actually needs that for beta rollout.

#### Acceptance

- [x] A GitHub Actions workflow or equivalent CI release path exists for macOS desktop beta artifacts.
- [x] Required release environment secrets/vars are documented.
- [x] The workflow uploads the chosen macOS desktop beta artifact(s) on release/tag builds.
- [ ] The release docs specify where testers/users download the artifact and what is versioned/immutable.
- [ ] `docs/DESKTOP-BETA-ROLLOUT.md` and related install docs reflect the real macOS beta release path.

#### Done summary

Shipped the macOS desktop beta artifact and release workflow.

What landed:

- release workflow now includes a macOS desktop packaging job
- GitHub release environment secrets/vars are wired for Developer ID + notarytool use
- tagged release `v0.33.3` completed successfully with macOS desktop packaging, Windows desktop packaging, npm publish, and release creation
- workflow pathing issues for macOS artifact upload were debugged and resolved through follow-up fixes

### Tasks 4 and 5: moved

- Task 4 (validate the macOS desktop beta on a clean-machine checklist), with task 3's open docs criteria, is now the parked spec `macos-desktop-beta-install-docs-and-checklist`.
- Task 5 (prove the linux-x64 desktop runtime and artifact path) is now the parked spec `linux-x64-desktop-runtime-proof`.
