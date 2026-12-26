---
id: skip-identical-vector-mirror-writes-on-reuse
title: Skip identical vector mirror writes on reuse
---

## Goal

Avoid deleting and reinserting a byte-identical v1 search mirror row when an owner binds to an existing vector.

## Acceptance Criteria

- R1. Measure actual directory renames, cross-collection reuse and partial edits against explicit writes and small controls. Report operation counts and latency.
- R2. [inferred] Preserve missing and malformed input errors, exact BLOB equality, repair when missing or unequal, transactions, leases, dirty-state maintenance, variant and owner checks, v2 maps, quantization, activation, retrieval ranks and ties across scopes.
- R3. Run isolated focused and full tests with public workflow verification. Leave a separate measured PR open for approval.

## Boundaries

Only reuse where search is available and the caller supplied no embedding. No new schema or change to transfer or deletion semantics. No merge.

## Decision Context

On 1,000 synthetic Markdown notes with 3,000 reusable chunks, an isolated rename and reindex fell from 962 to 840 ms. The independent challenge found matching v2 and retrieval behavior, including ties and byte repairs.

Across eight paired runs on 1,000 notes, median sync and embedding time after a folder rename fell from 1,433 to 1,176 ms. Both versions bound all 3,000 owners. The change avoided 6,000 v1 writes. With all 1,000 rows missing in a separate control, both versions restored every row and the join cost about 4 ms. A single edited note showed no measurable benefit.

## Open Questions

None.
