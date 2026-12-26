---
id: reduce-record-source-lookup-overhead-in-targeted-indexing
title: Reduce record-source lookup overhead in targeted indexing
---

## Goal

Remove measured per-path latency in the existing indexed record-source lookup without changing the number or order of reads.

## Acceptance Criteria

- R1. Compare the same indexed query, query plan, SQL bindings and CLI before and after on both supported Bun versions. Cover large unchanged and edited subsets, ordinary batches, actual record containers, missing and inactive records.
- R2. [inferred] Verify typed input, Unicode, embedded NUL, malformed stored metadata, row order, collection boundaries, availability hooks, visibility under interleaving and rollback. Do not hide a failing read.
- R3. Open a separate performance PR only if reproducible with negligible downside and explain the evidence behind the explicit SQL types. Do not claim fewer database round trips.

## Boundaries

Only the existing listRecordDocuments SQL predicates. No new interfaces, caching, missing-root behavior or sync control flow changes.

## Decision Context

Both parameters compare against TEXT columns. On Linux with Bun 1.5.0 and SQLite 3.54.1, the original query and each single cast triggered 5,000 automatic recompilations for 5,000 misses. Casting both parameters to TEXT reduced that count to zero with the same two-column index search and sort. Bun 1.4.2 and SQLite 3.53.2 already recorded zero in all four cases.

Across 24 alternating CLI pairs, the median paired saving was 48 ms for 5,000 unchanged paths and 53 ms with 50 edits on Bun 1.5.0. There was no measurable gain on Bun 1.4.2. A separate randomized check found a small peak RSS increase on Bun 1.5.0 (0.82 and 1.42 MiB respectively). Leave that tradeoff for a merge decision. Combining reads or caching a batch would change when failures and newly written records become visible.

## Open Questions

None.
