---
id: reject-embedding-dimension-drift-before-storage
title: Reject embedding dimension drift before storage
---

## Goal

Prevent a returned embedding of a different size from being stored under a stale vector fingerprint.

## Acceptance Criteria

- R1. Reproduce a dimension change after initialization and a successful probe with an isolated loopback provider.
- R2. Ensure inconsistencies cannot produce falsely current embeddings. Verify stable operation, partial failure and retry behavior.

## Boundaries

Independent defect for later investigation. Keep existing model identity and access protections.

## Decision Context

A synthetic provider switched dimensions after probing. An optimization that removed the second probe made the window larger and was rejected.

## Open Questions

None.
