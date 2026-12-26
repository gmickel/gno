---
id: skip-redundant-bun-cache-transfers
title: Skip redundant Bun cache transfers
---

## Goal

Reduce CI dependency setup time where transferring the Bun package cache costs more than a fresh install.

## Acceptance Criteria

- R1. Compare same-commit cached and uncached installs on each platform, including restore and post steps. Confirm with actual PR job times and inspect run-to-run variation.
- R2. [inferred] Keep pinned versions, frozen installs, model cache and existing test coverage. Verify the edited workflow and its callers.
- R3. Begin the PR with CI Win. State measured change, 30-day net cost and time projection and risk, separating step time from total wall time.

## Boundaries

Exclude publication workflows, suite partitioning, provider changes and other caches.

## Decision Context

Paired watcher and test jobs provide historical controls. Different jobs can still have confounders, so validate the change on hosted runners.

## Open Questions

None.
