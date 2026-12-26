---
id: speed-up-moderate-markdown-link-batches
title: Speed up moderate Markdown link batches
---

## Goal

Avoid full collection scans for Markdown link batches that fit one indexed statement.

## Acceptance Criteria

- R1. Measure typical and boundary cases, including small cold misses, large unrelated collections, duplicates and 128, 129, 300 and 301 unique targets.
- R2. [inferred] Keep automatic selection limited to one SQL batch for eligible Markdown-only inputs. Preserve forced strategies, mixed links, ordering, atomic consistency, ambiguity and resolution metadata.
- R3. Provide actual timings, parity checks and risk in one PR.

## Boundaries

No schema, global threshold or resolver behavior changes.

## Decision Context

The default strategy switches to bulk at 129 distinct targets. Indexed resolution saved about 21 ms on a 20,000-document fixture. Multiple statements can observe inconsistent snapshots.

## Open Questions

None.
