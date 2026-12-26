---
id: reject-invalid-explicit-context-dates-before-inference
title: Reject invalid explicit context dates before inference
---

## Goal

Ensure context requests cannot silently replace an invalid user-supplied date filter with an inferred interval.

## Acceptance Criteria

- R1. Reproduce with the same invalid explicit bound for a plain query and a query containing today. Check both bounds and error reporting on public surfaces.
- R2. [inferred] Preserve valid explicit bounds and temporal inference for requests with neither bound. Keep unrelated query semantics intact.

## Boundaries

Only the context input validation contract. No storage changes.

## Decision Context

Under UTC, normalizeContextBuildInput rejected since not-a-date with goal reports, yet accepted the identical invalid bound as a full-day range when the goal was reports today. Confirmed on 86628e32.

## Open Questions

None.
