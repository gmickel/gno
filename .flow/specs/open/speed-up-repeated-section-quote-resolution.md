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

On an 18,000-heading manual, the SDK spent about 400 ms resolving a repeated quote. A monotone heading traversal can avoid rechecking millions of impossible spans.

## Open Questions

None.
