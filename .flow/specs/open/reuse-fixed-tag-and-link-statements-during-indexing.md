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

## Open Questions

None.
