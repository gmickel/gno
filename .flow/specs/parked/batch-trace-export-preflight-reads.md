---
id: batch-trace-export-preflight-reads
title: Batch trace export preflight reads
---

## Goal

Reduce repeated database queries when preparing a large export of persisted retrieval traces.

## Acceptance Criteria

- R1. Measure total export wall time, SQL executions and memory at small, representative and large sizes.
- R2. [inferred] Preserve validation and error precedence, mixed-case identifiers, ordered output, policy, receipt verification, bounds and fresh post-write checks. Confirm failure paths against baseline.
- R3. If a safe measurable improvement survives, give it a separate PR. Keep it open for approval.

## Boundaries

No changes to authorization, policy, manifests, storage, audit retention or export ordering. Do not introduce cross-request caching.

## Decision Context

The per-ID validation pass performed thousands of reads in a 1,000-trace example. A bulk preflight can change errors and memory usage, so reject implementations that do so.

## Open Questions

None.

A direct bulk substitution changed which error is returned, could read beyond a scoped store and expanded an early failure from three to 300 event rows. This remains parked until a bounded approach preserves access and error ordering.
