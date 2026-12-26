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

Build a set from the sorted, TZID-qualified exceptions only when more than one inclusion needs checking. Keep the raw RRULE exclusions separate. Three identical inclusions at a limit of two still yield one anchor and a truncation notice because the limit counts inclusions before deduplication.

Five alternating runs per version on Bun 1.5.0 with fresh indexes and the same folded 50,000 + 50,000 event put median `gno update --json` at 2,849 ms before and 232 ms after. Ordinary calendars and 300 dates per list showed no clear difference. With one inclusion and 50,000 disjoint exceptions, keeping a single scan avoided an extra 3.3 MiB of peak memory. With two inclusions and 50,000 exceptions, the set raised median adapter time from 37.7 to 40.5 ms.

Compare full records, errors, warnings and CLI results apart from elapsed time. For this fixture's UTC dates and 98 fixed event characters, 58,820 dates per list fit the event limit and 58,821 produced a partial snapshot on both versions. The 64-anchor output limit does not cap the input lists.

## Open Questions

None.
