---
id: avoid-excess-journal-reads-at-the-count-cap
title: Avoid excess journal reads at the count cap
---

## Goal

Reduce excess SQLite rows read into JavaScript when a journal at its retained entry limit receives a new change.

## Acceptance Criteria

- R1. Benchmark isolated real sync on a full journal, both append and removal workloads, against a below-limit control. Report statement and row counts, wall time and regressions.
- R2. [inferred] Preserve age, count and byte policy for simultaneous limits, gaps and multi-batch evictions. Compare retained rows, sequence positions, sizes, counters, cursor behavior, rollback and failure handling with the current implementation.
- R3. Ship one separate measured PR and leave it open for human approval.

## Boundaries

Only read less for retention decisions. No policy, schema, deletion behavior or lifetime changes. No merge.

## Decision Context

At the ordinary 10,000-entry cap, evicting a single change transferred 256 rows. Independent counterexamples ruled out changing the state query or deriving a variable limit from unchecked counters. Use a one-row scan only for one excess entry when age and byte limits are already satisfied. Keep the original batch size otherwise.

## Open Questions

None.
