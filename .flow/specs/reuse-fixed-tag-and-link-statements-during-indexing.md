---
id: reuse-fixed-tag-and-link-statements-during-indexing
title: Reuse fixed tag and link statements during indexing
---

## Goal

Avoid repeated SQLite statement preparation during sync of ordinary documents.

## Acceptance Criteria

- R1. Measure the real update handler with plain, mixed, rich and existing documents under the pinned and current Bun runtimes, including negative controls and any memory overhead.
- R2. [inferred] Keep SQL text, bindings, calls, transaction boundaries, graph dirtiness, tag provenance, user links and cleanup behavior intact. Verify rollback, repeated binding, interleaving and reactivation.
- R3. Open one measured PR, start the description with COMPUTE WINS and follow feedback through green.

## Boundaries

Use cached statements for only the measured fixed operations. No insertion markers or shortcuts that suppress SQL. No merge because the operations include data removal.

## Decision Context

Independent tests favored statement reuse over skipping empty setters. On 1,500 plain notes the update handler measured 496 to 464 ms. There is no reduction in database trips.

Across Bun 1.4.2 and 1.5.0, reuse was faster in 113 of 120 paired updates adding 500 or 1,500 notes. For 1,500 additions, three statement objects handled 4,500 executions with the same bindings and 9,003 nested transactions. Unchanged scans and 32-note additions showed no reliable speedup. The largest paired median increase in peak memory was 3.3 MiB with default settings and 6.0 MiB with caching disabled.

## Open Questions

None.
