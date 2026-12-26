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

The fourth fresh search found 45,150 full-text rewrites for 300 identical files. Checking only the mirror marker lost repairs. Compare all fields and prove vector freshness under both changed and unchanged inputs.

## Open Questions

None.
