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

Successful syncs ran the same count twice under one immediate transaction. Reuse its first result only within that transaction. Filter configured names before counting, retaining Set membership for malformed inputs. Serializing the caller's array directly lets an object's `toJSON` hide an indexed collection.

In 19 alternating pairs on 300,000 synthetic documents across 70 collections plus one omitted empty collection, median sync fell from 10.31 to 0.62 ms and cold `gno tags --json` from 86.22 to 69.94 ms. Cold CLI timings overlapped at 1,000 documents. With five documents across 1,000 configured collections, listing omissions cost 0.32 ms instead of 0.19 ms.

Verify refusal for inactive documents committed by another connection, rollback after a failed explicit removal, exact numeric and case comparisons, stored NULL, malformed names and legacy policy retention.

## Open Questions

None.
