---
id: make-bun-1-5-the-default
title: Make Bun 1.5 the default version
---

## Goal

Develop, test, release and ship the desktop app with Bun 1.5 instead of 1.4.2. GNO already supports 1.5 (`support-bun-1-5`). npm users bring their own Bun and notice nothing; desktop users get the new Bun with the next release.

**Start when** the first 1.5 patch release (1.5.1 or later) is out. Before starting, read the regressions reported against that version and check whether one affects GNO.

## Acceptance Criteria

- **R1:** `devDependencies.bun` and every pinned `bun-version` in the workflows name the same 1.5 patch release. A test fails when they differ `[inferred]`.
- **R2:** GNO still supports 1.4.1 and later. `engines.bun` and the 1.4.1 watcher jobs stay, and no code needs an API that only 1.5 has.
- **R3 [inferred]:** Pull requests run the full Linux suite on the new default and on 1.4.1, the minimum. `CI result` fails when either fails.
- **R4 [inferred]:** `@types/bun` stays at the minimum version, so the type check reports the use of an API that 1.4.1 does not have.
- **R5:** The packaged desktop app works with the new Bun on Windows and macOS before the change is merged: it starts, indexes a folder, finds a note by keyword and by meaning with a local model, and quits without a crash report. If it fails on either system, the default stays at 1.4.2.
- **R6 [inferred]:** The browser clipper built with the new Bun passes its package checks and the Chromium test.
- **R7 [inferred]:** Dependabot no longer proposes `bun` and `@types/bun`, so a grouped update cannot change the default or the desktop app's Bun.
- **R8 [inferred]:** The CI table in `.github/CONTRIBUTING.md` matches, and the changelog names the new Bun in the desktop app.

## Boundaries

- No higher minimum version. That would shut out people on 1.4 and is a separate decision.
- No 1.5-only features and no native build (`native-gno-build`).
- No release only for this change. It ships with the next one.
- Linux desktop stays out (`linux-x64-desktop-runtime-proof`).

## Decision Context

**Why wait.** 1.5.0 came out on 18 Dec 2026. On 23 Dec, 14 regression issues opened since 1 Dec were still open. None affected GNO's tests, but desktop users cannot change the bundled Bun themselves.

**Where the version is set (read on 23 Dec 2026).** `package.json` with `bun.lock`, and the workflows `ci.yml`, `publish.yml`, `publish-skill.yml` and `windows-packaging.yml`. In `ci.yml` the version also appears in two matrices and four conditions, and `test/scripts/ci.test.ts` checks one of them. `electrobun.config.ts` takes the desktop app's Bun from `devDependencies.bun`.

**What checks the desktop app today**

| System | Check | When it runs | Missing for R5 |
| --- | --- | --- | --- |
| Windows | `verify-packaged-runtime.ts`: bundled Bun version, `init`, `update`, `doctor`, keyword search | every PR that changes `package.json` | starting the app, search by meaning |
| macOS | signed build, launch self-test (server answers, app quits), crash report check | only in `publish.yml` | opening the window, both searches |

A dry run on the branch builds and launches the macOS app before the merge: `gh workflow run publish.yml --ref <branch> -f publish=false`.

**Measured with 1.5.0**

- `bun install` leaves `bun.lock` unchanged.
- The clipper archive builds reproducibly, but its bytes differ from the 1.4.2 build. Its checksum changes with the switch.

**Dependabot.** PR #377 raises `bun` and `@types/bun` to 1.5.0 as part of 48 updates. Merging it as it is would switch the desktop app's Bun without R5 and leave the workflows on 1.4.2.

## Open Questions

None.
