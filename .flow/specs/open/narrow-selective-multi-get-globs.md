---
id: narrow-selective-multi-get-globs
title: Narrow selective multi-get globs
---

## Goal

Speed up selective collection globs in multi-get on large indexes.

## Acceptance Criteria

- R1. Compare the same CLI and SDK workload before and after, interleaved on large synthetic collections, checking output, errors, elapsed time and work avoided. Include low-selectivity cases.
- R2. [inferred] Preserve complete results, ordering, active filtering, duplicate and skipped references, glob behavior and collection boundaries. Exercise ambiguous patterns, mixed refs and unusual paths.
- R3. Open a 10WH (10x Win Hunt) PR with the actual gain and risk.

## Boundaries

No schema changes or changes to pattern syntax. Preserve MCP’s separate matching semantics. Keep listing changes independent.

## Decision Context

The SDK took over 400 ms on a synthetic 100,000-document collection with four matches. Explicit references suggest headroom only. A final measurement has to use the same pattern.

## Open Questions

None.
