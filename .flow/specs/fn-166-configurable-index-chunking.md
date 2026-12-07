---
id: fn-166-configurable-index-chunking
title: Configurable index chunking
---

# Configurable index chunking

## Conversation Evidence

The quoted research request was supplied by Gordon. Its statements describe the requester's intended experiment; they are not independently verified experiment results.

> user (assessment request): "legit? is this something we can easily accomodate in a way that it is useful for all?"
> user (quoted research request, part 1): "My research looks at how content structure affects machine retrieval — whether writing in discrete, typed units actually changes what a RAG system surfaces, or whether that's just a nice theory content strategists tell each other."
> user (quoted research request, part 2): "The one thing I can't vary is chunking."
> user (quoted research request, part 3): "ChunkerPort.chunk() already takes params, so I wanted to ask whether exposing maxTokens and overlapPercent as config keys or gno update flags is something you'd consider — even undocumented or behind a flag would be enough for research use."
> user (quoted research request, part 4): "With that, chunk size becomes a variable and I could publish something on how structure and chunk boundaries interact."
> user (compatibility clarification): "this will not change anything for existing users that dont care about this or regress in any way right?"
> user (execution authorization): "ok continue with $flow-next-flow until this is released, then we'll draft a reply to the guy, with prose skill, express thanks and interest in his work etc, tell him what we did."
> user (execution correction): "new ways of working here will not be via grok implementer, you will implement yourself (obviously via work) and it should be a no plan spec after you remove the tasks. no review, instead you will QA the changes yourself and then proceed as normally"

## Goal & Context
<!-- scope: business -->

- Let researchers vary chunk size and overlap when studying how document structure affects retrieval, and make the same controls useful to ordinary GNO users tuning their own corpora. [paraphrase]
- Ship a documented configuration feature with reproducible index state. Treat the proposed research as motivation; this feature does not assert that typed content or any chunk size improves retrieval. [inferred]

## Architecture & Data Models
<!-- scope: technical -->

- Resolve one chunking policy for each index and apply it consistently wherever that index ingests files or records. Preserve content deduplication and source identity.
- Persist the index target policy and an optimistic generation token. Each store observes the target at open, claims changes with compare-and-set, and checks its token inside the transaction that applies a layout. A stale client fails explicitly and must reopen before changing policy; a newly opened client can intentionally select a new policy. No config-owner registry is introduced.
- Persist the applied policy on the canonical content mirror, which owns the shared chunks. An absent marker on legacy content means the original default. Never increment ingestion version or eagerly backfill/rewrite old chunks to introduce this feature.
- Rechunk pending cached mirrors on an indexing operation using the stored Markdown plus preserved chunking provenance (source path and language hint), or a deterministic active-document representative when legacy provenance is absent. Source availability still governs source refresh; cached layout readiness does not assert that the original source was refreshed. Commit chunks, lexical projection, applied-policy metadata, and vector invalidation atomically. Preserve the existing default ingestion algorithm and path/language behavior.

## API Contracts
<!-- scope: technical -->

- Add documented root chunking configuration for maxTokens and overlapPercent. Preserve defaults of 800 approximate tokens and overlap fraction 0.15 when omitted. Partial configuration inherits each omitted default. maxTokens must be a finite safe integer of at least 10 whose four-character estimate remains safely representable; overlapPercent is a finite fraction from 0 through 0.5 inclusive. Reject invalid values rather than silently clamping user configuration.
- Report configured policy, actual applied policy state, and exact pending mirror/document counts in existing status/diagnostic surfaces, including structured output. Distinguish mixed, empty, and legacy-default state honestly. Keep embedding backlog and source-refresh failures separate from cached chunk-layout readiness.

## Edge Cases & Constraints
<!-- scope: technical -->

- Keep existing source-availability, access, and write-serialization protections during source refresh. Rechunking cached mirrors never reads or changes original files. Failed/interrupted mirror work remains pending and retryable.
- Preserve the current character-based token estimate and automatic boundary selection. The configuration does not introduce exact model tokenization or a new chunking algorithm.

## Acceptance Criteria
<!-- scope: both -->

