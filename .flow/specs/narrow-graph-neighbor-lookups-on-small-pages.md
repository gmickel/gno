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

The ordinary graph page can carry one collection and up to 16 required tags. Keep every other filter on the original SQL. The page limit of 60 distinct docids does not bound the number of matching documents. One extra statement checks that the docid index exists and that there is no 129th matching owner across all collections. The final read applies the full eligibility predicate and returns all matching rows in ID order.

Across 21 interleaved pairs on 50,000 synthetic notes, a tagged 15-ID SDK query went from 17.25 to 1.42 ms median, with 20 to 21 statements. A 60-ID page on 120 notes after ANALYZE cost 0.03 ms more at the median, within overlapping interquartile ranges. With 12,500 unrelated copies sharing one ID, the probe selected the original lookup.

## Open Questions

None.
