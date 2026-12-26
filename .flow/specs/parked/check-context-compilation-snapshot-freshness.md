---
id: check-context-compilation-snapshot-freshness
title: Check context compilation snapshot freshness
---

## Goal

Determine whether compilation can use stale evidence when SQLite counters stay unchanged during a visible edit.

## Acceptance Criteria

- R1. Check actual supported compilation paths using isolated data, including connection replacement, schema changes and in-progress writes. Distinguish synthetic adapter cases from ordinary user impact.
- R2. [inferred] If reproduced, ensure uncertain cases use fresh snapshots. Validate outputs and failures on unchanged and changed cases.

## Boundaries

No changes to verification, access policy or storage. Preserve the fully recaptured reference path.

## Decision Context

A rejected experiment reused compilation's mutation checks to skip a second verification snapshot. Controlled changes were visible without a counter change. The shipped verifier correctly recaptured the snapshot. Impact on compilation is unconfirmed.

## Open Questions

None.
