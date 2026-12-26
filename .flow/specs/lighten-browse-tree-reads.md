---
id: lighten-browse-tree-reads
title: Lighten Browse tree reads
---

## Goal

Reduce excess data transfer from SQLite when loading the folder tree.

## Acceptance Criteria

- R1. Measure handler and real HTTP costs before and after on small and large collections, with and without metadata.
- R2. [inferred] Preserve ordering, scopes, empty folders, logical record counts, source-path handling, active selection, error propagation and typed metadata validation.
- R3. Report measured time, work avoided and risk in one PR. Follow CI and address feedback.

## Boundaries

No storage migration, authorization, billing, deletion or user-visible change. No new cache.

## Decision Context

A 30,000-document tree response used only four fields after mapping entire document rows. A probe also showed that omitting validation would hide corruption.

Keep `typed_metadata` as the fifth column. Skipping validation in a control changed all 18 corrupt-data responses from 500 to 200. With validation intact, six paired runs on 30,000 synthetic rows reduced median loopback HTTP latency from 58.4 to 22.1 ms without metadata and from 76.1 to 30.5 ms with metadata. The 100-row timings overlapped.

## Open Questions

None.
