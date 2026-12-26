---
id: speed-up-calendar-exception-date-membership
title: Speed up calendar exception date membership
---

## Goal

Avoid repeated linear scans of normalized exception dates during iCalendar expansion.

## Acceptance Criteria

- R1. Measure real conversion and CLI update on unusually large valid recurrence sets, everyday calendars and negative controls.
- R2. [inferred] Preserve time zones, DST handling, deduplication, explicit date multiplicity, RRULE behavior, cancellation, caps, sort order, truncation reporting and warnings. Compare actual outputs.
- R3. Open one PR with 10WH (10x Win Hunt) first and identify the scale at which it matters.

## Boundaries

No model, parser format, recurrence policy, indexing or stored layout changes. No merge.

## Decision Context

A stress calendar with 50,000 additional dates and 50,000 distinct exceptions took about 2.8 seconds on update. A small calendar showed no meaningful gap.

## Open Questions

None.
