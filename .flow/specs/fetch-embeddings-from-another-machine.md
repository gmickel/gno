---
id: fetch-embeddings-from-another-machine
title: Fetch embeddings from another machine
---

## Goal

A machine that has the same notes as another one takes the finished vectors from it instead of computing them again. A laptop or a CPU-only workstation gets a complete semantic index in under a minute, using the GPU work a desktop has already done.

It serves anyone running GNO on more than one machine over synced notes, and teams that index the same repository. The index stays local to each machine: only vectors for text the machine already holds are copied, never the database.

```bash
gno embed --from thor                      # any host `ssh` can reach
gno embed --from thor,ivan                 # tried in order, the rest computed here
gno embed --from ./docs.gnovec             # a file made with `gno vec export`
```

## Acceptance Criteria

### Fetching

- **R1:** `gno embed --from <source>[,<source>...]` sends each source the input hashes of the chunks that still need vectors, stores what comes back, asks the next source for what is missing, and embeds the remainder locally. A source is an SSH destination, resolved by the user's own SSH configuration, or an exported file. `gno index --from` does the same for its embedding stage.
- **R2:** The receipt, as text and `--json`, lists for each source how many vectors were requested, received and rejected, plus how many were embedded locally and how many remain.
- **R3 [inferred]:** `--fetch-only` stores what the sources have and embeds nothing beyond the check in R7. Chunks nobody had stay pending, and the exit code is 0.
- **R4:** `embedSources` in `index.yml` lists default sources. `gno embed`, `gno index`, `gno serve` and `gno daemon` use them before embedding locally. `--from` replaces the list for one run, and `--from none` ignores it.
- **R5:** An unreachable, slow or failing source never fails the run. Connecting is limited to 5 s, a stalled transfer to 30 s, and SSH never prompts. GNO reports the reason once and continues. The background embedder leaves an unreachable source alone for 15 minutes.

### Correctness

- **R6:** A source is used only when its partition id equals the local one. That id covers model weights, formatter, dimensions, context size and truncation. Otherwise nothing is stored from it, and the message states what differs where that is known: model, dimensions, or the model file's checksum.
- **R7:** Every received vector must match a requested hash and have the right dimensions, finite values and a non-zero length. The first time a host is used for a partition, for every file, and on any fetch of more than 1,000 vectors, 8 random received vectors are embedded locally before anything from that source is stored. One below cosine 0.99 rejects the source.
- **R8:** Vectors are stored through the existing batch write, bound to their documents in the same transaction. A document that changed during the fetch does not get the old vector. An interrupted fetch keeps its committed batches, and the next run requests only the rest.
- **R9:** After a complete fetch, search returns the same top 10 as on the source for the same notes and a fixed query set, apart from differences that computing the vectors locally would also produce.

### The source side

- **R10:** The source answers through `gno vec export`, reading hashes from standard input. The command opens the index read-only, takes no write lease, loads no model, and works while that machine's daemon or `gno embed` is running. It returns only vectors for hashes it was sent.
- **R11:** GNO finds itself on the source when only the interactive shell has it on `PATH`, and ignores anything the shell prints before the reply. When it cannot be found, or is too old for this protocol, the message says so and names the per-source `command` setting. A per-source `index` setting selects a non-default index.
- **R12 [inferred]:** `gno vec export --collection <name> --output <file>` writes the vectors of the named collections to a file for machines without SSH access and for shared repositories. It requires at least one collection, contains hashes, vectors and the partition identity, and holds no text, titles, paths or collection names.

### Privacy

- **R13:** Fetching works for every collection, including `local_only`, because a source can only return vectors for text the requester already has. It happens only with sources the user named. GNO opens no port, stores no SSH credential, and changes no other egress rule.
- **R14:** The documentation states that vectors can partly reveal their text, that a source learns which hashes it is asked for, and that an exported file deserves the same care as the notes themselves.

### No performance regression

