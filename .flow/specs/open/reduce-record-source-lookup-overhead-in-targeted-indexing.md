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

Indexed equality against two explicitly cast text parameters saved about 40 to 50 ms per 5,000 paths on Bun 1.5 in an isolated CLI test. Combined reads and batch shortcuts were rejected. The underlying mechanism needs verification.

## Open Questions

None.
