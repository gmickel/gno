---
id: trim-replay-source-lookups
title: Trim replay source lookups
---

## Goal

Reduce row materialization during retrieval receipt replay.

## Acceptance Criteria

- R1. Measure SQL work and complete repeated replay times before and after, including sparse and populated metadata.
- R2. [inferred] Retain per-case freshness, scope, active-first tie order, null mirrors, hash and reference fallback, corruption checks, failure status and full result parity.
- R3. Report timings, limits, risk and checks in one PR.

## Boundaries

No new indexes, cross-case cache, metric changes or fixture changes.

## Decision Context

Eight replay cases loaded over 80,000 full rows for 16 judgments. Changes between cases and metadata corruption make sharing one unchecked snapshot unsafe.

Keep one scan per case and validate all populated typed metadata. In nine paired CLI runs over 10,001 synthetic documents, median BM25 replay fell from 215 to 130 ms with sparse metadata and from 249 to 170 ms with dense metadata. Complete outputs matched, including corruption failures. The one-document control showed no measurable change.

## Open Questions

None.
