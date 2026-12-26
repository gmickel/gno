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

Ten sequential Bun 1.5.0 runs on bee3e440 each reported 6,793 passes, three skips and zero failures. Median wall time was 362.56 seconds, ranging from 359.455 to 370.864 seconds. PR #405 added two test declarations and expanded another into two cases, bringing the matched parent to 6,799 cases.

Six readers covered 6,006 test declarations across 51 groups. A second reader challenged each group. The final selection protects tests tied to failures and keeps timing and cleanup checks that exercise real work. In a separate run with no GNO source or contract files available, seven MCP schema copies and three simulated components still passed all 165 tests. The remaining cuts remove duplicate checks or transfer their assertions to a matching interaction, including the running-profile poll and preview focus.

## Open Questions

None.
