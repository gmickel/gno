---
id: keep-fenced-examples-intact-in-full-markdown-search-output
title: Keep fenced examples intact in full Markdown search output
---

## Goal

Keep fenced examples intact in full Markdown search output.

## Acceptance Criteria

- R1. Render full Markdown results containing embedded fences with and without line numbers. Verify heading containment, content preservation and ordinary formatted results.
- R2. [inferred] Reproduce against isolated synthetic inputs and add a focused regression check.

## Boundaries

Separate follow-up from a read-only audit. Preserve source files, existing public contracts and unrelated formats.

## Decision Context

A full Markdown search result containing a fenced JavaScript example produced two code blocks and a stray heading. With line numbers the same result stayed in one block. Repeated on two fresh indexes at bee3e440.

## Open Questions

None.
