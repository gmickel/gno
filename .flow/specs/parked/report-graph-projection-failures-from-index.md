---
id: report-graph-projection-failures-from-index
title: Report graph projection failures from index
---

## Goal

Ensure users can tell when indexing leaves the graph projection incomplete.

## Acceptance Criteria

- R1. Induce a graph projection write failure after the source is readable. Inspect the process exit code, JSON and human output, per-collection errors and retry state.
- R2. [inferred] Establish the documented partial-failure contract, align affected surfaces and verify replay restores the projection without rewriting unrelated data.

## Boundaries

Preserve retryability. Do not silently discard a pending projection or change successful command output.

## Decision Context

During baseline tests an isolated graph projection error produced a nested QUERY_FAILED while gno index notes --no-embed --json exited 0 with success true and filesErrored 0.

## Open Questions

None.
