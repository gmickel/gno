---
id: avoid-image-discovery-when-markdown-has-no-image-marker
title: Avoid image discovery when Markdown has no image marker
---

## Goal

Avoid rescanning long code-heavy Markdown during export when image syntax cannot be present in the current input.

## Acceptance Criteria

- R1. Measure full single-note export and discovery against an identical input, including realistic code tables, ordinary notes and actual attachments, on main and with the related directory-walk change.
- R2. [inferred] Preserve asset resolution, references, private stripping, sanitization, malformed sentinel handling and final validation. Recheck the actual current input at each call, including after transformations, and verify outputs and failure parity.
- R3. Open a separate PR with 10WH (10x Win Hunt) as the first line. State impact and risk, and watch through green checks.

## Boundaries

No changes to validation rules, visibility, policy, storage or publish destinations. No deployment or merge.

## Decision Context

A local export of a 1,200-row table with inline code spent most of its measured CPU in three image discovery passes. The existing directory walk optimization leaves those scans in place.

Both supported image syntaxes need a literal `!`. Check the current input separately on every call. Removing a private image can join text into a new embed that still needs resolution.

Seven interleaved loopback runs on Bun 1.5.0 reduced median table export from 692 to 1.88 ms on aa5c357d and from 697 to 1.82 ms on the separate #413 snapshot d5184839. Ten HTTP responses matched apart from timestamps. PNG-only timing differences fell within run-to-run variation.

## Open Questions

None.
