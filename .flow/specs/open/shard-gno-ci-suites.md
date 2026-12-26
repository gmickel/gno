---
id: shard-gno-ci-suites
title: Shard GNO CI suites
---

## Goal

Reduce end-to-end pull request CI wall time by at least 2×, aiming for 4×, with parallel work and measured evidence.

## Acceptance Criteria

- R1. Measure current job, queue and critical path times. Compare with T3 Code and check whether faster providers serve this repository at a real advantage.
- R2. Parallelize the bottleneck. [inferred] Demonstrate complete test discovery, failure propagation, platform and runtime coverage, aggregate and job selection behavior and package smoke parity. Validate on the pinned Bun versions.
- R3. Measure the same workload before and after. Report wall time, percentage, total runner time, 30-day projection, net cost, risk and any remaining gap near the top of a CI Win PR.

## Boundaries

Preserve current checks. No provider or account changes, test purge, publication or merge.

## Decision Context

The historical Windows flag issue in fn-176 requires explicit inventory checks. Runners may use more minutes even when a PR finishes sooner.

## Open Questions

None.
