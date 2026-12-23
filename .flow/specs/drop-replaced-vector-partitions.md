---
id: drop-replaced-vector-partitions
title: Drop vector partitions that a repaired or changed model replaced
---

## Goal

Let `gno vec drop` remove the old vectors after a damaged embedding model was repaired and everything was embedded again.

## Acceptance Criteria

- **R1:** After a model file changed and `gno embed --new-partition` finished, `gno status` offers `gno vec drop <id>` for the old partition, and the command removes it with its vectors, owners, verdicts and search tables. Search and the embedding backlog stay as they were.
- **R2:** GNO still refuses the partition this runtime reads, an active partition that another recorded configuration would read with the current model file (also when its record still names another file), a separate partition of another runtime, and a legacy partition that awaits its re-key.
- **R3:** GNO refuses the new partition when it is called by a runtime whose last record still names the old model file.
- **R4 [inferred]:** The status hint and the command keep using one rule, so every offered partition can be dropped and no other.

## Boundaries

No new flag, schema change or automatic deletion. No model is loaded for the check.

## Decision Context

On a machine with a repaired model, the old partition (39,478 chunks) stayed `active` and `gno vec drop` refused it for good. No other command removes one partition. The record of a retired Bun version still named the damaged file, so "no reader on record" is too strict as a rule. "Different model file" alone is too loose, because it would also offer the new partition to a runtime with an old record.

An active partition counts as replaced when this runtime reads a partition that was activated later, their identities differ, and no recorded configuration would read the old partition with the current model file.

## Open Questions

None.
