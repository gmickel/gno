---
id: skip-empty-graph-edge-staging-work
title: Skip empty graph edge staging work
---

## Goal

Reduce database work when reconciling one document with no edges for a source.

## Acceptance Criteria

- R1. Measure database statement counts and real graph projection times for full, mixed, incremental and nonempty cases.
- R2. [inferred] Preserve scoped stale-edge removal, transaction boundaries, temp-table lifetime, rollback, prior rows, dirty markers, recovery, IDs and other sources. Inject a trigger failure inside an outer transaction.
- R3. Report results and risk in a separate PR. Keep it open for approval.

## Boundaries

No schema or changes to what may be removed. Do not merge this change to the deletion path.

## Decision Context

An unprotected delete changed partial rollback. A scoped statement inside the existing transaction preserved recovery and reduced work.

## Open Questions

None.
