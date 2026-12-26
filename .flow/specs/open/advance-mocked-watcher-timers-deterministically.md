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

## Open Questions

None.
