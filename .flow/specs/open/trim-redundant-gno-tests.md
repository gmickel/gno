---
id: trim-redundant-gno-tests
title: Trim redundant GNO tests
---

## Goal

Reduce test and CI time while protecting tests that caught real defects.

## Acceptance Criteria

- R1. Establish time, failure and flake baselines with ten full local suite runs and thirty days of PR CI data.
- R2. Review actual PR and local agent failures over thirty days. Mark regression-catching tests good, then classify remaining tests as keep, trim or delete using multiple readers.
- R3. Remove only demonstrably redundant or ineffective coverage. [inferred] Verify that meaningful behavior checks remain, including known regressions and failure handling.
- R4. Deliver a single PR with before and after suite results and CI wall time. Diagnose and address remaining bottlenecks in coordination with the separate CI work.

## Boundaries

No deletion quota. Keep test isolation and failure detection. Preserve runtime behavior and separate CI workflow edits.

## Decision Context

An unchanged or slower CI wall time requires evidence about the critical path. Use the same isolated environment and instrumentation before and after.

## Open Questions

None.
