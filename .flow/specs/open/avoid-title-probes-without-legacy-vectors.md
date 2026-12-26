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

A transaction-local empty check removed thousands of queries in synthetic imports. Independent checks exposed risks from custom triggers and a missing required index. State residual risks and reject unsafe generalizations.

## Open Questions

None.
