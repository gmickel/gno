---
id: reduce-repeated-provenance-audit-path-checks
title: Reduce repeated provenance audit path checks
---

## Goal

Avoid iterating every requested path over every unrelated document for each pass of an audit.

## Acceptance Criteria

- R1. Measure the same real CLI audit and identical explicit path filters before and after on an index with near-matching and unrelated rows, including one-path, empty and broad controls.
- R2. [inferred] Retain exact path boundaries, source fallback, literal matching, case and Unicode, ordering and deduplication, filters, observation limits, fingerprints and stable snapshot checks. Compare full outputs, errors and exit statuses.
- R3. Open one measured PR starting with 10WH (10x Win Hunt) and report negative cases and risk.

## Boundaries

Preserve exact declared scopes and policy. No scope broadening, schema, security or migration changes. No merge.

## Decision Context

A provenance audit with 256 explicit paths and 256 selected documents took over two seconds with 12,544 near-prefix siblings. The same selection without those siblings took about 150 ms.

## Open Questions

None.
