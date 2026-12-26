# Changelog

All notable changes to GNO will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.24.0] - 2026-12-26

### Changed

GNO does less work when notes share content or a request needs only a small part of the index. The timings below are medians from separate synthetic workloads. Gains depend on the size and shape of your collection.

- Indexing 300 copies of the same template across two collections took 144 ms, down from 2,909 ms. GNO now leaves up-to-date copies alone, cutting full-text index rewrites from 45,150 to 300. Reindexing also skips writes for unchanged embeddings.
- The CLI and SDK narrow the search for paths before loading documents. With four matches among 250,000 documents, a `gno multi-get` glob took 76 ms instead of 1,110 ms. A separate `gno ls` by URI prefix took 65 ms instead of 314 ms. Listing the entire collection showed no clear gain.
- Browse loads less data to build the folder tree, and typing a new folder name no longer redraws every card on each keystroke. When you open a note, the preview and links panel share one lookup. In a test with 10,000 notes, all eight wiki links in the preview were ready in 226.5 ms instead of 376.5 ms. If that lookup fails slowly, you may wait longer for clickable links.
- `gno convert` skips work needed only for indexing. Converting 12,000 linked Markdown bullets with `gno convert --json` took 86 ms instead of 1,502 ms. Publishing a single note without images can also skip scanning the folder for attachments.
- GNO skips link parsing for Markdown without link markers and handles large lists of calendar exceptions more efficiently. The watcher checks fewer paths when a small folder moves.
- Selective keyword searches with exclusions and small, filtered graph lookups check fewer documents. Replaying a retrieval receipt loads less data for each source. `gno audit provenance` can use the path index when you select several paths in one collection, and `gno audit links` skips a repeat scan on an unchanged index.
- Resolving a saved quote after an edit scans headings once. In a manual with the same paragraph under 18,000 headings, the SDK reported the ambiguity in 47 ms instead of 438 ms.

### Fixed

- Quick Switcher now shows headings from the open note even when another note has the same short ID. Previously it could show headings from another collection and jump to a missing anchor.
- On Windows, saving the config no longer deletes the old `index.yml` before the new one is in place. A second GNO command or a running server could find no config at that moment and fail, and a crash could leave you without one.
- The Ollama, LM Studio, vLLM and remote-server examples in [Bring Your Own Models](docs/guides/bring-your-own-models.md) now include the required `rerank` model; GNO rejected them as written. The guide also explains that a collection must allow a model server on another machine.

## [2.23.0] - 2026-12-23

### Added

- `gno embed --from <host>` takes finished embeddings from another machine with the same notes over SSH and computes only what is missing. Fetching 25,000 chunks took 28 seconds on a machine without a dedicated GPU. Set `embedSources` in `index.yml` to make it the default for `gno embed`, `gno index`, `gno serve` and `gno daemon`. Only vectors for text the machine already has are copied. GNO checks that both machines embed identically and recomputes a sample before it stores anything. See the new guide [Several Machines](docs/guides/several-machines.md).
- `gno vec export --collection <name> --output <file>.gnovec` writes embeddings to a file for `gno embed --from <file>`: for Windows, machines without SSH access, and teams that index the same repository.
- `gno embed --fetch-only` stores what the sources have and leaves the rest pending.
- `gno embed` shows the backend, chunks per second, chunks left and the estimated time while it runs, and `--json` reports them as `backend`, `chunksPerSecond` and `estimatedSeconds`. `gno doctor` reports the last measured speed and how long the pending chunks will take. It warns when that is more than an hour or when another backend was at least 1.5 times faster on the same machine.
- On an integrated GPU that embeds fewer than 2 chunks per second, `gno embed` suggests one short comparison run on the CPU. GNO never switches the backend itself.
- `gno models verify` checks the models on disk against the SHA-256 hashes Hugging Face publishes and prints the repair steps for a damaged one. Run it once after updating, because earlier versions did not check their downloads. `gno doctor` lists models that were never verified.

### Changed

- `gno vec drop` also accepts an active partition that a newer one has replaced, for example after you downloaded a damaged embedding model again and ran `gno embed --new-partition`. `gno status` shows the command. Previously those old vectors could not be removed on their own.
- `gno models pull --force` keeps the cached model until the new download has been checked. `gno models pull` no longer downloads in offline mode.

### Fixed

- Embedding with a local model now works on slow or busy machines with the default settings. GNO measures the time per chunk and sizes its batches to finish well within `models.inferenceTimeout`; a batch that still times out is retried in smaller ones. Previously a CPU or an integrated GPU could time out on every batch of 64 and embed nothing. Batches on fast GPUs stay as large as before.
- GNO compares every model it downloads with the SHA-256 published by Hugging Face. A damaged file is deleted and downloaded once more, and a second damaged file fails with both hashes. Previously a damaged file of the right size loaded normally and produced wrong vectors.
- When a model had to reload after a timeout, embeddings of the batch before it could be computed but not saved. They are now stored after the reload.

## [2.22.0] - 2026-12-19

Thanks to @DanielKillenberger for strict vector cleanup and the benchmarks in #384.

### Added

- `gno vec gc --strict` removes stored vectors that no active document still uses. For example, a copy of a deleted note in a keyword-only collection can keep its embedding around indefinitely. Strict cleanup frees that space for reuse inside the database. To shrink the file on disk, run `gno vec prune --vacuum` separately.
- Preview removals with `gno vec gc --strict --dry-run`. Strict JSON reports include `"liveness": "strict"` and a `rebuilt` flag for each partition. The default cleanup and its output stay unchanged. A moved or restored file that loses a reusable vector will need embedding again.
- When cleanup removes at least a fifth of a partition, GNO rebuilds both vector indexes from the remaining vectors. In Dani's benchmark with 200,000 vectors and 1,000 still in use, rebuilding took 24 seconds and left one of 196 chunks. Deleting individual rows took 44 seconds and left 195 chunks.
- If cleanup stops, run the same command again. Searches use the stored vectors directly while the indexes are stale. Restarting preserves the previous recall check, so a failed check still keeps search exact.

## [2.21.1] - 2026-12-17

Thanks to @DanielKillenberger for both fixes in #382.

### Fixed

- Targeted syncs (`gno index --paths-stdin` and the watcher) process up to 250 paths per batch. If a batch contains missing files, GNO now lists the collection folder once and rechecks each missing path before committing that batch. If GNO cannot list the folder or confirm a file is still missing, it keeps the affected documents and reports an error so the watcher can retry. Previously, listing a folder of about 200,000 files took about 80 ms per missing path.
- GNO now finds Markdown link openers in linear time, preserving the same links. Scanning notes with thousands of escaped brackets (`\[`, `\]`), common in converted HTML and RTF, could previously take over a minute and trigger the per-file timeout.

## [2.21.0] - 2026-12-15

Thanks to @DanielKillenberger for contributing the graph indexing changes in #380.

### Added

- `gno index --no-graph` defers building typed graph edges and skips the associated backlink lookups for one run. GNO still updates documents, chunks and parsed links. The graph stays marked dirty until the next `gno index` without the flag or `gno update` reconciles all pending changes.

### Changed

- GNO can now plan incremental graph updates from changed documents and the sources linking to them. It still loads the full inventory when you configure `graphHints`, when the index contains frontmatter relations or when a changed document declares relations. The final check still covers the whole index.
- When resolving links in bulk, GNO scans active documents and keeps only those that could match a target. The 100,000-document limit now applies to those candidates. If more qualify, GNO falls back to SQL batches.
- Finding the sources that link to added, removed or renamed documents now narrows the link scan by last path segment first, instead of evaluating every link against every changed document.

### Fixed

- Removing or renaming a note now also drops or re-resolves workspace wiki links that name it with a spelling the link resolver normalizes, such as `[[note/]]`, `[[folder/note/sub/..]]`, or a path to a file whose name starts with a space. Before, a full `gno index` or `gno update` that removed the note left such a link's graph edge pointing at it.

## [2.20.0] - 2026-12-14