- **R15:** Without sources, `gno embed`, `gno serve`, `gno daemon` and search start no process and run no additional query. End-to-end embedding stays within 2% of the previous release, measured as in the slow-machines spec. With sources, SSH starts only when chunks are pending.
- **R16:** Fetching the whole vault (about 25,000 chunks) from Thor into an empty vector index on ymir takes at most 60 s. Searches on both machines keep answering meanwhile, and `bun run soak --tier smoke` passes with its thresholds untouched.

## Boundaries

- No syncing of index databases, and no text, titles, links or lexical index over the wire. A machine whose notes are not indexed still needs `gno update`.
- No embedding on request: a source returns what it already has. Chunk text never leaves the requesting machine.
- No network service, discovery, pushing to other machines or background copying between them.
- SSH sources are supported on macOS and Linux. On Windows, exported files are supported.
- No Web UI, REST, MCP or SDK surface beyond `serve` and `daemon` reading `embedSources`.
- Vectors from HTTP embedding models are not shared, because GNO cannot verify which weights produced them.

## Decision Context

Gordon decided on 2026-12-22: named sources only, usable with every collection, and as useful to other people as possible. Index databases stay machine-local.

Gordon approved building this directly after `embed-on-slow-machines-and-verify-model-downloads` on 2026-12-23, before that one was merged. This work starts from its branch, because it needs the batch sizing from there, and its PR stays a draft until the first one has landed.

**The machines already agree.** Measured across four live indexes on 2026-12-22:

- Thor, Ivan and ymir hold the same partition, on Linux and macOS, across CUDA, Metal, Vulkan and CPU.
- Thor already has 99.9% of the vectors Ivan needs and 99.4% of ymir's. Only 157 of ymir's were missing, about a minute of CPU work.
- Ivan's Metal vectors match Thor's CUDA vectors at cosine 0.9988 or better.

**It is fast.** Looking up and transferring about 5,000 vectors by hash over SSH took 0.7 s from Heimdall and 2.1 s from Ivan. Storing 24,000 synthetic 1,024-dimension vectors through the existing write path took 4.4 s in pages of 500 and 6.1 s in pages of 64.

**The partition check catches real damage.** Heimdall's corrupt model file gave it a different partition id, so R6 would have refused it. Its vectors matched Thor's at a median cosine of 0.942 and a minimum of 0.15.

**`local_only` needs an explicit exception.** The policy covers every destination off the machine, not only gno.sh: LAN peers, network MCP clients and remote model servers. Nearly every collection has it by default, so applying it here would make the feature useless. R13 is safe because a requester must already hold the exact text to know its hash, and anyone with SSH access to the source can read the notes there anyway.

**Details the implementation has to handle:**

- On an index without usable vectors, `prepareEmbeddingBacklog` removes stored vectors that have no owner. Fetched vectors therefore have to be bound to documents as they are stored (R8), never inserted ahead of time.
- `ssh ymir gno` fails because only the interactive shell there puts `gno` on `PATH`. The same command works on Ivan (R11).
- Laptops go away: Heimdall dropped off the network during this investigation (R5).

**Rejected alternatives:**

- **Remote embedding on a peer's GPU.** It sends chunk text to another machine and stops working when that machine is off. HTTP models also use a separate vector store today. The GPU machine indexes the same notes, so its vectors already exist.
- **Scheduled database copies.** They carry the full text of every collection, overwrite local collections and state, and need matching versions and no writer on the target.
- **One machine publishing partitions.** The exported file covers the useful part without a publisher to operate.

Update with the change: `spec/cli.md`, new output schemas, `docs/CLI.md`, `docs/CONFIGURATION.md` (including Collection egress policy), a new guide for several machines, `docs/TROUBLESHOOTING.md`, the shipped skill, `CHANGELOG.md` and gno.sh.

Live proof: an empty vector index on ymir filled from Thor, a refused source with different weights, a source switched off mid-transfer, the daemon picking up a new note's vector from a source, and an exported file imported on a second machine.

## Open Questions

None.
