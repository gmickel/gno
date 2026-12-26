---
id: reuse-docview-outgoing-links-within-one-load
title: Reuse DocView outgoing links within one load
---

## Goal

Avoid duplicate link resolution on a successful document load.

## Acceptance Criteria

- R1. Measure requests, SQL executions and latency before and after on a real mount and representative documents.
- R2. [inferred] Preserve preview and panel independence on partial or HTTP failures, retry, standalone usage, collapse, navigation, reload and unmount. Prove stale responses cannot replace current links.
- R3. [inferred] Preserve aliases, order, duplicate links, resolution, scope and anchor behavior. Test both resolver paths. Provide browser evidence and follow checks on a separate PR.

## Boundaries

No shared global cache, access changes, schema changes or resolver threshold changes.

## Decision Context

The mounted preview and sidebar repeat one wiki query. The separate preview can still succeed when mixed resolution fails, so eliminating that fallback would regress navigation.

## Open Questions

None.
