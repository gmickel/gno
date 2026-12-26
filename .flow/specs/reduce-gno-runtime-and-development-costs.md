---
id: reduce-gno-runtime-and-development-costs
title: Reduce GNO runtime and development costs
---

## Goal

Reduce the time and resources GNO users and contributors spend waiting. Publish one independently verifiable change per distinct improvement and a separate report on redundant code.

## Acceptance Criteria

- R1. Use project-scoped development history to identify CPU, memory and capacity constraints. After that audit, quantify tool waits, accounting for concurrent calls, and investigate tenfold improvements. Rank measured changes by gain and risk. Start the corresponding PR descriptions with COMPUTE WINS or TOOL CALL WINS.
- R2. Measure runtime bottlenecks across startup, rendering, networking, database, memory and background work. Test adverse conditions and rank results under 10WH (10x Win Hunt).
- R3. Audit every source and test file against an evidence-based catalog. Independently challenge each finding and report distinct removable lines, locations, risks and real defects without changing code for this audit.
- R4. Assess service cost and latency. Independently challenge proposed savings before building. Measure each surviving change separately, follow checks and feedback, and repeat database discovery until two consecutive rounds have no shippable results.
- R5. Run ten full baseline suites and review thirty days of CI and local failures. Protect tests that caught defects. Classify remaining tests and measure removal of redundant coverage in one PR, including CI wall time.
- R6. Target at least 2× faster CI, aiming for 4×. Compare parallelism, T3 Code and available providers. Begin each CI PR with CI Win and give measured times, projected 30-day time and cost differences and risk.
- R7. [inferred] Keep before and after results comparable, identify uncertainty and count overlapping improvements only once.

## Boundaries

Use isolated GNO data. Keep private history, identities and bills out of repository artifacts. Preserve correctness, coverage of real risks and supported platforms. No billing, authentication, migration or data deletion changes may land without separate consent. No release or deployment.

## Decision Context

Work in waves with independent worktrees. Record child IDs as measurements establish shippable changes. Evidence gathering, counterexamples and the read-only audit do not themselves change code.

## Open Questions

None.

## Children

- shard-gno-ci-suites
- trim-redundant-gno-tests
- narrow-selective-multi-get-globs
- narrow-uri-scoped-document-listings
- avoid-browse-rerenders-while-naming-folders
- skip-redundant-bun-cache-transfers
- batch-large-test-fixtures
- scope-browser-test-setup
- skip-unnecessary-link-parsing-on-markdown-tables
- speed-up-watcher-descendant-lookup
- advance-mocked-watcher-timers-deterministically
- lighten-browse-tree-reads
- narrow-collision-planning-reads
- stop-sleeping-in-the-indexing-progress-test
- reuse-docview-outgoing-links-within-one-load
- trim-replay-source-lookups
- speed-up-moderate-markdown-link-batches
- load-quick-switcher-sections-by-uri
- count-legacy-status-chunks-once
- avoid-title-probes-without-legacy-vectors
- skip-empty-graph-edge-staging-work
- avoid-attachment-scans-for-plain-exports
- avoid-discarded-work-in-standalone-conversion
- limit-keyword-exclusion-work-to-eligible-candidates
- skip-empty-graph-levels
- avoid-recounting-configured-collections
- avoid-rewriting-clean-shared-fts-rows
- avoid-excess-journal-reads-at-the-count-cap
- skip-identical-vector-mirror-writes-on-reuse
- reuse-fixed-tag-and-link-statements-during-indexing
- speed-up-repeated-section-quote-resolution
- reduce-repeated-provenance-audit-path-checks
- speed-up-calendar-exception-date-membership
- reuse-the-private-cli-links-audit-graph
- narrow-graph-neighbor-lookups-on-small-pages
- reduce-record-source-lookup-overhead-in-targeted-indexing
- avoid-image-discovery-when-markdown-has-no-image-marker

## Goal log

- 2026-12-26 — Started local history analysis preparation and parallel runtime measurement from 8b7bad8b.
- 2026-12-26 — Measured a 14m21s median successful runtime CI path. Scoped three large-collection runtime experiments, suite sharding and a separate redundant-test change. Require counterexamples before implementation.
- 2026-12-26 — Reproduced repeated fixture writes and browser startup overhead, compared runner setup times, and scoped two additional runtime experiments on link detection and directory changes.
- 2026-12-26 — Identified avoidable wall-clock waits in simulated watcher tests. Challenged two narrower store reads with malformed metadata and retained validation as a requirement.
- 2026-12-26 — Measured UI polling and four additional cost opportunities. Rejected removal of an embedding probe on dimension drift and parked the independent defect.
- 2026-12-26 — Landed narrow-collision-planning-reads in #405 after all checks. Measured status, graph, collection and conversion costs. Parked a trace export experiment over scope and error-order regressions.
- 2026-12-26 — Landed lighten-browse-tree-reads in #404 after 17 successful checks. Rejected backlink query fusion after regressions on common names and hubs. Scoped duplicate indexing and journal reads with independent controls. Parked separate stream, index reporting and input validation defects.
- 2026-12-26 — Landed trim-replay-source-lookups in #410 after 17 checks. The redundant-test PR removed 200 cases, with full-suite times within run-to-run variation. Scoped vector reuse, statement preparation, repeated quotes, provenance path lists and calendar date checks. Rejected skipping a context verification snapshot and parked a separate compilation check.
- 2026-12-26 — Landed count-legacy-status-chunks-once in #419 on its checked head. Finished full source reads and independent challenges. Parked four further reproduced defects and a separate documentation mismatch. Scoped the remaining measured read optimizations. Ended database discovery after rounds 13 and 14 found no worthwhile change.
- 2026-12-26 — Landed skip-empty-graph-levels in #420 on a green refreshed head. Completed the first 36 PRs and identified one independent export scan win. All 18,865 audit findings received second readings. The read-only deletion estimate is 8,070 distinct lines. Verified all seven contributor changes together in isolation after resolving a test import, with a 2.90× reduction in the longest local Linux test step.
- 2026-12-26 — Published 37 PRs including #431. Five cost changes landed. The remaining 32 await merge decisions. Fixed browser import order on #403 and rechecked it with #411. A single isolated three-shard run of seven changes with refreshed weights took 95.580 s across 771 files with 6,604 passes and three skips. Hosted #395 alone went from 14m40s to 5m25s in one comparison.
- 2026-12-26 — Landed the 14 approved low-risk changes on refreshed commits with passing CI (#402, #406, #407, #399, #426, #412, #431, #423, #398, #401, #413, #397, #409, #428). #431 passed its macOS retry without changes. #421 and #427 remain outside the approved set. The operator requested bounded independent review before landing the 16 medium- and high-risk PRs.
- 2026-12-26 — Landed all 16 medium- and high-risk PRs through #418 after bounded independent reviews. Fixed a reproduced transient admission failure in #411 and retained the specified rollback in #416 after a counterexample with a custom trigger. Verified the final SHIP for every reviewed head and the exact trees of all 30 approved merges against passing CI. Refreshed #395 measured 12m17s to 5m48s in hosted CI. Only #421 and #427 remain open pending separate consent.
- 2026-12-26 — The operator approved #421 and #427 separately. Both landed after three SHIP verdicts each and 29 passing checks each. All 37 child specs are filed. I verified that every merged tree matched its checked PR head. The final goal review at 750912db (same tree as main 38dda188) returned SHIP for correctness, contracts and integration. The earlier holds, including #430, describe the original review decisions. The release follows separately under new consent.
