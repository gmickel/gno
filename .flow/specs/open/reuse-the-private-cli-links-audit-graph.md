---
id: reuse-the-private-cli-links-audit-graph
title: Reuse the private CLI links audit graph
---

## Goal

Avoid the middle graph scan during an unchanged manual links audit when the CLI exclusively owns a read-only SQLite connection.

## Acceptance Criteria

- R1. Measure repeated full and scoped real CLI audits. Compare findings, fingerprints, status and errors against original code for both stable and mutating external writers.
- R2. [inferred] Restrict eligibility to the private read-only CLI connection. Recheck a validated data version before reuse, retain fresh closing observations, fail back to full reads on any uncertainty, and verify changed-then-restored, retry, truncation and external commits.
- R3. Report statement counts, rows, latency, memory and risk. Leave the PR open.

## Boundaries

No reuse on shared or writable stores, generic SDK, MCP or scheduled audits. No changes to scope, report semantics, policies or permissions.

## Decision Context

The private read-only CLI saved about 45 ms for 9,000 notes. Blind reuse on a mutating connection gave a false clean audit. Existing independent observations before and after rules must stay intact.

## Open Questions

None.
