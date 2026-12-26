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

The previous strategy switched to bulk at 129 distinct targets. With 20,000 unrelated documents, 250 target documents and seven source notes, the median for 129 Markdown targets fell from 15.76 ms to 0.33 ms over 11 warm pairs. A first lookup with one document and 129 misses rose from 0.114 ms to 0.177 ms.

Use the existing three parameters per Markdown target and the 900-parameter budget. At 301 targets a writer committing between forced SQL batches produced 300 old results and one new result. Keep one bulk scan there, and preserve the mixed strategy even when workspace wiki links are separated before selection.

## Open Questions

None.
