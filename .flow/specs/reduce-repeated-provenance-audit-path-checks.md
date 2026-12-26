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

The measured audit selected documents three times to check snapshot stability. Each pass still counts every eligible row, then reads up to 10,000 in ID order. Separate equality and slash-range probes let SQLite use both collection/path indexes. The selector drops redundant probes without changing the reported paths. A single remaining root uses the direct predicate, as do exceptional inputs such as NUL because SQLite text functions stop at that byte.

Restrict probes to one explicitly selected collection. Probing every collection slowed an unscoped audit over 256 one-document collections from 134 to 237 ms. Keeping the original SQL for zero or multiple collections brought both versions to 126 ms on that case.

Five alternating CLI trials per version after warmup on Bun 1.4.2 measured 2,479 → 110 ms median with those siblings and 3,246 → 116 ms with another 3,200 unrelated documents. One-path, no-path, unscoped and broad controls had overlapping ranges. These results apply to the measured distributions.

Check complete reports apart from clocks, including fingerprints, truncation, errors and exits. A repeated mid-audit change must still return `changed_during_audit` and exit 5.

## Open Questions

None.
