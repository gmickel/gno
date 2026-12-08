---
id: linux-x64-desktop-runtime-proof
title: Prove the linux-x64 desktop runtime and artifact path
---

# linux-x64-desktop-runtime-proof Prove the linux-x64 desktop runtime and artifact path

## Goal & Context
<!-- scope: business -->

Prove or reject the first Linux desktop beta target. This is fn-57's task 5, which was left when the repository moved to Flow. In its words: "The goal is not broad Linux support. The goal is one explicit proof target: `linux-x64`, Ubuntu `22.04+`."

The work: build the packaged desktop shell and runtime on that baseline, verify packaged runtime behavior (`gno doctor --json`, the core indexing/search path, extension loading), confirm whether the current shell/runtime can produce a supportable Linux desktop artifact, choose the first Linux artifact shape (portable unpacked bundle or AppImage-style path) from what actually works, and document exactly what remains experimental or unsupported.

## Acceptance Criteria
<!-- scope: both -->

- **R1:** Linux desktop validation is run on an explicit `linux-x64` baseline (Ubuntu `22.04+`). Errors: if the packaged shell cannot be built or does not start there, the result is a recorded rejection with its output, not a pass.
- **R2:** Packaged runtime proof covers `gno doctor`, indexing, search, `sqlite-vec`, and vendored `fts5-snowball` load. Errors: any of these failing inside the packaged runtime keeps Linux desktop experimental (R5).
- **R3:** The first Linux desktop artifact recommendation is explicit. No error surface beyond R1.
- **R4:** Unsupported Linux arches/distros are explicitly called out. No error surface beyond the docs being wrong.
- **R5:** Docs are updated to say whether Linux desktop remains experimental or graduates to beta. No error surface beyond the docs being wrong.

## Boundaries
<!-- scope: business -->

- Broad Linux desktop support, Linux arm64 desktop, and distros other than the chosen baseline.
- The macOS beta docs and checklist are the separate parked spec `macos-desktop-beta-install-docs-and-checklist`.

## Decision Context
<!-- scope: both -->

On 2026-12-08, `docs/PACKAGING.md` and `docs/DESKTOP-BETA-ROLLOUT.md` list Linux x64 desktop as experimental until packaged-runtime proof exists on Ubuntu `22.04+`. They list Linux arm64 desktop as unsupported, because there is no runtime proof and no vendored stemmer binary for it. No packaged Linux desktop proof had been run.
