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

The production switcher displayed a different collection’s heading and navigated to a missing anchor in the open note. Bind the headings and the jump to the same URI. A page fragment belongs to the browser, while an encoded hash in a filename belongs to the URI. Ignore replies from a previous location or a closed switcher.

On a synthetic long note, the mounted switcher went from two requests, six SQL queries and two content reads to one request, two queries and one content read. The uncompressed bodies totaled 2,174,411 bytes before and 145 bytes after. Recheck missing notes and policy rejection alongside successful opens. Neither may fall back to a different note.

## Open Questions

None.
