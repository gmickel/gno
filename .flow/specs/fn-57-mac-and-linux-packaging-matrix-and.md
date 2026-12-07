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

- [ ] macOS and Linux packaging targets are defined separately for CLI and desktop.
- [ ] Support tiers are explicit by OS/architecture.
- [ ] Artifact recommendations are recorded (tarball/dmg/pkg/AppImage/etc.).
- [ ] Runtime bundling assumptions are documented.
- [ ] Docs/release planning can reference the matrix without guesswork.

## References

- `/Users/gordon/work/gno/docs/DESKTOP-BETA-ROLLOUT.md`
- `/Users/gordon/work/gno/desktop/electrobun-shell/README.md`
- `/Users/gordon/work/gno/src/store/sqlite/setup.ts`
- `/Users/gordon/work/gno/src/store/vector/sqlite-vec.ts`
- `/Users/gordon/work/gno/src/store/sqlite/fts5-snowball.ts`

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Define packaging targets and support tiers by platform

_Classic status: todo (task file)._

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

- [ ] Platform matrix is written down for macOS and Linux.
- [ ] CLI and desktop are treated as separate support surfaces.
- [ ] Artifact recommendations are explicit.
- [ ] Runtime dependency assumptions are explicit.
- [ ] Result is concrete enough to drive docs and release work.

#### Done summary

Defined the macOS/Linux packaging matrix and support tiers.

Changes:

- added a user-facing packaging matrix doc for CLI vs desktop surfaces
- clarified macOS/Linux support tiers, artifact shapes, and runtime bundling assumptions
- linked install and desktop rollout docs to the new matrix
- documented Linux desktop as experimental and macOS desktop as the primary beta target

### Task 2: Build macOS signed/notarized desktop beta pipeline

_Classic status: todo (task file)._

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

- [ ] A repo-local macOS desktop release path exists (script or equivalent documented command path) for `desktop/electrobun-shell`.
- [ ] The path signs with Developer ID + hardened runtime.
- [ ] The path submits the app for notarization and staples the result.
- [ ] The path verifies the final app or archive with `codesign`, `stapler validate`, and `spctl`.
- [ ] Output artifact shape is explicit (`.zip`, `.dmg`, or both) and matches the packaging matrix.
- [ ] Required signing/notarization prerequisites are documented in-repo.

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

_Classic status: todo (task file); after task 2._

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

- [ ] A GitHub Actions workflow or equivalent CI release path exists for macOS desktop beta artifacts.
- [ ] Required release environment secrets/vars are documented.
- [ ] The workflow uploads the chosen macOS desktop beta artifact(s) on release/tag builds.
- [ ] The release docs specify where testers/users download the artifact and what is versioned/immutable.
- [ ] `docs/DESKTOP-BETA-ROLLOUT.md` and related install docs reflect the real macOS beta release path.

#### Done summary

Shipped the macOS desktop beta artifact and release workflow.

What landed:

- release workflow now includes a macOS desktop packaging job
- GitHub release environment secrets/vars are wired for Developer ID + notarytool use
- tagged release `v0.33.3` completed successfully with macOS desktop packaging, Windows desktop packaging, npm publish, and release creation
- workflow pathing issues for macOS artifact upload were debugged and resolved through follow-up fixes

### Task 4: Validate macOS desktop beta on clean-machine checklist

_Classic status: todo (task file); after task 3._

#### Description

Create the operational validation pass for the macOS desktop beta after the build/release path exists.

Use the clean-machine notarized-release validation patterns in `~/work/transcribe` as the model, but adapt them to GNO's desktop shell and local-runtime behavior.

Scope:

- define a macOS desktop-beta validation checklist
- include installation from the shipped artifact, not from a local app bundle
- verify first-run onboarding, add-folder flow, indexing, search, presets, deep links, singleton handoff, and file actions
- verify Gatekeeper/notarization acceptance on a clean machine or clean-user-path install
- record rollback/support expectations for a failed beta

#### Acceptance

- [ ] A macOS desktop-beta manual QA / clean-install checklist exists in-repo.
- [ ] The checklist validates the shipped artifact, not just source checkout behavior.
- [ ] The checklist includes Gatekeeper/notarization validation steps.
- [ ] The checklist covers core desktop flows: onboarding, indexing, search, presets, deep links, and second-launch handoff.
- [ ] The rollout doc includes explicit rollback/support notes for beta failures.

### Task 5: Prove linux-x64 desktop runtime and artifact path

_Classic status: todo (task file); after task 2._

#### Description

Prove or reject the first Linux desktop beta target after the macOS path is defined.

The goal is not broad Linux support. The goal is one explicit proof target:

- `linux-x64`
- Ubuntu `22.04+`

Scope:

- build the packaged desktop shell/runtime on the chosen Linux baseline
- verify packaged runtime behavior (`gno doctor --json`, core indexing/search path, extension loading)
- confirm whether the current shell/runtime can produce a supportable Linux desktop artifact
- choose the first Linux artifact shape (portable unpacked bundle vs AppImage-style path) based on what actually works
- document exactly what remains experimental or unsupported

#### Acceptance

- [ ] Linux desktop validation is run on an explicit `linux-x64` baseline.
- [ ] Packaged runtime proof covers `gno doctor`, indexing, search, `sqlite-vec`, and vendored `fts5-snowball` load.
- [ ] The first Linux desktop artifact recommendation is explicit.
- [ ] Unsupported Linux arches/distros are explicitly called out.
- [ ] Docs are updated to reflect whether Linux desktop remains experimental or graduates to beta.
