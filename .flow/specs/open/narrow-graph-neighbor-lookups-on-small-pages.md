---
id: narrow-graph-neighbor-lookups-on-small-pages
title: Narrow graph neighbor lookups on small pages
---

## Goal

Avoid rebuilding a full-collection eligibility list for each small page of ordinary graph neighbors.

## Acceptance Criteria

- R1. Measure end-to-end query and graph expansion at small and large sizes with and without planner statistics. Explicitly report any additional statements, page cardinality and control results.
- R2. [inferred] Retain eligibility, isolation, errors, ordering and metadata handling. Cover collisions across scopes, empty scopes, typed filters, large tag lists, inactive rows, hash filters, missing indexes, dense pages and high multiplicity.
- R3. Open a separate PR if the bounded approach is materially faster without significant regressions. Report the negatives and leave open.

## Boundaries

Ordinary small graph-neighbor pages only. Keep existing semantics and full fallback for exceptional shapes. No schema, visibility, ranking or authorization changes. No merge.

## Decision Context

On 50,000 notes, 15-neighbor queries spent about 30 ms materializing a full eligibility list. Independent checks rejected a generic rewrite on error handling, large ID groups and colliding IDs.

## Open Questions

None.
