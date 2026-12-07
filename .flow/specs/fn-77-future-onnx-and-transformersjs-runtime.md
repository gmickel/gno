---
id: fn-77-future-onnx-and-transformersjs-runtime
title: Future ONNX and Transformers.js runtime evaluation
---

# Future ONNX and Transformers.js runtime evaluation

## Problem

QMD added ONNX conversion work for deploying embedding models through Transformers.js. GNO currently standardizes on GGUF/node-llama-cpp plus optional HTTP-compatible remote endpoints. ONNX/Transformers.js is not an immediate priority, but it may matter later for browser-side search, desktop packaging, lighter embedding installs, or sandboxed runtimes.

This epic is future research and should not alter current runtime defaults unless benchmark/package evidence is strong.

## Goals

- Evaluate whether ONNX/Transformers.js has a credible role in GNO.
- Compare quality, latency, install size, and packaging complexity against current GGUF/node-llama-cpp paths.
- Decide whether this belongs in CLI, Web/Desktop, export tooling, or nowhere for now.

## Non-Goals

- Do not replace GGUF defaults.
- Do not add runtime dependency weight without package-size and install-smoke evidence.
- Do not require cloud APIs.

## Key Context

- Current runtime: `src/llm/nodeLlamaCpp/*`, `src/llm/httpEmbedding.ts`, `src/llm/httpGeneration.ts`, `src/llm/httpRerank.ts`
- Current fine-tune/export docs: `docs/FINE-TUNED-MODELS.md`, `research/finetune/`
- Desktop/runtime context: `desktop/`, `docs/PACKAGING.md`

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Evaluate ONNX and Transformers.js runtime path

_Classic status: todo (task file)._

#### Description

Run a focused research spike on whether ONNX/Transformers.js should become a supported GNO runtime path for embeddings or model deployment.

Use QMD's ONNX conversion direction as inspiration only. Compare against GNO's current GGUF/node-llama-cpp and HTTP adapter story. The result may be a rejection, a future implementation plan, or a small experimental adapter plan.

#### Acceptance

- [ ] Identify current candidate packages/tooling for Transformers.js ONNX inference and conversion, using current upstream docs/release state.
- [ ] Compare install size, platform support, runtime performance, and packaging complexity with existing GGUF/node-llama-cpp.
- [ ] Test or prototype enough to measure at least one embedding model path on a small fixture, if feasible.
- [ ] Decide likely target surface: CLI, desktop, browser/Web UI, fine-tune export utility, or none.
- [ ] Record risks around model compatibility, SIMD/WebGPU availability, offline use, and npm package size.
- [ ] If follow-up implementation is justified, create a concrete implementation epic/task split instead of implementing broad runtime changes inside this spike.
- [ ] Update docs or notes only if the decision changes recommended model/export guidance.
