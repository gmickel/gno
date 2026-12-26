---
id: limit-keyword-exclusion-work-to-eligible-candidates
title: Limit keyword exclusion work to eligible candidates
---

## Goal

Reduce work unrelated to matching documents in keyword search with exclusions.

## Acceptance Criteria

- R1. Benchmark search with selective, broad, empty and absent exclusions on representative large and small indexes.
- R2. [inferred] Preserve pre-limit eligibility, ranking, filters, metadata, scopes, result counts, error behavior and every policy boundary. Compare against unchanged outputs and run applicable retrieval gates.
- R3. Open a 10WH (10x Win Hunt) PR with measurements, risks and caveats.

## Boundaries

No ranking changes, post-limit filtering, model replacement or policy changes.

## Decision Context

On a 20,000-document collection with 48 matches, one exclusion caused materialization of all 20,000 rows. Ensure the fix does not change which documents can compete.

## Open Questions

None.
