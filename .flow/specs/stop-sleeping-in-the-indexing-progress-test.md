---
id: stop-sleeping-in-the-indexing-progress-test
title: Stop sleeping in the indexing progress test
---

## Goal

Cut wall time in the simulated indexing progress component tests.

## Acceptance Criteria

- R1. Measure repeated focused runs before and after. Open a TOOL CALL WINS PR with speedup and risk.
- R2. [inferred] Verify the poll boundary immediately before and at its deadline, unmount cancellation, assertions, subprocess isolation and timer cleanup on supported Bun versions.

## Boundaries

Do not change production code or reduce timing coverage. Keep real filesystem integration tests intact.

## Decision Context

Three fixed waits in a mocked-fetch scenario account for most of the focused test time.

## Open Questions

None.
