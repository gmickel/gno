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

## Open Questions

None.
