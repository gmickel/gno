---
id: embed-on-slow-machines-and-verify-model-downloads
title: Embed on slow machines and verify model downloads
---

## Goal

`gno embed`, `gno index` and the background embedder finish on any machine that can run the model, without tuning, and say up front how long the work takes. A damaged model download is rejected instead of silently producing bad vectors.

Two failures on 2026-12-22 prompted this:

- On ymir (Ryzen 9 9950X3D2, no discrete GPU) `gno index` stopped with "Inference deadline exceeded". The default batch of 64 chunks does not reliably finish inside the 30 s `models.inferenceTimeout`.
- Heimdall embedded for four months with a corrupt model file. GNO recorded its checksum and never compared it with the published one.

Machines that are fast today must stay exactly as fast.

## Acceptance Criteria

### Batches sized to the machine

- **R1:** GNO sizes each embedding batch from the measured time per chunk, aiming for at most 10 s in the foreground and 5 s in the background, and never more than a third of `models.inferenceTimeout`. The current sizes stay the upper limit: 64 foreground (or `--batch-size`) and 32 background. The lower limit is one chunk. The measurement follows the most recent batches, so a machine that becomes busy gets smaller batches within the same run, and larger ones again once it is free.
- **R2 [inferred]:** With no measurement for this machine and runtime, the first batch holds 4 chunks and the next uses the measured size directly, with no gradual ramp. The last measured rate is stored per machine and runtime, so later runs start at the right size. A copied index never supplies another machine's rate.
- **R3:** A local batch that still times out is retried at a quarter of its size, down to one chunk. A single chunk that times out is reported as failed and stays pending, and the pass continues. Today a foreground timeout ends the run, and the background embedder retries the same batch unchanged on every pass.
- **R4 [inferred]:** The runtime check that re-embeds up to 8 stored chunks uses the same sizing, so it cannot time out on a slow machine. Its threshold (cosine 0.99), sample and cached verdict do not change.

### No performance regression

- **R5:** On a machine where 64 chunks finish within 10 s, every foreground batch after the first two holds 64 chunks, and every background batch after the first holds 32.
- **R6:** End-to-end `gno embed` over the same 1,000-chunk collection, three alternating runs each of v2.22.0 and the change, has a median within 2% on Thor (CUDA) and Heimdall (Metal). The numbers go in the PR body. A larger loss blocks the merge.
- **R7:** The foreground overlap of inference with the SQLite commit, search priority over background batches, write-lease turns, bounded runs and resume behave as before. Their existing tests pass unmodified, and `bun run soak --tier smoke` passes with its thresholds untouched.

### Saying what to expect

- **R8:** After the first measured batch, `gno embed` prints the backend, chunks per second, chunks left and estimated time, and refreshes the estimate as it runs. `--json` adds the same values to the receipt.
- **R9:** `gno doctor` and `gno doctor --json` report the backend, last measured rate and time to clear the backlog, without loading a model. It warns when the backlog needs more than an hour, and when another backend measured on this machine was at least 1.5 times faster, naming the setting to change (for example `GNO_LLAMA_GPU=false`). With no measurement it says so.
- **R10 [inferred]:** When a GPU that shares system memory (Metal excepted) embeds slower than 2 chunks per second, `gno embed` suggests one comparison run with `GNO_LLAMA_GPU=false`. GNO never switches the backend itself.

### Verified model downloads

- **R11:** After every Hugging Face download, GNO compares the file's SHA-256 with the one Hugging Face publishes for it. On a mismatch it deletes the file, downloads once more, and then fails with both hashes in the message. An unverified file never replaces a verified one.
- **R12:** When no published hash can be read, the model is kept, recorded as unverified, and the command says so. Offline settings (`--offline`, `HF_HUB_OFFLINE`, `GNO_OFFLINE`) are respected: no request is made.
- **R13 [inferred]:** `gno models verify` re-hashes cached models and compares them with the published hashes. For a damaged embedding model it prints the repair steps: download again, then `gno embed --new-partition`, because vectors from the damaged file cannot be reused. It exits non-zero when any file is damaged.
- **R14 [inferred]:** `gno doctor` makes no network request. It lists models that were never verified, including everything downloaded by earlier versions, and points to `gno models verify`.

