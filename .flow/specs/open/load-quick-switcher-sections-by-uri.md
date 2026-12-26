---
id: load-quick-switcher-sections-by-uri
title: Load Quick Switcher sections by URI
---

## Goal

Load the current note’s headings without downloading the document again.

## Acceptance Criteria

- R1. Use the current note URI and verify a single sections request and content read. Measure the before and after response sizes and latency without confusing uncompressed bytes and network transfers.
- R2. [inferred] Prove headings and navigation refer to the open note even when two notes share a document ID. Preserve anchor order, keyboard behavior, filtering, read policy, error handling and stale response safety.
- R3. Exercise the real switcher and route on collisions, missing content, reserved characters, slow responses and normal navigation. Record the correction and measurements in a separate PR.

## Boundaries

No changes to authorization, billing, schema, storage, deletion or server-side identity rules.

## Decision Context

The old two-request path discards the exact URI. Independent reproduction showed a second note’s heading on an ID collision. Loading sections by URI follows the documented current-note contract.

## Open Questions

None.
