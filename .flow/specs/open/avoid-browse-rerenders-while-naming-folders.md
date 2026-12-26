---
id: avoid-browse-rerenders-while-naming-folders
title: Avoid browse rerenders while naming folders
---

## Goal

Keep typing responsive in the new folder dialog in large collections.

## Acceptance Criteria

- R1. Measure actual keystrokes, render work and visible behavior before and after on a large tree and on a small control.
- R2. [inferred] Preserve focus, validation, keyboard behavior, cancellation, reopen, error recovery and successful creation under the chosen parent.
- R3. Open a 10WH (10x Win Hunt) PR with measured gain, browser proof and risk.

## Boundaries

No tree redesign, network contract changes or changes to creation semantics.

## Decision Context

Typing in a synthetic 2,000-sibling tree rerendered 2,000 cards per key even when the pane had no DOM mutations.

## Open Questions

None.
