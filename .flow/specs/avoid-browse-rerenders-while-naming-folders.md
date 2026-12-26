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

Keep the dialog mounted so a dismissed draft and a pending request survive both ways of reopening it. Clear the error on open and the name only on success. Verify that a pending request still navigates to the submitted collection and the returned path if the selection changes.

In three interleaved Chromium comparisons with 2,000 folders, moving the draft into the dialog cut card renders per key from 2,000 to zero. Median browser task time fell from 44.33 to 2.30 ms per key. Input to first paint fell from 43.65 to 15.93 ms. Paint timing at 30 folders stayed within run-to-run variation.

## Open Questions

None.
