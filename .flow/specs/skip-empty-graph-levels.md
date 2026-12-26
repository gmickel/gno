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

Stop only when the previous frontier is empty. A three-node chain at depth one
with a visited limit of two still needs a second query to report `maxDepth reached`.

At depth six, measured level statements fell from seven to one for an isolated
root, two for one link and three for a cycle with an exit. The dense control
still issued seven. Every traversal retained the final node and edge reads.
All 900 comparisons across depths one through six matched on a synthetic index.

## Open Questions

None.
