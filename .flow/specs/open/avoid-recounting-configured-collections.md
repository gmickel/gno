---
id: avoid-recounting-configured-collections
title: Avoid recounting configured collections
---

## Goal

Reduce collection synchronization work on reads and writes without weakening stale collection safeguards.

## Acceptance Criteria

- R1. Measure sync and cold CLI on small and large databases with configured, empty and stale collections.
- R2. [inferred] Preserve exact membership, inactive counts, explicit stale choices, errors, configuration retention and transactional freshness including changes between calls.
- R3. Publish as a separate PR with observed savings, negatives, risk and checks.

## Boundaries

No changes to access rules, schema, policy, data deletion or decisions about removing collections. Leave for human approval.

## Decision Context

The sync guard may count all known documents twice inside one immediate transaction. Avoid unneeded counting only where equivalent.

## Open Questions

None.
