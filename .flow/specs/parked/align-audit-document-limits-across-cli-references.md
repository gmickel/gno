---
id: align-audit-document-limits-across-cli-references
title: Align audit document limits across CLI references
---

## Goal

Resolve the discrepancy between the stated bounded audit snapshot size and the document selection limit enforced by the CLI.

## Acceptance Criteria

- R1. Verify the actual document and link caps for each affected audit, including how truncation appears in human and JSON output.
- R2. [inferred] Bring the references and public contract into agreement with supported limits and verify examples. Keep distinct selection and snapshot limits clear.

## Boundaries

Documentation follow-up. Do not increase runtime caps or alter selection behavior.

## Decision Context

A 12,800-document provenance audit reported truncation on both builds. The CLI documentation and spec refer to 50,000 documents, while the selection cap in audit-workspace.ts is 10,000.

## Open Questions

None.
