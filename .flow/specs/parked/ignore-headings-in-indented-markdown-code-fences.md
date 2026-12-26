---
id: ignore-headings-in-indented-markdown-code-fences
title: Ignore headings in indented Markdown code fences
---

## Goal

Ignore headings in indented Markdown code fences.

## Acceptance Criteria

- R1. Verify both tilde and backtick fences at ordinary indentation depths. Compare indexed titles with rendered headings and preserve genuine titles.
- R2. [inferred] Reproduce against isolated synthetic inputs and add a focused regression check.

## Boundaries

Separate follow-up from a read-only audit. Preserve source files, existing public contracts and unrelated formats.

## Decision Context

A two-space-indented tilde fence let a shell comment override the actual note heading. The Markdown renderer saw only the real title. Repeated on two fresh indexes at bee3e440.

## Open Questions

None.
