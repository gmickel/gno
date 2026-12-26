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

Plain BM25 exclusions use the exact built MATCH expression to check all chunks of matching owners before either ranking limit. The two reads share a snapshot. A single collection's ID range can skip unrelated postings, but the exact collection predicate still applies to interleaved owners. Leave complex filters on the existing path because skipping unrelated malformed metadata changes their error behavior. A mirror hash list also loses owner specificity and performed poorly for broad terms.

In 11 interleaved SDK trials on a synthetic 20,000-document index, the 48-hit exclusion read 48 rows and median latency fell from 37.267 to 1.164 ms. The all-hit case still read 20,000 rows. A broad term can cost more when a small collection is scattered throughout a larger index. Retain selective, broad, empty and skewed collection cases alongside exhaustive pre-limit parity and snapshot checks.

## Open Questions

None.
