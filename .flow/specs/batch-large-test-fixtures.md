---
id: batch-large-test-fixtures
title: Batch large test fixtures
---

## Goal

Reduce the cost of building large on-disk link and watcher test fixtures.

## Acceptance Criteria

- R1. Measure repeatable before and after wall time, CPU and write volume on equivalent seed data. Distinguish bytes submitted from physical disk writes.
- R2. [inferred] Keep the real adapter, row counts, checks and watcher and graph workload unchanged. Ensure setup failures fail the test and transaction boundaries do not change tested behavior.
- R3. Open a COMPUTE WINS PR with measurements and risk.

## Boundaries

Test fixture setup only. No production changes or reductions in coverage.

## Decision Context

Large seed loops in links and watch reconciliation tests each issue thousands of separate writes. Existing adapter transactions can group them.

## Open Questions

None.
