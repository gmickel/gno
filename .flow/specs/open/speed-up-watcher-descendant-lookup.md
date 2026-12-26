---
id: speed-up-watcher-descendant-lookup
title: Speed up watcher descendant lookup
---

## Goal

Keep small directory changes fast in collections with many unrelated documents.

## Acceptance Criteria

- R1. Measure real dirty directory classification and descendant lookup before and after at several sizes including small and wide changes.
- R2. [inferred] Preserve physical and logical record source semantics, case and Unicode boundaries, active rows, validation, duplicate handling, ordering, overflow and reconciliation fallback.
- R3. Open a 10WH (10x Win Hunt) PR with query-plan evidence, workload timings and risk.

## Boundaries

Use existing indexes. No migration, new cache, watcher scheduling change or change to limits.

## Decision Context

A four-file directory change on 250,000 synthetic rows spent almost all of its 69 ms classification time looking up descendant source paths.

## Open Questions

None.