## Boundaries

- No schema migration and no change to stored vectors, partitions, search or ranking.
- No automatic choice between CPU and GPU, and no change to thread or context defaults.
- HTTP embedding endpoints keep their current batching and timeout behaviour.
- `models.inferenceTimeout` keeps its meaning and default. Generation and reranking timeouts do not change.
- User-provided `file:` models are not verified.

## Decision Context

Measured on 2026-12-22 with GNO 2.22.0 and Qwen3-Embedding-0.6B-Q8_0. "Stored" rates come from the 8-chunk runtime check recorded in each index; the others are runs over real vault chunks averaging about 3,300 characters.

| Machine and backend | Time per chunk | 64 chunks | Batch under R1 |
| --- | --- | --- | --- |
| Thor, CUDA | 0.05 s | 3.2 s | 64 |
| Heimdall, Metal | 0.13 s | 8.1 s | 64 |
| Ivan, Metal (stored) | 0.44 s | 28 s | about 22 |
| ymir, CPU (stored) | 0.44 s | 28 s | about 22 |
| Thor, CPU | 1.2 s | 79 s | 8 |
| ymir, Vulkan on the integrated GPU (stored) | 2.1 s | 134 s | 4 |

- **Small batches cost nothing at the model.** The native worker embeds chunks one at a time inside a batch. On CUDA, 192 chunks ran at 20.0 to 20.1 chunks/s in batches of 8 and 20.1 to 20.2 in batches of 64. On CPU, batches of 8 ran at 0.79 against 0.81. Fetching and storing a page costs 0.3 ms per chunk at 8 and 0.2 ms at 64 on a half-embedded 40,000-chunk index, against 50 ms of inference on the fastest machine here. R6 still measures the whole command.
- **Background batches are capped lower** because a search waits for the batch in progress. At ymir's rate a 32-chunk batch blocks a search for about 14 s; under R1, at most 5 s.
- **Rejected: a deadline that resets per chunk.** It would stop the timeouts but leave searches waiting behind long batches, and it needs a new worker message for every chunk.
- **Rejected: a higher default timeout.** It hides a stuck model for longer and leaves the same wait for searches.
- **Threads are not the problem.** `GNO_EMBED_THREADS=32` changed nothing on Thor's CPU (0.77 against 0.81 chunks/s). `GNO_EMBED_CONTEXTS=4` gained about 20% in a single run, too little evidence to change a default.
- **Fast machines hit this too.** Heimdall (M4 Max) embedded 768 chunks per 90 s slice when idle. Over the next hour other work took its GPU (88% busy, load average 389), the slices fell to 320 chunks, and then five runs in a row failed with "Inference deadline exceeded" at batch size 64. A rate measured once at the start would not have prevented that.
- **CPU mode does not exist on Apple silicon today.** `GNO_LLAMA_GPU=false` fails there with "Failed to load model", because the bundled llama.cpp for `mac-arm64` has only a Metal build. No message added here may suggest that setting on Apple silicon. Fixing it is separate work.
- **Rates must be kept per machine.** ymir's index was seeded from a copy of Thor's and still lists Thor's CUDA measurements as its own.
- **Heimdall's model** had the right size, but 5 of 610 MiB differed and 4 of those were zeros. Its top-10 neighbours matched Thor's 57% of the time, against 97% for Ivan. The published hash is in the `X-Linked-ETag` header of the file's download URL. All other cached models on the four machines matched theirs.
- GNO already hashes every download for its manifest, so R11 adds one header request and no second read of the file.

Update with the change: `spec/cli.md`, the doctor and embed output schemas, `docs/CLI.md`, `docs/CONFIGURATION.md` (Timeouts, Background embedding), `docs/TROUBLESHOOTING.md`, the shipped skill, `CHANGELOG.md` and gno.sh.

Live proof: a full embed on ymir on CPU and on its integrated GPU with default settings, an embed on a GPU machine that another GPU job slows down midway, and a deliberately damaged model file rejected by a real download and by `gno models verify`.

## Open Questions

None.
