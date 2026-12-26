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

## Open Questions

None.
