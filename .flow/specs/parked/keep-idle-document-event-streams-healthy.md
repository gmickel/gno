---
id: keep-idle-document-event-streams-healthy
title: Keep idle document event streams healthy
---

## Goal

Prevent idle document subscriptions from reporting incomplete responses during ordinary reading.

## Acceptance Criteria

- R1. Reproduce on isolated current Bun and production SPA. Identify the timeout or close path without assuming the cause.
- R2. [inferred] Check a real edit after multiple keepalive intervals, navigation cleanup and reconnect after an actual dropped connection. Preserve access boundaries and bound resource use.

## Boundaries

No changes to document contents or storage. Only adjust serving timeouts when backed by an observed cause.

## Decision Context

Repeated /api/events disconnects on baseline and Quick Switcher builds at idle, consistent with the earlier fn-154 observation. No evidence established lost updates.

## Open Questions

None.