- **R1:** Users can set maxTokens and overlapPercent through documented configuration; omitted settings retain current default chunk output. Upgrading an existing index with omitted or explicitly default settings must not trigger rechunking, re-embedding, or change retrieval behavior solely because of this feature. Default-path parity and no unnecessary work are regression-tested, with a before/after check for material indexing overhead. Errors: invalid numeric types, non-finite values, fractional token limits, and values outside documented supported bounds fail validation before index mutation; valid boundary values are covered by tests. [paraphrase]
- **R2:** All ingestion paths that write the same index use its resolved chunking policy, including ordinary files, record imports, targeted sync, and resident-triggered ingestion. Errors: stale or concurrent clients cannot silently replace a newer target policy or commit chunks under an obsolete generation; they receive an explicit conflict and must reopen/reload.
- **R3:** Changing the policy makes unchanged indexed content eligible for rechunking from cached canonical Markdown on the next applicable indexing operation. Returning to defaults also triggers necessary work. Errors: failed, interrupted, or partially applied mirror work remains pending and retryable; successful work is not falsely marked incomplete or rebuilt unnecessarily. A cached mirror can be rechunked while its original source is unavailable, without claiming source refresh succeeded. Missing source/conversion evidence remains a separate source error rather than invented layout success.
- **R4:** Rechunking refreshes affected lexical data and invalidates embeddings for changed or removed chunks; embedding-capable indexing regenerates required embeddings. A sync-only operation reports remaining embedding work. Errors: obsolete vectors cannot be returned for replaced chunks, duplicate content shares one truthful applied-policy marker, and an identical-policy repeat preserves valid unchanged embeddings. Defaults-to-custom-to-default transitions work even when only one of several duplicate sources was targeted.
- **R5:** Status/diagnostics expose configured versus applied chunking state and distinguish rechunking work from embedding work and source-refresh failures. Errors: legacy indexes and partial failures have explicit states rather than an invented successful policy application; human and structured output agree.
- **R6:** Users can follow a documented procedure to compare two policies in isolated indexes and explicit configuration files against the same unchanged corpus and query set. Validation demonstrates different chunk layouts on a suitable fixture and stable layouts when repeating the same policy. Errors: the procedure identifies incomplete indexing or embedding before comparing results; it makes no quality-improvement promise.
- **R7:** Configuration, indexing, diagnostics, and research guidance are documented on the supported user-facing documentation surfaces. Explain approximate four-characters-per-token sizing, fractional overlap, rebuild cost, cached-mirror versus source freshness, separate-index/config comparisons, and separation of type boosts from structural changes. Errors: examples use supported values and commands and disclose which operations do not generate embeddings.

## Boundaries
<!-- scope: business -->

- No per-collection, per-type, per-language, or per-document chunking policies, concurrent layouts inside one index, or temporary CLI parameter overrides in this feature. [inferred]
- No new chunker algorithm, tokenizer, default tuning, content-type boosting changes, automatic optimization, or dedicated research framework. [inferred]
- Running the requester's study, collecting their corpus, publishing findings, and communicating with them are separate activities. [inferred]

## Decision Context
<!-- scope: both -->

### Motivation
<!-- scope: business -->

- The request identifies chunk size as a missing experimental variable in an otherwise inspectable retrieval stack. General configuration would also let users tune their own document collections. [paraphrase]

### Implementation Tradeoffs
<!-- scope: technical -->

- Prefer persistent, documented index configuration because users need to reproduce the settings that produced their search results. Separate indexes permit comparison without introducing multiple layouts for shared content. [inferred]
- Exposing parameters alone is insufficient because unchanged-source skipping can retain old chunks. Policy-change detection, safe rebuilding, and visible completion state are part of the feature. [inferred]

## Strategy Alignment

- Supports Trustworthy retrieval and evidence, Local knowledge lifecycle, and Coherent agent and application surfaces through reproducible retrieval inputs, dependable rebuilding, and consistent applied settings. [strategy:Local knowledge lifecycle]

## Implementation findings

