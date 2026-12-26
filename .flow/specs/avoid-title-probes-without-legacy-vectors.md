---
id: avoid-title-probes-without-legacy-vectors
title: Avoid title probes without legacy vectors
---

## Goal

Reduce repeated title lookups in transactions on stores that hold no legacy vectors.

## Acceptance Criteria

- R1. Measure per-operation query counts and real import time before and after with empty, verified-only and populated legacy stores.
- R2. [inferred] Preserve ownership, invalidation, rollback, reactivation, stale vector prevention and journal behavior. Check legacy insertion between calls and disclose unsupported trigger and damaged-schema conditions.
- R3. Open a separate PR with impact, risk, counterexamples and CI.

## Boundaries

No changes to schema, data removal rules or persisted ownership. Hold for explicit approval before landing since the path influences vector invalidation.

## Decision Context

With 800 synthetic session records, ownership reads fell from 3,200 to 1,600 on empty and verified-only stores. One unrelated legacy vector raised the count from 3,200 to 4,000 with no clear timing change.

A single check let a custom trigger introduce a stale vector and hid a missing mirror index. Validate the required index even on the empty path. Recheck after the write and roll back if a trigger created the first vector. The original path could accept that unsupported edit and invalidate the vector using the old titles.

## Open Questions

None.
