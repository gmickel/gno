---
id: narrow-collision-planning-reads
title: Narrow collision planning reads
---

## Goal

Reduce unnecessary document loading when opening an existing note or planning a path collision.

## Acceptance Criteria

- R1. Measure actual open-existing and capture planning on equal fixtures, including realistic disk enumeration. Separate time saved in the query from end-to-end impact.
- R2. [inferred] Preserve exact inactive and logical relative paths, title generation, suffix and casing rules, sync, receipts, disk-only files, typed metadata validation, errors and failure safety across all callers.
- R3. Report measurements and risk in one PR. Follow CI and address feedback.

## Boundaries

Read projection only. No changes to writes, access, billing, schema, migration, deletion or collision outcomes.

## Decision Context

An open-existing request mapped all 30,000 document rows before a lookup. An unchecked projection allowed planning to proceed on malformed stored metadata and must be avoided.

Serve needs two columns for this read. Every logical `rel_path` reserves a name, including inactive rows, and `typed_metadata` must pass the same parser as a full document. Keep the capture disk scan and the exact document lookup on open.

Use a fully indexed collection for the comparison. Seeding document rows without Markdown mirrors added thousands of content lookups during capture sync. With 30,000 indexed notes and the watcher active, median loopback HTTP times fell from 50.5 to 11.8 ms for open and 151.1 to 110.2 ms for capture across 21 warm requests per operation and version.

## Open Questions

None.
