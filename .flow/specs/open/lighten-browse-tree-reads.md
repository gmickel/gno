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

## Open Questions

None.
