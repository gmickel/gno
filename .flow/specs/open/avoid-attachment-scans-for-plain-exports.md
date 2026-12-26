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

## Open Questions

None.