Thanks to @DanielKillenberger for contributing these indexing changes (#378).

### Added

- `gno index <collection> --paths-stdin` reads one file path per line, so you can reindex large lists without passing them on the command line. GNO combines stdin with any `--path` arguments, removes duplicates and lifts the 256-path limit for the combined list. It ignores blank lines and preserves spaces in filenames.

### Changed

- Targeted reindexing now groups writes into SQLite transactions. Both targeted and full syncs batch up to 250 files and flush early when the estimated size of prepared data reaches 16 MiB. This soft limit applies only to pending writes.

### Fixed

- If a batch transaction fails during a full sync, GNO reports the error and stops before checking for missing files. Files in later batches stay active, and the watcher can retry the sync.

## [2.19.0] - 2026-11-27

### Changed

- Keyword search (`gno search`) and the BM25 leg of hybrid search (`gno query`) now boost documents whose title or filename matches the query before cutting to the result limit, so a named document ranks first even when many other documents repeat the same words in their bodies (#372, #373). Body-only queries and managed memory recall are unchanged; because BM25 display scores are min-max normalized relative to the result set, body hits below a full name match can show scores near `0` and `--min-score` can drop them. Thanks to @DanielKillenberger for reporting the issue (#372).

## [2.18.1] - 2026-11-27

### Fixed

- Global `--index` is now honored by `gno links list`, `gno backlinks`, `gno similar`, `gno publish export`, `gno collection policy set`, `gno egress-audit`, and `gno init` instead of opening the default index (#369, #370).
- Clarified the config/index collection mismatch error so it names the opened index, suggests opening a separate index (`--index <name>`, or `dbPath` in the SDK) before mentioning `gno cleanup`, and states which index `gno cleanup` would delete data from (#369, #370).

## [2.18.0] - 2026-11-24

Thanks to @DanielKillenberger for contributing both cross-collection document relocation and owner-aware vector garbage collection (#359, #361, #363, #365).

### Added

- `gno collection move` records files you moved on disk to another collection or path without re-indexing them (#359, #363). Each moved document keeps its id, docid, content, chunks, tags and vector bindings; its collection, path, URI, full-text path, content type, links, graph edges and change journal (both collections) follow the new location, and a following `gno update` finds it unchanged. Embeddings are reused when both collections use the same model (invalidating the coarse mirror state so collection-scoped searches stay accurate until the next `gno embed` or `gno vec sync`); a renamed file whose title came from its filename is re-embedded. Accepts a document, a folder (`collection/dir/`) or a `--from-file` mapping, with `--dry-run` and a `collection-move@1.0` JSON receipt. Moves GNO cannot prove (missing, changed or copied files, destination collisions, ambiguous docids, different indexing settings) are refused and left for `gno update`. `bun run bench:relocation` compares it with re-indexing. Thanks to @DanielKillenberger for contributing this feature.
- `gno vec gc` removes stored vectors that no active document can use, in every vector partition (active, shadow and legacy-keyed), with their owner bindings, float32 `vec_v1` rows, and bit coarse `vec_v2` mirror rows (#361, #365). A vector stays while any active document with the same content produces it, in any collection, including a moved file the next `gno embed` will reuse it for. `--dry-run` opens the index read-only without the write lease and reports per partition how many vectors and bytes of embeddings a real run would remove. Real runs work in batches of 500, each its own write transaction that re-validates its vectors, so searches never see a half-collected batch; activation and both the v1 and v2 mirror clean marks (including stored coarse recall self-check results) are preserved on balanced removals, and a partition whose vector index cannot be written without sqlite-vec is skipped and reported. Output reports the embedding bytes removed separately from the file size and its reusable free space; compaction stays a separate, explicit step (`gno vec prune --vacuum`, or `VACUUM` by hand; temporary space, locking and WAL costs documented). Thanks to @DanielKillenberger for contributing this feature.
- Automatic vector GC: every embed pass (CLI, `gno serve`/`gno daemon` background embedding, MCP, SDK) ends by collecting, for the model it embedded, the vectors that deactivated documents and re-embedded content left unused at least 7 days ago (#361, #365). Within those 7 days a file brought back with the same content still reuses its vector without embedding. A queue filled by database triggers (schema migration 40) makes the check one indexed lookup whether nothing or only not-yet-due vectors are queued (about 11 µs on a synthetic 100,000-chunk index, versus 0.4-0.5 s for a full traversal); a pass handles at most 5,000 queued vectors and starts no new batch after 250 ms, leaving the rest for the next pass (about 0.23-0.28 s per pass). Queueing adds about 11 µs per deactivated document to `gno update`. Passes stopped by `--max-chunks`/`--max-seconds` collect too. A failure is a warning on the run (`vectorGcError` in the `gno embed --json` receipt and the SDK embed result) and never fails it. `GNO_NO_AUTO_VECTOR_GC=1` turns it off. The migration queues vectors bound only by already-deactivated documents, dated by their deactivation; run `gno vec gc` once to collect older orphans and other models' partitions. Thanks to @DanielKillenberger for contributing this feature.

### Changed

- Updated the shipped `gno` agent skill (`assets/skill/SKILL.md`, `assets/skill/cli-reference.md`) with `gno collection move`, `gno vec gc`, automatic embed-pass vector GC, and `GNO_NO_AUTO_VECTOR_GC=1`.

## [2.17.0] - 2026-11-23

### Added

- **Coarse-to-exact binary (`bit`) vector mirror and cost-based router**: Activated partitions whose dimensions are divisible by 8 now maintain an additive, collection-partitioned 1-bit `vec0` coarse mirror (`vec_v2_<partitionId>`, schema migration 39) built in SQL via `vec_quantize_binary` with zero re-embedding, leaving `vec_v1_*` untouched (#364, #366).
  - Large unfiltered or collection-scoped vector searches above the 100 ms exact cost budget route through Stage 1 Hamming KNN (`coarseK = clamp(25 * k, 200, 500)`) followed by Stage 2 exact float32 cosine rescoring against `vector_variants`, enforcing collection access control, exact `minScore` cutoffs, owner proofs, and exact fallback on underfill.
  - Small scopes, every filtered search, queries with `k > 40`, partitions with dimensions not divisible by 8, and missing/dirty/unchecked/null-cosine mirrors stay on the exact float32 paths.
  - A build-time recall@10 self-check (16 evenly sampled stored vectors in one streaming pass over `vector_variants`, `coarseK = 200`, floor >= 95%, no embedding model loaded) gates two-stage routing per partition during `gno vec sync`, `gno vec rebuild`, and at the end of `gno embed`.
  - Enabled by default; set `coarseVectorSearch: false` in config to force exact float32 paths on all queries.
- **`gno vec prune [--vacuum]`**: Safely removes superseded legacy `vec_<hash>` tables and `content_vectors` rows for models that already have an activated v1 vector partition, plus orphaned `vec_v1_*` / `vec_v2_*` mirror tables and mapping/state rows absent from `vector_partitions`, without touching models that still rely on legacy vectors (#362, #364).
- **Vector routing and storage diagnostics**:
  - `--explain` and retrieval trace payloads now report `vectorRoute` (`exact-sql`, `exact-vec0`, or `coarse-bit`, with in-scope mirror row count `N`, plus `coarseK` and `rescored` for two-stage queries) (#364).
  - `gno doctor` adds `sqlite-mmap` (live effective SQLite `mmap_size`) and `coarse-mirror` (v2 mirror freshness, stored recall@10 self-check result, routing state, and `gno vec sync` remediation); `gno status --json` exposes `coarseMirror` under `vectorPartitions` (#362, #364, #366).

### Changed

- **Collection-scoped `gno similar`**: Same-collection `gno similar` (CLI, MCP `gno_similar`, and REST `GET /api/doc/:id/similar`) now scopes its vector search to the source document's collection so other collections cannot crowd out matches; `--cross-collection` remains unscoped (#364, #366).
- **Lossless vector search and SQLite storage hot fixes**:
  - Persisted per-partition `null_cosine` tracking (schema migration 38, evaluated via SQL `vec_distance_cosine(v, v) IS NULL`) eliminates the cold-process full vector scan on clean `vec0` fast-path queries (#362).
  - Exact SQL vector scans skip the unconditional `content_chunks` join when chunk language filtering is not requested while preserving exact parity (#362).
  - Raised SQLite `mmap_size` to the platform-bounded maximum (capped at 2,147,418,112 bytes on 64-bit hosts, never changing `page_size`) and `cache_size` to 64 MiB (#362).
  - Skipped eager legacy `vec_<hash>` virtual table creation when an active v1 partition already serves the model, and rewrote `listDocumentsForSimilarity` to drive from `json_each` primary-key and `idx_documents_mirror_hash` seeks (#362).
- Updated `docs/`, `spec/cli.md`, `spec/mcp.md`, output schemas, and the shipped `gno` agent skill (`assets/skill/SKILL.md`, `assets/skill/cli-reference.md`) for v2.17.0 (#362, #364, #366).

## [2.16.0] - 2026-11-22

### Changed

- Foreground `gno embed` now defaults to `--batch-size 64` instead of `32` (background embedding remains capped at `32`) to keep native and HTTP embedding workers better utilized (#357).
- Full-stack lossless performance release across storage, retrieval, ingestion, serving, and local inference, preserving exact outputs, ranking, and security boundaries:
  - **SQLite and vector store**: cached prepared statements, faster vec0 and variant lookups, and lower per-query SQLite overhead (#353).
  - **Retrieval and verification**: reduced allocations and redundant work across BM25/vector fusion, hybrid query expansion/reranking, and Context Capsule verification (#354).
  - **Ingestion, converters, and graph sync**: faster directory walking, file conversion (including large `.xlsx` workbooks), chunking, language detection, canonicalization, and graph reconciliation (#355).
  - **CLI, `gno serve`, watcher, Web UI, and MCP**: lazy CLI command/config loading, leaner Web UI production bundle, lower watcher overhead, and faster MCP/REST hot paths (#356).
  - **LLM worker, embedding backlogs, sessions, memory, capsules, and publish export**: Float64 binary IPC framing and signal-0 PID liveness checks in the native worker, LPT multi-context embedding with overlapped tokenization, deduplicated pre-tokenized reranking, generation context reuse, double-buffered embedding backlogs, short-TTL DNS and live policy-invalidated HTTP egress caching, single-pass session sanitization with bounded-lookahead incremental import, batched memory recall with an O(K) accepted-prefix cache, SQLite watermark caching for Context Capsules, O(V+E) graph adjacency indexing, and Buffer-backed encrypted export (#357).
- Updated `assets/skill/cli-reference.md`, `spec/cli.md`, and `docs/integrations/skills.md` to list `--max-chunks`/`--max-seconds` on `gno embed`, the foreground `--batch-size 64` default, and the `hermes` skill target.

## [2.15.0] - 2026-11-20

Thanks to @DanielKillenberger for reporting the collection-scoping issue and contributing all three changes (#349, #350, #351).

### Added

- Bounded embed runs: `gno embed --max-chunks <n>` and `--max-seconds <n>` stop after the batch that reaches either limit, exit 0, keep the embedded batches and release the write lease, so a large backlog can be embedded in slices. The `--json` receipt of an embedding run now reports `remaining` (chunks still pending for the scope, 0 when done) and `stopped: "limit"` when a limit ended the run early; the next bounded run continues after the previous slice and wraps to the start, so a chunk that keeps failing stays pending without blocking later chunks. `remaining` is the real pending backlog, also after `--force`. A stopped run skips only the final activation that a complete pass performs and is never reported as interrupted. `--max-chunks` counts every chunk submitted to the embedding provider, retries, adaptive-recovery resubmissions and runtime-verification samples included. The receipt shape is published as the `embed-receipt@1.0` JSON schema.

### Fixed

- With an embedding model that reports a verified runtime identity (the default local models), counting and paging the embedding backlog for `gno embed --collection <name>` (and its `--dry-run`) now cost time in proportion to that collection instead of the whole index. Both used to read, format and hash every active chunk in every collection and drop the other collections afterwards; on an index of 1.48M chunks a dry run for a small collection took over 11 minutes. The collection is now part of the query, and counting no longer formats or hashes a chunk whose owner has no binding in the current partition, or whose binding refers to the document's older content; chunks bound to the current content are still hashed to catch title or format changes. Backlog counts and embedded chunks are unchanged (#348).
- Once a model's vectors have been activated, `gno embed` no longer re-proves at the end of every run that every chunk in the index is covered and that the vector index matches every stored vector, which cost time in proportion to the whole index even for a one-chunk change (on a synthetic 100,000-chunk index with 384-dimension vectors, 2.0-5.6 s per scoped run, now 0.03-0.2 s). Search already checks each vector against its document's current content. A new per-partition mark (schema migration 36) records whether stored vectors changed outside GNO's own writes, which keep the vector index in step, and a row count (the one remaining per-run cost, tens of milliseconds per 100,000 vectors) catches entries added to or removed from the vector index directly. When either shows a difference, the run rebuilds the vector index even if other collections are still pending, and re-activates when coverage is complete; `gno vec sync` and `gno vec rebuild` record the index as current. Indexes without sqlite-vec keep the previous end-of-run check and its `Variant index unavailable` diagnostic. Before the first activation, the end-of-run check still covers every collection and stops at the first chunk that needs embedding.

## [2.14.0] - 2026-10-23

### Added

- Opt-in collection audit rules for `gno audit links`. A collection's new `audit` config block can list the other collections it may link to (`linkCollections`), report external URLs written in its notes (`externalUrls: report`), and require document paths to match globs (`paths`). Findings are `warning`s under `links.collection-policy`, `links.external-url` and `links.path-layout`; they only report and never block indexing, search or editing, and MCP `gno_audit` and the daemon findings pass pick them up from the same config. Without an `audit` block, audit output is unchanged. The `gno` agent skill documents the rules. Thanks to @ArnauvGilotra for the idea and the original pull request (#316).
- `gno ls --filter <json>` lists the documents whose typed metadata matches a predicate, without a search term (for example every note with `status: draft`). It uses the same predicate syntax and semantics as `gno search --filter`, applies before pagination so `meta.total` counts matches, and warns with `METADATA_COVERAGE_INCOMPLETE` when documents with invalid or pending metadata were skipped. The SDK's `list()` takes the same `filter`. `ls --json` output now has a published schema, and the `gno` agent skill documents the listing; its JSON examples now read `.documents[]` and `.results[]` instead of a bare array. Thanks to @ArnauvGilotra for the idea and the original pull request (#315).

### Fixed

- `gno profile apply` (and `gno setup --apply-profile`) no longer drops collection settings the profile does not own. Re-applying a profile used to reset the collection's `egressPolicy` to `local_only`, its `egressPolicyRevision` to 0 and `sourceAvailability` to `any`, and to remove `workspaceRoot` and `memoryManaged`, so `gno remember` stopped accepting a memory collection. Apply now keeps every setting outside the profile. When a profile moves the collection root outside an explicit `workspaceRoot`, apply stops with `WORKSPACE_ROOT_CONFLICT` and leaves the config untouched instead of saving one that would no longer load.
- With more than 128 collections configured, every call to the resident HTTP MCP endpoint failed with `500 Internal MCP transport error`, scoped or not. A call that names its collections is now judged on those collections however many are configured, and an unscoped call over the limit gets the documented `COLLECTION_LIMIT_EXCEEDED` denial (403). Daemon status and unscoped MCP sync calls deny the same way instead of failing, and the browser clipper and publish exports, which name one collection, work again. The limits themselves are unchanged and are now documented in the configuration guide. Thanks to @ArnauvGilotra for the idea and the original pull request (#318).
- The `gno` agent skill tells agents to retry a `COLLECTION_LIMIT_EXCEEDED` denial scoped to the collections they need, and sends an explicit request for a semantic, meaning-only search to `gno vsearch` instead of hybrid `gno query`.

## [2.13.0] - 2026-10-21

### Added

- `gno convert <file>` prints the Markdown GNO would index for one file, without config or an index, and the SDK exposes the same as `convertFile(path)`. The output, and its `mirrorHash` with `--json`, equal what `gno update` stores for the same file. Mail archives, calendars and other multi-record formats are refused with `MULTI_DOCUMENT`. Thanks to @ArnauvGilotra for the idea and the original pull request (#314).
- `gno search`, `gno vsearch` and `gno query` can search several collections at once: repeat `-c` (`-c work -c notes`), or pass `collections` to the MCP tools, `POST /api/search` and `POST /api/query`, and the SDK. The filter applies before the result limit, so other collections never take result slots, and responses list the collections in `meta.collections`. Up to 256 names per request; `collection` and `collections` cannot be combined. Over the resident HTTP MCP endpoint, the egress check covers just the listed collections. Thanks to @ArnauvGilotra for the idea and the original pull request (#313).
- Reindex only some files: `paths` on MCP `gno_sync` / `gno_index` and REST `POST /api/sync`, and `gno index <collection> --path <file...>`. A listed file that no longer exists is removed from the index. Up to 256 files per request (directories are rejected); waiting path requests that add up to more become one whole-collection pass.
- Reindex requests that arrive while another job runs are queued instead of refused. Requests for the same collection that arrive while one waits join it and share its job id, so many requests cause at most one more pass. Job status reports `queued` and the merged scope; too many waiting requests return `QUEUE_FULL`. The Web UI shows a queued reindex and keeps following it. Thanks to @DanielKillenberger for the queue and path-level reindexing (#336).

### Fixed

- Over the resident HTTP MCP endpoint (`gno serve`, `gno daemon`), a tool call naming a collection that is not configured (for example `gno_search` with `collection: "typo"`) returns the tool's `Collection not found` error instead of `500 Internal MCP transport error`. The egress check ignores unknown names and, when none of the named collections exist, checks every configured collection.
- MCP retrieval tools read only committed index data while a sync is writing, instead of possibly seeing a batch that is later rolled back. Thanks to @DanielKillenberger for the fix (#333).

## [2.12.2] - 2026-10-20

### Fixed

- MCP searches and reads no longer wait for a running sync, embed or index job to finish, over stdio or the `gno serve` / `gno daemon` `/mcp` endpoint. Thanks to @DanielKillenberger for the fix (#332).

## [2.12.1] - 2026-10-19

### Added

- The Web UI (`gno serve`) has a favicon: the GNO mark from gno.sh, so its browser tab is easy to find.

### Fixed

- Graph traversal (`gno graph query`, `gno impact` and their MCP, REST and SDK forms) works with SQLite 3.54 and at the maximum depth. On macOS with Homebrew SQLite 3.54 it failed from depth 3 with "VIEWs and/or subqueries nested too deep", and on every platform depth 6 failed after about 20 seconds. Traversals are also faster with identical results: on an index with 16,000 links, traversals from heavily linked documents take 0.6-2.4 s instead of 2-11 s.
- `gno graph query --max-depth <n>` applies the depth you pass; it was ignored and the query always used the default depth of 2.

## [2.12.0] - 2026-10-12

### Changed

- The `gno agents` block (v5), the `gno` skill and the MCP `gno_search` description narrow the exact-text rung: `gno search` is for a term, identifier, quote or error you already have verbatim, and a question, or a name or topic taken from it, goes to `gno query --fast`. In headless agent sessions given only the v4 block, one agent often ran `gno search` on a word or name lifted from a natural-language question and never reached semantic search; with the v5 wording its first retrieval call fit the question in 14 of 16 runs instead of 6 of 16, with no change for exact-phrase questions. Run `gno agents update` and `gno skill install --force` to pick it up.
- The Web UI's Fast depth runs the same hybrid fast search as `gno query --fast` (keyword and semantic, no expansion or reranking) instead of keyword search only; it falls back to keyword search when the server reports vector search unavailable.
- MCP `gno_context` returns the `gno-context-agent-v2` text to the model: each evidence passage also carries its content date and, for a superseded memory fact, the URI of the fact that replaced it, so agents no longer cite an outdated fact as current. Promotion receipts recorded with v1 still validate.

### Fixed

- `gno search` answers long natural-language questions in about 0.2-0.4 s instead of 2-11 s on a 2,300-document index: highlighted snippets are built only for the returned results instead of for every match. Results and scores are unchanged. Snippets and their line ranges now come from the part of the document that matches the query instead of always its first chunk.
- Memory facts carry their record date (`memory.createdAt`) as their content date in Context Capsule evidence, `ask` sources, recency sorting and date filters. The next `gno update` reprocesses existing documents once to pick this up; embeddings are reused.
- Opening an index with a config that does not list all of its collections no longer deletes them. Every command, the SDK, `gno serve`, `gno daemon` and `gno mcp` synced the config into the index on open and deleted each collection the config omitted together with its documents, so `gno --config other.yml search ...`, or an SDK client given a test config but no `dbPath`, silently emptied the normal index. Such an open now fails with an error that names the collections and how to resolve it (add them back, use a separate index, or run `gno cleanup`), and changes nothing; a running `gno serve`, `gno daemon`, `gno mcp` or SDK client refuses requests the same way (REST `409 STALE_COLLECTIONS`) if another client indexes a collection its config omits. `gno status` lists them under `Collections not in this config` (JSON `staleCollections`). Deleting a collection's documents now takes an explicit removal: `gno collection remove` / `rename` (and their MCP, REST and SDK forms) or `gno cleanup`, which now names each collection on stderr before deleting it and accepts `--json`. A collection removed from the config by hand, also while `gno serve` or `gno daemon` runs, keeps its documents and is reported until you run `gno cleanup` or add it back.
- `gno status`, `gno doctor`, MCP `gno_status`, SDK `status()`, `GET /api/status` and the Web UI now name a collection whose folder is missing or unreadable (an unmounted drive, an offline sync folder) with the error, instead of only counting a recent error and reporting the index healthy. The collection gets `rootError` (`{ code, message }`), health turns degraded and `gno doctor` adds a `collection-roots` warning; its documents stay indexed, and the report clears as soon as the folder is back, without waiting for a sync.
- When the local model worker cannot start, its error now says why instead of only `exited`.
- `gno agents update` only refreshes files that already contain the GNO block. A file without one is reported `absent` with a hint to run `gno agents install` and is left untouched; update no longer appends a block or creates files such as `~/.hermes/SOUL.md`.
- `gno skill install`, `uninstall` and `paths` at user scope use `CLAUDE_CONFIG_DIR` for Claude and `CODEX_HOME` for Codex when set, as `gno agents` already did, so Claude Code and Codex profile directories receive the skill. A blank value counts as unset and surrounding whitespace is ignored (also for `gno agents`).

### Development

- `bun run eval:memory` runs again (it hung since 2.8.3): indexing and the model worker now find their own files when loaded outside Bun's module loader, and the pinned eval runner is patched so an eval that throws exits non-zero instead of hanging. The ask eval's sources carry the hashes grounded answers require, so it measures generated answers again, and the agentic eval's write lane checks embeddings through the index's own status.

### Security

- Updated `@modelcontextprotocol/client` and `@modelcontextprotocol/server` to 2.3.1 (the 2.0 client's OAuth flow could send credentials to an authorization server chosen by the MCP server), `sharp` to 0.35.5 (librsvg CVE-2026-96889) and the development dependency `vitest` to 4.1.11 (path traversal through the mocker redirect).

## [2.11.0] - 2026-10-12

### Changed

- Semantic search is much faster on indexes embedded since 2.7. Each vector search used to re-check the whole vector index against the stored embeddings, which took about 17 seconds on a 17,600-chunk index; it now takes about 70 ms unscoped and less when scoped to a collection or filter. On that index `gno vsearch` and `gno query --fast` dropped from about 20 seconds to about 2 seconds as one-off commands (most of it model loading) and about 0.2 seconds through MCP or `gno serve`; balanced `gno query` went from about 78 seconds to about 6 seconds one-off and 2-3 seconds with models loaded. Results are unchanged: filters still apply before the top results are picked, and a stored vector is used only while it matches its chunk's current text and title.
- The `gno agents` block (v4) and the `gno` skill now send any natural-language question to `gno query --fast` first, keep `gno search` for exact identifiers, quotes and error text, and retry with balanced `gno query` before diagnosing or falling back to grep. Run `gno agents update` and `gno skill install --force` to pick up the new guidance. The MCP `gno_query`, `gno_search` and `gno_vsearch` tool descriptions steer the same way, and the skill's timing table carries measured numbers.
- Hybrid search (`gno query`, MCP `gno_query`, REST `/api/query`, SDK `query`) now fuses keyword and semantic results by document instead of by chunk. Keyword search ranks whole documents while semantic search ranks passages, so a document found first by both used to have its votes split across two weaker candidates; now each result list counts a document once, at the rank of its best passage. On GNO's judged retrieval cases with the real models this raised nDCG@10 from 0.973 to 0.990 and recall@5 from 0.956 to 1.000, with four cases better and none worse. `--explain` reports fused documents.
- Answers from `gno ask` (and its MCP, REST and SDK forms, verified or not) are generated with today's date and each source's content date (its frontmatter or record date; never the file's modification time), so questions about time, recency or order can be answered from the sources.

### Added

- `bun run bench:vector-search` times one vector search (unscoped, collection-scoped, metadata-filtered) on a seeded synthetic index or a copy of a real index.
- `bun run eval:ranking-ablation` compares ranking variants on the judged retrieval cases with real expansion, vector and rerank stages.
- `gno metadata` lists the typed metadata keys your documents carry, with their types, how many documents carry each, and the most common values (`--collection`, `--values`). The same summary is MCP `gno_list_metadata`, REST `GET /api/metadata` and SDK `listMetadata`, so an agent can see which keys exist before writing a `filter`.

### Fixed

- A memory fact that a newer fact superseded no longer looks current outside `recall`. Search, vector search, hybrid query, `get`, multi-get, `ask` citations and Context Capsule evidence now carry `supersededBy` with the current fact's URI (text output prints a `Superseded by:` line; `gno get` prints it on stderr so piped content stays exact); the answer model is told not to present a superseded fact as current; and verifying a saved Capsule that cites a fact superseded since reports that evidence as stale (`superseded`).
- `gno ask --verify` rejects a claim that misquotes its source. Every quoted passage (double or single quotes, even one word) must appear in the cited evidence (whitespace, quote style and case aside); otherwise the claim is `uncertain` with `quote_not_in_evidence` and the answer abstains, even when the semantic judge accepted it.
- A collection whose folder is missing during a sync (an unmounted drive, an offline Google Drive or other sync folder, a network share that is down) no longer loses its documents. `gno update`, `gno index`, the `gno serve` / `gno daemon` watcher and targeted syncs used to treat the missing folder as empty and mark every document inactive, so search returned nothing for that collection until the folder came back; `gno cleanup` in that window could then remove their content. They now keep the documents and print `[SOURCE_AVAILABILITY_UNKNOWN] Collection root could not be resolved (...)` with the path and the original error, without needing `--verbose`. A folder that exists but is empty still counts as empty.
- MCP tools reject argument names they do not declare and name the offending key. A misspelled key such as `derived_from` on `gno_remember` or `colection` on `gno_search` used to be dropped silently, so a remember could skip its receipt check and a search could run across every collection. Each tool's input schema now advertises `additionalProperties: false`.

## [2.10.1] - 2026-10-11

### Fixed

- `gno collection remove` now deletes the collection's documents from the index straight away. It used to change only the config, so the collection's documents stayed in the index until the next `gno update` or `gno index`, and `gno status` kept reporting their unembedded chunks as an embedding backlog that `gno cleanup` did not clear. Like other index writers, the command now waits for the index write lease (`--lock-wait`, `--no-wait`). Run `gno cleanup` afterwards to reclaim the space the content and vectors used.
- `gno status` counts the embedding backlog for configured collections only, matching its document and chunk totals, so a collection deleted by editing the config file no longer leaves a backlog behind.
- `gno cleanup` now also removes the documents of collections that are no longer in the config before it removes orphaned content, chunks and vectors.
- `gno collection rename` now updates the index straight away. The index can't rename documents in place, so the old name's documents go at once instead of staying in status until a later sync, and the command tells you to run `gno update` to index the files under the new name. It waits for the index write lease too.
- The MCP `gno_remove_collection` result and the Web UI's `DELETE /api/collections/:name` response no longer claim that the collection's documents stay in the index. Removal deletes them; only content, chunks and vectors stay until `gno cleanup`.

## [2.10.0] - 2026-10-07

### Changed

- GNO now needs Bun 1.4.1 or later. Older Bun releases have bugs in how worker messages are copied that can crash a long-running `gno serve` or `gno daemon` after days of uptime. `gno serve`, `gno daemon` and `gno mcp` still start on an older Bun, but print a one-line warning.
- `gno mcp install --force` on an existing GNO entry now repairs it instead of replacing it. It updates the Bun and GNO paths and keeps the rest of the entry: index, config, tool profile, write access, environment, and keys you added such as timeouts. Options you pass, such as `--tool-profile core`, still change their values.

### Added

- `gno doctor` and `gno status` report MCP client registrations whose Bun or GNO path no longer exists, or whose Bun is older than 1.4.1, each with the `gno mcp install ... --force` command that repairs it. They also report a running `gno serve` or `gno daemon` on an older Bun, including one started by an earlier GNO version, with the steps to restart it.

### Fixed

- MCP registrations now follow Bun upgrades under version managers. `gno mcp install` used to write the versioned path of the Bun running it, such as `~/.local/share/mise/installs/bun/1.3.14/bin/bun`, so Claude Desktop, Claude Code, Codex and other clients kept starting that old Bun after an upgrade and failed once it was removed. When a version manager keeps a version-independent link to the same Bun (mise's `latest`, Homebrew's `opt/bun`), the registration now names that link; otherwise the install output says the registration stays on that version. The Claude Code session hook gets the same path.
- `gno mcp status` no longer reports a GNO registration as malformed because it carries harmless client settings such as Claude Code's `type: "stdio"`, a `timeout`, a `description` or an approval list. A registration switched off with `enabled: false` or `disabled: true` shows as not configured. Settings that change how the server starts, such as `cwd`, a URL or extra environment variables, are still reported as malformed and are not verified.
- On a phone-width screen the dashboard's "Download missing models" button no longer runs past the edge of the page; the Bootstrap & Storage header now stacks.
- A message that GNO cannot read back while indexing a file now fails just that file, with the code `PROCESSOR_MESSAGE_FAILED` and one log line naming the file and step. The worker or child process is replaced and indexing continues. Previously the only trace was an unexplained `Unable to deserialize data` line in the log.

## [2.9.2] - 2026-10-07

### Fixed

- Closing the terminal that runs `gno serve` or `gno daemon` now shuts it down cleanly, as Ctrl-C or `--stop` do. It used to be killed on the spot, leaving work cut off and a stale lock note behind until the next start. A server started with `nohup` still keeps running when the terminal closes.
- `gno mcp` and other commands no longer fail at startup with `database is locked` while `gno serve`, `gno daemon` or the desktop app is writing to the same index. Startup syncs the collection list from the config, and when another process committed a write at the same moment, the sync failed immediately instead of waiting. It now waits its turn. An agent that starts `gno mcp` beside a busy GNO used to see the MCP server exit.
- `gno daemon --stop` and `gno serve --stop` no longer hang for 12 seconds and then force-kill a process that was stopped while still starting up, for example right after `--detach` returned. The stop signal was caught before the shutdown handler existed and then ignored. A process stopped during startup now exits at once, and `--stop` removes its pid file when the process could not.
- `gno serve`, which the desktop app runs, now catches up on notes added, edited or deleted while it was not running. It used to index only changes it saw happen, so offline edits stayed out of search until a manual sync or the next time the file changed. At startup it now reconciles each watched folder with the disk in the background, the way `gno daemon` already did with its initial sync. Search and status stay available meanwhile, and a folder that keeps failing backs off like any other watcher sync.
- GNO no longer leaves processes running after the process that started them is gone. The desktop app now stops `gno serve` when it quits, waiting for it and force-stopping it if needed, and `serve` shuts itself down if the app crashes or is force-quit; it used to keep running, holding its port so the next launch failed. A session import started by `gno serve`, `gno daemon` or MCP now stops when its parent dies or shuts down, and gives up after 30 minutes. A collection's `updateCmd` (for example `git pull`) now stops, together with anything it started, when `gno index` or `gno update` exits or is killed, and after 10 minutes; set `updateCmdTimeoutMs` on the collection to change the limit.
- A busy `gno serve` or `gno daemon` stays responsive. Under load, for example after waking from sleep with many changed notes, while indexing a burst of edits or with many open browser tabs, the status endpoint used to stall for half a second to several seconds, and status checks from the desktop app or scripts could time out. Three causes are fixed: each status check scanned every stored embedding to confirm their size (now an index lookup), every request re-read and re-parsed the config file even when it had not changed, and updating the links between notes after a burst of changes ran without pause. In soak tests the slowest status response under each of these loads dropped from up to 2.4 seconds to under 70 ms.
- A file GNO cannot read (for example a locked or password-protected file) no longer makes `gno serve` or `gno daemon` re-scan its whole folder every few minutes. After a full catch-up, such as the one `gno serve` now runs at startup or one after a config change, GNO records the file's error once, the way `gno update` does, and tries it again when the file changes. Only a temporary database failure is retried on a timer, and then just for that file.
- A note could stay in search after its folder was moved or deleted while `gno serve` or `gno daemon` was running. It happened when the note had been created shortly before: GNO tracked it, but its record of the folder's contents had not caught up yet, so moving or deleting the folder removed every other note in it and left that one behind until the next full sync. Moving or deleting a folder now also removes every indexed note under it that is no longer on disk.

## [2.9.1] - 2026-10-06

### Fixed

- A resident `gno serve` or `gno daemon` no longer spins when a watched collection keeps failing to sync, for example because a file is unreadable or the collection sets `sourceAvailability: local` on a path GNO cannot verify. The watcher used to retry that collection every 0.5 seconds for as long as the resident ran. Each retry took the write lock and recorded another error, which used most of a CPU core and kept background embedding waiting. Retries now wait 0.5 seconds at first and double up to 5 minutes; the next successful sync resets the delay. New edits in that collection, and a change to its configuration that may fix the cause, are still picked up right away. Thanks to the user who sent the diagnostics for this report.

## [2.9.0] - 2026-09-29

### Fixed

- `gno update` no longer loads the PDF, Word and PowerPoint parsers before indexing a collection that has none of those files. Every update used to load them at its first file, to check for multi-record formats. On a cold Windows machine that took 9 to 11 seconds before the update printed anything. The parsers now load when the first such file is converted. A build that cannot load them still fails only those file types, as before.

### Added

- `GNO_PHASE_TRACE=1` prints one line per startup phase of a CLI command to stderr (write lease, index open, migrations, walk, each file, file processor), so a slow or stuck run shows where it is. See Troubleshooting, "Slow Indexing".

## [2.8.5] - 2026-09-28

### Fixed

- `gno status`, `gno doctor`, REST `/api/status` and the Web UI no longer report connector proof as incomplete, and overall health as degraded, just because a vault has more than 64 collection/connector pairs. Only 64 pairs are listed, but every pair is now checked, from cached results only, and health is decided from all of them. A vault whose checks all pass now reports healthy, and a failed or pending check beyond the list still counts. The `64/175 ... shown; 111 omitted` line now adds what the unlisted checks found, for example `(108 passed, 1 failed)`, and the JSON adds `connectorProjection.omitted` with those counts. The separate limit of 16 connector targets is gone; GNO has 7.

## [2.8.4] - 2026-09-28

### Fixed

- A Markdown note that is mostly one very large table no longer gets stopped at the per-file budget. When such a note had a code span anywhere and an unmatched `]` in its rows, code detection rescanned the whole table at every `]`. A note of 23 columns by 40,000 rows hit the 60 s budget as `TIMEOUT` during code-region detection; it now indexes in about 3 s. An unclosed `[[` or `<!--` in every row slowed link extraction the same way, and a code span beside a wiki link in every row did too. All of these now take time proportional to the note's size. Output for ordinary notes is unchanged. A note with a table of more than 5,000 cells is still parsed without the GFM table rules, and now also without inline links and inline HTML, so in such a note a backtick inside a link destination or an HTML tag can start a code span.
- `gno doctor` no longer reports a collection with no documents as a failed retrieval check (✗), and no longer exits 2 for it. The check is now informational (`i`) and names the collection with what to do: add files, then run `gno update`, which is now also the remediation command in the JSON output. A collection that has documents but fails the lexical proof is still an error. `gno status`, REST `/api/status` and the Web UI show empty collections the same way: `activation.healthy` stays true for them, `gno status` lists them as `no documents yet` (and reports `Lexical activation: NO DOCUMENTS YET` when no collection has documents), and they no longer produce pending connector proofs. MCP `gno_status` never reported them as a failure. Doctor checks can now have the status `info`.

## [2.8.3] - 2026-09-27

### Fixed

- `gno audit links`, backlinks, `gno links`, `gno impact` and the link graph no longer read quoted prose such as `\[-some clause -](see section 4 of the annex)` as a link to a file named `see section 4 of the annex`. As in Obsidian, a `[` escaped with a backslash opens no link, and a Markdown link destination with an unescaped space is plain text unless it is wrapped in angle brackets.
- `[x](<my note.md>)` now links to `my note.md`; before, the angle brackets stayed in the target and the link was reported as unresolved. `[x](my%20note.md)` keeps working, and a link title such as `[x](note.md "Title")` no longer becomes part of the target.
- Renaming or moving a note no longer rewrites an escaped `\[text](note.md)` or `[text\](note.md)`, which are plain text. Link text with balanced brackets, such as `[see [1]](note.md)`, is still updated.
- The first `gno update` after upgrading re-reads existing notes once so these rules take effect.
- A running `gno serve` or `gno daemon` now picks up collections added, removed or edited in the config file, by `gno collection add/remove` or by hand, without a restart. `/api/status`, MCP `gno_status`, the watcher and search follow the file before the next request, and an idle daemon picks up the change within about two seconds. Run `gno update` to index the files a new collection already holds. An unreadable config file now makes requests fail with an error instead of serving the old collections, and a config bound to another index is refused. Other settings, such as models and gateway options, still take effect on restart.
- `gno vec sync` and `gno vec rebuild` failed with "No embeddings found … Run: gno embed" on any index embedded by 2.7 or later, and `gno doctor` listed no embedding fingerprint groups for such an index. All three read only the old vector table, which the vector partitions replaced. They now work on the active vector partition and report its counts. Indexes that were never re-embedded keep using the old table.
- `gno similar`, MCP `gno_similar` and REST `/api/doc/:id/similar` now give the same scores for the same document. MCP averaged the vectors of all of a document's chunks, while the CLI, REST and graph similarity edges used the first chunk. All surfaces now use the first chunk, so MCP results for documents with several chunks change.
- `gno changes` and the change journal no longer record link additions and removals for files that are not Markdown notes, such as Python scripts, text files or converted documents. GNO has read links only from Markdown notes since 2.8.2. Content changes to those files are still recorded.
- An extensionless Markdown link such as `[plan](Archive/Plan)` to a note that exists in the vault but is not indexed is now an informational `links.outside-index` finding in `gno audit links`, the same as the wiki link `[[Archive/Plan]]`. Before, it was reported as a broken link. GNO only checks that the file exists. Markdown links still resolve only by exact path, so `[plan](Archive/Plan)` to an indexed `Archive/Plan.md` is still reported as unresolved; write the `.md`.
- Indexing a large Excel workbook no longer runs away. A pivot-report workbook with one sheet of 23 columns by 40,439 rows made 2.8.2 run out of memory without writing anything, and 2.8.1 passed 30 GB on the same file. Excel conversion went through an HTML table that grew with the square of a sheet's rows and used about 20 KB per cell; it now builds each sheet's Markdown table directly from the sheet data, in time and memory proportional to its cells. The Markdown is the same as before: it was compared line for line on the test workbooks, including merged cells, hyperlinks, rich text and escaped characters. A generated workbook of the reported shape (930,000 cells, two 15 MB pivot caches) now indexes in about 6 s with a 1.7 GB peak, where 2.8.1 and 2.8.2 both passed a 6 GB cap without writing anything. 2.8.2's new code-span detection also ran the Markdown parser over converted documents, whose table handling slows with the square of a table's cells. Converted documents (PDF, Office, plain text, records) no longer go through the Markdown parser. A Markdown note with a table of more than 5,000 cells is parsed without GFM table rules, which keeps every other code rule; the one difference is that a code span crossing a table-cell pipe, such as `` `a | b` `` in a table row, stays whole.
- A standalone `bun build --compile` executable can run `gno update` again. Every file failed with `DOMMatrix is not defined` (the PDF library cannot start without its native canvas binding), and `gno init` stopped earlier looking for the node-llama-cpp package. PDF, Word and PowerPoint files now fail on their own with a clear `ADAPTER_FAILURE` in such a build, while Markdown, text and Excel files index.
- An unreadable `.xlsx` file is now recorded as `CORRUPT`, like a damaged PDF, and is not re-read on every update until it changes. It was a retryable `ADAPTER_FAILURE` before.

### Added

- Per-file indexing budget. Every file's conversion and the processing after it (metadata, code detection, change journal, chunking, links) now run in a worker under `conversion.timeoutMs` (default 60 s) and `conversion.maxMemoryMb` (GNO's resident memory; default half of physical memory, at least 2 GB). A file that overruns is stopped mid-step, recorded as `TIMEOUT` or `MEMORY_LIMIT` with the step it was on, and the rest of the collection still indexes; the next update tries it again. Before, the 60 s conversion timeout could not interrupt Office conversions at all. A file still being processed after 10 s is named on stderr by `gno update` and `gno index`, and stopped files are listed in `gno update` output, `gno status` and the `gno audit` freshness finding. Indexing 1,000 small notes takes about 5% longer. A standalone compiled executable, which cannot start the worker, does the same work in a child process of itself under the same limits; if neither can start, the file fails with `ISOLATION_UNAVAILABLE` instead of running without a budget. Stopping GNO (Ctrl-C, SIGTERM, a resident shutdown) stops that child too; on Linux even a SIGKILLed GNO takes it down. See [Conversion budget](docs/CONFIGURATION.md#conversion-budget).

## [2.8.2] - 2026-09-27

### Fixed

- `gno audit links`, backlinks, `gno links`, `gno impact` and the link graph no longer treat link-shaped text in code as a link. A wiki link written inside an inline code span, such as `` `[[Note]]` ``, was still read as a link when a single stray backtick appeared earlier in the note, or when another code span ended in a backslash. Indented code blocks are now skipped too, as Obsidian does; nested list items indented by four spaces stay links.
- Files that are not Markdown notes no longer produce links. A collection that indexes `**/*` used to read `[[...]]` and `[text](path)` strings in Python scripts, JSON or text files and converted documents as links, and `gno audit links` reported them as unresolved. These files stay searchable; they just have no links, as in Obsidian.
- A relative Markdown link to a file that exists beside the note but is not indexed, such as `[scripts/doctor.sh](scripts/doctor.sh)` in a collection that indexes `**/*.md`, is now an informational `links.outside-index` finding instead of a broken link, as wiki links and embeds already were. GNO only checks that the file exists.
- The first `gno update` after upgrading re-reads existing files once so these rules take effect.

## [2.8.1] - 2026-09-27

### Fixed

- `gno status` (and REST `/api/status`, MCP `gno_status`, the SDK `status()`) no longer lists a collection after `gno collection remove`. Before, the removed collection kept showing up with its old document count until the next `gno update`. Status now reports only configured collections, and its totals count documents and chunks from those collections only. The chunk total also stopped counting chunks left behind by deleted files, so `Total: 1 documents, 9 chunks` for one one-chunk file now reads `1 documents, 1 chunks`.
- `gno recall` (and MCP `gno_recall`, REST, SDK) now answers question-shaped queries without vectors. Recall used to require every word of the query, so `recall "which branch does the QA canary deploy from?"` found nothing on a collection that was not embedded, even though `recall "canary branch"` found the fact. Recall now drops question words, returns facts that contain every remaining word first, and otherwise returns facts that share any of them, best match first. Facts that match only on a word found in most facts (such as a project name) are left out, and the 8-fact / 512-token budget is now filled in rank order instead of shortest fact first. Embedding the memory collection is no longer needed for questions; it still helps with paraphrases that share no word with a fact.
- An empty recall no longer says "No memories in scope yet" when the scope has facts. The hint now distinguishes an empty scope, a scope where nothing matched, and matches that did not fit the token budget.
- `gno similar`, MCP `gno_similar` and REST `/api/doc/:id/similar` failed with "Document has no embeddings. Run: gno embed" on an index that `gno embed` had just finished, and `gno graph --include-similar`, MCP `gno_graph` and `/api/graph?includeSimilar=true` returned no similarity edges. Embeddings are stored in vector partitions, but similarity still read the old vector table, which `gno embed` no longer fills. Similarity now reads the active vector partition (it still reads the old table on indexes that have not been re-embedded), and still loads no model. `gno graph` also no longer reports "Similarity edges unavailable: sqlite-vec not loaded" when sqlite-vec is installed: it checked a database connection that had not loaded the extension.
- `gno audit links` no longer reports links that Obsidian resolves as broken. A wiki link or embed whose target exists in the vault but is not indexed (a pasted image or PDF, a note in a folder no collection indexes, or a note a collection excludes) is now an informational `links.outside-index` finding that does not fail the audit. GNO only checks that the file exists; it does not index, open or return it. See [Links to files GNO does not index](docs/CONFIGURATION.md#links-to-files-gno-does-not-index).
- Wiki links in Markdown tables written with Obsidian's escaped alias, `[[Note\|Alias]]`, now link to `Note` in backlinks, `gno links`, `gno impact`, graph neighbours, the reader and the audit. Renaming a note also updates these links.
- Markdown links whose text contains square brackets, such as `[see [1]](note.md)`, now link to their target. Link text split at an unbalanced bracket is no longer reported as a missing target named after the text.
- The first `gno update` after upgrading re-reads existing notes once so the corrected links take effect.

## [2.8.0] - 2026-09-26

### Added

- macOS: `sourceAvailability: local` now works for collections in Google Drive Shared drives (`~/Library/CloudStorage/GoogleDrive-…/Shared drives/<drive>`, or any folder inside one). Files already on the Mac are indexed; files that are still cloud-only are skipped as `CLOUD_PLACEHOLDER` and are not downloaded. The `Shared drives` folder itself is still rejected with `SOURCE_AVAILABILITY_UNSUPPORTED`; create one collection per Shared drive. OneDrive support was re-tested for the two SharePoint library roots on the test Mac, and the docs now state that count. Thanks to the user who reported that Shared drives were rejected.
- Wiki links now resolve across collections that share one Obsidian vault. If you index a vault as several collections (for example one per top-level folder), a plain `[[Note]]` finds its target in any of them, and vault-root path links such as `[[Spaces/AI/Agents/_index]]` resolve to the one right file instead of showing up as unresolved or ambiguous. GNO detects the vault from its `.obsidian` folder; set `workspaceRoot` on a collection to join a workspace without one (Logseq, Foam, Dendron, plain folders) or `workspaceRoot: false` to keep a collection's links to itself. Ranking follows Obsidian: exact path first, then a file in the linking note's folder, then the file with the fewest folders above it; files that stay tied are reported by `gno audit links` and create no graph link. Backlinks, `gno links`, `gno impact`, graph neighbours in search, ask and Context Capsules, graph export and `gno audit links` all use the same resolution. See [Link workspaces](docs/CONFIGURATION.md#link-workspaces).
- `gno impact` (and REST `/api/impact`, MCP `gno_impact`) accepts collections to limit the traversal.
- `gno status` and `gno collection list` show each collection's link workspace and whether it was detected or configured.

### Changed

- **Upgrade note:** link workspaces are on by default. The first `gno update` after upgrading rebuilds the link graph (and says so). Resolving a link never widens what you get back: a search, answer, Context Capsule, backlink list or impact run scoped to some collections still returns documents from those collections only, and collection egress policies apply unchanged. Links inside a vault can still resolve differently than before, for example `[[Roadmap]]` now prefers a file named `Roadmap.md` over a note whose title is "Roadmap". Set `workspaceRoot: false` on a collection to keep the previous behavior for it.
- `gno audit links` findings now say what kind of reference failed, whether it is unresolved or ambiguous, and whether it crossed collections; ambiguous vault links list the tied candidates (candidates outside a collection-scoped audit are counted, not named). A document linked only from another collection of its vault is no longer reported as an orphan.
- Over Streamable HTTP MCP, graph tools (`gno_impact`, `gno_backlinks`, `gno_graph*`) check egress policy on their collection argument (every collection when none is given, because a link can resolve into another collection) and always on the collection of the document they are asked about. Naming a `local_only` document while scoping the call to a `remote` collection is refused. `gno_similar` with `crossCollection: true` is checked against every collection.
- `gno audit --max-findings` (and MCP `gno_audit` `maxFindings`) now accepts `all` or any number up to 100000, so a complete finding list can be exported. The report's `truncation` block now also says whether the bounded audit snapshot was cut (`snapshotTruncated`; totals then cover the snapshot, not the whole index) and whether finding evidence was shortened (`evidenceTruncated`).

### Fixed

- Security: over Streamable HTTP MCP, a remote call with a blank `collection` (for example `gno_search` with `collection: ""`) passed the collection egress check as if it were scoped to no collection, while the tool treated the blank value as "all collections". Remote callers could receive results from `local_only` collections. A blank collection is now treated as unscoped, so every collection's egress policy applies.
- Query expansion no longer gives up after five seconds. On CPU, where expansion takes 15 to 20 seconds, it never completed, so `query`, `ask`, and hybrid search always ran without it; the first query after starting `gno serve` or the MCP server could also lose it while the model loaded. Expansion now loads under `models.loadTimeout` and generates under `models.inferenceTimeout`, like every other model call, and a generation that hits that timeout still falls back to searching without expansion.
- Piped CLI output is no longer cut short when `Ctrl-C` arrives while a large result is still being written.
- Finding what still needs embedding no longer slows down quadratically as an index grows. Counting and listing the embedding backlog (`gno embed`, `gno vec`, background embedding in `gno serve`, and the MCP embed and index tools) and the `gno embed --force` chunk count checked each chunk against every active document instead of looking up its own. On a synthetic index of 20,000 documents the backlog count drops from about 10 seconds to 12 milliseconds and the `--force` count from about 22 seconds to 7 milliseconds. Document lookups by content hash (vector and hybrid search results, `gno_similar`, memory recall scopes) no longer walk the whole index either. Results are unchanged. The index upgrade runs automatically the next time GNO opens it.
- Agent sessions: the MCP tools `gno_sessions_status` and `gno_sessions_import` now pick up sources added or removed with `gno sessions source add/remove` while the server runs, without a restart. This works for `gno mcp` and for the HTTP MCP endpoint of `gno serve` and `gno daemon`. A config file the server cannot read is reported as an error instead of answering from stale sources. Adding or removing a source no longer closes open HTTP MCP sessions unless it changes collection egress policy (for example, a source that adds a new archive collection).

## [2.7.1] - 2026-09-26

### Changed

- Remote callers no longer receive your configuration paths or the file paths of documents they change. A REST response to a caller that is not on your machine (the same `localClient` rule as document paths) and every Streamable HTTP MCP result now omit the config file and index database locations (`configPath`, `dbPath`) and each collection's root folder (`path`) from `/api/status`, `/api/collections`, and `gno_status`. REST `/api/status` also omits suggested-folder, model cache, and model file paths, and `/api/connectors` omits connector install paths. Document create, editable copy, rename, move, duplicate, trash, save, and create-folder responses also omit the file's host `path` (and the save's `file://` `uri`) for remote callers; they still carry the `gno://` URI and `relPath`. The dashboard's disk check now reports free space for the model cache without naming its folder. Remote callers name collections by `name`. The Collections page, dashboard, and connector list work as before on your machine; a remote Web UI shows them without the path lines. `path`, `configPath`, and `dbPath` are now optional in the `status` and `collection-list` schemas. See [Host Paths and Remote Callers](docs/API.md#host-paths-and-remote-callers).

### Fixed

- Windows: writes with a request ID (`gno capture --request-id`, `gno remember --request-id`, and the MCP, REST, and SDK equivalents) no longer start PowerShell on every call to check the private ledger directory's permissions. The check runs once and is recorded, and later calls skip it while the directory and its permissions are unchanged. A replaced directory or a permissions change triggers the full check again, and a directory another account can access is still refused before anything is written.
- Windows: a first request-ID write interrupted before the private ledger directory was secured (for example by a slow PowerShell start) no longer leaves every later request-ID write refused. An empty ledger directory is now secured like a new one, and the permission check allows 30 seconds for PowerShell to start.
- `gno serve` and `gno daemon` now drain an embedding backlog that already exists when they start (for example after `gno index --no-embed` or an interrupted run) instead of waiting for the next file change; the first pass runs 30 seconds after startup.
- A background embedding batch that exceeds `models.inferenceTimeout` no longer aborts the whole pass. Only that batch fails and stays pending; later batches still embed, so one slow chunk at the head of the backlog cannot keep every other chunk pending.
- Agent sessions: a running `gno serve` on a session archive picks up sources added or removed with `gno sessions source add/remove` without a restart, both on the Sessions page and in `/api/sessions/status`. Remove on the page succeeds for a source the CLI already removed, and a config file the server cannot read is reported instead of serving stale sources.
- Agent sessions: pressing Enter on "Discover local sources" moves keyboard focus to the discovery results instead of dropping it.
- URIs from a named index now carry `?index=` in `gno ls --json` and in `gno ask --json` `meta.answerContext`, like the other JSON outputs, so they read back from the right index with `gno get`.
- The session archive guide explains how the `pending` unit count relates to the other unit counts in `gno sessions status`.
- Session import and other record-collection syncs (JSONL, mail, calendar exports) now take time in proportion to the number of records. Before, each new record scanned the whole index, so large histories slowed down quadratically. A synthetic history of 90 threads with 200 turns each now imports in about 47 seconds instead of 27 minutes, and 300 threads take about 3 minutes. Index contents, import receipts and checkpoints are unchanged.

## [2.7.0] - 2026-09-25

### Changed

- Vector identity no longer depends on the runtime. Switching `GNO_LLAMA_GPU` / `NODE_LLAMA_CPP_GPU`, the Bun version, the `node-llama-cpp` version or the CPU thread count reuses the existing vector partition and resumes its backlog when re-embedding up to 8 stored chunks reproduces their vectors (cosine >= 0.99 each; measured: Bun versions and thread counts bit-identical, GPU vs CPU >= 0.9993). The verdict is cached per partition and runtime. Existing indexes are re-keyed once without re-embedding: the most complete compatible partition becomes the runtime-independent one and the rest stay as shadow; an ambiguous tie keeps every partition and is reported. See [Switching backend or Bun version](docs/TROUBLESHOOTING.md#switching-backend-or-bun-version).
- A genuine fork is never silent: when a runtime cannot reproduce the stored vectors, `gno embed` states that it would build a separate partition, the full chunk count and a measured estimate, and requires confirmation (interactive prompt or `--new-partition`; `--yes` alone does not confirm). A confirmed partition is reused by later compatible versions of that runtime, and changing a vector-defining setting for a model that already has vectors needs the same confirmation. Queries from that runtime use lexical retrieval only, with a `vector_runtime_incompatible` warning.
- `gno status`, `gno doctor`, REST `/api/status`, MCP `gno_status` and the SDK report embedding counts against the partition the calling runtime's queries read (same selection rule as retrieval, `vectorRuntime`) and list every vector partition (`vectorPartitions`) with state, chunk count, provenance such as `CUDA, Bun 1.4.2`, and the runtimes that read or cannot read it, so an incomplete shadow partition no longer reads as lost embeddings.
- Remote callers no longer receive host absolute paths. A REST response to a caller that is not a same-host client (the `localClient` rule: loopback peer, loopback `Host`, no forwarding headers) and every Streamable HTTP MCP result omit `source.absPath` (search, vsearch, query, ask, get, multi-get, `/api/doc`), top-level `absPath` (capture and remember receipts, `CAPTURE_SYNC_FAILED` error details), `similar[].absPath`, and peek `recent[].absPath`; a `gno://` resource read over HTTP names the collection-relative path on its `source:` line. Capture and remember errors for a file that was written but not indexed now name it by `gno://` URI instead of its host path, on every surface. Identify and open results by `uri` plus the collection-relative `relPath` instead (`/api/doc?uri=`, `/api/doc-asset?uri=`, `gno_get`). The CLI, stdio MCP, the SDK, and the same-host Web UI keep `absPath` for Reveal and file-open. `absPath` is now optional in the `mcp-capture-result`, `memory-remember`, and `peek` schemas. See [Host Paths and Remote Callers](docs/API.md#host-paths-and-remote-callers).

### Added

- `gno status`, `gno serve --status`, and `gno daemon --status` report background issues: a failing, parked, or overrunning background embed pass, or a detached resident that does not answer its status request. Each resident query is bounded to 500ms, so status never waits on a hung resident.
- `gno vec drop <partition>` removes an abandoned shadow vector partition (legacy shadows included) the calling runtime does not read; status prints its hint for exactly those partitions, and every active partition, legacy included, is refused. `gno vsearch` from a runtime without a usable partition says vector search is unavailable and points to `gno query` / `gno search` or `gno embed --new-partition`.

### Fixed

- A resident `gno serve` / `gno daemon` no longer makes CLI writers fail with a raw `database is locked`: watcher syncs and background embedding now take the shared write lease (without waiting) and defer while a CLI writer holds it, so the CLI reports `BUSY` (exit 4) at worst.
- `gno serve --stop` no longer escalates to SIGKILL when another process holds the database write lock; the resident caps its own SQLite busy wait at 500ms.
- Background embedding no longer retries a failing pass every 30 seconds forever, and no longer drops a timed-out pass silently. Failed passes back off, park after 5 in a row, and are logged once per step.
- Web UI: a tag save refreshes the document's tag list without a reload; a save whose response was lost says it may have completed and offers Retry save (the reload banner is kept for genuine outside changes); the home dashboard fits a 390px screen; and main Search snippets render highlights and drop Markdown escapes using the same renderer as session search.
- Piped CLI output is no longer cut off at exit. When stdout or stderr was a pipe, output larger than the pipe buffer (for example `gno search --json | jq` or a subprocess reading through a pipe) was truncated to 8 KB or 16 KB, which left JSON consumers with invalid input. The CLI now flushes both streams before it exits, and a consumer that closes the pipe early (such as `| head`) still lets it exit promptly with the command's exit code.
- `spec/output-schemas/error.schema.json` now lists every CLI error code, including `BUSY` (exit 4), so a schema-validating client no longer rejects a valid busy error. A contract test keeps the schema in step with the CLI's error codes.

## [2.6.0] - 2026-09-25

### Added

- Native agent-session ingestion: `gno sessions` discovers local Codex, Claude Code, OpenClaw, and Hermes session stores and manually imports selected conversations into a dedicated archive (its own config file and named index), with structural human/assistant attribution, a provenance block per turn, best-effort credential redaction, incremental and idempotent reruns, partial-outcome receipts, status, and prune. Available through the CLI, MCP (`gno_sessions_status`, `gno_sessions_import`), REST (`/api/sessions/*`), the SDK (`sessionsStatus`, `discoverSessions`, `importSessions`), and a `/sessions` Web UI page. Nothing is imported, watched, or scheduled by default, and archived turns are never promoted to remembered facts. See [Agent Sessions](docs/SESSIONS.md).
- Opt-in session automation: `gno sessions automation` profiles name registered sources and switch on a Claude Code SessionEnd hook (one owned settings entry, verified with Claude Code 2.1.280) and/or an elapsed-cadence schedule separately. Triggers only mark a profile pending durably; `gno daemon` on the archive drains pending work at startup and every 30 seconds through the manual importer, and `gno sessions automation run` runs a profile now. Status on every surface shows daemon availability, pending/running/partial/failed state, last success, next due time, and recovery actions; missed intervals coalesce, failed runs back off, and pause/remove only touch GNO's own hook entry. Also available as MCP `gno_sessions_automation_run`, REST `/api/sessions/automation/*`, SDK `runSessionsAutomation()`, and an Automation panel on `/sessions`. Install, upgrade, repair, and restart never enable automation. See [Automation](docs/SESSIONS.md#automation-opt-in).
- Opt-in request IDs for retry-safe writes: `--request-id` on `gno capture` and `gno remember`, `requestId` on MCP `gno_capture` / `gno_remember`, REST `POST /api/capture`, `POST /api/memory/remember`, and `PUT /api/docs/:id`, and SDK `client.capture()` / `client.remember()`. Retrying with the same ID replays or finishes the write instead of writing twice. Requests are recorded in a private per-index ledger that index maintenance and `gno reset` keep.
- Request lookup before retrying: `gno request-status <id>`, MCP `gno_request_status` (write-enabled `full` profile), `GET /api/requests/:requestId`, and `client.requestStatus()`, returning `pending`, `committed`, `expired`, or `not_found` with a content-free result pointer.
- The Web UI capture dialog, editor saves, and tag saves reuse one request ID while retrying the same change, so a save whose response was lost returns the committed result instead of a false conflict.

### Changed

- REST document saves (`PUT /api/docs/:id`, used by the editor and tag editing) run their revision check and write under the shared write lease: two saves from the same revision can no longer both succeed (one gets `409 CONFLICT`), and a lease that stays busy returns `409 LOCKED` without writing.
- `gno capture` and `client.capture()` now plan and write under the shared write lease, so a busy lease returns the busy error. Without a request ID their sync outcome is unchanged (`sync.status: "failed"` or `"skipped"`); with one, a sync failure is an error and the request stays pending until retried.
- MCP on the `full` profile now registers 37 read-only tools (adds `gno_sessions_status`) and 59 with `--enable-write` (adds `gno_request_status`, `gno_sessions_status`, `gno_sessions_import`, and `gno_sessions_automation_run`).

## [2.5.1] - 2026-09-24

### Added

- Compiled project context from verified Capsules: deterministic budgeted Markdown, explicit local compile/check/refresh with ownership protection, inline MCP/REST previews, SDK helpers, and Web UI download/freshness checks.

### Fixed

- Keep distinct relevant, nonoverlapping Capsule passages eligible within budget and per-source share limits after their keyword facets are covered; lexical coverage no longer drops complementary evidence by itself.
- Preserve retrieval coverage warnings in MCP text responses, including empty results, and explain safe typed-filter use in tool inputs. Verified Ask text now identifies incomplete metadata coverage.
- Release SQLite statements when closing an index and let Windows lock waiters yield so the current writer can finish.
- Reject Windows drive roots during folder setup and recognize compiled Windows server assets.
- Enforce private filesystem permissions on Windows audit reports before writing report contents.
- Keep the CLI alive while waiting for piped `--query-file -` input on Windows.
- Serialize setup-receipt replacements and set permissions before atomic publication to avoid Windows concurrent-rename failures. Hermes memory receipts now receive a protected user-only Windows ACL before any contents are written.
- Run the complete Windows regression suite in CI and release checks; correct platform-specific fixtures and path handling.

## [2.4.0] - 2026-09-23

### Added

- Opt-in typed custom metadata and shared retrieval predicates across CLI, MCP, SDK, REST, and Web UI, with strict type checks, sync repair warnings, and filtered Context Capsule/replay support.

### Fixed

- Keep fast Context Capsule builds lexical-only when a resident server has embedding models available.

## [2.3.3] - 2026-09-21

### Fixed

- Verify ClawHub source-file hashes through its canonical verification API, which separates the registry-generated Skill Card from uploaded files.
- Give OpenClaw and Hermes equal README callouts and setup links, replace retired ClawdHub branding, and include retrieval instructions in the opening install examples.

## [2.3.2] - 2026-09-21

### Fixed

- Wait for pending ClawHub publications before verifying public file hashes, with a verification-only retry that avoids duplicate uploads.

## [2.3.1] - 2026-09-21

### Fixed

- Pair agent connector setup with `gno agents install` and verification for second-brain and LLM-wiki retrieval. Include Hermes and document skill updates.
- Correct GNO Recall setup to use its verified runtime and link the published Omarchy marketplace listing.

### Added

- Release-driven ClawHub skill publishing with explicit GNO identity, stable-release validation, dry runs, and retry support.

## [2.3.0] - 2026-09-12

### Added

- Configure chunk size and overlap per index, with cached rechunking and
  applied-policy status for reproducible retrieval experiments. Existing users
  retain the 800-token estimate and 15% overlap without an upgrade rebuild.
  Thanks to Lance Cummings for the research use case.

## [2.2.1] - 2026-09-06

### Changed

- Record completion and production verification of the hosted reader mobile
  visibility-badge spacing fix. This release contains tracking and documentation
  updates; the npm runtime is unchanged from v2.2.0.

## [2.2.0] - 2026-09-06

### Added

- The gno.sh reader shows reading-time estimates and approximate page-open
  totals, with Copy Markdown and Shift+Y for the current note. Encrypted-note
  processing stays in the browser.
- Give exported notes stable opaque IDs so hosted view counts survive content
  updates, index rebuilds, and published URL changes. Encrypted exports include
  an opaque note-ID roster for per-note counting without exposing note content.
  IDs live in the private GNO configuration directory; exports do not edit source
  Markdown. Moving a source file creates a new identity.

## [2.1.1] - 2026-09-06

### Fixed

- Correct embedding backlog and collection counts in CLI and web status after
  exact-input vector storage activates. Status checks the selected partition
  and current document inputs instead of reporting missing legacy vectors.
  Thanks to @gmickel for reporting the discrepancy.

## [2.1.0] - 2026-09-06

### Added

- Choose public, secret-link, invite-only, or encrypted access explicitly when
  exporting a document or collection from the Web UI, with plan guidance and
  passphrase confirmation for encrypted exports.
- Document the coordinated gno.sh Studio publication workflow: review access,
  update existing publications, withdraw public access, and delete publications
  or source content with clear confirmation and cleanup status.

### Fixed

- Keep encrypted collection export help accurate and make export dialog controls
  usable in the packaged Web UI.

## [2.0.1] - 2026-09-05

### Changed

- Scope CI to relevant changes, cancel superseded PR runs, and move floating
  Bun compatibility to weekly and manual runs while preserving platform checks.
- Gate coordinated npm publication on desktop artifacts and publish the exact
  tested package with an integrity check.

### Fixed

- Wait for PDF viewer passive lifecycle effects in the navigation test, avoiding
  a macOS timing race without weakening the remount assertions.

## [2.0.0] - 2026-09-05

### Added

- SDK inference cancellation through `signal` and absolute `deadlineAt`
  options. Cancellation reaches retrieval, answer verification, native workers,
  and HTTP inference without changing model-generation parameters.
- Paired retrieval acceptance tooling that retains complete results, native
  model inputs and outputs, resource samples, and unsuccessful runs.

### Changed

- Update node-llama-cpp to 3.20.0 and the development runtime to Bun 1.4.2,
  retaining GNO's additional simulator failure cleanup and joined disposal.
- Refresh document parsing, PDF rendering, Markdown editing and streaming
  dependencies. Ship audited, unchanged converter distributions with corrected
  SheetJS and PDF.js dependencies so fixes also reach installed npm consumers.
- Retain the compatible AI SDK 6 maintenance line and existing MCP wire schema;
  refresh supported parser and test-tool patches.
- Background embedding yields between turns of at most 32 pending chunks;
  foreground native dispatches take priority with bounded background fairness.
  Failed chunks remain resumable, and model-specific leases let idle generation
  and reranking weights expire while embedding continues.
- Local GGUF inference runs in an owned persistent Bun child. Warm requests
  reuse the child; idle native allocation can be reclaimed and loaded again on
  the next request. Child failures return structured errors without replaying
  failed requests or writes.
- Supported rerankers size their context from the complete prepared input and
  native formatter, reusing compatible capacity. Unsupported formatters retain
  automatic sizing; candidate depth and existing input preparation stay intact.
- Embedding storage tracks exact formatted inputs and verified model/runtime
  identities. Unchanged inputs can reuse vectors while distinct title-derived
  inputs retain separate ownership.
- Vector retrieval applies collection, document and exclusion eligibility before
  top-K selection. Request-local hydration reuses fetched content while keeping
  answer verification's live source-hash checks independent.
- Graph reconciliation updates affected owners and referrers incrementally,
  falling back to full reconciliation when incremental state cannot be trusted.
- Local inference timeouts start at evaluation after model loading; HTTP
  inference timeouts cover preparation, fetch and response-body consumption.
  Caller deadlines cover queueing through publication. Cancelled native work
  retains capacity until actual settlement or controlled child exit, and
  accepted asynchronous jobs retain their own lifetime after client disconnect.

### Fixed

- Native lifecycle status reports request leases after release, so completed
  requests no longer leave a stale active-lease count in resident diagnostics.
- Resident shutdown shares one drain, cancellation and owned-child-exit budget
  across requests and background work. Suspended writes roll back before store
  close; incomplete jobs stay failed and embedding backlog resumes on restart.
  Detached stop allows the resident cleanup budget to finish.
- Agent skill guidance uses `status` for chunk totals and index health, and
  `peek` for cheap document/collection counts and runtime snapshots.
- Native model disposal waits for in-flight context-budget estimates, avoiding
  disposal while those estimates still read the model's native allocation.
- Restoring unchanged source bytes at the same path reactivates the document,
  preserves eligible embeddings, and records one reactivation event. Changed
  input and ambiguous legacy vector ownership cannot reuse stale vectors.
- Graph backlinks select the active document after delete/restore and rename
  cycles instead of an inactive row with the same document identifier.
- Resident reader admission preserves its capacity during queued handoff and
  cancellation, preventing excess concurrent readers and stranded requests.
- Leaving the indexing progress view stops polling, including when an earlier
  status response arrives after navigation. Returning starts one polling loop.

## [1.46.0] - 2026-09-03

### Added

- `gno mcp install --tool-profile <core|full>`: the generated stdio
  registration starts `gno mcp --tool-profile <profile>` (alongside
  `--enable-write` when requested) for every installer target, scope, and the
  `--dry-run`, `--force`, and `--json` paths. Omitting the flag writes the same
  registration as before (`full` at runtime). Invalid values fail with the
  runtime flag's validation message before any file is touched.
  `gno mcp status` now reports the profile each registration carries.

### Changed

### Fixed

## [1.45.1] - 2026-09-03

### Changed

- `docs/MCP.md`: the overview tool counts and tool lists match the registered set at 1.45.0 (34 read-only, 19 write, 53 total; `gno_recall`, `gno_remember`, `gno_audit`, and the egress tools listed). The hosted site (gno.sh) gained the memory positioning page, the `gno agents install` reference, the public retrieval/writing protocol page, and a re-verified qmd/GBrain comparison set (fn-133).

## [1.45.0] - 2026-09-03

### Added

- Memory adapters (fn-135): the `gno agents` protocol block is now v3 and
  carries the memory rungs — `gno recall` near the top of the retrieval
  ladder for "what do we know/believe" questions, and `gno remember` in the
  writing contract with the add/supersede decision and the fence note
  (recalled spans are context, not new facts). `gno agents update` migrates an
  installed v1/v2 block in place; the block stays under its size budget. The
  `gno` skill gains three memory recipes (`memory-file-decision`,
  `memory-supersede-fact`, `memory-scoped-recall`), and `docs/MEMORY.md`
  documents the ladder integration.
- OpenClaw memory plugin (fn-135): `integrations/openclaw-gno-memory/` ships
  a `kind: "memory"` plugin for OpenClaw 2026.8.1 (selected via
  `plugins.slots.memory`) that serves `memory_search` / `memory_get` and an
  `openclaw gno-memory` CLI through GNO retrieval over OpenClaw's own memory
  files: the workspace memory paths are registered as a GNO collection, the
  index syncs before every search, sync failures surface as a stale-index
  warning, and GNO missing / below 1.41.0 / timeouts / malformed output
  degrade to a clear `disabled` response. Read-only: the plugin never writes
  a memory file.
- Hermes memory provider (fn-135): `integrations/hermes-gno-memory/` ships an
  external Hermes Agent memory provider (verified against v0.20.5) that maps
  `prefetch` to `gno recall --json` with the configured scopes and the
  model-invoked `gno_remember` tool to `gno remember --json` with the
  propose/add/supersede decision; `sync_turn` never writes. Every remember
  after a recall presents that session's latest recall receipt
  (`--receipt`, a 0600 temp file) so a replayed span is fenced. GNO missing,
  below 1.41.0, timeouts, and malformed output disable memory with a clear
  reason while the session continues.

### Changed

### Fixed

## [1.44.0] - 2026-09-03

### Added

- `gno changes --follow --jsonl [--cursor <cursor>]` streams change-journal
  events as they land, one `{event, postCursor}` line each; resume with the
  persisted `postCursor` for gap-free at-least-once delivery, tail by default,
  one terminal `cursor_expired` line (exit 2) when the cursor falls out of
  retention, SIGINT exits 0. Contract in `changes-follow-event.schema.json`.
- Daemon scheduled findings pass (opt-in `findings: { enabled, cadence, collection }`):
  `gno daemon` runs the read-only audit on a cadence and writes findings as
  deterministic Markdown records into an existing collection (report-only,
  identity-upserted, resolved on fix, bounded retention, lease-aware skip,
  silent when clean). Last-run state is persisted and shown by
  `gno daemon --status` (`findings` line / JSON object) and the `findings-pass`
  check in `gno doctor`. The audit runs without the write lease; only the
  record write takes it, so a long audit never blocks capture or CLI writers.
  Saved Capsule reverification stays journal-driven.
- Staged, resumable `gno index`: the run is two separable stages, `lexical`
  (sync) then `embed`, each with a persisted lifecycle marker
  (`schema_meta.index_stage_state`). A process killed mid-embed (SIGKILL,
  crash, power loss) keeps the lexical index searchable; the next `gno index`
  or `gno embed` reports the interrupted stage in a resume preamble (stderr, or
  `resumedFrom` in JSON) and continues from persisted per-batch progress
  without re-embedding stored chunks. `gno index --json` now emits the
  `index-receipt@1.0` receipt (`stages.lexical` / `stages.embed` with state and
  counts, `resumedFrom`, `embedSkipped`, `embedResult`). `gno index --no-embed`
  settles a stale embed marker it surfaced so later runs stop repeating it.
- Capture parity: MCP `gno_capture` and REST `POST /api/capture` now complete
  the write and its lexical sync under the shared write lease before returning,
  so a captured note is searchable in the same agent turn. REST answers `201`
  (`200` for `opened_existing`) instead of `202` + sync job; a written file
  whose sync fails is `CAPTURE_SYNC_FAILED` (MCP tool error / HTTP 500 with the
  write receipt in `details`), a busy lease is `LOCKED` (HTTP 409) after the
  120s wait, and `open_existing` syncs an unindexed disk file before success.
  The browser-clip route keeps its `202` job contract.

### Changed

- `gno index` exit codes: a failed embed stage now exits 2 with the
  per-stage receipt (`success: false`, `stages.embed.state: "failed"`) instead
  of exiting 0 on a partial run; the completed lexical stage is kept.
- REST `POST /api/capture` is synchronous: it returns `201` (`200` for
  `opened_existing`) once the note is written and lexically indexed, replacing
  the `202` + sync-job contract (the browser-clip route keeps `202`).
- `gno changes --follow` with `--collection` advances its resume point past
  pages that matched nothing, so an idle filter no longer rescans the journal
  tail on every poll; emitted events keep their `postCursor` contract.

### Fixed

## [1.43.0] - 2026-09-03

### Added

- Memory eval suite as the adapter gate (`bun run eval:memory`): seven
  deterministic Evalite suites drive `remember`/`recall` through the SDK
  against a temp index (upsert correctness, supersession current state
  including the racing-supersede conflict, recall quality under the
  8-fact/512-token budget with cite validity, context fence at eval scale,
  scope isolation, a scripted agent day compared against a committed golden
  end state with readable diffs, and a recall latency envelope). Fixtures under
  `evals/fixtures/memory/` are content-hashed via `manifest.json`
  (`bun run eval:memory:fixtures [--golden]` refreshes the pins); thresholds
  live in `MEMORY_GATE` in `evals/memory.eval.ts` and the gate contract plus
  fixture format are documented in `docs/MEMORY.md`. The gate pins the recall
  budget as literals (8 facts / 512 tokens) and asserts both the recall
  payload and `MEMORY_RECALL_MAX_*` against them, requires every scope read to
  return its expected in-scope facts (`expect.includes`), requires the budget
  query to fill the fact cap, refuses unpinned fixture files, and tears down
  its temp index via an explicit `afterAll`.

### Changed

## [1.42.0] - 2026-09-03

### Added

- Slim MCP core tool profile and MCP 2026-07-28 dual-speak.
  - Tool profiles: `gno mcp --tool-profile core` advertises the 7-tool
    playbook read set (`gno_query`, `gno_search`, `gno_get`,
    `gno_multi_get`, `gno_context`, `gno_changes`, `gno_recall`) plus
    exactly `gno_capture` and `gno_remember` with `--enable-write`; the
    resident gateway takes `gateway.toolProfile` or
    `gno serve|daemon --mcp-tool-profile`. The profile is read at listener
    start (restart to change). `full` stays the default and is
    byte-identical to the previous surface; flipping the default to `core`
    is a separate follow-up that waits on dogfood evidence.
  - Core descriptions: under `core`, each of the nine tools carries a short
    micro-instruction (when to call it, what it runs, what comes back, with
    the bounds to respect) from a separate variants table
    (`src/mcp/tool-descriptions-core.ts`); `full` keeps the original
    description strings verbatim. The descriptions follow the skill
    playbook's retrieval order.
  - Protocol: `gno mcp` (stdio) and the resident `/mcp` endpoint serve the
    2026-07-28 revision next to 2025-11-25 in both profiles. A modern client
    negotiates natively via `server/discover` and, over HTTP, is served
    sessionless per request; 2025 clients are unchanged (handshake bytes
    pinned by the legacy parity golden). The sessionless path runs through
    the same authentication, write-gate, egress, admission,
    authorization-epoch, and identity guards as the session path.
    Unsupported revisions (`-32022`), missing or mismatched
    `MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` headers (`-32020`),
    malformed `_meta` envelopes (`-32602`), and a session ID on a modern
    request (`-32600`) are rejected with `400`. `subscriptions/listen` is
    rejected on the sessionless leg (`404`, `-32601`) until GNO change
    events are wired to subscription streams, so a modern client can never
    pin a concurrency slot or admission handle with an endless stream; a
    modern caller's memory identity (`gno_recall` / `gno_remember` session)
    is derived per authenticated caller instead of being shared
    server-wide.

### Changed

- MCP server and client now run on the `@modelcontextprotocol/server` and
  `@modelcontextprotocol/client` 2.0.0 packages (the split successor of
  `@modelcontextprotocol/sdk` 1.30.0). The 2025-11-25 handshake is
  byte-identical over stdio and Streamable HTTP; `tools/list` is identical
  except for SDK-owned deltas: tool schemas now carry the JSON Schema 2020-12
  `$schema` stamp (was draft-07), the experimental `execution.taskSupport`
  member is gone, and `gno_rename_note` / `gno_move_note` advertise their real
  `oneOf` input schema instead of the empty placeholder SDK v1 emitted for
  discriminated unions. Calling an unknown tool now answers a JSON-RPC
  `-32602` error instead of an `isError` result. A frozen pre-migration
  capture and a parity test pin this.

## [1.41.0] - 2026-09-03

### Added

- Agent memory: `remember` / `recall` as one shared contract on all four
  surfaces. CLI `gno remember` / `gno recall` (repeatable `--scope`, `--add` /
  `--supersede <uri> --predecessor-hash <hash>`, `--receipt`, `--derived-from`,
  `--max-facts` / `--max-tokens`, `--json`; identity from `--caller` /
  `--session`, `$GNO_MEMORY_CALLER` / `$GNO_MEMORY_SESSION`, then
  `cli:<user>` / `ppid:<pid>`; exit 1 validation, 4 supersede conflict or
  lease busy, 2 runtime with `details.memoryCode`), MCP `gno_recall` (read
  set) and `gno_remember` (behind `--enable-write`; identity mapped from the
  client name and session, never from tool arguments), REST
  `POST /api/memory/remember` (201 when written, 200 for existing/candidates)
  and `POST /api/memory/recall` with `MEMORY_*` codes mapped to 400/404/409/500,
  and SDK `client.remember()` / `client.recall()` (`GnoSdkError` with the code
  in `details.code`). Results are the core `RememberResult` / `RecallResult`
  objects verbatim and validate against the new
  `spec/output-schemas/memory-remember.schema.json` /
  `memory-recall.schema.json`; a cross-surface contract test pins core, REST,
  and SDK to identical results, and a fence e2e test runs the recall ->
  replay-remember loop live on CLI and MCP (receipts fence across surfaces).
  New `docs/MEMORY.md` covers the edit / capture / remember taxonomy, scopes,
  supersession, fencing and its paraphrase limit, and the deliberate
  exclusions (no auto-capture, no model adjudication, no delete, no implicit
  global scope).
- Core memory service (`src/core/memory.ts`): transport-neutral `remember()` /
  `recall()` over a `memoryManaged` collection. Facts are one markdown file
  per record with `memory:` frontmatter (record id, 1-8 normalized scopes,
  caller/session identity, timestamp, content hash) and supersession as the
  existing `relations.supersedes` typed edge. `remember` proposes candidates
  when no decision is given (BM25 top-16 within the scope intersection;
  cosine >= 0.83 when embeddings are ready, else normalized-token Jaccard >=
  0.5), returns the existing record for exact duplicates, and requires
  predecessor URI + hash for `supersede` (concurrent supersedes yield one
  successor and one conflict under the shared write lease, which the service
  acquires itself). `recall` requires explicit scopes and caller/session
  identity, filters scopes and superseded records inside the retrieval query,
  applies an 8-fact / 512-token budget, and returns `gno://` cites with
  `egressLineage` plus a content-free fencing receipt that `remember` uses to
  reject replayed spans and `derivedFrom` gno:// input. Optional `source`
  evidence (`--source`) is stored as `memory.source` and echoed on the
  record. Exact-duplicate idempotency is decided under the write lease, and a
  supersede returns `superseded` only once its `supersedes` edge is
  projected (`MEMORY_SUPERSEDE_PROJECTION_FAILED` otherwise).
- `collections[].memoryManaged` config flag (memory scopes are indexed only
  for managed collections), `doc_memory_scopes` index table
  (migration 027), and in-query `memoryScopesAny` / `excludeSuperseded` /
  `anyTerm` FTS filters.
- Malformed memory files are diagnosed with stable codes and projected through
  `gno status` (`Memory:` section, JSON `memory`) and `gno audit`
  (`provenance.memory-record` rule); they stay searchable but are excluded from
  managed recall.

## [1.40.0] - 2026-09-03

### Added

- `GET /api/capabilities` reports `localClient`, true only for a loopback
  peer with a loopback `Host` header and no forwarding headers. The Web UI
  shows **Reveal** and the `file://` **Open original** only for a local
  client; a remote client (through a proxy or tunnel on the host) gets
  **Open original** for any document with a source file as an inline `/api/doc-asset` tab instead, and
  `POST /api/docs/:id/reveal` refuses non-local clients with 403.

### Changed

- `GET /api/doc-asset` sends a strong `ETag` and
  `Cache-Control: private, max-age=0, must-revalidate` instead of `no-store`,
  and answers a matching `If-None-Match` with 304, so reopening an unchanged
  file revalidates once and reuses the browser cache.
- Hashed Web UI chunks are served gzip-encoded with `Vary: Accept-Encoding`
  and a one-year `immutable` cache policy; a warm reload of a document page
  transfers no JavaScript.
- The PDF viewer probes the file size with one `HEAD` and loads files under
  8 MB in a single request; larger files use 1 MB range requests with
  background fetching instead of one on-demand 64 KB request per chunk.
- The PDF viewer paints page 1 before the remaining pages are measured,
  corrects page sizes in one step when they arrive, and shows a per-page
  error state instead of blanking the document when a later page fails to
  load.

### Fixed

- Doc View header actions wrap at narrow viewports instead of expanding the
  page past the window and clipping Reveal / Open original / Download.

Thanks to @DanielKillenberger for the PDF-over-a-remote-link work (#206).

## [1.39.2] - 2026-09-03

### Added

- `gno search` and `gno query` accept `--query-file <path>` (`-` reads stdin) so
  desktop callers can keep the query off argv.

## [1.39.1] - 2026-09-02

### Fixed

- `gno skill install --json`, `gno skill uninstall --json`, and
  `gno skill paths --json` printed human-readable text when the global
  `--json` flag was consumed by the root program; the subcommands now fall
  back to the global flag like every other command.

## [1.39.0] - 2026-09-02

### Added

- `gno agents install|update|verify|uninstall` — marker-managed installer for a
  compact, versioned GNO protocol block in the global (user-scope) instruction
  files of every detected harness (Claude Code, Codex, Cursor Agent, OpenCode,
  Hermes, OpenClaw; Grok Build is covered via its Claude-global import chain).
  Backup-first with atomic writes, idempotent, symlink-aware, fail-closed on
  malformed markers (printing the block for manual application when a file
  cannot be updated), with `--dry-run` diffs, repeatable `--extra-dir` for
  nonstandard layouts, and `--json` everywhere. See
  `docs/AGENT-INSTRUCTIONS.md`.

## [1.38.0] - 2026-08-31

### Added

- Concurrent `gno index` / `gno update` / `gno embed` runs now serialise on the
  shared write lease (`.mcp-write.lock`, the same one MCP write tools use)
  instead of failing with `Error: database is locked`. Writers wait up to
  `--lock-wait` (default 120s; `--no-wait` fails fast), contention exits with
  dedicated code 4 (BUSY) and a message naming the holder, and `--json` carries
  a machine-readable contention result. SQLite `busy_timeout` is configurable
  (`busyTimeoutMs`, default 60000, inspectable via `gno doctor`).

### Fixed

- Chunk persistence hitting `SQLITE_BUSY`/`SQLITE_LOCKED` retries with backoff
  and is reported as index contention (exit 4), never as "chunks failed to
  embed". A write-lock holder killed with SIGKILL no longer leaves the
  advisory lock held.

## [1.37.1] - 2026-08-30

### Added

- Guard the committed production SPA snapshot against source drift with a
  `sourceHash` of `src/serve/public/**` (tests fail with `bun run build:spa`)
  and pin the shiki language-id table to installed `bundledLanguages`.

## [1.37.0] - 2026-08-30

### Added

- Split the production WebUI first JavaScript file into chunks, lazy-load
  non-home routes, and default `gno serve` to the production bundle unless
  `--dev`. Documented a localhost harness for P95 first paint of home chrome
  (≤ 200ms) and P95 TTI (clicks respond, ≤ 1s). Filled Dashboard health data
  is not either bar; this is not a 200ms TTI claim. Thanks @DanielKillenberger
  (#200).

### Fixed

- Production `gno serve` loads the committed SPA snapshot before listen so
  Windows Bun 1.3.11 becomes ready within the watcher smoke without switching
  the default back to `--dev`. Refresh the snapshot with
  `bun scripts/build-spa-production.ts`.

- Production WebUI split now paints Dashboard chrome from source and from a
  `bun build --compile` binary. The HTML document references the mount entry
  (not a shared chunk), compiled executables serve a prebuilt SPA snapshot
  instead of calling `Bun.build` on `/$bunfs`, and the first-page harness
  measures painted visibility rather than DOM insertion.

## [1.36.1] - 2026-08-29

### Fixed

- Search and query snippets skip leading YAML frontmatter and fall back to
  document prose when FTS centers on tag/metadata fences. `--full` and
  `--line-numbers` still emit the raw source.

## [1.36.0] - 2026-08-29

### Added

- `gno peek --json`: versioned, model-free `peek@1.0` snapshot for desktop and
  external integrations — index/collection/document counts, embedding backlog
  and recent ingest errors, the 10 most recently modified documents with
  `docid` and `absPath`, and pid-file-based `gno serve` detection. One
  invocation, no model/embedding/vector initialization; uninitialized reports
  `initialized:false` with pinned nulls (exit 0); any subquery failure is an
  atomic `RUNTIME` envelope (exit 2). Contract: `spec/cli.md` +
  `spec/output-schemas/peek.schema.json`.
- `gno_peek` MCP tool: the same `peek@1.0` snapshot as a read-only, model-free
  MCP tool (metadata egress class), with field-level parity to the CLI.
- Frozen web-UI deep-link contract
  `{serveUrl}/doc?uri=<encodeURIComponent(uri)>` (stable across releases;
  unknown URIs resolve to the web UI's own not-found handling) and pinned
  `results[].source.absPath` on `gno search --json` for direct file opening.
  Documented in `docs/WEB-UI.md`, `docs/API.md`, `docs/CLI.md`.
- Skill and docs guidance routing snapshot/open questions to
  `gno peek` / `gno_peek` instead of composing `status` + `ls` + `changes`.

## [1.35.0] - 2026-08-17

### Added

- Opt-in collection `sourceAvailability: local` (default `any`) for
  cloud-placeholder-safe indexing on the macOS File Provider layouts covered by
  physical evidence. Local mode uses process-scoped no-materialization I/O
  policy, hierarchical memoized per-directory availability classification, and a
  guarded content recheck shared by full sync, targeted sync, watch ingestion,
  sniff/hash/conversion, and record import. Receipts distinguish eligible files,
  `CLOUD_PLACEHOLDER` / `CLOUD_PARTIAL` skips, `DATALESS_DIRECTORY`, and
  fail-closed `SOURCE_AVAILABILITY_*` codes; unproven prefixes preserve
  previously indexed descendants. Source availability is distinct from
  `egressPolicy`. Evidence-qualified scope: Google Drive, iCloud Drive, and
  OneDrive only for the tested OS/provider configuration and both validated
  immediate SharePoint library roots — not Windows/Linux cloud filesystems; no
  claim of zero provider activity; GNO does not pin/evict/download as product
  behavior.
- Controlled all-local performance protocol for the shipped hierarchical design
  (`bun scripts/macos-file-provider-smoke.ts benchmark-local --corpus-files 5000`):
  2 warmups + 9 samples per lane, raw samples + median/p95/min/max/stddev,
  discovery/traversal vs hierarchical availability metadata vs sniff/read/hash,
  any-vs-pre-implementation ≤3% and local-vs-any ≤10% comparisons. The final
  5,000-file production-walker run passed: pre-implementation `any` 215.1020 ms,
  current `any` 212.6756 ms (-1.1280%), and current hierarchical `local`
  215.1938 ms (+1.1841% vs current `any`). The rejected naive per-file availability
  candidate (+15.2323% pre-implementation) was not re-measured as the candidate.

### Changed

### Fixed

## [1.34.6] - 2026-08-14

### Fixed

- Fixed resident indexing after atomic saves, recursive directory deletions,
  same-size edits with restored mtimes, and other ambiguous filesystem events.
  Exact eligible paths still receive content-hash synchronization; bounded,
  failure-safe reconciliation discovers only proven candidates/removals and
  escalates safely when native anchored handles are unavailable. This is a
  fresh maintainer implementation based on the original report and core
  direction from @DanielKillenberger.

## [1.34.5] - 2026-08-09

### Fixed

- Replaced Windows' `more.com` fallback with an in-process pager that supports
  backward scrolling and search without requiring an external binary. Thanks
  @dawsonhuang0 for the report and suggested direction ([#160](https://github.com/gmickel/gno/issues/160)).
- Fixed the vendored `darwin-x64` FTS5 Snowball extension being an ARM64 binary,
  which prevented stemming from loading on Intel Macs. The reproducible build
  now uses an explicit Intel runner and verifies the architecture plus a real
  stemming query before upload. Thanks @miaogaolin for the report and diagnosis
  ([#110](https://github.com/gmickel/gno/issues/110)).

## [1.34.4] - 2026-08-09

### Fixed

- Fixed the notarized macOS desktop app being killed during Electrobun Worker
  startup on macOS 27 with `CODESIGNING / Invalid Page`. The bundled Bun now
  receives narrowly scoped executable-memory permission in addition to its JIT
  permission, and the release gate checks both user and system crash-report
  directories, including reports still being written under hidden `.bun`
  filenames. Thanks @DanielKillenberger for the original macOS launch report.

## [1.34.3] - 2026-08-09

### Fixed

- Fixed the notarized macOS desktop app failing before launch on developer Macs
  with Homebrew SQLite installed. GNO intentionally loads Homebrew SQLite for
  native extension support, but hardened-runtime library validation rejected
  the library's different Team ID. The narrowly scoped bundled Bun runtime now
  permits that load, and the credentialed mounted-DMG release test installs
  Homebrew SQLite so this compatibility path cannot regress silently.

## [1.34.2] - 2026-08-07

### Fixed

- Fixed local GGUF generation (answers and claim verification) consuming all
  available VRAM: `contextSize` was never passed to node-llama-cpp, whose
  `"auto"` default grows the KV cache up to the model's trained context
  length. Generation contexts are now sized to the actual prompt plus output
  budget, capped at the trained context size. Thanks @fightp86 for the
  detailed report and VRAM measurements ([#189](https://github.com/gmickel/gno/issues/189)).

## [1.34.1] - 2026-08-07

### Added

### Changed

### Fixed

- Fixed the Web knowledge graph blocking the Bun event loop while resolving
  large link inventories by reusing the semantics-equivalent bulk resolver
  instead of running correlated document subqueries for every link. Thanks
  @fightp86 for the report and benchmark.
- Fixed false `Failed: rerank` errors when Web UI presets use an HTTP(S)
  reranking endpoint; model-pull flows now skip external rerank services
  instead of treating their URLs as downloadable model artifacts. Thanks
  @fightp86 for the report and root-cause analysis.
- Embedded `com.apple.security.cs.allow-jit` when signing the macOS desktop
  shell, so the signed app launches instead of crashing on start. The bundled
  Bun runtime was signed with the hardened runtime and no entitlements, which
  made JavaScriptCore trap on the first JIT write. The release path now signs
  the nested Mach-O executables explicitly, no longer passes `--deep` (which
  strips per-binary entitlements), and fails before notarization if the
  entitlement or the hardened-runtime flag is missing. Thanks
  @DanielKillenberger for the report, root-cause analysis, and fix.

## [1.34.0] - 2026-08-04

### Added

- Added deterministic, offline `gno audit` and read-only MCP `gno_audit` for
  link integrity, declared provenance completeness, and source/index freshness.
  Reports use stable finding IDs, exact totals under bounded output, explicit
  partial/unavailable/change states, and never persist or repair findings.

### Changed

- Large link audits now switch to a semantics-equivalent linear bulk resolver;
  the default live index link audit fell from 12.71 seconds to 0.17 seconds
  while matching all 2,325 unique SQL-resolved targets exactly.

### Fixed

## [1.33.0] - 2026-08-03

### Added

- Added bundled local raster attachments to publish export for PNG, JPEG, GIF,
  WebP, and AVIF, including content-addressed deduplication, exact serialized
  size accounting, public/secret hosted delivery, and ciphertext-only
  encrypted reader Blob URLs. Thanks [@DanielKillenberger](https://github.com/DanielKillenberger)
  for the original contribution.

### Changed

- Publish export now preserves supported local Markdown and Obsidian images
  instead of dropping them. Unsupported, missing, ambiguous, unsafe, or
  invite-only hosted-image cases fail closed with explicit diagnostics.

### Fixed

- Aligned encrypted publish ciphertext field bounds to the 100 MiB final
  envelope budget, recognized CommonMark tilde fences during attachment
  discovery, rejected bare `gno-asset:` sentinels, enforced `sourceRef`
  1..1024, and required AV1-decodable AVIF at producer ingress.
- Hardened raster ingestion against malformed container streams, incomplete
  GIF pixel data, PNG decompression bombs, unsafe traversal and symlink paths,
  exclusion bypasses, ambiguous references, and upload-budget drift.

## [1.32.0] - 2026-08-03

### Added

- Added atomic reference-safe rename and same-collection move across the Web
  UI, REST API, SDK, and write-gated MCP. Every mutation requires a fresh
  preview digest and explicit confirmation; supported wiki and Markdown links
  are rewritten in the same all-or-rollback filesystem transaction.

### Changed

- Replaced warning-only note refactors with typed stale-plan, contention,
  rollback/recovery, and post-commit sync-pending outcomes. Duplicate and
  folder creation remain unchanged and do not retarget inbound references.

## [1.31.0] - 2026-08-03

### Added

- Added durable document-section targets across the Web UI, REST API, SDK,
  and MCP. Heading links now resolve exact targets, recover safely after
  nearby edits, and report ambiguous, invalid, or stale targets explicitly.
- Added citation-safe section links and copy actions so people and agents can
  share a stable address for a specific part of an indexed document.

## [1.30.7] - 2026-08-02

### Fixed

- Made completed Flow task state portable across fresh clones, so closed work
  is not rediscovered as ready after runtime state is absent.
- Allowed keyless Linear MCP issue creation to persist its returned durable ID
  when GraphQL authentication is unavailable, while retaining mismatch and
  semantic-error checks when verification is available.

## [1.30.6] - 2026-08-02

### Fixed

- Reduced query graph expansion from collection-wide graph resolution to
  a seed-scoped, batched outgoing-link/backlink lookup. On a measured
  1,636-document index, the graph stage fell from more than 84 seconds to
  178–249 milliseconds while preserving one-hop confidence and candidate
  scoring.
- Restored bounded graph expansion as the default for balanced and thorough
  query, Ask, Context, MCP, REST, and SDK retrieval. Use `--no-graph`,
  `graph: false`, or fast mode for an explicit low-latency opt-out.

## [1.30.5] - 2026-08-02

### Fixed

- Removed a race from the detached-daemon SIGKILL integration fixture by
  waiting for the child process to install its signal handler before testing
  abrupt termination and stale-state recovery.

## [1.30.4] - 2026-08-02

### Fixed

- Gave packed resident shutdown the same lifecycle headroom as the product's
  admission-drain and model-disposal path, preventing Linux release smoke from
  killing a healthy model-backed server at the old 10-second boundary.

## [1.30.3] - 2026-08-02

### Changed

- Updated Commander to 15.0.0, lucide-react to 1.28.0, nanoid to 6.0.0,
  officeparser to 7.5.0, and PDF.js to 6.2.108.

### Fixed

- Restored Markdown and code-block rendering under the strict Web UI CSP by
  using Shiki's JavaScript regex engine instead of its WebAssembly engine.
- Migrated PDF document teardown and annotation coordinates to the PDF.js 6
  loading-task and point-transform APIs.
- Preserved PowerPoint speaker-note extraction with officeparser 7's async
  text renderer.
- Kept the README and legacy website release markers synchronized.

## [1.30.2] - 2026-08-02

### Changed

- Updated 34 runtime and development dependencies plus the checkout, cache,
  Node setup, and dependency-review GitHub Actions. Notable runtime updates
  include node-llama-cpp 3.19.1, MCP SDK 1.30.0, React 19.2.8,
  Tailwind CSS 4.3.3, and Playwright 1.62.0.
- Added BlueOak-1.0.0 to the dependency-review license allowlist for
  minimatch 10.2.6.

### Fixed

- Kept dependency automation green by treating the Ultracite/Oxlint/Oxfmt
  policy migration as one tracked upgrade and retaining Ajv 8.17.1 until Bun
  can resolve it with `ajv-formats` without incompatible duplicate types.
- Preserved project-profile filesystem metadata narrowing and encrypted-export
  Web Crypto inputs under the newer Node type definitions pulled by the
  dependency set.

## [1.30.1] - 2026-08-02

### Fixed

- Published the native PDF viewer from v1.30.0 after moving its model-independent
  installed-package asset check ahead of semantic model initialization. This
  prevents slower Linux CI hosts from timing out while loading an unrelated
  embedding model before the PDF.js worker, cMap, and font checks run.

## [1.30.0] - 2026-08-02

### Added

- Native PDF rendering in the Web UI. PDFs now open as real pages with a
  selectable, searchable text layer, page navigation, zoom levels, fit-width
  and fit-page, and Download original, behind a Pages/Text toggle that keeps
  the extracted text one click away. Only pages near the viewport render, so
  long documents stay responsive. When a PDF is corrupt, password protected,
  unreachable, or the viewer cannot start, GNO falls back to available
  extracted text with a notice naming the reason; without extracted text, the
  designed viewer error and original-file download remain available.
- `GET /api/doc-asset` for the original source file bytes, with HTTP `Range`
  support (`206`/`416`), `HEAD`, and collection-root containment checks. The
  endpoint backs the PDF viewer and Download original, and is now documented.
- Same-origin `/vendor/pdfjs/*` routes serving the pinned `pdfjs-dist` worker,
  cMaps, and standard fonts from the installed package. PDF rendering adds no
  CDN or external network dependency, and the CSP gains an explicit
  `worker-src 'self'`. Thanks @DanielKillenberger for the contribution.

## [1.29.6] - 2026-07-25

### Fixed

- Filtered resident watcher events through the collection's live pattern,
  include, exclude, and adapter-extension rules before sync, scheduling, or
  Web event broadcast. Same-name collection root changes now restart their
  watcher instead of retaining the stale path. Thanks @DanielKillenberger for
  the report.

## [1.29.5] - 2026-07-25

### Changed

- Reframed the README and `llms.txt` openings so they describe the whole
  product before the differentiators. The previous wording led with Context
  Capsules to the point where GNO read like a single-feature tool rather than a
  local knowledge engine with hybrid search, a workspace, a graph, an SDK, a
  REST API, and ten agent integrations.

## [1.29.4] - 2026-07-25

### Changed

- Rewrote the README opening to lead with what distinguishes GNO — Context
  Capsules, verified answers, retrieval-proven setup, and collection egress
  policy — with the measured benchmark result beside each claim instead of an
  adjective.
- Rewrote `llms.txt` to cover the current surface, including Context Capsules,
  verified Ask, Knowledge Delta, private retrieval learning, egress policy, the
  guides, and the honest limits. It no longer references a nonexistent
  `docs/NOTES.md`.

### Fixed

- Repointed fifteen `https://gno.sh/docs/UPPERCASE/` README links that returned
  404 after the site moved to lowercase slugs. Daemon documentation now points
  at the daemon-mode feature page, which is where it lives on the site.
- Synchronized the `current-version` public-truth markers in `README.md` and
  `website/_config.yml`, which the previous release bump left at `1.29.2` and
  which had been failing `docs:truth` and `docs:verify` on `main`.

## [1.29.3] - 2026-07-25

### Fixed

- Synchronized the packaged GNO agent skill with every shipped v1.29
  retrieval/context capability, refreshed the tracked Claude and Codex project
  installations, and added a release-gate parity check to prevent future skill
  shadowing by stale project copies.

## [1.29.2] - 2026-07-25

### Fixed

- Aligned the main Windows CI job with the release matrix's isolated temp
  directory and full serial test invocation, preventing runner temp locks and
  path-shape cascades.

## [1.29.1] - 2026-07-25

### Fixed

- Corrected the Context Capsule file-output example to request canonical JSON
  explicitly before passing the saved capsule to verification.

## [1.29.0] - 2026-07-25

### Added

- Added collection-owned `local_only`, `lan`, and `remote` egress policies
  across CLI, REST, MCP, SDK, Web/Desktop, status/explain, derived artifacts,
  and bounded local audit management. Existing collections migrate
  fail-closed without losing local retrieval or index data.

### Security

- Added centralized destination classification and pre-transfer enforcement for
  resident serving, remote inference, publishing lineage, network exports, and
  traces. Authentication, MCP write permission, and collection policy remain
  independent gates; DNS rebinding, redirects, mixed evidence, active streams,
  queued jobs, and stale relaxation confirmations fail closed with content-free
  errors.

## [1.28.0] - 2026-07-25

### Added

- Added streaming, bounded file/export ingestion for JSONL, EML/MBOX, ICS,
  WebVTT/SRT, explicit browser exports, and configured JSON/text transcripts.
  Logical records retain exact export lineage and metadata across search, get,
  Ask, and Context Capsules; partial snapshots cannot tombstone unseen records.

### Security

- Added a central adapter deadline, closed and bounded record metadata,
  configuration-bound provenance, a reserved virtual-record namespace, and
  redacted partial-import receipts. Export adapters never inspect live account
  or browser state, execute content, fetch remote data, or unpack archives.
- Updated Vitest to 4.1.0 to remove the development UI server arbitrary-file
  read and execution advisory affecting earlier 4.x releases.

## [1.27.1] - 2026-07-24

### Changed

- Recorded an immutable no-ship decision for CJK lexical normalization: the
  current diagnostics miss the frozen Chinese quality gates, so no production
  analyzer, schema, or support claim was introduced.

## [1.27.0] - 2026-07-24

### Added

- Activated `contentTypes[].searchBoost` as one explainable, query-agnostic
  ranking prior: factors from `0.5` to `2` map to at most `-0.05` to `+0.05`,
  compose with project affinity under the shared `±0.08` cap, and remain
  visible only through opt-in explain, diagnose, and redacted status receipts.

## [1.26.0] - 2026-07-24

### Added

- Added portable project-local retrieval profiles with explicit
  `gno setup --apply-profile`, nearest-profile affinity precedence, request-local
  defaults, keyed content-type declarations, path-redacted local fingerprint
  bindings, closed JSON contracts, and clean-machine portability coverage.

### Fixed

- Made `gno setup --apply-profile` fail closed after valid profile discovery:
  failed, thrown, incomplete, or unresolvable applies now abort before ordinary
  setup and connector work; inspection transport failures abort before apply.
- Preserved multiple contexts per scope and unrelated DB-only collections,
  documents, and contexts during profile apply; serialized every config writer
  through one canonical target-derived lock, including custom config paths and
  dangling symlink aliases.
- Normalized context identity consistently across CLI and project profiles;
  exact `(scope, text)` duplicates are rejected while distinct contexts remain
  independently removable.
- Made additive profile projection idempotent and repairable without advancing
  collection timestamps or context generation on unchanged reapply.
- Enforced real profile exclusion globs, safe multi-include composition,
  brace-free schema/runtime parity, duplicate-ID rejection, bounded regular
  UTF-8 inputs, portable Windows path rules, model/cache runtime boundaries,
  and non-mutating offline cache checks.
- Rejected conflicting `setup --apply-profile` name/exclude overrides and
  classified profile discovery I/O failures as runtime errors.

### Security

- Rejected likely secret context paths, including symlink targets, and any
  config, data, database, cache, receipt, lock, or selected file-model path
  overlapping the project root.

## [1.25.1] - 2026-07-24

### Fixed

- Allowed the packed resident smoke to recognize a fully settled model-load
  recovery while still rejecting new failures, load churn, leaked leases, and
  active or in-flight work during warm-reuse proof.

## [1.25.0] - 2026-07-24

### Added

- Added the Chromium Manifest V3 browser-clipper source and local build,
  including explicit selection/Reader extraction, visible loopback pairing,
  server-owned canonical previews, and restart-safe idempotent capture.
- Distributed the clipper inside the npm package as a version-matched unpacked
  build plus byte-reproducible zip/checksum, with an isolated packed-install
  smoke, real headed Chromium flow, privacy disclosure, and install/recovery
  documentation.

### Security

- Browser grants and pending writes remain service-worker-only in protected
  `chrome.storage.local`; pairing secrets are transient, Web approval fragments
  are scrubbed before workspace state loads, and the extension has no history,
  cookie, background-tab, or non-loopback permission.

## [1.24.0] - 2026-07-24

### Added

- Added `gno setup <folder>` as the verified lexical-first activation path,
  with idempotent collection reuse, exact corpus-derived BM25 evidence,
  resumable private six-stage receipts, and independent one-shot semantic
  ownership including `--no-semantic`.
- Added repeatable explicit setup connectors for Claude Code, Claude Desktop,
  Cursor, Codex, OpenCode, OpenClaw, and Hermes, with install-once behavior,
  bounded MCP proof, truthful skill-runtime skips, and
  `setup-activation-result@1.0` composition beside the unchanged setup result.
- Extended packed-install smoke coverage across setup idempotency, receipt and
  semantic identity, all seven connector targets, malformed-config recovery,
  no-semantic behavior, and required setup runtime/schema files.

## [1.23.0] - 2026-07-24

### Added

- Added project-aware retrieval affinity across trusted local CLI query,
  search, vector search, Ask, and Context Capsule workflows. GNO derives a
  canonical project root from the current workspace or accepts repeatable
  `--project-root` values, provides `--no-project-affinity`, and applies one
  transparent soft contribution capped at `+0.03`.
- Added bounded `projectAffinity` configuration and explainable affinity
  metadata through the versioned `query-diagnose@1.0` contract. Trusted local
  diagnose output uses schema version `1.1`; absent, disabled, and
  remote/untrusted requests retain the exact legacy v1.0 projection.
- Added a deterministic project-affinity promotion lane to the agentic
  retrieval benchmark. The controlled project-selection cases improved top-1
  accuracy from `0/2` to `2/2` while retaining `24/24` evidence accuracy,
  `25/25` evidence coverage, and `4/4` multilingual completion with zero
  regression.

### Fixed

- Applied affinity after each pipeline's final base relevance score and before
  document-level cutoff, so small result limits cannot discard a qualifying
  project match before the bounded signal is evaluated.
- Made nested roots, worktrees, symlinks, overlapping collections, deleted
  roots, case sensitivity, and path-segment containment deterministic without
  stacking duplicate contributions.

### Security

- SDK, REST, MCP, and Web `projectHints` remain bounded opaque/untrusted
  metadata with zero ranking effect and no filesystem probing. Affinity cannot
  create candidates, expose unrelated absolute paths, or bypass collection,
  tag, date, exclude, or egress filters.

## [1.22.0] - 2026-07-24

### Added

- Added a deterministic, public-only agent projection to publish exports with
  a versioned manifest, sorted Markdown documents, exact line locators, content
  hashes, stable projection revisions, and Capsule-compatible evidence
  identities.
- Added a reproducible three-way Context Capsule outcome demo comparing a
  lexical-only baseline, current GNO MCP primitives, and an evaluation-only
  Capsule prototype. The committed JSON and Markdown receipts disclose the
  pinned task, corpus, model, lifecycle, calls, context, latency, evidence,
  limitations, and selection method.
- Added a publishing guide covering export, upload, visibility, agent access,
  encrypted export, privacy boundaries, and verification.

### Fixed

- Hardened V1 publish artifacts with closed runtime validation and schema
  projection for visibility, source type, slugs, titles, home-note membership,
  unique notes, metadata, and public URL boundaries.
- Hardened encrypted V2 artifacts with closed validation for route and source
  identity, opaque tokens, base64 ciphertext and key material, KDF iterations,
  timestamps, visibility, and extension-field removal without inspecting
  encrypted content.
- Bound the outcome demo to exact source and artifact revisions, recomputed all
  displayed metrics from the delivered Capsule payload, and made its
  single-task, cold-lifecycle, evaluation-only limitations explicit.

### Security

- Public exports now omit unpublished notes, local collection paths, source
  URIs, raw frontmatter, secrets, local-path metadata, credential-bearing URLs,
  and private or local network targets. Secret-link and invite-only exports
  cannot carry agent manifests; encrypted artifacts remain ciphertext-only.

## [1.21.0] - 2026-07-23

### Added

- Added bounded, metadata-only Knowledge Delta history through
  `gno changes`, `gno diff`, and `gno impact`, with equivalent REST, MCP, and
  SDK reads, opaque retention-aware cursors, structural diffs, and bounded
  relationship evidence paths.
- Added CLI-only saved Context Capsule lifecycle commands:
  `gno context watch`, `watches`, `reverify`, and `unwatch`. The resident
  runtime coalesces settled index changes, reverifies exact saved evidence,
  persists canonical freshness receipts, and emits closed local metadata
  notifications without rewriting caller-owned Capsule files.

### Fixed

- Made structural journal summaries obey the database's serialized UTF-8 byte
  bounds for CJK, emoji, escaped controls, and truncation collisions.
- Replaced append-time full-journal retention scans with transactional retained
  row/byte counters and bounded oldest-prefix deletion.
- Closed saved-Capsule registration and conversion-failure journal gaps with a
  durable post-registration catch-up queue and race-safe scheduler high-water
  advancement plus generation-checked receipt persistence, so freshness checks
  cannot skip concurrent or disappearing evidence or attach a stale receipt
  after re-registration; never-successful conversion placeholders no longer
  emit false document-create events.
- Rejected explicitly empty Knowledge Delta filters/selectors across CLI, REST,
  MCP, and SDK; failed manual Capsule reverification now renders the persisted
  failure and exits nonzero.
- Made the pinned package-smoke model downloader use the typed
  `ReadableStream` reader contract, preserving streaming and SHA-256
  validation in package typecheck environments without async-iterator types.
- Reconciled public release labels with package version `1.20.0`.

### Security

- Saved Capsule registrations persist only bounded file, Capsule, index, and
  evidence identities. Capsule bodies, evidence passages, questions, labels,
  paths, URIs, hashes, receipts, credentials, and source content are excluded
  from local notification payloads; reverification never invokes answer
  generation or autonomous synthesis.

## [1.20.0] - 2026-07-23

### Added

- Added explicit verified Ask across CLI, REST, MCP, and SDK. It generates
  against one closed Context Capsule, preserves exact evidence spans and
  freshness state, classifies every substantive claim, and abstains below 100%
  support coverage.
- Added a separate attributable verified Ask outcome lane that executes
  production raw Ask and production `buildVerifiedAsk` over 22 paired fixture
  tasks. It requires no answer-accuracy loss and strictly fewer unsupported
  substantive claims, while preserving the existing Capsule retrieval
  promotion unchanged.

## [1.19.0] - 2026-07-23

### Added

- Added opt-in, local-only retrieval traces spanning queries, Context Capsules,
  document reads, exact opened/cited/pinned evidence, explicit judgments, and
  reproducibility fingerprints.
- Added bounded trace inspection, labeling, aggregate export, deletion, and
  physical purge across CLI, REST, MCP, SDK, and Web, with truthful WAL cleanup
  receipts and opaque pagination cursors.
- Added deterministic content-free qrels export and read-only baseline versus
  candidate retrieval replay, with manifest verification, exact rank/span
  provenance, stale/missing source disclosure, fn-97 fixture import, and
  human-only promotion recommendations.

### Security

- Kept recording disabled by default, preserved redaction and retention limits,
  required explicit feedback and export, and proved replay performs no network
  upload or automatic ranking, prompt, configuration, or file mutation.
- Enforced same-origin REST mutation checks and explicit MCP write enablement;
  authentication alone never grants trace mutation rights.

## [1.18.0] - 2026-07-23

### Added

- Added one exclusive resident runtime per data directory, shared by Web, REST,
  jobs, watchers, models, and a Streamable HTTP MCP gateway. Independent MCP
  clients now reuse one warm store and model lifecycle while retaining isolated
  sessions, cancellation, and configuration snapshots.
- Added `resident-status@1.0` across CLI, MCP, REST, Web/Desktop, and detached
  process status, with bounded admission, session, queue, model lease/load, job,
  and content/index generation metrics.
- Added packed installed-binary conformance for two HTTP clients, stdio parity,
  restart and shutdown, plus real semantic warm-model reuse. Release CI now
  provisions a revision- and SHA-pinned embedding model so this proof cannot
  silently skip.

### Fixed

- Made forced shutdown reject new work, cancel and await admitted requests,
  drain background embedding and model downloads, close MCP sessions, then
  dispose models, SQLite, and the resident ownership lock in order.
- Routed resident REST reads through bounded admission, tracked content/index
  generations across every ingestion, removal, capture, and embedding path,
  and made fresh-index timestamps valid RFC 3339 UTC values.

### Security

- Added actual-peer, exact Host and Origin, bearer-token, body, rate, queue,
  session, and write-authorization enforcement before HTTP MCP parsing or SDK
  dispatch. HTTP MCP remains read-only unless writes are explicitly enabled.
- Kept non-loopback daemon access limited to the secured MCP and redacted
  resident-status surfaces; path-bearing local status is never exposed there.

## [1.17.0] - 2026-07-23

### Added

- Added deterministic, extractive Context Capsules across CLI, SDK, REST, and
  MCP. Capsules enforce one global token and byte budget, preserve exact source
  spans and hashes, select diverse facet coverage, and report evidence gaps,
  omissions, capabilities, fallbacks, and reproducibility fingerprints.
- Added non-mutating Capsule verification for unchanged, stale, missing, and
  reranked evidence, plus canonical JSON and readable Markdown projections.
- Promoted the production Capsule against the agentic retrieval benchmark: 48
  paired tasks retained 100% completion accuracy while reducing retrieval calls
  by 48.94% and model-visible context by 44.12%, with 100% exact claim-span
  linkage and deterministic replay.

### Fixed

- Enforced global result and candidate limits across multi-collection Capsule
  retrieval, with canonical rank ordering and deterministic quota allocation.
- Normalized and validated tag filters consistently across every Capsule
  surface.

### Security

- Replaced internal exception exposure with stable public errors and added
  collision-resistant evidence fences so indexed content remains untrusted data.

## [1.16.0] - 2026-07-22

### Added

- Added a deterministic end-to-end agentic retrieval benchmark with 24
  leak-resistant tasks, product-faithful GNO MCP, lexical, Capsule-prototype,
  and fail-closed pinned qmd adapters, exact evidence-span scoring, canonical
  trajectory receipts, lifecycle accounting, and reproducible promotion gates.
- Published the first authoritative 144-receipt baseline and 48 deterministic
  Capsule replays. The prototype preserves or improves task accuracy, reduces
  outer-agent retrieval calls by 48.94%, and links 100% of substantive claims,
  while truthfully failing the context-byte gate pending the production
  Context Capsule implementation.

## [1.15.0] - 2026-07-22

### Added

- Added a deterministic Chinese, Japanese, and Korean lexical-degradation
  benchmark with provenance-documented fixtures, per-language retrieval and
  latency metrics, concrete failure evidence, and immutable promotion gates for
  the planned CJK analyzer work. Public documentation now distinguishes
  semantic multilingual quality from model-free lexical fallback.

## [1.14.0] - 2026-07-22

### Added

- Added a public-truth documentation verifier backed by current package,
  configuration, and immutable benchmark evidence. Required claim anchors and
  contradiction checks now fail closed when release, model, runtime, platform,
  or measured benchmark claims drift.

## [1.13.0] - 2026-07-22

### Added

- Added a shared retrieval-proven activation contract across `gno status`,
  `gno doctor`, REST, and Web/Desktop onboarding. Each configured collection
  must return a deterministic corpus-derived lexical result; semantic readiness
  remains an independent tri-state.
- Added explicit read-only MCP connector verification from the Web Connectors
  surface. It checks the target's tool list, status tool, and collection-scoped
  search without editing client configuration. Skill-only client execution is
  reported as runtime-unverifiable instead of passed.

### Fixed

- Made MCP client installs use the canonical current Bun/package runtime and
  pin the active index, absolute config, data, and cache paths, so GUI clients
  preserve the installing workspace without inheriting shell state. Codex now
  uses its official user/project `config.toml` files while preserving unrelated
  TOML and comments. JSONC and YAML edits now preserve comments and surrounding
  layout; existing alternate `.jsonc` files are discovered without creating a
  duplicate config. Atomic writes preserve file permissions and symbolic links.
  Corrected client scope defaults and the Codex, OpenCode, Windsurf, and
  LibreChat path/scope contracts.

### Security

- Kept activation receipts content-free and bounded, with fingerprint-scoped
  invalidation and no persisted probe query, snippet, passage, or unrestricted
  connector output. Passive status paths do not start connector children,
  initialize or download models, or invoke remote inference.
- Enforced one shared filesystem-safe index-name contract before index paths,
  indexed references, SDK clients, or generated MCP entries can use the name;
  empty, traversal-like, platform-invalid, and over-budget canonical values fail
  closed. NFC/case-equivalent spellings now share one cross-platform identity,
  whose full database filename stays within the portable 255-byte component
  limit.

## [1.12.4] - 2026-07-22

### Fixed

- Propagated configured global, collection, and path-scoped guidance consistently
  through BM25, vector, hybrid, Ask, REST, MCP, and SDK retrieval surfaces.
- Hardened grounded-answer prompt assembly against placeholder reparsing and
  forged source delimiters while keeping configured guidance separate from
  citable evidence.

## [1.12.3] - 2026-07-21

### Fixed

- Made indexed `gno://...?index=<name>` reads use the requested database across
  the SDK, MCP read tools, and MCP resources; missing or mixed indexes now fail
  explicitly instead of returning content from the active index.
- Preserved sqlite-vec load diagnostics in Web UI health responses while
  keeping BM25 fallback available and avoiding repeated warning logs.
- Removed the competing CLI/server SIGINT cleanup race so foreground
  `gno serve` completes HTTP, runtime, and SQLite teardown before exiting.

### Performance

- Replaced per-collection status subqueries with set-based aggregation,
  coalesced concurrent `/api/status` builds, and removed the dashboard's
  duplicate status request.
- Reduced background graph work to one projection per full sync and scoped
  watcher sync/projection to changed files plus known backlinks, with
  cooperative event-loop yields during larger reconciliations.

## [1.12.2] - 2026-07-21

### Documentation

- Recorded the July 2026 Nemotron 3 Embed comparison and current Qwen embedding
  candidate screen. GNO keeps `Qwen3-Embedding-0.6B-Q8_0` as the local default;
  Qwen3-VL-Embedding remains a future multimodal candidate.

## [1.12.1] - 2026-07-21

### Fixed

- Kept `gno serve` responsive around truncated PDFs by rejecting incomplete PDF
  trailers before the converter emits a parser stack, classifying the file as
  non-retryable `CORRUPT`, and skipping unchanged non-retryable conversion
  failures on later syncs.

## [1.12.0] - 2026-06-16

### Added

- Added Hermes Agent as a first-class `gno skill install --target hermes`
  target, including `--target all`, uninstall, path inspection, and connector
  status support.

## [1.11.0] - 2026-06-06

### Added

- Added packaged agent recipes for brain-first lookup, capture, meeting
  ingestion, email context, source summaries, idea capture, and citation
  discipline, with recursive `gno skill show` support and updated docs.

## [1.10.1] - 2026-06-06

### Fixed

- Added a directory-lock fallback for platforms without `lockf` or `flock`, so
  capture writes and MCP write tools work on Windows.

## [1.10.0] - 2026-06-06

### Added

- Added typed `doc_edges` with frontmatter `relations:` and active
  `contentTypes[].graphHints` projection metadata.
- Added bounded typed graph traversal through `gno graph query`, REST
  `/api/graph/query`, and MCP `gno_graph_query`.
- Added targeted retrieval diagnostics through `gno query diagnose --target`,
  REST `/api/query/diagnose`, and MCP `gno_query_diagnose`.
- Added `--edge-type` / `--relation` filters to `gno links` and
  `gno backlinks` for semantic relationship queries.

## [1.9.0] - 2026-06-05

### Added

- Added second-brain note presets for original ideas, people,
  company/projects, and meetings, using flat preset frontmatter and a
  synthesis/timeline page pattern across capture surfaces.
- Added optional `contentTypes` config for schema-lite second-brain typing,
  warning-based rule normalization, and canonical `contentType` exposure in
  JSON search/query results.
- Updated repo docs, hosted docs, and bundled agent skill references for typed
  presets, synthesis/timeline pages, and content-type search metadata.

## [1.8.0] - 2026-06-05

### Added

- Added `gno capture` for second-brain note capture from inline text, stdin, or
  files, with provenance frontmatter, tags, presets, JSON receipts, and quiet URI
  output.
- Added shared capture support across REST `/api/capture`, SDK
  `client.capture()`, MCP `gno_capture`, and Web UI Quick Capture, including
  parity tests and structured capture receipt schemas.

### Changed

- Hardened capture writes with shared runtime validation, text-only input checks,
  disk-aware collision planning, exclusive create semantics, and MCP-only legacy
  overwrite handling.
- Updated GNO docs, specs, website sync, and bundled agent skill references for
  capture provenance behavior.

## [1.7.1] - 2026-05-30

### Changed

- Made query-time graph expansion opt-in with `gno query --graph` and
  `graph: true` for API/MCP callers, keeping default hybrid queries on the
  faster BM25/vector/rerank path.

## [1.7.0] - 2026-05-26

### Added

- Added `gno doctor` embedding fingerprint diagnostics for current freshness
  fingerprint, pending/stale chunks, legacy vectors, and mixed stored
  fingerprint groups.

## [1.6.0] - 2026-05-25

### Changed

- Improved CPU embedding throughput defaults by using at most two native
  embedding contexts automatically, keeping low-memory Windows systems on a
  single context, and preserving `GNO_EMBED_CONTEXTS=4` as an explicit
  benchmark-driven override.

### Added

- Added a CPU embedding autoresearch benchmark script for comparing context pool
  variants with synthetic scheduler checks or real cached/downloaded GGUF
  embedding runs, and validating the Windows memory heuristic.
- Added a native embedding batch probe that verifies whether node-llama-cpp can
  retrieve distinct embeddings from multi-sequence native batches.

## [1.5.2] - 2026-05-25

### Fixed

- Hardened local model backend startup on Windows by making `node-llama-cpp`
  source builds opt-in, timing out backend initialization, retrying CPU when
  automatic backend selection fails, and capping CPU embedding contexts on
  low-memory Windows machines.

## [1.5.1] - 2026-05-09

### Fixed

- Restored `gno mcp serve --help` so the explicit MCP server subcommand shows normal help output without affecting stdio server startup.

## [1.5.0] - 2026-05-09

### Added

- Added graph-aware hybrid retrieval, graph edge confidence/audit metadata, graph health reports, CLI graph traversal, MCP graph neighbor/path tools, and Web UI community filtering.

## [1.4.2] - 2026-04-26

### Changed

- Updated `minimatch` from 10.1.1 to 10.2.3 and regenerated `bun.lock` so frozen installs stay reproducible.

## [1.4.1] - 2026-04-24

### Added

- Added `gno bench <fixture>` for local retrieval benchmark fixtures, including terminal and JSON output, fixture/result schemas, BM25/vector/hybrid mode comparisons, IR metrics, and an example fixture.

## [1.4.0] - 2026-04-24

### Added

- Added an experimental AST chunking benchmark harness that compares real tree-sitter chunk boundaries against GNO's heuristic code chunker without changing production chunking behavior.

### Changed

- Upgraded `node-llama-cpp` to 3.18.1 and `sqlite-vec` to 0.1.9 after upstream release checks and local smoke validation.
- Pinned direct dependencies and devDependencies to exact versions, keeping only compatibility peer ranges.
- Improved MCP tool descriptions and docs so agents better use `intent`, `queryModes`, line-range `gno_get`, and batched `gno_multi_get` workflows.
- Documented that the tree-sitter AST chunking benchmark did not improve retrieval score on the canonical code fixture, so production indexing keeps the heuristic chunker.

## [1.3.1] - 2026-04-24

### Fixed

- Fixed Windows path handling for named-index status output and publish export Downloads directory resolution.

## [1.3.0] - 2026-04-24

### Added

- Added `line` to structured search result JSON and indexed URI output metadata (`?index=<name>`) for non-default indexes.
- Added explicit local llama backend selection with `GNO_LLAMA_GPU` plus GGUF cache validation for downloaded/local model files.

### Fixed

- Fixed `gno status`, `update`, `index`, `embed`, and retrieval/search readers to honor named indexes consistently.
- Hardened sqlite-vec diagnostics, oversized embedding inputs, and pathological one-line chunking.

## [1.2.1] - 2026-04-22

### Fixed

- Fixed several retrieval and publish-export hot paths to batch content/tag loading instead of issuing repeated per-document reads for `--full` search results and collection publish exports.
- Fixed model-cache manifest metadata to persist SHA-256 checksums for downloaded model files instead of leaving checksum fields empty.
- Fixed model-cache lock recovery so recent lockfiles from the same host are reclaimed when the recorded owner PID is no longer alive, reducing false lock contention after crashed downloads.

## [1.2.0] - 2026-04-22

### Added

- Added `--detach` to `gno serve` and `gno daemon` to self-spawn a detached background child (macOS/Linux); parent prints `{pid, url}` (serve) or `{pid}` (daemon) and exits 0.
- Added `--status` to `gno serve` and `gno daemon` to inspect the recorded pid-file with liveness check; pair with `--json` for the [`process-status` schema](spec/output-schemas/process-status.schema.json) on stdout.
- Added `--stop` to `gno serve` and `gno daemon` for graceful SIGTERM (10s timeout) with SIGKILL fallback; silent when nothing is running (rely on exit code 3, not stderr).
- Added `--pid-file <path>` and `--log-file <path>` to `gno serve` and `gno daemon` to override the default `{data}/{kind}.{pid,log}` locations.
- Added `NOT_RUNNING` exit code (`3`) emitted by `--status` and `--stop` when no live matching process is found. `--status` still emits the schema-shaped payload on stdout in JSON mode; `--stop` is silent and scripts should branch on the exit code.

### Changed

- `--json` is now restricted to `--status` on both `gno serve` and `gno daemon`. Combining `--json` with `--detach`, `--stop`, or the foreground path raises a `VALIDATION` error (exit 1) so callers can't silently expect structured output.
- Documented the live-foreign case (operator upgraded gno while a detached process from an older binary is still running). `--stop` refuses to signal foreign-version pids; `--status --json` surfaces `details.foreign_live = { pid, recorded_version, current_version }` on the NOT_RUNNING envelope.

## [1.1.0] - 2026-04-21

### Fixed

- Fixed `gno collection clear-embeddings` to bootstrap the data directory before opening SQLite, which removes the Windows-only `unable to open database file` failure seen in CI and in fresh local environments.
- Fixed publish export default output path resolution across platforms. `gno publish export` now resolves the user's Downloads directory more carefully: `USERPROFILE` on Windows, `XDG_DOWNLOAD_DIR` or `user-dirs.dirs` on Linux, and `~/Downloads` fallback on macOS/Linux when no override exists.
- Fixed Windows-brittle benchmark and publish tests by removing hardcoded POSIX paths and raw `"bun"` executable assumptions.

## [1.0.5] - 2026-04-21

### Changed

- Updated key dependencies on the 1.0.x line, including `evalite`, `lucide-react`, `shiki`, and `softprops/action-gh-release`.
- Thanks [@dependabot](https://github.com/dependabot) for the upgrade PRs.

## [1.0.4] - 2026-04-20

### Changed

- Updated the bundled agent skill at `assets/skill/` to document the 1.0.2/1.0.3 publish features: `--passphrase` for encrypted shares, `--preview` for the sanitizer dry-run, and the Obsidian pre-processor (wikilink conversion, `_internal/` stripping, nav-sidebar drop, `![[image]]` warning, `publish: false` frontmatter refusal). Agents installed via `gno skill install` now teach the model the current publish surface.
- Added `assets/skill/README.md` to the skill package so the ClawHub listing (https://clawhub.ai/gmickel/gno) documents both install paths: the native `gno skill install --target {claude,codex,opencode,openclaw,all}` and `openclaw skills install gno` from ClawHub.

## [1.0.3] - 2026-04-20

Re-release of 1.0.2 with a CHANGELOG formatting fix so the Publish workflow's
`lint:check` step passes on CI. No code or behavior change from 1.0.2; the
1.0.2 tag never produced an npm release.

## [1.0.2] - 2026-04-20

### Fixed

- Fixed `gno publish export` leaking raw Obsidian syntax into published artifacts. Wikilinks (`[[Note]]`, `[[Note|alias]]`), image embeds (`![[image.png]]`), `_internal/` private-path references, and Obsidian nav-sidebar lines are now sanitized out of the artifact before it is uploaded to `gno.sh`.
- Fixed `gno publish export` honoring a `publish: false` frontmatter field so notes flagged as non-publishable are refused (for single-note exports) or silently skipped (for collection exports), matching Obsidian's own publish convention.

### Added

- Added `gno publish export --preview` which prints the sanitized markdown plus a preprocessor report (dropped embeds, stripped private references, converted wikilinks, dropped nav-sidebar lines) instead of writing the artifact to disk, so authors can confirm the output before uploading to `gno.sh`.
- Added a preprocessor warnings channel on the local serve API publish-export route so the same report is visible to UI clients.

## [1.0.1] - 2026-04-19

### Fixed

- Fixed indexing of password-protected PDFs and XLSX files so GNO records clean per-file `PERMISSION` errors, avoids leaking raw binary error text, and continues indexing the rest of the collection without noisy dependency stack traces.

## [1.0.0] - 2026-04-16

### Added

- Added true local-first encrypted publishing for `gno publish export`, including a v2 encrypted artifact envelope, local AES-GCM encryption before upload, and `--passphrase` support for encrypted exports.

### Changed

- Clarified the hosted publishing story around `gno.sh`, including the exact encrypted publish boundary: ciphertext is produced locally in GNO before upload, and readers decrypt in-browser.

### Fixed

- Fixed the encrypted publish contract so exported encrypted artifacts no longer contain plaintext note content.

## [0.42.0] - 2026-04-16

### Added

- Added the first `gno.sh` publish artifact export flow, including `gno publish export <target>` with route slug, title, summary, and visibility controls for note or collection exports.

### Fixed

- Fixed publish artifact export validation and normalization so generated artifacts are safer to import into `gno.sh`.

### Changed

- Updated README positioning and launch copy to promote the hosted `gno.sh` publishing path and show the publish reader flow more clearly.

## [0.41.1] - 2026-04-07

### Fixed

- Fixed sqlite-vec writes to replace existing chunk rows cleanly during re-embed flows, eliminating the duplicate-key warning users could hit after same-model clears or force re-embeds.
- Fixed embedding recovery so GNO now downshifts failed batches, resets disposed embedding ports, and surfaces concrete sample errors plus retry guidance instead of only reporting opaque failed-chunk counts.

## [0.41.0] - 2026-04-07

### Added

- Added embedding compatibility profiles plus safer indexing fallback behavior, including model-aware query/document formatting, batch-to-single-item embed recovery, and batched vector-query embedding in hybrid retrieval.

### Changed

- Improved the default Qwen embedding path for both indexing and retrieval while keeping the full retrieval stack intact, and documented the required `gno embed --force` or clear-and-reembed migration path for formatting/profile changes.

## [0.40.2] - 2026-04-06

### Fixed

- Fixed Web UI document layout regressions in the left outline rail, including width blowouts, sticky behavior, and long-title handling in dense note views.
- Fixed local markdown image rendering in Doc View and editor preview by resolving note-relative asset paths against the current document instead of the web root.

## [0.40.1] - 2026-04-06

### Changed

- Updated the release workflow to use `actions/download-artifact@v8` in `publish.yml`.

## [0.40.0] - 2026-04-06

### Added

- Added collection-scoped embedding ergonomics across CLI, Web UI, API, and MCP, including `gno embed [collection]` / `gno embed --collection <name>` plus collection embedding cleanup actions for stale or all vectors.
- Added `gno_clear_collection_embeddings` to MCP so agents can explicitly remove stale or all embeddings for one collection when write tools are enabled.

### Changed

- Updated CLI, MCP, Web UI, and skill docs so collection-scoped embed/re-embed/cleanup flows are documented consistently after the default embed-model switch.

## [0.39.1] - 2026-04-06

### Changed

- Clarified the upgrade path after the default embed-model switch to `Qwen3-Embedding-0.6B-GGUF`, including the explicit `gno models pull --embed` + `gno embed` re-embed step for existing collections.

## [0.39.0] - 2026-04-06

### Added

- Added a new public multilingual markdown benchmark lane for general collections, with vendored FastAPI docs fixtures, same-language and cross-language relevance cases, and committed benchmark artifacts for `bge-m3` and `Qwen3-Embedding-0.6B-GGUF`.
- Added collection-level embedding cleanup across CLI, Web UI, and API, including stale-vs-all modes and protection for vectors still shared by active documents in other collections.

### Changed

- Switched built-in preset embedding models from `bge-m3` to `Qwen3-Embedding-0.6B-GGUF` after it materially outperformed `bge-m3` on both code and multilingual prose benchmark lanes.
- Status/backlog reporting is now model-aware for the active embedding model across CLI, Web UI, SDK, and MCP, so preset/default embed-model changes immediately surface the need to re-embed.
- Preset switching in CLI/Web/API now explicitly tells users when the embedding model changed and embeddings need to be regenerated.

## [0.38.0] - 2026-04-06

### Added

- Added a collection-level model editor in the web UI, including per-role override editing, inherited-vs-overridden effective model display, and code-collection recommendations for the embedding model.
- Added richer collection API payloads plus `PATCH /api/collections/:name` so clients can inspect and update collection-scoped model overrides without hand-editing YAML.
- Added `gno collection add --embed-model` so collection-specific embedding model overrides can be set directly from the CLI.

### Changed

- Updated CLI, API, configuration, Web UI, troubleshooting, and agent-skill docs to cover collection-scoped model overrides and the follow-up embedding workflow after changing a collection's embedding model.

## [0.37.0] - 2026-04-06

### Added

- Added a retrieval-quality upgrade pass across BM25 lexical handling, code-aware chunking, terminal result hyperlinks, and per-collection model overrides.
- Added a code-embedding benchmark workflow with canonical, real-GNO, and pinned OSS benchmark slices plus a bounded autonomous search harness for comparing alternate embedding models.
- Added benchmark/result pages and documentation that now recommend `Qwen3-Embedding-0.6B-GGUF` as the current code-specialist embedding model for per-collection code overrides.
- Added ADRs for BM25 query semantics, code-aware chunking, and collection-model resolution, plus a follow-up Flow epic for more granular path/file-type model resolution.

### Fixed

- Fixed BM25 lexical search so quoted phrases, negation, hyphenated technical terms, underscores, and filepath/title/body weighting behave intentionally and are protected by regression tests.
- Fixed CLI retrieval output to emit TTY-only OSC 8 hyperlinks without leaking escape sequences into structured or non-TTY output.
- Fixed code-chunking visibility so `gno doctor` now reports the automatic code-aware chunking mode and supported extensions.
- Fixed the embedding autoresearch harness so candidate runtime wiring, dual-fixture scoring, and leaderboard/result loading work correctly in the tracked branch/CI path.

## [0.36.0] - 2026-04-06

### Added

- Added a much stronger note command palette experience in the web workspace, including place-aware creation, section-first query results, keyboard navigation that follows visible ordering, and better help/discoverability around note-native actions.

### Changed

- Rebalanced the desktop document view rails so metadata and outline stay together on the left, while properties/path and relationship panels live on the right with tighter sticky behavior for long-note reading.

### Fixed

- Fixed command palette focus/selection styling so the input no longer inherits the global outline ring and selected items are visually obvious while using arrow keys or narrowing results.
- Fixed command palette result ordering so `cmdk` no longer fights the app's grouped ordering, preventing invisible selection jumps to non-visible items.

## [0.35.0] - 2026-04-05

### Added

- Added workspace-native note authoring flows across the web workspace, including place-aware note creation from Browse, note presets, editor preset insertion, section outline/deep links, and a stronger command palette for note/navigation actions.
- Added reference-aware file operations for editable notes, including move, duplicate, folder creation, refactor warning previews, and shared note/file operation contracts that now span the Web UI, SDK, and MCP surfaces.
- Added new programmatic surfaces for note workflows: REST endpoints for note presets, sections, folder creation, file refactor planning, move, and duplicate; new MCP write tools for folder/note refactors; and SDK parity for note creation, folder creation, sections, rename, move, and duplicate.
- Added the Scholarly Dusk design-system ADR and linked the new note-workspace epics/tasks to it so future UI work stays visually coherent.

### Fixed

- Fixed Windows/macOS path normalization issues so note/file workflows and desktop runtime-layout helpers keep POSIX-stable relpaths/URIs across platforms, unblocking green Windows CI again.

## [0.34.1] - 2026-04-04

### Fixed

- Fixed the desktop release workflows to stop uploading redundant proof-only artifacts, preventing transient GitHub artifact `ENOTFOUND` failures from sinking otherwise successful macOS packaging runs.

## [0.34.0] - 2026-04-04

### Added

- Added a cross-collection Browse 2.0 workspace with a real tree sidebar, folder detail panes, and tab-scoped browse state restoration.
- Added richer document rendering in the web workspace, including clickable frontmatter links, clickable resolved wiki links in note content, and denser document metadata/frontmatter presentation.
- Added a broad website/content refresh across the homepage, feature pages, docs metadata, FAQ, and comparison pages to better position GNO as a local knowledge workspace for humans and agents.

### Fixed

- Improved graph loading by reducing redundant server-side graph work and tuning the client-side graph defaults for faster initial render.
- Improved browser smoke coverage for Browse flows and stabilized the direct-child browse API assertion in tests.

## [0.33.4] - 2026-04-03

### Fixed

- Improved web UI regression coverage with Bun-first DOM interaction tests and a repo-local browser smoke path for search, capture, and document flows.

## [0.33.3] - 2026-04-03

### Fixed

- Fixed the macOS desktop packaging workflow artifact handling so the release-manifest JSON is uploaded from the generated release directory instead of the wrong artifact root.

## [0.33.2] - 2026-04-03

### Fixed

- Fixed the macOS desktop packaging workflow to execute the release script directly in CI and validate the artifact directory in the same step, reducing ambiguity around artifact discovery failures.

## [0.33.1] - 2026-04-02

### Fixed

- Fixed the macOS desktop release workflow so notarized desktop beta artifacts are uploaded from the correct runner paths and can be attached to GitHub releases.

## [0.33.0] - 2026-04-02

### Added

- Added a packaging matrix for CLI vs desktop support on macOS and Linux, including support tiers, artifact guidance, and runtime bundling assumptions.
- Added a repo-local macOS desktop release command for the Electrobun shell that signs, notarizes, staples, and verifies versioned desktop beta zip/DMG artifacts.
- Added a macOS desktop packaging job to the release workflow so tagged releases can build notarized desktop beta artifacts in CI once the release environment is configured.

### Changed

- Installation and desktop rollout docs now describe Linux desktop as experimental and macOS desktop as the primary beta target.

## [0.32.0] - 2026-04-02

### Added

- Added `GET /api/jobs/active` so clients can discover the currently running background job without scraping a `409` error message.

### Changed

- Job-conflict `409` API responses now include structured `error.details.activeJobId` metadata.

## [0.31.2] - 2026-04-02

### Fixed

- Browse now uses the available table space more effectively for long note titles, paths, and collection names. Document titles/paths wrap cleanly, and collection chips no longer truncate similarly named collections into unreadable slivers.

## [0.31.1] - 2026-04-01

### Fixed

- Relaxed Windows-only CI assumptions in the desktop runtime-layout tests so path separator differences no longer fail the test suite on `win32`.
- Increased the Windows timeout budget for the concurrent CLI access regression test, avoiding false negatives from slower process startup on GitHub Actions runners.

## [0.31.0] - 2026-04-01

### Added

- Added first packaged `windows-x64` desktop beta build plumbing, including packaged-runtime validation, Windows packaging workflow coverage, and release-asset support for the Windows desktop zip.
- Added explicit Windows support docs covering current target scope, packaged-runtime validation, and manual validation guidance for the desktop beta.

### Changed

- `gno index <collection>` now scopes the embedding phase to that collection instead of consuming unrelated global backlog from other collections.
- Release automation now publishes the packaged Windows desktop beta zip alongside the normal npm/GitHub release flow.

### Fixed

- CLI index summaries no longer divide embed duration by `1000` twice, so long embedding runs report realistic times instead of bogus sub-second output.

## [0.30.0] - 2026-03-27

### Added

- Added `gno daemon`, a headless continuous-indexing mode that reuses GNO's existing watcher/sync/embed pipeline without starting the Web UI server.

### Changed

- Elevated the in-app workspace presentation across the web/desktop shell path with stronger visual hierarchy, cleaner tabs/footer treatment, and a more intentional dashboard/search/ask aesthetic.
- Clarified product docs around when to use the desktop app, `gno serve`, and the new headless daemon mode.

### Fixed

- Read-only CLI commands no longer take unnecessary write locks on startup, avoiding transient `database is locked` failures when they overlap with `gno update`.
- `gno daemon --no-sync-on-start` now behaves correctly and skips the initial sync pass.

## [0.29.2] - 2026-03-27

### Changed

- Refined the `gno serve` workspace presentation with a more distinctive visual language across the dashboard, tabs, search, ask, footer, and global styling, while keeping the UI fully offline-safe.

## [0.29.1] - 2026-03-27

### Fixed

- Desktop/Web document trashing no longer depends on a separately installed global `trash` CLI. GNO now uses built-in platform-aware trash behavior instead.
- Trashing a document now reports failure if the document cannot be marked inactive in the index, avoiding false-success UI states that could leave stale search results behind.

## [0.29.0] - 2026-03-27

### Added

- First public `GNO Desktop Beta` shell naming and rollout surfaces for the mac-first desktop app path.
- Full desktop-beta onboarding flow in the Web UI and desktop shell, including folder setup, plain-language preset selection, health checks, bootstrap/runtime visibility, connector center, import preview, app tabs, file lifecycle actions, and recovery history.
- Explicit in-wizard sync progress plus clearer blocked-state handling for first indexing and embedding completion.

### Changed

- `slim-tuned` is now the built-in default preset, using the fine-tuned expansion model while keeping the same embed, rerank, and answer models as `slim`.
- Fresh onboarding now skips the model-prep step when the active preset is already ready.
- Desktop shell now exposes standard edit menu actions so paste/select-all work like a normal app.

### Fixed

- Collection add no longer throws a false “Collection not found after add” error after successful mixed-case name normalization.
- Fresh sandboxes and alternate runtime launches no longer mis-detect model readiness when `GNO_CACHE_DIR` already points at a `models` directory.
- No-op `Update All` runs now report a stable up-to-date result instead of flashing away.
- Onboarding sync/add flows now trigger embedding immediately when models are ready, preventing the final step from looking stuck after indexing starts.

## [0.28.2] - 2026-03-23

### Fixed

- Updated the validated dev-tooling dependency batch: `@biomejs/biome`, `@types/react`, `lefthook`, `oxlint-tsgolint`, `playwright`, and `ultracite`.

## [0.28.1] - 2026-03-23

### Fixed

- Updated `@modelcontextprotocol/sdk` to `1.27.1` in a narrow follow-up security/maintenance bump after the stale grouped dependency PR failed local validation.

## [0.28.0] - 2026-03-23

### Fixed

- `gno embed` now requests full embedding threads from `node-llama-cpp` and uses an adaptive embedding-context pool on CPU-only machines, with graceful fallback when extra contexts cannot be created. Thanks @riyadist for the report and repro details.

## [0.27.3] - 2026-03-23

### Fixed

- Excluded the archived `desktop/electrobun-spike` workspace from root type-aware lint/typecheck so CI and patch publishes no longer fail on unresolved spike-only Electrobun imports.

## [0.27.2] - 2026-03-23

### Fixed

- Fell back gracefully for unsupported markdown fence languages in the Web UI, including Obsidian-style ````tasks` blocks that previously crashed document rendering with a frontend ShikiError. Thanks @almino for the report.

## [0.27.1] - 2026-03-22

### Fixed

- Normalized created `gno://` document URIs to POSIX-style forward slashes on Windows so editable-copy responses and related create flows no longer return backslash-separated URIs.

## [0.27.0] - 2026-03-22

### Added

- Safe document capability metadata across the API, CLI `gno get`, SDK, and MCP so callers can distinguish editable markdown/plaintext documents from read-only converted source files.
- Read-only handling plus editable-copy creation for converted PDF/DOCX-style documents in the Web UI.
- Deep links for document view/edit routes with source-view line targeting and exact-hit navigation from search results.
- Watch-driven document event streaming for live refresh and external-change awareness in Search, Browse, Doc View, and the editor.
- Wiki-link autocomplete and linked-note creation in both the full editor and Quick Capture.
- A fast `Cmd/Ctrl+K` quick switcher with recent-document tracking and note-creation handoff.
- Local editor snapshot history with restore support after save conflicts or mistaken edits.
- Updated skill guidance for editable vs read-only document handling and richer `gno get --json` capability metadata.

### Changed

- Web/docs/website positioning now describe GNO as a safer markdown-first local workspace for agent-centric teams rather than only a retrieval layer alongside Obsidian.
- `gno_get` / `GET /api/doc` / related docs now return richer source metadata and capability metadata.

### Fixed

- Preserved deep-link line targets when navigating from document view into edit mode.
- Avoided editable-copy navigation races by waiting for the copied markdown document to become queryable before opening it.
- Removed the ugly quick-switcher focus ring/outline clash from the command input.

## [0.26.0] - 2026-03-22

### Added

- OpenCode and OpenClaw as skill install targets (`--target opencode`, `--target openclaw`).
- `--target all` now installs to all 4 targets (`claude`, `codex`, `opencode`, `openclaw`).
- MCP parameter descriptions on all 19 tools, including clearer usage guidance across roughly 60 parameters.
- MCP tool descriptions with improved usage guidance, async/job polling hints, and ref-format examples.
- Skill documentation for `--since`, `--until`, `--exclude`, `--intent`, and `--query-mode`.
- Skill sections for Document Retrieval, Links & Similarity, and search-then-get JSON pipelines.

### Fixed

- `--target all` for skill install/uninstall was previously hardcoded to `claude` + `codex` only.

## [0.25.1] - 2026-03-22

### Changed

- Expanded the bundled GNO agent skill with missing CLI retrieval flags, structured query mode guidance, `get`/`multi-get` retrieval examples, search-then-get JSON pipelines, and document links/similarity commands for better agent usability.

## [0.25.0] - 2026-03-21

### Added

- Preset-aware retrieval depth policy across Web, CLI, and MCP: `Balanced` now enables expansion on `slim` / `slim-tuned`, while `Thorough` widens the rerank candidate pool for best recall.
- Explicit model-role split for presets and runtime: `expand` now controls query expansion separately from `gen` answer generation, with updated config/docs, model management UX, and CLI output.
- Collection management discoverability and actions across the web UI, including direct `/collections` navigation, inline reindex affordances, and clickable collection surfaces that lead into filtered Browse views.

### Changed

- Ask/Search preset UI now presents the active preset as a bundle and shows separate expansion vs answer roles instead of implying the retrieval-tuned model is the answer model.
- The live `slim-tuned` preset guidance now pairs the promoted retrieval expansion model with a separate larger answer model.

## [0.24.0] - 2026-03-10

### Added

- First-class structured multi-line query documents using `term:`, `intent:`, and `hyde:` across CLI `query`/`ask`, REST `/api/query` and `/api/ask`, MCP `gno_query`, SDK `query`/`ask`, and Web Search/Ask text boxes.
- Dedicated structured syntax reference doc plus updated CLI/API/MCP/SDK/Web docs.

## [0.23.0] - 2026-03-10

### Added

- First stable SDK / library mode at the package root via `createGnoClient(...)`, with inline-config and file-backed startup, direct retrieval/document methods, and programmatic `update` / `embed` / `index` flows.

### Changed

- Package root now resolves to the SDK surface; the CLI remains available through the `gno` binary and `./cli` export.
- Added full SDK docs, README coverage, architecture notes, website nav, homepage copy, and a dedicated SDK feature page.

## [0.22.6] - 2026-03-10

### Fixed

- Stabilized cross-platform research tests by replacing one remaining generated-artifact assertion with direct filtering logic checks.

## [0.22.5] - 2026-03-10

### Changed

- Updated the main README, CLI examples, docs page, homepage bento, and fine-tuned model feature page to point at the current promoted `slim-tuned` retrieval model and Hugging Face install flow.

## [0.22.4] - 2026-03-10

### Changed

- Updated the public fine-tuned model docs and feature pages to point at the published Hugging Face model, the current promoted slim retrieval preset, and the canonical HF-backed install flow instead of local-only paths.

## [0.22.3] - 2026-03-10

### Fixed

- Relaxed the autonomous confirmation test so release CI no longer depends on a locally generated repeat-benchmark artifact being committed.

## [0.22.2] - 2026-03-10

### Fixed

- Made retrieval research tests portable in CI by removing machine-specific absolute paths and using repo-root-relative fixture resolution.

## [0.22.1] - 2026-03-10

### Fixed

- Included fine-tuning helper libraries and benchmark fixture JSON used by the retrieval research scripts/tests so release CI can resolve the research sandbox correctly on clean machines.

## [0.22.0] - 2026-03-10

### Added

- Retrieval fine-tuning sandbox now supports real local MLX LoRA training, portable GGUF export, automatic checkpoint selection, promotion bundles, and repeatable benchmark comparisons.
- Autonomous retrieval search harness now supports bounded candidate search, early-stop guards, repeated incumbent confirmation, promotion target checks, and recorded experiment history.
- Published promoted slim retrieval model `gno-expansion-slim-retrieval-v1` on Hugging Face, plus canonical release bundle, install snippet, and user-facing fine-tuned model documentation.

## [0.21.1] - 2026-03-09

### Added

- Reproducible retrieval candidate benchmark harness for local generation bases, including Qwen3.5 comparisons, raw artifacts, and recommendation memo for expansion fine-tuning.
- Manual benchmark scripts/docs for full-path model evaluation across expansion reliability, hybrid retrieval quality, latency, memory, and ask-style smoke tests.

## [0.21.0] - 2026-03-08

### Added

- CLI `gno ask --query-mode` parity with existing Ask API and Web support, including structured mode validation and JSON metadata output.

## [0.20.0] - 2026-03-08

### Changed

- Upgraded `node-llama-cpp` to `3.17.1` and switched runtime initialization to `build: "autoAttempt"` for improved backend selection and fallback behavior.

## [0.19.0] - 2026-03-08

### Added

- Explicit exclusion filters across CLI, API, Web, and MCP retrieval surfaces for hard-pruning docs by title/path/body terms.
- Ask-side structured query mode parity across API and Web, including validated `queryModes` pass-through and Ask UI chips.

### Changed

- Ask responses now surface structured query mode summary metadata for retrieval debugging and UX confirmation.

## [0.18.0] - 2026-03-08

### Added

- Explicit `intent` steering for ambiguous retrieval across CLI, API, Web, and MCP query flows.
- `candidateLimit` controls for hybrid retrieval and ask flows to tune rerank cost vs. recall.

### Changed

- Query expansion now uses a bounded configurable generation context (`models.expandContextSize`, default `2048`).
- Reranking now deduplicates identical chunk texts before scoring and fans scores back out deterministically.
- Search and Ask web advanced retrieval controls now expose intent and rerank candidate limit.

## [0.17.0] - 2026-02-23

### Added

- Structured query mode inputs across CLI/API/MCP (`term`, `intent`, `hyde`) with validation and explain metadata.
- Temporal retrieval upgrades: query recency intent detection, explicit/relative date range parsing, and recency sorting with frontmatter-date fallback.
- Frontmatter date-field extraction and date-aware browse sorting (`sortField`/`sortOrder`) in web API and UI.
- Logseq link compatibility for alias links (`[text]([[Target]])`) and block embeds (`&#123;&#123;embed ((block-id))&#125;&#125;`).

### Changed

- Ingestion now stores richer metadata/date materialization in `documents` for retrieval-time filtering and sorting.
- Web routing now remounts pages on URL changes to keep Browse/Doc views reactive without custom navigation events.
- Documentation/specs refreshed for query modes, temporal filters, API sorting, and retrieval behavior.

### Fixed

- Max-bytes enforcement now re-checks file size before read/convert to prevent stale-walker oversize ingestion.
- Link extraction no longer double-counts alias inner wiki syntax in Logseq-style links.

### Migrations

- Added migration `006-document-metadata` (`documents.metadata_json`).
- Added migration `007-document-date-fields` (`documents.document_date`, `documents.date_fields_json`) with backfill support.

## [0.16.0] - 2026-02-03

### Changed

- **Improved batch embedding performance** - `embedBatch()` now processes embeddings concurrently (up to 16 at a time) instead of sequentially, with proper error handling and dispose safety ([#64](https://github.com/gmickel/gno/pull/64))

## [0.15.1] - 2026-02-01

### Changed

- Upgrade officeparser 5.2.2 → 6.0.4 (v6 API: `parseOffice().toText()`)
- Upgrade 23 dependencies including oxlint 1.42.0, oxfmt 0.27.0, node-llama-cpp 3.15.1

### Fixed

- Await pager stdin write (caught by new oxlint rule)

## [0.15.0] - 2026-02-01

### Added

- **HTTP backends for remote model servers** - Offload embedding, reranking, and generation to remote llama-server instances via OpenAI-compatible APIs ([#62](https://github.com/gmickel/gno/pull/62)) - thanks [@Whamp](https://github.com/Whamp)!
  - Configure with URI format: `http://host:port/path#modelname`
  - Supports embedding (`/v1/embeddings`), reranking (`/v1/completions`), and generation (`/v1/chat/completions`)
  - Enables running GNO on lightweight machines while GPU inference runs on separate servers

## [0.14.3] - 2026-01-14

### Changed

- CLI embed verbose errors now include batch titles and root cause

## [0.14.2] - 2026-01-14

### Added

- Frontmatter metadata grid in doc view and edit preview

### Fixed

- Strip frontmatter from markdown preview rendering
- Prevent frontmatter URL overflow in UI
- Stop dev CSS flicker by relying on built stylesheet

## [0.14.1] - 2026-01-14

### Added

- **Verbose embedding errors** - `--verbose` flag now logs embedding failures to stderr
  - `gno index --verbose` and `gno embed --verbose` show batch failures, count mismatches, and store errors
  - Helps debug when `gno index` reports errors without details

## [0.14.0] - 2026-01-10

### Changed

- **Walker include fallback** - Empty `include` now defaults to supported document types (.md, .txt, .pdf, .docx, .pptx, .xlsx) instead of all files
  - Prevents "No converter for application/octet-stream" errors when indexing repos with source code
  - Extensionless files (Makefile, LICENSE) and dotfiles (.env, .gitignore) are always excluded
  - Explicit `include` still overrides the default

### Fixed

- Documentation now accurately describes exclude patterns as component-based matching (not globs)

## [0.13.2] - 2026-01-07

### Fixed

- Disable pager in tests and when NO_PAGER/GNO_NO_PAGER is set

### Changed

- Clarify release workflow changelog handling

## [0.13.1] - 2026-01-07

### Fixed

- Escape backslashes in markdown table cell output

## [0.13.0] - 2026-01-06

### Added

- **Knowledge Graph** - Interactive visualization of document connections
  - `gno graph` - CLI command with `--json`, `--dot`, `--mermaid` output formats
  - `--collection` filter, `--similar` for similarity edges, `--threshold` control
  - REST API: `GET /api/graph` with full query parameters
  - MCP tool: `gno_graph` for AI agents to explore relationships
  - WebUI: `/graph` page with force-directed layout, zoom/pan, collection filter
  - Similarity edges shown as golden connections (semantic relatedness)
  - Click any node to navigate to that document

- **Document Viewer** - Enhanced document reading experience
  - Outgoing links panel showing wiki and markdown links
  - Backlinks panel showing documents linking to current doc
  - Related notes sidebar with AI-powered similarity suggestions
  - Tooltips for truncated titles in all panels

### Fixed

- Wiki link resolution for path-based references
- Right panel title truncation with tooltip on hover

## [0.12.0] - 2026-01-05

### Added

- **Note Linking** - Wiki-style links, backlinks, and semantic similarity
  - `[[Target]]` wiki link syntax with cross-collection support (`[[collection:Target]]`)
  - `gno links <docid>` - List outgoing links from a document
  - `gno backlinks <docid>` - Find documents linking TO a target
  - `gno similar <docid>` - Semantic similarity search using embeddings
  - REST API: `/api/doc/:id/links`, `/api/doc/:id/backlinks`, `/api/doc/:id/similar`
  - MCP tools: `gno_links`, `gno_backlinks`, `gno_similar`
  - WebUI: OutgoingLinksPanel, BacklinksPanel, RelatedNotesSidebar
  - WikiLinkAutocomplete: `[[` trigger, fuzzy search, keyboard nav, broken link detection

- **Vector Index Maintenance** - Fix empty results from `gno similar`
  - `gno vec sync` - Fast incremental sync when vec0 drifts
  - `gno vec rebuild` - Full rebuild of vec0 index
  - Auto-sync after embed batches when drift detected
  - Transaction-wrapped sync for atomicity

### Fixed

- **vec0 index sync** - Vector inserts silently failing no longer leaves index out of sync
- **inferDimensions** - Filter by model and validate byte alignment

## [0.11.0] - 2026-01-05

### Added

- **MCP `gno_embed` tool** - Generate embeddings for unembedded chunks via MCP
  - Runs as async background job, poll with `gno_job_status`
  - Offline-only: fails fast if embedding model not cached (no auto-download)
  - Returns `{ jobId, status, model }` on start

- **MCP `gno_index` tool** - Full reindex (sync + embed) in single job
  - Syncs all collections then embeds new chunks
  - Optional `collection` param to limit scope
  - Optional `gitPull` to pull before sync
  - Returns `{ jobId, collections, phases, status }`

- **Typed job results** - Job status now includes discriminated `typedResult` union
  - `{ kind: "sync", value: SyncResult }`
  - `{ kind: "embed", value: { embedded, errors } }`
  - `{ kind: "index", value: { sync, embed } }`

- **Server-side embed scheduler** - Auto-embed after sync in web UI
  - 30s debounce to batch rapid syncs
  - Background embedding with progress in `/api/embed/status`
  - Manual trigger via `POST /api/embed`

### Fixed

- **Embed scheduler notification** - Sync/add jobs now properly trigger auto-embed
- **Job schemas** - Updated `mcp-job-status.schema.json` and `mcp-job-list.schema.json` for new job types

## [0.10.4] - 2026-01-04

### Changed

- **Skill progressive discovery** - Concise SKILL.md overview with links to reference docs (cli-reference.md, mcp-reference.md, examples.md) for reduced context bloat

## [0.10.3] - 2026-01-04

### Fixed

- **Markdown title extraction** - Files without `# heading` now fall back to filename instead of showing URL-encoded path in UI

## [0.10.1] - 2026-01-04

### Fixed

- **Tailwind v4 semantic colors** - Add `@theme` directive to generate `bg-card`, `bg-muted`, `text-foreground` etc. utilities (previously silently failing)
- **Tag autocomplete** - Substring matching (typing "fix" now finds "fixtures"), retry on fetch failure, re-filter when tags load
- **POST /api/docs URI** - Return `gno://` URI instead of `file://` for correct navigation
- **CodeMirrorEditor** - Migrate to React 19 ref-as-prop pattern

## [0.10.0] - 2026-01-04

### Added

- **Tag System** - Organize and filter documents by tags
  - Frontmatter tag extraction during sync (`tags:` field in markdown)
  - Hierarchical tags with `/` separator (e.g., `project/web`, `status/draft`)
  - `gno tags` CLI commands: `list`, `add`, `rm` for tag management
  - `--tags-any`/`--tags-all` flags on search/vsearch/query/ask for OR/AND filtering
  - REST API: `GET /api/tags` endpoint, tag filtering params on search endpoints
  - MCP tools: `gno.list_tags` for tag discovery, `gno.tag` for add/remove
  - WebUI: TagInput with autocomplete, TagFacets sidebar for filtering, filter chips display

## [0.9.6] - 2026-01-03

### Fixed

- **SKILL.md frontmatter** - `allowed-tools` now space-delimited per Agent Skills spec

## [0.9.5] - 2026-01-03

### Added

- **`--skill` flag for agent discovery** - `gno --skill` outputs SKILL.md for AI agents to discover capabilities
  - Follows Agent Skills specification format
  - Clean output suitable for piping/parsing

### Fixed

- **SKILL.md refresh** - Updated with ~15 missing CLI commands (serve, models, context, mcp, skill subcommands, doctor, etc.)

## [0.9.4] - 2026-01-03

### Changed

- **Default model preset switched to "slim"** - Better eval scores (69% vs ~50%), faster inference, smaller download (~1GB)
  - Balanced preset still available via `gno models use balanced`
- **Updated model names** - slim: Qwen3-1.7B, balanced: Qwen2.5-3B-Instruct, quality: Qwen3-4B-Instruct

### Internal

- Evalite v1 evaluation harness (local-only quality gates for releases)
- Fixed `--full` flag ranking order bug in search results

## [0.9.3] - 2026-01-03

### Added

- **Shell tab completion** - bash/zsh/fish support with commands, flags, and dynamic collection names
  - `gno completion output <shell>` - Generate completion script
  - `gno completion install` - Auto-install to shell config
- **Automatic pager** - Long output piped through `$PAGER` (less -R / more)
  - `--no-pager` flag to disable
  - Respects TTY detection and structured output modes

## [0.9.2] - 2026-01-03

### Added

- **ThoroughnessSelector on Ask page** - Fast/Balanced/Thorough modes with keyboard shortcut (T)
- **Skills documentation** - New docs/integrations/skills.md with Claude Code, Codex, OpenCode, Amp, VS Code Copilot, and Cursor support
- **noExpand/noRerank API params** - Added to `/api/ask` endpoint for search depth control

### Changed

- **Documentation restructure** - Agent integration (Skills, MCP) now prioritized before Web UI in README and website
- **Screenshot updates** - All webui screenshots updated to .jpg format with new Brandbird styling

### Fixed

- **react-markdown node prop leak** - Prevented `node` prop from leaking to DOM elements
- **Table row striping** - Increased visibility of alternating row colors in markdown tables
- **Em dash removal** - Replaced AI-style em dashes with standard punctuation across all docs

## [0.9.1] - 2026-01-02

### Added

- **Document Editor Sync Scrolling** - Bidirectional scroll sync between CodeMirror editor and markdown preview
  - Toggle button (Link/Unlink icons) in toolbar, enabled by default
  - Percentage-based position mapping with event-based loop prevention
  - Epsilon checks prevent unnecessary updates and jitter

### Fixed

- **Raycast MCP docs** - Fixed deeplinks with correct `mcpServers` wrapper format, added clipboard auto-fill JSON

## [0.9.0] - 2026-01-02

### Added

- **MCP Write Operations** - AI assistants can now manage collections via MCP
  - `gno_capture` - Create new markdown documents in collections
  - `gno_add_collection` - Add folders to the index (async with job tracking)
  - `gno_sync` - Reindex one or all collections
  - `gno_remove_collection` - Remove collection from config
  - `gno_job_status` - Check async job progress
  - `gno_list_jobs` - List active and recent jobs
- **Write Tool Gating** - Disabled by default, enable with `--enable-write` or `GNO_MCP_ENABLE_WRITE=1`
- **Security Protections**
  - Dangerous root rejection (`/`, `~`, `/etc`, `~/.ssh`) with realpath canonicalization
  - Path traversal prevention (rejects `../` escapes)
  - Sensitive subpath blocking (`.ssh`, `.gnupg`, `.git`)
  - Cross-process locking via OS-backed flock/lockf
  - Atomic writes (temp + rename pattern)
- **Core Modules** - Shared utilities for MCP and WebUI
  - `src/core/validation.ts` - Path and collection validation
  - `src/core/file-ops.ts` - Atomic file operations
  - `src/core/file-lock.ts` - Advisory file locking
  - `src/core/config-mutation.ts` - Config change flow
  - `src/core/job-manager.ts` - Async job tracking
- **MCP Documentation** - Updated docs/MCP.md with all new tools, security model, Raycast write-enabled deeplinks
- **Smoke Test Script** - `scripts/mcp-write-smoke-test.ts` for MCP validation

## [0.8.6] - 2026-01-02

### Added

- **Single-key shortcuts** (GitHub/Gmail pattern): `N` new note, `/` search, `T` cycle depth, `?` help
- **HelpButton** with scholarly marginalia design (Old Gold accents)
- **ShortcutHelpModal** redesigned with two-column "Card Catalog" layout
- **ThoroughnessSelector** for search depth control (Fast/Balanced/Thorough)
- **AIModelSelector** with "vacuum tube display" aesthetic for Ask page
- Simplified Search page - Thoroughness now controls BM25 vs hybrid modes

### Fixed

- Keyboard shortcuts no longer fire when Ctrl/Cmd/Alt held (fixes macOS browser conflicts)
- Shortcuts don't fire inside dialogs or text inputs

## [0.8.5] - 2026-01-02

### Fixed

- Pre-build Tailwind CSS for npm distribution - runtime plugin fails for global installs

## [0.8.4] - 2026-01-02

### Fixed

- `bunfig.toml` missing from npm package - broke Tailwind CSS processing in `gno serve`

## [0.8.3] - 2026-01-02

### Fixed

- Web UI shortcuts use Ctrl on all platforms (avoids Cmd+N/K browser conflicts on Mac)
- Missing `minimatch` dependency broke `gno multi-get` on npm install
- Removed unused `rehype-highlight` dependency

## [0.8.2] - 2026-01-02

### Fixed

- `gno serve` broken when installed from npm - moved tailwindcss to dependencies

## [0.8.1] - 2026-01-02

### Added

- AI Answers screenshot in docs (webui-ask-answer.png)

### Fixed

- CI publish workflow: removed obsolete `typecheck` script, use `lint:check`
- Screenshot references updated to PNG format

## [0.8.0] - 2026-01-02

### Added

- **Document Editor** - Split-view markdown editor with live preview
  - CodeMirror 6 with syntax highlighting and word wrap
  - Auto-save with 2s debounce
  - Keyboard shortcuts: ⌘B bold, ⌘I italic, ⌘K link, ⌘S save
  - Unsaved changes warning on navigation
- **Document CRUD** - Full create, read, update, delete via Web UI
  - `PUT /api/docs/:id` - Update document content
  - `DELETE /api/docs/:id` - Delete document and file
  - DocView edit/delete buttons with confirmation dialogs
- **Collections Management** - Add and remove collections from Web UI
  - AddCollectionDialog with folder path input
  - IndexingProgress component with real-time status
  - Re-index action per collection
- **Keyboard Shortcuts** - Global and editor shortcuts
  - ⌘N new note, ⌘K focus search, ⌘/ show help
  - ShortcutHelpModal with tactile keyboard key styling
  - Platform-aware modifier display (⌘ vs Ctrl)
- **Quick Capture** - Floating action button for instant note creation
  - CaptureModal with title, content, collection fields
  - Remembers last used collection
  - Shows indexing progress after creation

### Changed

- **Design Polish** - Enhanced visual refinements
  - Hero Documents card with gradient and glow
  - Card hover lift effects with shadows
  - Enhanced glass effect with saturation
  - Search input with gradient focus border
  - Improved empty states with actionable suggestions
  - CaptureButton with pulse glow animation
- Fixed transparent backgrounds in dialogs, dropdowns, selects
- Changed collection remove icon from Trash to FolderMinus

## [0.7.0] - 2026-01-01

### Added

- **REST API write operations** - Full CRUD for collections and documents
  - `POST /api/collections` - Add new collection
  - `DELETE /api/collections/:name` - Remove collection
  - `POST /api/sync` - Trigger re-index
  - `POST /api/docs` - Create document
  - `POST /api/docs/:id/deactivate` - Unindex document
  - `GET /api/jobs/:id` - Poll job status
- **CSRF protection** - Origin validation for mutating endpoints
- **API token auth** - `X-GNO-Token` header for non-browser clients

### Changed

- Extracted collection CRUD to `src/collection/` for API/CLI parity
- Config sync with mutex serialization (YAML → DB → memory)

## [0.6.1] - 2026-01-01

### Added

- **Auto-download models** - Models download automatically on first use (CLI, MCP, Web UI)
- **Offline mode** - `--offline` flag and `HF_HUB_OFFLINE`/`GNO_OFFLINE` env vars
- **Cross-process locking** - Safe concurrent model downloads with stale lock recovery

## [0.6.0] - 2026-01-01

### Added

- **Tiered search modes** - `--fast` (BM25 only, ~0.7s), default (with reranking, ~2-3s), `--thorough` (full pipeline with expansion, ~5-8s)
- **Chunk-level reranking** - Reranks best chunk per document (4K) instead of full documents, ~25× faster with same quality

### Changed

- Default search now skips LLM query expansion (faster) but keeps reranking (quality)
- Refactored rerank pipeline with extracted helper functions for maintainability

### Fixed

- Properly await `store.close()` in scripts
- Handle `cleanupAndExit` promises to prevent floating promise warnings

## [0.5.1] - 2026-01-01

### Fixed

- Include fts5-snowball binaries in npm package

## [0.5.0] - 2026-01-01

### Added

- **Document-level BM25** - Full documents indexed (not chunks), finds terms across sections
- **Snowball stemmer** - FTS5 with multilingual stemming (20+ languages); "running" matches "run"
- **Contextual chunking** - Chunks embedded with document title prefix for context awareness
- **Strong signal detection** - Skip expensive LLM expansion when BM25 has confident match
- **Tiered top-rank bonus** - +0.05 for #1, +0.02 for #2-3 in RRF fusion
- **Full-document reranking** - Qwen3-Reranker scores complete documents (32K context)
- **Full-document answers** - Answer generation receives complete document content

### Changed

- Original query now gets **2× weight** in RRF fusion (prevents dilution by variants)
- Switched to Qwen3-Reranker-0.6B (Apache 2.0 license, 32K context)

## [0.4.0] - 2026-01-01

### Added

- **Web UI** - Local web dashboard via `gno serve`
  - Dashboard with index stats and collection overview
  - Search page with BM25/hybrid search modes
  - Ask page with AI-powered answers and citations
  - Document viewer with syntax highlighting
  - Browse collections and documents
  - Model preset selector with hot-reload
  - Model download with progress polling
- **REST API** - Full HTTP API for programmatic access
  - `/api/search` - BM25 keyword search
  - `/api/query` - Hybrid search (BM25 + vector)
  - `/api/ask` - AI answers with citations
  - `/api/docs`, `/api/doc` - Document listing and retrieval
  - `/api/presets` - Model preset management
  - `/api/models/pull` - Model download with progress
- **Convenience scripts** - `bun run serve` and `bun run serve:dev`

### Changed

- Extracted answer generation to shared `src/pipeline/answer.ts` module
- API and CLI now share identical pipeline code

## [0.3.5] - 2025-12-31

### Changed

- README: Comprehensive rewrite with full MCP install commands, feature tables, doc links
- README: Added footer attribution

### Fixed

- License badge spacing

## [0.3.4] - 2025-12-31

### Fixed

- CI: Use Node.js 24 for npm OIDC trusted publishing support

## [0.3.3] - 2025-12-31

### Fixed

- CI: Use npm for tarball install test (bun has issues with local tarballs)

## [0.3.2] - 2025-12-31

### Fixed

- CI: Add TTY workarounds to publish workflow

## [0.3.1] - 2025-12-31

### Fixed

- CI: Serial test execution on Windows fixes exit code issue
- CI: TTY workaround for macOS/Ubuntu test output
- CI: Use native Bun ecosystem for Dependabot

### Changed

- Use npm trusted publishing (OIDC) instead of tokens

## [0.3.0] - 2025-12-31

### Added

- 10 MCP installation targets (Claude Desktop, Claude Code, Cursor, Zed, Windsurf, etc.)
- LibreChat YAML config support
- Incremental sync (only new/modified files re-indexed)

## [0.2.1] - 2025-12-31

### Added

- **MCP Install CLI** - One-command setup for AI assistant integration
  - `gno mcp install` - Configure gno as MCP server in Claude Desktop, Claude Code, or Codex
  - `gno mcp uninstall` - Remove gno from MCP configuration
  - `gno mcp status` - Check installation status across all targets
- Cross-platform support (macOS, Windows, Linux)
- Atomic config writes with automatic backup
- User and project scope support for Claude Code and Codex

## [0.2.0] - 2025-12-30

### Added

- MCP server with stdio transport for AI assistant integration
- Tools: `gno_search`, `gno_vsearch`, `gno_query`, `gno_get`, `gno_multi_get`, `gno_status`
- Resources: `gno://{collection}/{path}` document access
- Plan for `gno mcp install` auto-configuration command
- Website: punchy tagline, 8 features in bento grid, theme-aware terminal glow

## [0.1.0] - 2025-12-30

### Added

#### Core Features

- **Hybrid Search Pipeline** - BM25 + vector retrieval with RRF fusion
- **HyDE Query Expansion** - Hypothetical Document Embeddings for better semantic matching
- **Cross-encoder Reranking** - Two-stage retrieval with reranking for precision
- **Multi-language Support** - Automatic language detection with BCP-47 codes

#### CLI Commands

- `gno init` - Initialize a knowledge base with a collection
- `gno collection add/list/remove/rename` - Manage document collections
- `gno update` - Sync files from disk (no embedding)
- `gno index` - Full index with optional embedding
- `gno embed` - Generate vector embeddings
- `gno search` - BM25 keyword search
- `gno vsearch` - Vector semantic search
- `gno query` - Hybrid search with expansion and reranking
- `gno ask` - AI-powered Q&A with citations
- `gno get` - Retrieve single document by reference
- `gno multi-get` - Batch document retrieval
- `gno ls` - List indexed documents
- `gno context add/list/rm` - Manage retrieval context hints
- `gno models list/use/pull/clear/path` - Model management
- `gno status` - Index status and health
- `gno doctor` - Diagnostics and troubleshooting
- `gno cleanup` - Remove orphaned data
- `gno skill install/uninstall/show/paths` - Claude Code skill management

#### Document Processing

- **Native Converters** - Markdown, plain text, JSON, YAML, TOML, CSV
- **External Converters** - PDF (pdftotext), Office docs (pandoc), images (tesseract OCR)
- **Smart Chunking** - Semantic-aware document splitting
- **File Walker** - Configurable patterns, gitignore support, extension filters

#### Storage & Indexing

- **SQLite Backend** - Single-file database with FTS5 full-text search
- **sqlite-vec** - Cross-platform vector storage and similarity search
- **Migrations** - Schema versioning with automatic upgrades
- **Mirror Cache** - Converted document caching for fast re-indexing

#### AI/ML Integration

- **Local Embeddings** - GGUF models via node-llama-cpp (no API keys)
- **Model Presets** - slim (~1GB), balanced (~2GB), quality (~2.5GB)
- **Reranker Models** - Cross-encoder scoring for result quality
- **LLM Abstraction** - Pluggable providers (Anthropic, OpenAI, Ollama)

#### Developer Experience

- **Output Formats** - JSON, CSV, Markdown, XML, files protocol
- **Verbose Mode** - Detailed logging with `--verbose`
- **Exit Codes** - 0 (success), 1 (validation), 2 (runtime)
- **Contract Tests** - Schema validation for all outputs

#### Documentation

- **Jekyll Website** - Comprehensive docs at gno.sh
- **VHS Terminal Demos** - Animated CLI demonstrations
- **Search Pipeline Guide** - Deep dive into HyDE, RRF, reranking
- **API Specifications** - CLI spec, MCP spec, output schemas

### Infrastructure

- **Bun Runtime** - Fast startup, native TypeScript
- **Biome Linting** - Zero-config via Ultracite preset
- **GitHub Actions CI** - Lint, typecheck, test matrix
- **Beads Issue Tracking** - Git-native dependency-aware tracking

---

## Version History

| Version | Date       | Highlights                                 |
| ------- | ---------- | ------------------------------------------ |
| 0.12.0  | 2026-01-05 | Note linking, backlinks, related notes     |
| 1.0.4   | 2026-04-20 | Skill package docs updated for ClawHub     |
| 1.0.3   | 2026-04-20 | Re-release of 1.0.2 (CI format fix)        |
| 1.0.2   | 2026-04-20 | Obsidian syntax sanitizer + export preview |
| 1.0.1   | 2026-04-19 | Clean password-protected file indexing     |
| 1.0.0   | 2026-04-16 | Encrypted publish export                   |
| 0.42.0  | 2026-04-16 | First gno.sh publish artifact export       |
| 0.11.0  | 2026-01-05 | MCP embed/index tools, server embed sched  |
| 0.10.0  | 2026-01-04 | Tag system with filtering                  |
| 0.9.0   | 2026-01-02 | MCP write operations                       |
| 0.8.0   | 2026-01-02 | Document editor, collections management    |
| 0.4.0   | 2026-01-01 | Web UI and REST API                        |
| 0.1.0   | 2025-12-30 | Initial release with full search pipeline  |

[Unreleased]: https://github.com/gmickel/gno/compare/v2.24.0...HEAD
[2.24.0]: https://github.com/gmickel/gno/compare/v2.23.0...v2.24.0
[2.23.0]: https://github.com/gmickel/gno/compare/v2.22.0...v2.23.0
[2.22.0]: https://github.com/gmickel/gno/compare/v2.21.1...v2.22.0
[2.21.1]: https://github.com/gmickel/gno/compare/v2.21.0...v2.21.1
[2.21.0]: https://github.com/gmickel/gno/compare/v2.20.0...v2.21.0
[2.20.0]: https://github.com/gmickel/gno/compare/v2.19.0...v2.20.0
[2.19.0]: https://github.com/gmickel/gno/compare/v2.18.1...v2.19.0
[2.18.1]: https://github.com/gmickel/gno/compare/v2.18.0...v2.18.1
[2.18.0]: https://github.com/gmickel/gno/compare/v2.17.0...v2.18.0
[2.17.0]: https://github.com/gmickel/gno/compare/v2.16.0...v2.17.0
[2.16.0]: https://github.com/gmickel/gno/compare/v2.15.0...v2.16.0
[2.15.0]: https://github.com/gmickel/gno/compare/v2.14.0...v2.15.0
[2.14.0]: https://github.com/gmickel/gno/compare/v2.13.0...v2.14.0
[2.13.0]: https://github.com/gmickel/gno/compare/v2.12.2...v2.13.0
[2.12.2]: https://github.com/gmickel/gno/compare/v2.12.1...v2.12.2
[2.12.1]: https://github.com/gmickel/gno/compare/v2.12.0...v2.12.1
[2.12.0]: https://github.com/gmickel/gno/compare/v2.11.0...v2.12.0
[2.11.0]: https://github.com/gmickel/gno/compare/v2.10.1...v2.11.0
[2.10.1]: https://github.com/gmickel/gno/compare/v2.10.0...v2.10.1
[2.10.0]: https://github.com/gmickel/gno/compare/v2.9.2...v2.10.0
[2.9.2]: https://github.com/gmickel/gno/compare/v2.9.1...v2.9.2
[2.9.1]: https://github.com/gmickel/gno/compare/v2.9.0...v2.9.1
[2.9.0]: https://github.com/gmickel/gno/compare/v2.8.5...v2.9.0
[2.8.5]: https://github.com/gmickel/gno/compare/v2.8.4...v2.8.5
[2.8.4]: https://github.com/gmickel/gno/compare/v2.8.3...v2.8.4
[2.8.3]: https://github.com/gmickel/gno/compare/v2.8.2...v2.8.3
[2.8.2]: https://github.com/gmickel/gno/compare/v2.8.1...v2.8.2
[2.8.1]: https://github.com/gmickel/gno/compare/v2.8.0...v2.8.1
[2.8.0]: https://github.com/gmickel/gno/compare/v2.7.1...v2.8.0
[2.7.1]: https://github.com/gmickel/gno/compare/v2.7.0...v2.7.1
[2.7.0]: https://github.com/gmickel/gno/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/gmickel/gno/compare/v2.5.1...v2.6.0
[2.5.1]: https://github.com/gmickel/gno/compare/v2.4.0...v2.5.1
[2.4.0]: https://github.com/gmickel/gno/compare/v2.3.3...v2.4.0
[2.3.3]: https://github.com/gmickel/gno/compare/v2.3.2...v2.3.3
[2.3.2]: https://github.com/gmickel/gno/compare/v2.3.1...v2.3.2
[2.3.1]: https://github.com/gmickel/gno/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/gmickel/gno/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/gmickel/gno/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/gmickel/gno/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/gmickel/gno/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/gmickel/gno/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/gmickel/gno/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/gmickel/gno/compare/v1.46.0...v2.0.0
[1.46.0]: https://github.com/gmickel/gno/compare/v1.45.1...v1.46.0
[1.45.1]: https://github.com/gmickel/gno/compare/v1.45.0...v1.45.1
[1.45.0]: https://github.com/gmickel/gno/compare/v1.44.0...v1.45.0
[1.44.0]: https://github.com/gmickel/gno/compare/v1.43.0...v1.44.0
[1.43.0]: https://github.com/gmickel/gno/compare/v1.42.0...v1.43.0
[1.42.0]: https://github.com/gmickel/gno/compare/v1.41.0...v1.42.0
[1.41.0]: https://github.com/gmickel/gno/compare/v1.40.0...v1.41.0
[1.40.0]: https://github.com/gmickel/gno/compare/v1.39.2...v1.40.0
[1.39.2]: https://github.com/gmickel/gno/compare/v1.39.1...v1.39.2
[1.39.1]: https://github.com/gmickel/gno/compare/v1.39.0...v1.39.1
[1.39.0]: https://github.com/gmickel/gno/compare/v1.38.0...v1.39.0
[1.38.0]: https://github.com/gmickel/gno/compare/v1.37.1...v1.38.0
[1.37.1]: https://github.com/gmickel/gno/compare/v1.37.0...v1.37.1
[1.37.0]: https://github.com/gmickel/gno/compare/v1.36.1...v1.37.0
[1.36.1]: https://github.com/gmickel/gno/compare/v1.36.0...v1.36.1
[1.36.0]: https://github.com/gmickel/gno/compare/v1.35.0...v1.36.0
[1.35.0]: https://github.com/gmickel/gno/compare/v1.34.6...v1.35.0
[1.34.6]: https://github.com/gmickel/gno/compare/v1.34.5...v1.34.6
[1.34.5]: https://github.com/gmickel/gno/compare/v1.34.4...v1.34.5
[1.34.4]: https://github.com/gmickel/gno/compare/v1.34.3...v1.34.4
[1.34.3]: https://github.com/gmickel/gno/compare/v1.34.2...v1.34.3
[1.34.2]: https://github.com/gmickel/gno/compare/v1.34.1...v1.34.2
[1.34.1]: https://github.com/gmickel/gno/compare/v1.34.0...v1.34.1
[1.34.0]: https://github.com/gmickel/gno/compare/v1.33.0...v1.34.0
[1.33.0]: https://github.com/gmickel/gno/compare/v1.32.0...v1.33.0
[1.32.0]: https://github.com/gmickel/gno/compare/v1.31.0...v1.32.0
[1.31.0]: https://github.com/gmickel/gno/compare/v1.30.7...v1.31.0
[1.30.7]: https://github.com/gmickel/gno/compare/v1.30.6...v1.30.7
[1.30.6]: https://github.com/gmickel/gno/compare/v1.30.5...v1.30.6
[1.30.5]: https://github.com/gmickel/gno/compare/v1.30.4...v1.30.5
[1.30.4]: https://github.com/gmickel/gno/compare/v1.30.3...v1.30.4
[1.30.3]: https://github.com/gmickel/gno/compare/v1.30.2...v1.30.3
[1.30.2]: https://github.com/gmickel/gno/compare/v1.30.1...v1.30.2
[1.30.1]: https://github.com/gmickel/gno/compare/v1.30.0...v1.30.1
[1.30.0]: https://github.com/gmickel/gno/compare/v1.29.6...v1.30.0
[1.29.6]: https://github.com/gmickel/gno/compare/v1.29.5...v1.29.6
[1.29.5]: https://github.com/gmickel/gno/compare/v1.29.4...v1.29.5
[1.29.4]: https://github.com/gmickel/gno/compare/v1.29.3...v1.29.4
[1.29.3]: https://github.com/gmickel/gno/compare/v1.29.2...v1.29.3
[1.29.2]: https://github.com/gmickel/gno/compare/v1.29.1...v1.29.2
[1.29.1]: https://github.com/gmickel/gno/compare/v1.29.0...v1.29.1
[1.29.0]: https://github.com/gmickel/gno/compare/v1.28.0...v1.29.0
[1.28.0]: https://github.com/gmickel/gno/compare/v1.27.1...v1.28.0
[1.27.1]: https://github.com/gmickel/gno/compare/v1.27.0...v1.27.1
[1.27.0]: https://github.com/gmickel/gno/compare/v1.26.0...v1.27.0
[1.26.0]: https://github.com/gmickel/gno/compare/v1.25.1...v1.26.0
[1.25.1]: https://github.com/gmickel/gno/compare/v1.25.0...v1.25.1
[1.25.0]: https://github.com/gmickel/gno/compare/v1.24.0...v1.25.0
[1.24.0]: https://github.com/gmickel/gno/compare/v1.23.0...v1.24.0
[1.23.0]: https://github.com/gmickel/gno/compare/v1.22.0...v1.23.0
[1.22.0]: https://github.com/gmickel/gno/compare/v1.21.0...v1.22.0
[1.21.0]: https://github.com/gmickel/gno/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/gmickel/gno/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/gmickel/gno/compare/v1.18.0...v1.19.0
[1.18.0]: https://github.com/gmickel/gno/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/gmickel/gno/compare/v1.16.0...v1.17.0
[1.16.0]: https://github.com/gmickel/gno/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/gmickel/gno/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/gmickel/gno/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/gmickel/gno/compare/v1.12.4...v1.13.0
[1.12.4]: https://github.com/gmickel/gno/compare/v1.12.3...v1.12.4
[1.12.3]: https://github.com/gmickel/gno/compare/v1.12.2...v1.12.3
[1.12.2]: https://github.com/gmickel/gno/compare/v1.12.1...v1.12.2
[1.12.1]: https://github.com/gmickel/gno/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/gmickel/gno/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/gmickel/gno/compare/v1.10.1...v1.11.0
[1.10.1]: https://github.com/gmickel/gno/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/gmickel/gno/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/gmickel/gno/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/gmickel/gno/compare/v1.7.1...v1.8.0
[1.7.1]: https://github.com/gmickel/gno/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/gmickel/gno/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/gmickel/gno/compare/v1.5.2...v1.6.0
[1.5.2]: https://github.com/gmickel/gno/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/gmickel/gno/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/gmickel/gno/compare/v1.4.2...v1.5.0
[1.4.2]: https://github.com/gmickel/gno/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/gmickel/gno/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/gmickel/gno/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/gmickel/gno/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/gmickel/gno/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/gmickel/gno/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/gmickel/gno/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/gmickel/gno/compare/v1.0.5...v1.1.0
[1.0.5]: https://github.com/gmickel/gno/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/gmickel/gno/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/gmickel/gno/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/gmickel/gno/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/gmickel/gno/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/gmickel/gno/compare/v0.42.0...v1.0.0
[0.42.0]: https://github.com/gmickel/gno/compare/v0.41.1...v0.42.0
[0.41.1]: https://github.com/gmickel/gno/compare/v0.41.0...v0.41.1
[0.41.0]: https://github.com/gmickel/gno/compare/v0.40.2...v0.41.0
[0.40.2]: https://github.com/gmickel/gno/compare/v0.40.1...v0.40.2
[0.40.1]: https://github.com/gmickel/gno/compare/v0.40.0...v0.40.1
[0.40.0]: https://github.com/gmickel/gno/compare/v0.39.1...v0.40.0
[0.39.1]: https://github.com/gmickel/gno/compare/v0.39.0...v0.39.1
[0.39.0]: https://github.com/gmickel/gno/compare/v0.38.0...v0.39.0
[0.38.0]: https://github.com/gmickel/gno/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/gmickel/gno/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/gmickel/gno/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/gmickel/gno/compare/v0.34.1...v0.35.0
[0.34.1]: https://github.com/gmickel/gno/compare/v0.34.0...v0.34.1
[0.34.0]: https://github.com/gmickel/gno/compare/v0.33.4...v0.34.0
[0.33.4]: https://github.com/gmickel/gno/compare/v0.33.3...v0.33.4
[0.33.3]: https://github.com/gmickel/gno/compare/v0.33.2...v0.33.3
[0.33.2]: https://github.com/gmickel/gno/compare/v0.33.1...v0.33.2
[0.33.1]: https://github.com/gmickel/gno/compare/v0.33.0...v0.33.1
[0.33.0]: https://github.com/gmickel/gno/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/gmickel/gno/compare/v0.31.2...v0.32.0
[0.31.2]: https://github.com/gmickel/gno/compare/v0.31.1...v0.31.2
[0.31.1]: https://github.com/gmickel/gno/compare/v0.31.0...v0.31.1
[0.30.0]: https://github.com/gmickel/gno/compare/v0.29.2...v0.30.0
[0.29.2]: https://github.com/gmickel/gno/compare/v0.29.1...v0.29.2
[0.29.1]: https://github.com/gmickel/gno/compare/v0.29.0...v0.29.1
[0.29.0]: https://github.com/gmickel/gno/compare/v0.28.2...v0.29.0
[0.28.2]: https://github.com/gmickel/gno/compare/v0.28.1...v0.28.2
[0.28.1]: https://github.com/gmickel/gno/compare/v0.28.0...v0.28.1
[0.28.0]: https://github.com/gmickel/gno/compare/v0.27.3...v0.28.0
[0.27.3]: https://github.com/gmickel/gno/compare/v0.27.2...v0.27.3
[0.27.2]: https://github.com/gmickel/gno/compare/v0.27.1...v0.27.2
[0.27.1]: https://github.com/gmickel/gno/compare/v0.27.0...v0.27.1
[0.27.0]: https://github.com/gmickel/gno/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/gmickel/gno/compare/v0.25.1...v0.26.0
[0.25.1]: https://github.com/gmickel/gno/compare/v0.25.0...v0.25.1
[0.13.2]: https://github.com/gmickel/gno/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/gmickel/gno/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/gmickel/gno/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/gmickel/gno/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/gmickel/gno/compare/v0.10.4...v0.11.0
[0.10.4]: https://github.com/gmickel/gno/compare/v0.10.3...v0.10.4
[0.10.3]: https://github.com/gmickel/gno/compare/v0.10.1...v0.10.3
[0.10.1]: https://github.com/gmickel/gno/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/gmickel/gno/compare/v0.9.6...v0.10.0
[0.9.6]: https://github.com/gmickel/gno/compare/v0.9.5...v0.9.6
[0.9.5]: https://github.com/gmickel/gno/compare/v0.9.4...v0.9.5
[0.9.4]: https://github.com/gmickel/gno/compare/v0.9.3...v0.9.4
[0.9.3]: https://github.com/gmickel/gno/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/gmickel/gno/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/gmickel/gno/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/gmickel/gno/compare/v0.8.6...v0.9.0
[0.8.6]: https://github.com/gmickel/gno/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/gmickel/gno/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/gmickel/gno/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/gmickel/gno/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/gmickel/gno/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/gmickel/gno/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/gmickel/gno/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/gmickel/gno/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/gmickel/gno/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/gmickel/gno/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/gmickel/gno/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/gmickel/gno/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/gmickel/gno/compare/v0.3.5...v0.4.0
[0.3.5]: https://github.com/gmickel/gno/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/gmickel/gno/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/gmickel/gno/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/gmickel/gno/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/gmickel/gno/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/gmickel/gno/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/gmickel/gno/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/gmickel/gno/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/gmickel/gno/releases/tag/v0.1.0
