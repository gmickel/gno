---
id: avoid-attachment-scans-for-plain-exports
title: Avoid attachment scans for plain exports
---

## Goal

Avoid enumerating unrelated files when a single exported note cannot reference an attachment.

## Acceptance Criteria

- R1. Measure repeated local exports for empty, medium and large collections on identical bodies. Verify complete payloads, diagnostics, identity, audit, failures and warnings.
- R2. [inferred] Preserve privacy checks, sanitizer behavior, ambiguous assets, collection exports and every attachment-capable path. Verify positive and negative cases across real CLI and HTTP.
- R3. Open a 10WH (10x Win Hunt) PR with impact, risk and any limits.

## Boundaries

No policy, permission or network changes. No deployment or publication.

## Decision Context

A 50,000-file synthetic tree spent almost all its local export time enumerating basenames. Independent checks ruled out replacing an empty index with null and skipping scans for text that might gain an attachment during sanitization.

Keep the full sanitizer with an empty map only when the raw note contains no `!`. Removing a private image can join `!` and `[[` into an embed. Seven paired loopback requests at 50,000 siblings measured median times of 116.2 ms before and 4.7 ms after. A filesystem watch confirmed that only plain single-note exports stopped opening a sibling directory.

## Open Questions

None.
