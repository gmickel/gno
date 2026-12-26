---
id: preserve-transcript-text-with-an-explicit-json-speaker
title: Preserve transcript text with an explicit JSON speaker
---

## Goal

Preserve transcript text with an explicit JSON speaker.

## Acceptance Criteria

- R1. Test explicit speaker fields, literal colon prefixes, inferred speakers and transcript keyword search. Keep valid speaker attribution and record locators stable.
- R2. [inferred] Reproduce against isolated synthetic inputs and add a focused regression check.

## Boundaries

Separate follow-up from a read-only audit. Preserve source files, existing public contracts and unrelated formats.

## Decision Context

With explicit speaker Ada, the example Status: ready was indexed as ready and could no longer be found by Status. Source remained intact. Repeated on two fresh indexes at bee3e440.

## Open Questions

None.
