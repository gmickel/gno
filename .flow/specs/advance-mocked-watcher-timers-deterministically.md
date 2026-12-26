---
id: advance-mocked-watcher-timers-deterministically
title: Advance mocked watcher timers deterministically
---

## Goal

Reduce tool wait time spent sleeping in simulated watcher tests.

## Acceptance Criteria

- R1. Measure wall time on unchanged cases before and after. Use a TOOL CALL WINS PR with ranked impact and risk.
- R2. [inferred] Preserve assertions, retry thresholds, nonoccurrence windows and isolation. Demonstrate that representative behavior faults still fail. Confirm timer restoration and compatibility on supported Bun versions.
- R3. [inferred] Keep real watcher integration tests on real time and verify both focused and complete test runs.

## Boundaries

Test-only. No changes to product timing or watcher contracts, no test deletions or wall-time assumptions that bypass pending I/O.

## Decision Context

An isolated experiment brought three simulated watcher files from about 32 s to under 1 s. A single large virtual time jump missed asynchronous activity and failed five checks.

The completed fixture advances the same 98 observation windows (80.33 s total) and the nested 200 ms in-flight delay. It waits for snapshot construction and active syncs to settle between timer deadlines, except for gates the test explicitly holds. It restores real timers before filesystem cleanup. The real watcher integration files and the host fixes suite with a real-time disposal boundary remain unchanged.

## Verification

- R1. Three interleaved measurements per arm on Linux, with the 13 original files overlaid read-only for the baseline, ran 69 tests and 221 assertions each time. Bun 1.4.2 took 81.07 s (81.02–81.08) before and 0.569 s (0.437–0.575) after. Bun 1.5.0 took 80.98 s (80.94–81.05) before and 0.398 s (0.344–0.437) after. The gain applies to this selection.
- R2. On each version 25 randomized seeds passed with real timer and clock restoration checked between tests. Independent in-memory faults for fixed retry delay, premature readiness polling and skipped startup reconciliation failed two, one and six tests respectively on both versions.
- R3. Bun 1.5.0 passed the full isolated suite (6,793 passed, 3 skipped, 0 failed). Lint and formatting passed. No product code changed.

## Open Questions

None.
