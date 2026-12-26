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

The sidebar stays mounted at phone widths. Share its initial wiki rows only when resolution is available. Retry updates the panel alone. A new document load aborts both the old mixed read and any wiki fallback, including when the ID stays the same. Among 4xx responses, only a changed policy epoch (409 EGRESS_POLICY_CHANGED) or a full reader queue (429 RATE_LIMITED) allows one independently authorized wiki read. A definitive rejection stops the read.

Eight paired mounts on 10,000 synthetic documents with eight wiki links and one Markdown link cut two requests and 11 SQLite reads to one request and six reads. Median mount time fell from 376 to 224 ms. The fallback waits for the first response. With a simulated 180 ms delay before HTTP 500, median time to working preview links rose from 136 to 324 ms. Keep that tradeoff visible alongside the successful case.

## Open Questions

None.
