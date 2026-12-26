---
id: skip-empty-graph-levels
title: Skip empty graph levels
---

## Goal

Avoid database round trips that cannot expand a graph after the frontier is empty.

## Acceptance Criteria

- R1. Verify fewer SQL statements and measure isolated, short, cyclic and dense traversal with real queries.
- R2. [inferred] Keep caps, overflow detection, direction, filtering, order, visibility and diagnostics unchanged for all supported depths.
- R3. Open a separate PR with impact, risks and limitations.

## Boundaries

No changes to query semantics, permissions, pruning or result limits.

## Decision Context

A depth-six query on an isolated root issued seven level statements. A dense graph is the negative control.

## Open Questions

None.
