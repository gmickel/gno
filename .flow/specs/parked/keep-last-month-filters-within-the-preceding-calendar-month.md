---
id: keep-last-month-filters-within-the-preceding-calendar-month
title: Keep last month filters within the preceding calendar month
---

## Goal

Keep last month filters within the preceding calendar month.

## Acceptance Criteria

- R1. Verify late March in leap and non-leap years, year boundaries and months of different lengths. Compare relative and explicit dates through search.
- R2. [inferred] Reproduce against isolated synthetic inputs and add a focused regression check.

## Boundaries

Separate follow-up from a read-only audit. Preserve source files, existing public contracts and unrelated formats.

## Decision Context

With the same two indexed notes and a fixed UTC clock, last month selected February on March 28 2026 but March on March 29 to 31. Explicit February bounds retained the correct result. Repeated on two fresh indexes at bee3e440.

## Open Questions

None.
