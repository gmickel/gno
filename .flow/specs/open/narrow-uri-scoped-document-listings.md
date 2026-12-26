---
id: narrow-uri-scoped-document-listings
title: Narrow URI scoped document listings
---

## Goal

Avoid loading the entire index for selective URI-scoped document listings.

## Acceptance Criteria

- R1. Measure CLI and SDK listing time and memory on the same large fixture before and after. Check selective, broad and empty scopes.
- R2. [inferred] Preserve exact prefix, validation, active filtering, metadata coverage warnings, ordering, totals and pagination, including case, Unicode and special characters.
- R3. Open a 10WH (10x Win Hunt) PR with measured gain and risk.

## Boundaries

No migrations, changes to glob matching, policy or visible output.

## Decision Context

A four-result SDK listing took over 90 ms on a 100,000-document synthetic corpus. The store has an existing URI index.

Use binary bounds on the stored URI for printable ASCII prefixes, including percent escapes. Keep literal `startsWith` matching and fall back to the full listing for other input. Read in document ID order so the stable locale sort preserves ties. Collection-only and unscoped reads keep their original paths.

On 100,000 shuffled rows, indexed reads took 7.71 ms versus 11.47 ms for a scan at 4,096 matches. At 8,192 matches the scan won, 13.47 ms versus 16.06 ms. A bounded index probe switches to a sequential range filter above 4,096 rows. The threshold affects only the access path. Verify totals and pagination beyond it.

Seven alternating runs on synthetic indexes returned identical ordered JSON. Four matches took 87.16 → 0.075 ms in the warm SDK on 100,000 rows and 314 → 65 ms including CLI startup on 250,000 rows. Near-total scopes still materialize almost every row. On shuffled data the SDK collection-root median rose from 127 to 135 ms with overlapping ranges.

Corrupt stored metadata outside a narrowed prefix no longer aborts the listing. Test that corruption inside the prefix still fails and that ordinary invalid or pending metadata contributes to coverage warnings only for active rows in scope.

## Open Questions

None.
