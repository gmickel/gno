---
id: preserve-recall-across-strict-gc-restarts
title: Preserve recall across strict GC restarts
---

## Goal

Keep the same search route when a user restarts an interrupted `gno vec gc --strict`.

## Acceptance Criteria

- **R1:** A cut between batches or during the rebuild keeps searches exact until the rebuild commits. The completed run keeps the lower of the previous and fresh recall checks, including when no variants remain to remove.
- **R2 [inferred]:** The benchmark reports a recovery result only when the worker was interrupted after a committed removal and before the rebuild completed.

## Boundaries

Keep the existing schema, default collection, ownership rules and explicit rebuild policy.

## Decision Context

On 80,000 synthetic variants, killing the CLI after 6,000 deletions and retrying raised the stored score from 0.74375 to 1.0. A difficult query lost all ten exact matches. The existing dirty flag can keep the old score durable while the mirror is unusable.

## Open Questions

None.
