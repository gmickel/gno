---
id: speed-up-repeated-section-quote-resolution
title: Speed up repeated section quote resolution
---

## Goal

Remove the repeated full heading scan when resolving many occurrences of a section quote in an edited document.

## Acceptance Criteria

- R1. Measure real SDK resolution on repeated headings and boilerplate in a large manual after a separate edit. Include short, ordinary and unchanged documents as controls.
- R2. [inferred] Preserve the complete ordered candidates, counts, ambiguity and structural fallback, nested spans and tie handling, duplicate anchors, heading marker offsets, Unicode and all error cases. Compare differential outcomes on adversarial inputs.
- R3. Open a separate PR with 10WH (10x Win Hunt) on the first line, measured scope and risks.

## Boundaries

Only section target resolution. No protocol, stored data or selection policy changes. No merging.

## Decision Context

Quote hits advance through the document. Each parsed heading starts on a distinct line, and its span ends before the next heading of equal or lower level. Track only the enclosing spans, starting at the title offset. This leaves child markers with the parent and preserves the structural pass that can replace a candidate without changing its position.

Nine alternating SDK trials on the same edited 18,000-heading manual measured median resolution at 438 ms before and 47 ms after. At 2,000 headings it was 7.7 ms and 3.1 ms. Short notes and unchanged documents showed no clear improvement. Full ordered results and transport projections matched across 19,263 differential cases, plus 48 SDK error comparisons.

## Open Questions

None.
