---
id: avoid-discarded-work-in-standalone-conversion
title: Avoid discarded work in standalone conversion
---

## Goal

Reduce work for standalone conversions that discard indexing data.

## Acceptance Criteria

- R1. Measure actual CLI and SDK conversion of linked Markdown before and after, including ordinary documents and failure cases.
- R2. [inferred] Preserve worker isolation, resource budgets, format support, exact Markdown and hashes, title, diagnostics, errors and cancellation. Keep indexing unchanged.
- R3. Open a 10WH (10x Win Hunt) PR with impact, risks and limits.

## Boundaries

No parser, sandbox, permission, worker-budget or file-policy relaxation.

## Decision Context

A linked Markdown example spent most of its preparation time deriving indexing results that standalone conversion did not consume. A change must use the same input for both runs.

For 1,500 linked bullets with inline code, conversion took a median 0.16 ms while code-region detection took 152 ms. Standalone calls discarded 1,500 links and 20 chunks. Return only the mirror after the shared conversion checkpoint. Indexing still prepares the full document.

Verify the worker and compiled child against their respective baselines. Both must enforce the conversion deadline, memory and output limits, and recover after cancellation. A timeout caused only by indexing work after conversion no longer applies to standalone calls. On a synthetic 20 ms budget, indexing still timed out in code-region detection while standalone conversion succeeded.

## Open Questions

None.
