---
id: count-legacy-status-chunks-once
title: Count legacy status chunks once
---

## Goal

Remove redundant chunk counting from index status without changing what the counters mean.

## Acceptance Criteria

- R1. Measure repeated status calls and query work across scoped and global indexes with and without legacy vectors and configured models.
- R2. [inferred] Preserve active distinct mirrors, freshness, duplicate handling, authoritative vector variants, malformed metadata errors, collection totals and snapshot consistency.
- R3. Report timings, confidence, remaining costs and risk in one PR. Follow checks and feedback.

## Boundaries

Read-only status calculation. No change to storage layout, indexing, scheduling, data deletion or migrations.

## Decision Context

The existing backlog query already traverses eligible chunks. A single-statement count fold preserved output in 392 independent comparisons. The shortcut that bypasses status validation is excluded.

## Open Questions

None.
