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

For PRs from November 26 through December 25, 2026 UTC, pair successful first-attempt test and watcher jobs by run and OS. Both installed with pinned Bun before runtime selection. Count the Linux Bun 1.5.0 job only once per actual execution in projections and exclude it as a second observation in the paired comparison.

Median restore + frozen install + post time versus the watcher install alone was 17s → 6s on Ubuntu (38/38 faster), 40s → 27s on macOS (28/32) and 83s → 48s on Windows (38/38). The jobs do different work. Verify the change against the unsharded [main run](https://github.com/gmickel/gno/actions/runs/51346704650), separating queue and job setup from installation and full-job execution. Keep the model cache and all selected jobs.

## Open Questions

None.
