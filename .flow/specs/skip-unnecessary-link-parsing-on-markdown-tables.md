---
id: skip-unnecessary-link-parsing-on-markdown-tables
title: Skip unnecessary link parsing on Markdown tables
---

## Goal

Reduce indexing time on link-free Markdown containing dense inline code.

## Acceptance Criteria

- R1. Measure actual updates and component costs on a large table corpus before and after. Include a link-bearing control, smaller documents and edits adding or removing links.
- R2. [inferred] Preserve extracted links, offsets, graph, structure, change history, chunks, exclusions and error behavior. Cover every accepted link syntax and callers on both sides of an edit.
- R3. Open a 10WH (10x Win Hunt) PR with interleaved measurements and risk.

## Boundaries

No parser dependency, format, schema or safety threshold changes.

## Decision Context

A 1,200-row inline-code table repeatedly triggered costly code exclusion parsing. Equal-length plain text is a diagnostic comparison. The performance claim requires identical input.

File preparation can skip code exclusions only when the revision has neither `[` nor `{{`. Logseq block embeds such as `{{embed ((id))}}` need no brackets. Check each revision independently and pass an explicit empty link list to the change journal so it still records headings, dates and typed edges. Keep the shared exclusion parser for other consumers, including bare URL audits. Recheck the two openers whenever link syntax expands.

Measured on Bun 1.5.0 with one CPU, alternating three runs of each build against the same synthetic notes. Each run took the median of five edits to eight 1,200-row tables with one code span per row. Median `gno update` wall time fell from 3,515 ms (run medians 3,465–3,725) to 240 ms (231–273). Both builds returned all eight notes byte for byte and reported 80 chunks. One real link kept the full parse, with no measurable speedup.

Ten alternating edits adding or removing a link produced identical links, backlinks and structural deltas on both builds. Keep differential tests for each revision, identical re-ingest and relocation, including escaped cell pipes, code spans, comments, Unicode positions and bracket-free relations.

## Open Questions

None.