- The current defaults are 800 approximate tokens and 0.15 overlap. The chunker estimates four characters per token, clamps direct internal calls to at least 10 tokens and overlap at most 0.5, and uses source extension and language hint when selecting boundaries. Config validation must reject invalid inputs rather than rely on that internal clamp. Source: src/ingestion/types.ts, src/ingestion/chunker.ts.
- Ordinary files and imported records independently pass the fixed defaults. Both must consume the same resolved policy. Most CLI, SDK, MCP, capture, watcher, and resident entry points already call withContentTypeRules; extending its options avoids parallel configuration plumbing. Source: src/ingestion/sync-options.ts, src/ingestion/sync.ts, src/ingestion/record-container.ts, src/sdk/client.ts, src/serve/resident-runtime.ts.
- Unchanged files skip before conversion/chunking. Incrementing INGEST_VERSION or introducing a mandatory document fingerprint would make ordinary upgrades rebuild. Keep that version and the unchanged-file decision intact; reconcile policy changes from cached canonical mirrors. Source: src/ingestion/sync.ts.
- Chunks are keyed by mirror_hash and sequence, shared across documents and collections. Applied policy belongs to that mirror. Per-document markers alone fail the duplicate A/B case: A rechunks shared content, B retains a legacy-default marker, then a targeted reset through B can falsely skip the changed layout. Source: spec/db/schema.sql, src/store/sqlite/adapter.ts.
- Cached Markdown alone is insufficient to reproduce code/language boundary selection. Retain the path and language used for an applied layout; choose a deterministic active-document representative for legacy content lacking provenance. Preserve ordinary default-path behavior rather than adding a new canonicalization algorithm. Source: src/ingestion/chunker.ts, src/ingestion/sync.ts, src/ingestion/record-container.ts.
- Existing upsertChunks removes changed or vanished chunk rows and their vector owners while preserving unchanged rows. Existing withTransaction already supports asynchronous, nested SQLite operations and wraps successful file/record persistence. Reuse those mechanisms for the policy-token check, layout, FTS, and applied marker. Verify both legacy and active vector-variant retrieval paths. Source: src/store/sqlite/adapter.ts, src/store/vector/variants.ts.
- SDK update calls the sync service directly, while CLI/MCP paths also use write leases. A store-level target generation check is needed to reject stale clients and obsolete writes consistently; a lease-only guard would miss SDK callers. Source: src/sdk/client.ts, src/cli/commands/update.ts, src/mcp/tools/sync.ts.
- Database schema version participates in saved Capsule/index fingerprints and verifier inputs. A trial migration changed those inputs and failed the existing frozen Ask parity test, even with unchanged chunks. Use existing schema_meta keys for the index target and each mirror's applied policy/provenance; add no migration. Legacy missing metadata means defaults without backfill. Empty applied content gets an explicit marker; orphan cleanup removes its metadata when content is collected. Source: src/core/context-evidence.ts, test/pipeline/ask-hydration.test.ts, src/store/sqlite/chunking-policy.ts.
- Status is shared across CLI, SDK, MCP and REST. Add one consistent projection and update its JSON schema; retain the active-vector embedding readiness semantics. Reading status must not claim a target or perform work. Source: src/store/types.ts, src/store/sqlite/adapter.ts, src/cli/commands/status.ts, src/mcp/tools/status.ts, src/sdk/client.ts, spec/output-schemas/status.schema.json.
- A named index selects a different database, while configuration remains separately selected. Reproducibility examples need both a distinct index and an explicit configuration file per policy. Source: src/cli/commands/shared.ts, src/app/constants.ts.
- Lexical BM25 indexes the complete canonical document, so changing chunk size alone can leave its ranking unchanged. Chunk boundaries affect semantic retrieval and evidence spans; experiments should distinguish these measures. Source: src/store/sqlite/adapter.ts (rebuildFtsForHash).

## Verification evidence and remaining checks

