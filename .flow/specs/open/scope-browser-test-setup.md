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

## Open Questions

None.
