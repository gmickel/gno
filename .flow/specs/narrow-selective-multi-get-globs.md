---
id: narrow-selective-multi-get-globs
title: Narrow selective multi-get globs
---

## Goal

Speed up selective collection globs in multi-get on large indexes.

## Acceptance Criteria

- R1. Compare the same CLI and SDK workload before and after, interleaved on large synthetic collections, checking output, errors, elapsed time and work avoided. Include low-selectivity cases.
- R2. [inferred] Preserve complete results, ordering, active filtering, duplicate and skipped references, glob behavior and collection boundaries. Exercise ambiguous patterns, mixed refs and unusual paths.
- R3. Open a 10WH (10x Win Hunt) PR with the actual gain and risk.

## Boundaries

No schema changes or changes to pattern syntax. Preserve MCP’s separate matching semantics. Keep listing changes independent.

## Decision Context

The SDK took over 400 ms on a synthetic 100,000-document collection with four matches. Explicit references suggest headroom only. A final measurement has to use the same pattern.

For `notes/live/*.md`, projecting active paths alone took 240 ms and compiling minimatch once after finding candidates took 26 ms. A range on the existing collection/path index cut the candidate count from 100,000 to four. Seven interleaved pairs with candidate metadata validation measured SDK medians of 394 ms before and 0.30 ms after. CLI medians at 250,000 documents were 1,110 ms and 76 ms. Returning nearly the whole collection showed much smaller gains. SDK timings overlapped on the earlier path-only build. With validation, the broad SDK medians were 1,405 ms before and 1,067 ms after, with a separate five-pair check at 1,486 ms and 1,125 ms.

Only short, simple patterns with one literal directory and a leading filename star use the range on POSIX. Keep the active-path scan for Windows and ambiguous syntax. A raw prefix can miss matches after negation, repeated separators or parent traversal. Check complete ordered output and errors on both surfaces, including reverse-alphabetical insertion order and an overlong pattern with and without active paths.

The active-path query also reads typed metadata. A malformed candidate must fail the glob, which the CLI ignores and the SDK reports as an invalid reference. Corrupt rows outside the active candidate set no longer block clean matches. Live probes check both cases and ensure the malformed row’s content and metadata stay out of the response.

## Open Questions

None.
