---
id: fn-78-future-external-retrieval-eval-corpus
title: Future external retrieval eval corpus expansion
after: [fn-75-public-gno-bench-command]
---

# Future external retrieval eval corpus expansion

## Problem

GNO has local evals and benchmark fixtures, plus imported QMD fine-tune data snapshots. The QMD release/check also surfaced small retrieval eval fixtures and hard-query examples that could improve regression coverage if imported carefully.

This is future work because runtime freshness, dependency policy, MCP ergonomics, and AST benchmarking are higher priority. The important principle is curation: external fixtures should raise signal, not dump noisy data into tests or training.

## Goals

- Curate external retrieval eval cases into GNO's eval suite or future `gno bench` examples.
- Prefer small, explainable fixtures with expected-doc judgments and edge-case coverage.
- Preserve provenance and licensing notes.
- Avoid raw/noisy training data imports unless filtered and justified.

## Non-Goals

- Do not retrain models in this epic.
- Do not replace existing GNO evals.
- Do not import public-facing references to QMD docs/product copy.

## Key Context

- Existing evals: `evals/`, `spec/evals.md`
- Existing finetune import notes: `research/finetune/README.md`
- Existing training mix epic: `fn-38-optimize-retrieval-training-data-mixes`
- Future public bench epic: `fn-75-public-gno-bench-command`

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Import external retrieval eval fixtures safely

_Classic status: todo (task file)._

#### Description

Curate external retrieval eval fixtures, including QMD-derived hard-query examples where appropriate, into GNO's eval/benchmark ecosystem.

This task is about evaluation signal, not model training. Start by auditing candidate fixtures for licensing, provenance, duplicate coverage, and noise. Then add only the cases that expose meaningful retrieval behavior GNO should protect.

#### Acceptance

- [ ] Audit candidate external fixtures and record source/provenance/licensing constraints.
- [ ] Compare candidate cases against existing `evals/fixtures/*` and avoid duplicates.
- [ ] Import only high-signal cases with clear expected documents or relevance judgments.
- [ ] Keep fixtures small enough for local eval speed and deterministic CI/local runs.
- [ ] Add cases to `evals/` or future `gno bench` example fixtures depending on best fit.
- [ ] Update `spec/evals.md`, `evals/README.md`, and `research/finetune/README.md` if fixture provenance or usage changes.
- [ ] Run relevant eval/test commands and record metric impact.
- [ ] If noisy QMD fine-tune data is considered, filter generic boilerplate and document the filter; do not import raw majority corpora into evals.
