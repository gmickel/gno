---
id: avoid-rewriting-clean-shared-fts-rows
title: Avoid rewriting clean shared FTS rows
---

## Goal

Reduce repeated full-text index writes when several source paths have identical content.

## Acceptance Criteria

- R1. Measure real sync cost and statement counts before and after on duplicate, mixed and unique collections. Test more than one document size and report residual complexity.
- R2. [inferred] Preserve stale and missing row repairs for all active owners across collections. Match exact document identity, path, title, body and marker. Verify search ranking and visibility, transactions and rollback, vector identity and cache freshness on actual changes.
- R3. Open a separate PR with measured risk and CI. Leave it open for human approval.

## Boundaries

Ordinary shared-mirror ingestion only. No changes to explicit rebuild and recovery, single-owner indexing, deletion policies, migrations or authorization.

## Decision Context

Only a successful ordinary file upsert supplies the document ID to the layout writer. Always rewrite that owner. Skip a sibling only after matching its marker and actual full-text row. A marker-only control left five of ten active projections incorrect. A broader filter also changed vector activation on direct layout refreshes.

Seven alternating sync runs per version on 300 identical 1 KB templates reduced median time from 4,141 to 179 ms and full-text rewrites from 45,150 to 300. Unique-file timings overlapped. Owner reads and body comparisons still grow quadratically for one large group. Peak process memory rose from 106 to 116 MiB on 64 identical 12.8 KB files.

## Open Questions

None.
