---
id: scope-browser-test-setup
title: Scope browser test setup
---

## Goal

Make focused non-browser Bun tests avoid paying for a full browser environment.

## Acceptance Criteria

- R1. Compare warmed interleaved focused runs with CPU, RSS and elapsed time, then run all tests.
- R2. [inferred] Preserve browser setup order, cleanup and globals for browser-dependent tests including standalone, mixed-order, full-suite and CI runs. Exercise supported Bun versions.
- R3. Publish a COMPUTE WINS PR with impact and risk.

## Boundaries

No test deletion, glob-based omission, special bypass flags, runtime changes or reduced checks.

## Decision Context

An isolated three-test invocation spent most of its startup and about 39 MiB of RSS on a DOM it did not use. Verify other suites before changing initialization.

Browser tests import the DOM helper so globals exist when Testing Library binds
to the document. Keep reset and cleanup in the preload because Bun scopes hooks
registered by a test module to the first importing file. Include clipper
extraction and preview, navigation and PDF dependencies in standalone checks.
Static UI imports also need globals first. Radix caches a no-op layout hook
if it loads without a document, even through a server-rendered component.
The trace form regression checks that the selected judgment is visible.

Across 20 warmed, alternating pairs on Bun 1.4.2, the three-test CLI median
fell from 88.6 to 8.8 ms elapsed, 106.4 to 9.0 ms CPU and 71.7 to 26.1 MiB
peak RSS. Bun 1.4.1, 1.4.2 and 1.5.0 each passed 6,795 tests with three existing
skips and an empty test temporary directory.

## Open Questions

None.
