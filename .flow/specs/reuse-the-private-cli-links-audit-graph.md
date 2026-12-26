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

The CLI entry point owns the read-only connection from open to close. Caller-supplied stores cannot opt in. The links-only run checks query-only mode and the main database version before capturing the opening graph and again after snapshot progress. Both fingerprints always read the graph independently.

On 9,000 synthetic notes with 18,177 links, 19 alternating CLI pairs saved a median 48.7 ms for the full scope and 41.4 ms for one path. Each avoided 36,175 returned rows. Full-scope median peak RSS rose from 260.9 to 272.5 MiB with overlapping ranges. Keep the PR open for the memory and verification risks.

The regression case changes a link and restores it before the closing fingerprint. Matching fingerprints still require reporting the missing target observed by the rules. Retain this case alongside repeated drift, truncation, and the shared-store exclusion.

## Open Questions

None.
