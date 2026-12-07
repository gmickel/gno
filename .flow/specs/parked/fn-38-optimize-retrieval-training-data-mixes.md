---
id: fn-38-optimize-retrieval-training-data-mixes
title: Optimize retrieval training data mixes
---

# fn-38-optimize-retrieval-training-data-mixes Optimize retrieval training data mixes

## Overview

TBD

## Scope

TBD

## Approach

TBD

## Quick commands

<!-- Required: at least one smoke command for the repo -->

- `# e.g., npm test, bun test, make test`

## Acceptance

- [ ] TBD

## References

- TBD

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Run multilingual-boost dataset experiment

_Classic status: todo (task file). Verified done 2026-12-08: the dataset `research/finetune/data/mlx-multilingual-boost/`, the run config `research/finetune/configs/mlx-qwen3-1.7b-run6.yaml` and the run record `research/finetune/runs/2026-03-09-mlx-run6.md` (best validation loss 0.675 at iteration 300; rejected for promotion) landed in ebbdbf9f (v0.22.0). The "Blocked: stale claim" summary below predates that check. This task was the spec's only defined work, so the spec is finished._

#### Description

TBD

#### Acceptance

Run the first targeted data-mix experiment using the new mix-variant tooling. Start with the multilingual-boost mix because multilingual retrieval is a known weakness and a likely source of lift.

Acceptance:

- build a variant dataset from the multilingual-boost mix
- launch a real training run against that variant dataset
- record the run config and rationale in the sandbox run history
- verify the run starts cleanly and reaches at least the first validation checkpoint

#### Done summary
Blocked:
Stale claim from 2026-03-09. No active Flow run and no implementation, review, or sync evidence. Gordon confirmed no task should currently be in progress.