- Source baseline is commit 815d4875. A synthetic corpus of 75 files produced 289 chunks, including English/German/French prose, duplicate content, an empty document, and TypeScript. Seven repeat CLI syncs preserved document/chunk/timestamp snapshots exactly; their median elapsed time was 0.500537923 seconds. This is a local comparison baseline, not a latency guarantee.
- Retained baseline files are under /tmp/gno-fn166-compatibility; the generator is /tmp/gno-fn166-baseline.py. Snapshot SHA-256 values are 8e64ab6e7abb184af95b468bc11518efd429a9cacdfc7c7d9e342de08c87281f for documents and 8b2d4af0d2f49ad44ce48aea89ba7b2dea8864ef7a74d56095da09f26b58ea02 for chunks. Four lexical result sets are retained. This baseline has no embeddings; embedding preservation still requires explicit evidence.
- Pre-change configuration/store checks passed 131 tests with 501 assertions. The log is /tmp/fn166-task1-baseline.log. No implementation code landed from the cancelled bridge.
- Exercise legacy upgrade with zero chunker/converter/embedding calls; explicit defaults and partial config; default-to-custom-to-default; duplicate targeted sync; empty mirrors; code/language provenance; record imports; SDK/resident parity; stale concurrent clients; failed FTS/layout rollback; unavailable original sources; and repeated-policy vector preservation.
- Drive real CLI, SDK, MCP and REST commands against isolated data/config/cache roots. Capture status before a policy claim, after partial work, after layout completion, and after embedding. Retain command outputs and observed index state.
- User documentation belongs in docs and the hosted gno.sh repository. Its configuration, CLI, API, MCP and SDK pages derive HTML and Markdown from src/lib/gno-docs.tsx. Verify local desktop/mobile pages, navigation and copy controls, then reverify the changed production pages after deployment. Leave the retired in-repo website untouched.
- Bun 1.4.2 is pinned by the repository/CI. The host default 1.3.14 cannot read the current lockfile; use a matching runtime. Frozen installation succeeded with isolated Bun 1.4.2. The pinned embeddinggemma package-smoke model is available and SHA-256 verified.
- The autoresearch experiment is gmickel/autoresearch-experiments, gno-skill directory. The previously documented standalone checkout was absent here; the repository is available at ~/repos/autoresearch-experiments. Evaluate the candidate shipped skill, preserve the fixed evaluator/model and negative results, and do not overwrite current skill content with an older experiment copy.

## Quick commands

Run focused configuration, store, ingestion, status, and frozen Ask parity tests. Final gates are bun run lint:check, bun test, bun run docs:verify, bun run verify:clipper-package, bun run test:package, and the hybrid evaluation. Use Bun 1.4.2, matching CI. Validate the hosted documentation with its check, typecheck, test, build, and driven page checks before and after deployment.

## Resolved via Research
<!-- provenance: plan short research (repo-scout, spec-scout, memory-scout, docs-gap-scout, flow-gap-analyst) on 2026-09-12 -->

### docs-gap-scout

- Configuration, CLI, API, MCP, and SDK status documentation plus the hosted docs require updates. Source: docs/CONFIGURATION.md, docs/CLI.md, docs/API.md, docs/MCP.md, docs/SDK.md.
- Preserve the existing automatic chunker and document configuration as a later extension; the code-aware ADR is historical. Source: docs/adr/003-code-aware-chunking.md.

No relevant repository memory entry or blocking spec dependency was found. The existing-path retrieval-quality effort and granular model-resolution effort remain separate; this feature does not alter their retrieval or model-selection contracts.

## Delivery evidence

- Implementation merged in gmickel/gno#233 at 5a574f24767a62ec9b5b0abc7f305404b00c5874. Hosted documentation merged in gmickel/gno.sh#64 at 45d196a97f5e93678fd86f0229030c662909fbb7.
- Final legacy comparison retained all 75 documents, 289 chunks, timestamps and 61 lexical results. Seven-repeat medians were 0.540s before and 0.525s after; a separate three-pair fresh-index check measured 0.694s before and 0.711s after (about 18ms additional work on 75 files). These are small synthetic local measurements.
- Real-model upgrade retained six vector variants/owners unchanged and repeated indexing embedded zero. The 128-token comparison produced 27 chunks versus six at defaults. Live MCP/SDK/REST status and search agreed.
- A real SIGTERM after one cached mirror left 73 mirrors pending. The next CLI invocation reported an interrupted lexical stage and completed those 73. Stale SDK writes were rejected without changing chunks and reopening recovered.
- Full suite: 5,303 passed with two existing skips. Skill evaluation: 47/47. Hybrid evaluation: 33 cases, 86%. Packed-package smoke and real-user state sentinel passed. Five hosted documentation pages passed desktop/mobile checks.
- The docs CI required a prerequisite repair: its Docker Hub MinIO image had disappeared. CI and Compose now use the same release from Quay, pinned to the verified manifest digest; integration checks remain enabled and passed.
- Coordinated release target: v2.3.0. Publication and production-site verification follow the repository release workflow; spec completion records merged implementation rather than a publication claim.
