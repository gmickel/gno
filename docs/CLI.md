---
title: CLI Reference
description: Command-line reference for GNO search, indexing, retrieval, graph, model, collection, and agent integration workflows.
keywords: gno cli, local search cli, hybrid search cli, semantic search command line, agent memory cli
---

# CLI Reference

Command-line guide for GNO's local knowledge engine and workspace tooling.

> **Full specification**: See [spec/cli.md](../spec/cli.md) for exhaustive command documentation.

![GNO CLI](../assets/screenshots/cli.jpg)

## Project-aware ranking

`search`, `vsearch`, `query`, `ask`, and `context build` derive a trusted local
project root from the current repository/worktree by default. A matching
collection receives one soft `+0.03` contribution:

```bash
gno query "deployment decision"
gno query "deployment decision" --project-root ../service-a
gno query "deployment decision" --project-root ../service-a --project-root ../shared
gno query "deployment decision" --no-project-affinity
```

Repeatable `--project-root` values replace cwd inference; they do not stack.
`--project-root` and `--no-project-affinity` are mutually exclusive. All
auxiliary ranking signals share the `±0.08` cap, filters remain hard, and a
base-score lead greater than the applied contribution still wins.
`--explain`/diagnose output exposes only redacted aliases and score receipts,
never raw roots.

## Quick Reference

| Command              | Description                                       |
| -------------------- | ------------------------------------------------- |
| `gno init`           | Initialize config and database                    |
| `gno setup`          | Add a folder and prove retrieval                  |
| `gno index`          | Full index (sync + embed)                         |
| `gno update`         | Sync files from disk (no embed)                   |
| `gno embed`          | Generate embeddings only                          |
| `gno search`         | BM25 full-text search                             |
| `gno vsearch`        | Vector similarity search                          |
| `gno query`          | Hybrid search (BM25 + vector)                     |
| `gno bench`          | Benchmark retrieval fixtures                      |
| `gno ask`            | Search with AI answer                             |
| `gno get`            | Retrieve document content                         |
| `gno request-status` | Check a write request ID before retrying          |
| `gno ls`             | List indexed documents                            |
| `gno daemon`         | Headless continuous indexing                      |
| `gno links`          | List outgoing links from document                 |
| `gno backlinks`      | List documents linking to target                  |
| `gno similar`        | Find semantically similar docs                    |
| `gno graph`          | Export knowledge graph                            |
| `gno audit`          | Read-only workspace integrity audit               |
| `gno serve`          | Start web UI server                               |
| `gno mcp`            | Start MCP server for AI clients                   |
| `gno models`         | Manage models (list, pull, use)                   |
| `gno skill`          | Install GNO skill for AI agents                   |
| `gno agents`         | Manage GNO block in harness files                 |
| `gno tags`           | Manage document tags                              |
| `gno sessions`       | Import agent sessions (manual; opt-in automation) |
| `gno completion`     | Shell tab completion                              |
| `gno vec`            | Vector index maintenance                          |
| `gno peek`           | Cheap counts, backlog, recent, serve              |
| `gno doctor`         | Check system health                               |

## Global Flags

All commands accept:

```
--index <name>    Use alternate index (default: "default")
--config <path>   Override config file path
--no-color        Disable colored output
--no-pager        Disable automatic paging of long output
--verbose         Enable verbose logging
--yes             Non-interactive mode
--offline         Use cached models only (no auto-download)
--skill           Output SKILL.md for agent discovery and exit
```

Index names use 1–64 UTF-16 code units drawn from Unicode letters, marks,
numbers, internal ASCII spaces, `.`, `_`, or `-`. They must start with a letter
or number, cannot end with a space or `.`, and cannot contain `..`. Absolute
paths, path separators, controls, and platform-invalid punctuation are rejected.
Case and canonically equivalent Unicode spellings share one NFC/case-folded
identity. That identity may use at most 242 UTF-8 bytes, keeping the complete
`index-<identity>.sqlite` filename within the portable 255-byte component limit.

**Pager**: Long output is automatically piped through a pager when in terminal mode. Uses `$PAGER` if set, otherwise `less -R` on Unix or GNO's in-process less-compatible pager on Windows. The Windows pager supports backward scrolling and search without requiring an external binary. Disable with `--no-pager`.

**Offline mode**: Use `--offline` or set `HF_HUB_OFFLINE=1` to prevent auto-downloading models. Set `GNO_NO_AUTO_DOWNLOAD=1` to disable auto-download while still allowing explicit `gno models pull`.

**GPU backend selection**: Set `GNO_LLAMA_GPU` to choose the local
`node-llama-cpp` backend. `GNO_LLAMA_GPU` wins over the compatibility alias
`NODE_LLAMA_CPP_GPU`.

```bash
GNO_LLAMA_GPU=metal gno embed --yes
GNO_LLAMA_GPU=false gno doctor --json
```

Accepted values: `auto`, `metal`, `vulkan`, `cuda`, or CPU-only values
`false`, `off`, `none`, `disable`, `disabled`, `0`. Invalid values warn once
and use `auto`.

**Vector identity**: Changing `GNO_LLAMA_GPU`, the Bun version, the
`node-llama-cpp` version or the CPU thread count does not start a new vector
partition. A partition is keyed on the embedding model weights, formatter,
dimensions, context size and truncation policy; runtime details are recorded as
provenance. The first time a runtime meets an existing partition, GNO re-embeds
up to 8 stored chunks and compares them with the stored vectors. If every
sampled chunk reaches cosine 0.99, the runtime reuses the partition and resumes
its backlog. The verdict is cached per partition and runtime, so the check runs
once. A runtime below the threshold is incompatible: its queries use lexical
retrieval only with a `vector_runtime_incompatible` notice, and `gno embed`
refuses to build a separate partition until you confirm it. See
[Troubleshooting](TROUBLESHOOTING.md#switching-backend-or-bun-version).

GNO uses prebuilt `node-llama-cpp` backends by default. Set
`GNO_LLAMA_BUILD=autoAttempt` only if you intentionally want to allow local
source builds. Backend initialization is capped by `GNO_LLAMA_INIT_TIMEOUT_MS`
when set, otherwise 30 seconds.

> **Note:** the first CPU-only run may build or download a separate CPU backend
> if you only have GPU-backed binaries cached. Use the second run for timing.

**Output format flags** (`--json`, `--files`, `--csv`, `--md`, `--xml`) are per-command.
See [spec/cli.md](../spec/cli.md#output-format-support-matrix) for which commands support which formats.

## Verified Folder Setup

`gno setup` is the fastest safe path from a local folder to a proven searchable
collection:

```bash
gno setup ~/notes
gno setup ~/notes --name notes --exclude .env --exclude private
gno --offline setup ~/notes
gno setup ~/notes --no-semantic
gno setup ~/notes --connector codex-skill
gno setup ~/notes --connector cursor-mcp --connector codex-skill
gno setup . --apply-profile
gno setup ~/notes --json
```

The command creates or reuses the collection, synchronizes the lexical index,
and runs a corpus-derived BM25 query. It reports success only when that query
returns an exact `gno://` result URI. Rerunning the same canonical folder is
idempotent: it reuses the collection and resumes from the durable local setup
receipt.

Setup checks for the nearest `.gno/index.yml` before its folder transaction.
Plain setup prints profile preview/apply guidance but never applies it
implicitly. `--apply-profile` explicitly uses the lock-safe, create/update-only
profile apply path, then proves the profile-declared collection root and name.
Nested invocations do not create a duplicate subdirectory collection. Missing
or invalid profiles keep ordinary setup usable and are reported as optional
follow-up. See
[Project-Local Retrieval Profiles](guides/project-profiles.md).
For a valid profile, `--apply-profile` cannot be combined with explicit
`--name` or `--exclude`; the command fails before config or index mutation.
After a valid profile is discovered, apply is fail-closed: a failed, thrown, or
incomplete apply aborts before ordinary setup or connector work. A profile
inspection transport failure aborts before apply and preserves existing
config/index/store state. A late apply failure may leave resumable,
create/update-only state; rerun `gno profile apply` for the detailed diagnostic
before retrying setup.

`--exclude` is repeatable and literal; it is not a comma-separated list. If GNO
finds likely env files, credentials, or private keys, terminal use asks once
with a default of No. `--authorize-secret-risk` is the only pre-authorization.
`--yes`, JSON mode, non-terminal input, decline, and EOF never authorize likely
secrets.

After lexical proof, semantic indexing starts in a detached one-shot process.
The command returns immediately without starting or contacting `gno serve`,
`gno daemon`, MCP, or another resident process. Its private receipt records
scheduled/running/completed/failed/pending/skipped state and the exact
foreground fallback command. A live worker remains authoritative until it
exits, even when a rerun requests different semantic options, so its completion
receipt cannot be stranded. Model download, partial embedding, vector-sync, or
worker-launch failures do not invalidate proven lexical search:

```bash
# Printed in the setup result when background semantic work needs attention
gno --index default --config /path/to/index.yml embed notes
```

Use `--no-semantic` to record semantic work as skipped. Use `--json` for one
closed result on stdout; progress is suppressed. Without `--connector`, the
payload remains the unchanged `setup-command-result@1.0`. With one or more
explicit connector IDs, it is `setup-activation-result@1.0`, containing the
unchanged setup result plus bounded per-target install and verification state.
With `--apply-profile`, the outer `setup-profile-result@1.0` adds the closed
profile check/apply state around the unchanged setup result and connector list.
An absent/invalid profile uses `completed_with_actions` and `apply: null`.
Connector-mode argument or lexical failure still uses that outer schema with
`status: failed` and an empty connector list; the nested setup result and exit
code remain unchanged, and no connector action runs.

Supported connector IDs are `claude-code-skill`, `claude-desktop-mcp`,
`cursor-mcp`, `codex-skill`, `opencode-skill`, `openclaw-skill`, and
`hermes-skill`. Exact repeats dedupe. Existing entries are reused without
overwrite; missing entries use the read-only installer only after lexical
success. MCP targets run one small test retrieval. Skill targets report
`target_runtime_unverifiable`, because setup cannot safely execute the host
agent runtime. Connector follow-up keeps lexical setup successful and exit 0,
with `completed_with_actions` and bounded remediation. Direct setup remains
standalone and never attaches to a resident runtime.

Terminal progress is stderr-only, and `--quiet` suppresses it while preserving
the final result.

## Search Commands

### Private retrieval receipts

With `retrievalTraces.enabled: true`, successful `search`, `vsearch`, `query`,
`ask`, `get`, and `context build` calls print `Trace: <traceId>` to stderr.
Normal stdout—including JSON—is unchanged. Retrieval-only calls keep that
trace open so a later exact read can be linked:

```bash
gno query "deployment decision"
# stderr: Trace: <traceId>
gno get gno://work/decisions/deploy.md --from 40 -l 20 --trace-id <traceId>
```

Tracing disabled: no ID generation, fingerprint work, local receipt write, or
stderr receipt. See [Configuration](./CONFIGURATION.md#private-retrieval-traces).

### gno search

Full-text search using document-level BM25 with Snowball stemmer.

```bash
gno search "project deadlines"
gno search "error handling" -n 5
gno search "auth" --json
gno search "meeting" --files
gno search --query-file /run/user/1000/gno-recall/q.XXXX --json
printf '%s' "auth" | gno search --query-file - --json
gno search "deploy" -c work -c ops --json   # only these collections
```

**Document-level indexing**: Finds documents where terms appear anywhere, even across sections. "authentication JWT" matches docs with those terms in different parts.

**Snowball stemming**: "running" matches "run", "scored" matches "score", plurals match singulars.

**Lexical query rules**: `gno search` uses a small explicit FTS grammar:

- plain terms use prefix matching
- quoted phrases are supported: `"zero downtime deploy"`
- negation is supported only with at least one positive term: `dashboard -lag`
- hyphenated technical terms like `real-time`, `gpt-4`, and `DEC-0054` are handled intentionally
- malformed lexical syntax returns a validation error instead of leaking raw SQLite FTS errors

Keyword retrieval applies collection/path scope, caller allowlists, tags, modified-date bounds, category and author filters, managed-memory visibility, and whole-document exclusions before its ranked candidate limit. Higher-ranked ineligible documents cannot consume that window; fewer eligible matches still produce a short result. Documents whose title or filename matches the query are boosted so named documents rank first even when many other documents repeat those words in their bodies. Normalised scores are relative to the returned result set (min-max scaled to `0–1`), so ordinary body matches below a full name match can show scores near `0` and `--min-score` can drop them. Existing BM25 field weights, query syntax, and recency/project-affinity reranking are unchanged.

**Recency intent sorting**: Queries containing `latest`, `newest`, or `recent` are ordered newest-first using frontmatter date when present, falling back to file modified time.

Options:

- `--query-file <path>` - Read the query from a file (`-` reads stdin). Keeps the query off argv. Do not also pass a positional query.
- `-n, --limit <n>` - Limit results (default: 5; 20 with --json/--files)
- `--min-score <n>` - Minimum score threshold (0-1)
- `-c, --collection <name>` - Filter to a collection; repeat to search several (`-c work -c notes`, up to 256). The filter applies before the result limit, and `--json` lists them in `meta.collections`
- `--full` - Show full document content (not just snippet)
- `--line-numbers` - Show line numbers in snippets
- `--lang <code>` - Filter by detected language in code blocks
- `--since <date>` - Modified-at lower bound (ISO date/time or token like `today`, `last week`, `recent`)
- `--until <date>` - Modified-at upper bound (ISO date/time or token)
- `--category <values>` - Require matching category/content type (comma-separated)
- `--author <text>` - Author contains text (case-insensitive)
- `--intent <text>` - Disambiguating context for ambiguous queries; steers snippet selection without searching on this text
- `--exclude <values>` - Exclude docs containing any comma-separated term in title/path/body
- `--tags-all <tags>` - Filter: docs must have ALL tags (comma-separated)
- `--tags-any <tags>` - Filter: docs must have ANY tag (comma-separated)

Examples:

```bash
gno search '"zero downtime deploy"'
gno search 'dashboard -lag'
gno search 'DEC-0054'
```

JSON results include a top-level `line` anchor when the matching chunk is known.
`--json` also includes `results[].source.absPath` when the hit is a resolvable
file-backed document (collection root + relative path). There is no `--source`
flag. If `absPath` is absent, show the URI tail and do not offer file-open for
that row.

Default snippets skip a leading YAML frontmatter fence and prefer document
prose. `gno search` takes each snippet from the chunk that best covers the
query terms, highlights the terms with `<mark>`, and reports that chunk's lines
in `snippetRange`. When the snippet window is frontmatter-dominated, GNO falls
back to the stripped chunk prose. `line` and `snippetRange.startLine` follow that trimmed
display range. `--full` and `--line-numbers` still emit the raw source. This
display cleaning applies to `gno search`, `gno vsearch`, and `gno query`.
For non-default indexes, emitted `gno://` URIs include output-only index
metadata, e.g. `gno://docs/api.md?index=research`; readers such as `gno get`
can round-trip that URI back to the named index.

### gno vsearch

Semantic similarity search using vector embeddings with contextual chunking.

```bash
gno vsearch "how to handle errors gracefully"
gno vsearch "authentication best practices" --json
```

**Contextual embeddings**: Each chunk is embedded with its document title prepended, helping the model distinguish context (e.g., "configuration" in React vs database docs).

Same options as `gno search`, including temporal/category/author and tag filters. Requires embed model.

If sqlite-vec cannot load at runtime, `gno vsearch` fails with the preserved
load/probe reason and a `gno doctor` recovery hint. BM25 search continues to
work; `gno query` degrades to BM25-only and includes the vector reason in
`--explain`.

If `--intent` is provided, vector search uses it only to steer snippet selection toward the intended interpretation. It is not embedded or searched directly.

### gno query

Hybrid search combining BM25 and vector results. This is the recommended search command for most use cases.

```bash
gno query "database optimization"
gno query --query-file /run/user/1000/gno-recall/q.XXXX --json
gno query "API design patterns" --explain
gno query "auth" --fast              # First try for questions: ~2s one-off, ~0.2s resident
gno query "auth" --thorough          # Full pipeline: ~5-8s
gno query "auth" --tags-all work,backend   # Filter by tags
gno query "performance" --intent "web performance and latency"
gno query "auth" --no-graph          # Disable graph-neighbor candidates
gno query "auth" -c work -c notes     # Search only these collections
gno query diagnose "Alice Acme" --target gno://notes/people/alice.md --json
gno query "auth flow" --query-mode term:"jwt refresh token" --query-mode intent:"how refresh token rotation works"
gno query $'auth flow\nterm: "refresh token"\nintent: token rotation'
```

**Search modes**:

Timings below were measured on a 17.6k-chunk index with an RTX 4090. A one-off
CLI call includes loading its models; through MCP or `gno serve` the models stay
loaded ("resident"). CPU-only machines are slower.

- **Default** (~6s one-off, ~2-3s resident on slim): Preset-aware balanced mode. On `slim` / `slim-tuned`, uses expansion + reranking; on larger presets, keeps reranking on and expansion off by default.
- `--fast` (~2s one-off, ~0.2s resident): Skip query expansion and reranking. Use first for natural-language questions; run the default mode when it misses.
- `--thorough` (~7s one-off): Expansion + reranking with a wider candidate pool. Best recall.

**Pipeline features**:

- **Strong signal detection**: Skips expensive LLM expansion when BM25 has confident match
- **2× weight for original query**: Prevents dilution by LLM-generated variants
- **Tiered top-rank bonus**: +0.05 for #1, +0.02 for #2-3
- **Graph-aware expansion**: Adds capped one-hop wiki/markdown neighbors from top seeds; explicit links outrank inferred or ambiguous matches
- **Chunk-level reranking**: Best chunk per doc (4K max) for 25× faster reranking
- **Lexical top-hit protection**: Preserves original BM25 #1 exact hits against rerank-only demotion
- **Bounded content-type ranking**: One configured `searchBoost` contributes at
  most `±0.05`, composes with project affinity under the shared `±0.08` cap,
  and enters hybrid scoring before rerank blending without widening candidates

Additional options:

- `--query-file <path>` - Same as `gno search`. Invalid with a positional query and invalid on `query diagnose`.
- `--fast` - Skip query expansion and reranking (fastest; ~2s one-off, ~0.2s resident)
- `--thorough` - Use the widest retrieval/rerank budget (slower, best recall)
- `--no-expand` - Disable query expansion
- `--no-rerank` - Disable cross-encoder reranking
- `--graph` - Explicitly enable the default bounded one-hop graph neighbor expansion
- `--no-graph` - Disable graph neighbor expansion
- `--intent <text>` - Disambiguating context for ambiguous queries. Steers expansion, rerank chunk/snippet choice, and disables strong-signal bypass, but is not searched directly.
- `--exclude <values>` - Hard-prune docs containing any comma-separated term in title/path/body
- `-C, --candidate-limit <n>` - Max candidates passed to reranking (default: 20)
- `--query-mode <mode:text>` - Structured expansion hints; repeat for multiple entries. Modes: `term`, `intent`, `hyde`
- `--explain` - Show detailed scoring breakdown (to stderr)
- `--since <date>` - Modified-at lower bound (ISO date/time or token)
- `--until <date>` - Modified-at upper bound (ISO date/time or token)
- `--category <values>` - Require matching category/content type
- `--author <text>` - Author contains text (case-insensitive)
- `--tags-all <tags>` - Filter: docs must have ALL tags
- `--tags-any <tags>` - Filter: docs must have ANY tag

**Target diagnostics**:

`gno query diagnose "<query>" --target <doc>` runs the query with an opt-in
trace and reports whether the target document appears at each retrieval stage.
The JSON payload uses the closed `query-diagnose.schema.json` contract.
Requests without active auxiliary metadata retain the exact legacy
`schemaVersion: "1.0"` shape; the unchanged closed v1 contract remains
available as `query-diagnose-v1.schema.json`. When a trusted
cwd or `--project-root` is resolved, the payload uses `schemaVersion: "1.1"`
and requires closed, redacted `affinity` metadata, including `matched: false`
when the trusted root does not match the target collection. An active
content-type boost uses v1.2 and adds the complete bounded score receipt and
full ranking-rules fingerprint. The payload also
includes `target.status`
(`not_found|inactive|no_indexed_content|filtered_out|diagnosed`), per-stage
`present/rank/score/survived/dropReason`, typed metadata, graph hints, and the
chunk/line selected for the target. In BM25-only mode, vector/rerank stages are
reported as skipped while fusion remains active with `sourceCount: 1`.

A target document appearing in diagnosis is not proof that the answer-bearing
passage reached the final context. Inspect the selected lines with `gno get`;
for a question requiring multiple sources, retrieve and cite each required
passage. If an expected source is missing, diagnose that target before changing
filters or retrying. Capsule gaps and omissions can expose a bounded handoff's
limits, but neither a result count nor verified claim support proves that the
corpus contains every relevant source. State missing evidence or abstain instead
of treating a partial answer as complete.

**Migration notes (retrieval v2):**

- Existing calls keep working (`gno query "..."`, `--fast`, `--thorough`, `--no-expand`, `--no-rerank`).
- `--intent` is orthogonal to `--query-mode`: intent steers scoring/prompting, while query modes inject caller-provided retrieval expansions.
- `--query-mode` is opt-in for explicit intent control and replaces generated expansion for that query.
- Graph-neighbor expansion is on by default in balanced and thorough retrieval. Pass `--no-graph` for pure BM25/vector retrieval; `--fast` also skips graph expansion. The query resolves only outgoing links and backlinks touching the top seeds; semantic similarity stays in the vector stage. If graph data is unavailable, query falls back to the normal BM25/vector path.
- Use `term` for exact lexical constraints, `intent` for semantic reformulations, and `hyde` for one hypothetical answer passage.
- Multi-line structured query documents are also supported. See [Structured Query Syntax](./SYNTAX.md).
- In terminal output, `gno search`, `gno vsearch`, and `gno query` can wrap the visible `gno://...` URI in an OSC 8 hyperlink when stdout is a TTY. Configure the target with `editorUriTemplate` in `~/.config/gno/index.yml` or override it with `GNO_EDITOR_URI_TEMPLATE`. Env override wins. If unset, GNO falls back to `file://` links using absolute paths when available.

```bash
# Existing call (still valid)
gno query "auth flow" --thorough

# Retrieval v2 structured call
gno query "auth flow" \
  --query-mode term:"jwt refresh token -oauth1" \
  --query-mode intent:"how refresh token rotation works" \
  --query-mode hyde:"Refresh tokens rotate on each use and previous tokens are revoked."

# Multi-line structured query document
gno query $'auth flow\nterm: "refresh token" -oauth1\nintent: how refresh token rotation works\nhyde: Refresh tokens rotate on each use and previous tokens are revoked.'
```

The `--explain` flag outputs:

- BM25 scores per result
- Vector similarity scores
- RRF fusion scores (with variant weights)
- `skipped_strong` indicator if expansion was skipped
- Rerank scores (if enabled)
- Final blended scores
- Content-type factor, raw/capped contribution, shared auxiliary cap, final
  score, rule source, and ranking fingerprint when active
- Per-stage timing breakdown (`lang`, `expansion`, `bm25`, `vector`, `fusion`, `rerank`, `assembly`, `total`)
- Vector search route (`exact-sql`, `exact-vec0`, or `coarse-bit`), in-scope mirror row count (`N`), and for two-stage queries `coarseK` and `rescored` variant count
- Fallback/counter summary (`fallbacks=...`, cache counters for expansion/rerank)

See [How Search Works](HOW-SEARCH-WORKS.md) for details on the scoring pipeline.

### gno bench

Run a retrieval benchmark fixture against the current index.

```bash
gno bench docs/examples/bench-fixture.json
gno bench bench.json --mode bm25 --mode no-rerank --json
gno bench bench.json --top-k 5 --candidate-limit 40
```

Fixtures are JSON (`version: 1`) with `queries`, expected documents/URIs, optional `collection`, optional `modes`, and optional graded `judgments`.

Mode aliases:

- `bm25`
- `vector`
- `hybrid`
- `fast`
- `no-rerank`
- `thorough`

Output reports Precision@K, Recall@K, F1@K, MRR, nDCG@K, and latency summaries per mode. See [spec/bench-fixture.schema.json](../spec/bench-fixture.schema.json) and [bench-result.schema.json](../spec/output-schemas/bench-result.schema.json).

### gno ask

Search and optionally generate an AI answer. Combines retrieval with optional LLM-generated response.

```bash
gno ask "what is the project goal"
gno ask "summarize the auth discussion" --answer
gno ask "summarize the auth discussion" --verify
gno ask "summarize the auth discussion" --verify --explain
gno ask "explain the auth flow" --answer --show-sources
gno ask "explain the auth flow" --verify --show-sources
gno ask "quick lookup" --fast            # Fastest retrieval
gno ask "complex topic" --thorough       # Best recall
gno ask "pure vector/lexical" --no-graph  # Skip graph expansion
gno ask "performance" --intent "web latency and vitals"
gno ask "performance" --query-mode term:"web performance budgets" --query-mode intent:"latency and vitals" --no-answer
gno ask $'term: web performance budgets\nintent: latency and vitals' --no-answer
```

**Full-document context**: When `--answer` is used, GNO passes complete document content to the generation model, not truncated snippets. This ensures the LLM sees tables, code examples, and full context needed for accurate answers.

**Adaptive source selection**: `gno ask --answer` picks context sources using relevance + query coverage + facet coverage (instead of fixed top-N). Comparison queries (`vs`, `compare`, `difference`) force at least two competing sources when available.

**Verified synthesis**: `gno ask --verify` is an explicit closed-evidence mode.
It builds one token- and byte-budgeted Context Capsule, generates only from
retained Capsule sections, and classifies every substantive claim as
`supported`, `contradicted`, `insufficient`, or `uncertain`. GNO returns a
verified answer only when substantive-claim support coverage is exactly 100%;
otherwise it withholds the answer and reports abstention. Citations retain exact
Capsule evidence IDs, URIs, and line spans. `--show-sources` lists the Capsule
evidence used by the verifier.

The semantic verifier fails closed. An unavailable, incapable, failed, or
malformed verifier cannot turn a claim into supported evidence; unresolved
claims become uncertain and the answer abstains. A claim that quotes its
source (in double or single quotes, even a single word) must quote it exactly,
apart from whitespace, quote style and letter case; otherwise the claim is `uncertain`
with `rationaleCode: "quote_not_in_evidence"`, whatever the semantic judge
says, and the answer abstains. Verified synthesis also checks
the retained evidence's source and mirror freshness before trusting a support
judgment.

`--verify` is a support classification against one closed Capsule, not a
general factual guarantee. It cannot prove that the corpus is complete or that
the underlying sources are true. Plain `gno ask`, `--no-answer`, and the
existing `--answer` full-document workflow remain compatible and unchanged.
Balanced and thorough Ask retrieval uses bounded graph expansion by default;
`--no-graph` and `--fast` skip it.

**Configured guidance**: Structured `search`, `vsearch`, `query`, and `ask`
results may include `context`. It contains matching user configuration ordered
global → collection → broad-to-specific path prefix while preserving the
source's exact `uri` and `docid`. Ask treats this guidance as trusted
configuration in a prompt section separate from untrusted retrieved content.

**Preset requirement**: For documents with markdown tables or structured data, use the `quality` preset (`gno models use quality`). Smaller models cannot reliably parse tabular content. This only applies to standalone `--answer` usage. When AI agents (Claude Code, Codex) call GNO via MCP/skill/CLI, they handle answer generation.

Options:

- `--fast` - Skip expansion and reranking (fastest)
- `--thorough` - Enable query expansion (slower, better recall)
- `--intent <text>` - Disambiguating context for ambiguous questions without searching on that text
- `--exclude <values>` - Hard-prune docs containing any comma-separated term in title/path/body
- `--explain` - Include the same retrieval scoring component used by query;
  structured output places it under `meta.explain`
- `--query-mode <mode:text>` - Structured expansion hints; repeat for multiple entries. Modes: `term`, `intent`, `hyde`
- Multi-line structured query documents are also supported. See [Structured Query Syntax](./SYNTAX.md).
- `-C, --candidate-limit <n>` - Max candidates passed to reranking (default: 20)
- `--answer` - Generate grounded AI answer (requires gen model)
- `--verify` - Generate against a closed Capsule and abstain unless every substantive claim is supported
- `--no-answer` - Force retrieval-only output
- `--max-answer-tokens <n>` - Limit answer length
- `--context-budget-tokens <n>` - Verified Capsule token budget
- `--context-budget-bytes <n>` - Verified Capsule byte budget
- `--show-sources` - Show all retrieved sources, not just cited ones
- `-n, --limit <n>` - Max source results
- `--since <date>` - Modified-at lower bound (ISO date/time or token)
- `--until <date>` - Modified-at upper bound (ISO date/time or token)
- `--category <values>` - Require matching category/content type
- `--author <text>` - Author contains text (case-insensitive)

JSON output includes `meta.answerContext` with selected/dropped source explain details.
JSON output also includes `meta.queryModes` when structured query modes are supplied.

- `-c, --collection <name>` - Filter by collection
- `--lang <code>` - Language hint (BCP-47)
- `--tags-all <tags>` - Filter: docs must have ALL tags
- `--tags-any <tags>` - Filter: docs must have ANY tag

## Capture Commands

### gno capture

Capture a note into an editable collection with structured provenance.

```bash
gno capture "thought to remember"
gno capture --stdin --collection notes --preset source-summary --tags inbox,gno
gno capture --file ./clip.md --source-url https://example.com --source-kind web --json
gno capture "meeting note" --quiet
```

Content source modes are mutually exclusive: inline argument, `--stdin`, or
`--file`. Content is required unless `--preset` can scaffold a non-empty note.
All capture inputs must be text; binary-like file/stdin content is rejected
before writing.

Preset IDs: `blank`, `project-note`, `research-note`, `decision-note`,
`prompt-pattern`, `source-summary`, `idea-original`, `person`,
`company-project`, `meeting`.

Second-brain presets use a synthesis/timeline pattern: keep the current
assessment above `## Timeline`, then place dated evidence below it. Use
`idea-original` for exact idea phrasing and related concepts, `person` for
relationship and current-state notes, `company-project` for organizations or
active workstreams, and `meeting` when transcript, raw notes, and action items
should live below the analysis.

Path behavior:

- `--path` writes to an explicit relative path.
- `--folder` and `--title` create a safe markdown path.
- With no path, folder, or title, GNO writes to
  `inbox/YYYY-MM-DD/capture-<body-hash>.md` using UTC capture time.
- `--collision-policy` accepts `error`, `open_existing`, or
  `create_with_suffix`.
- Collision checks include indexed documents and disk-only files.
- Capture writes use exclusive create semantics so a late-arriving file fails
  instead of being replaced.

Provenance flags write structured `source:` frontmatter. `--source-date` maps to
`source.observedAt`; `--source-id` maps to `source.externalId`. `--json` returns
the shared capture receipt with write, sync, and embed status; quiet mode prints
only the URI.

Browser-clip receipts extend that same contract with optional normalized source
fields and closed `source.browserClip` provenance: extraction mode, exact
selection when applicable, extraction/final hashes, deterministic clip/preview
digests, browser metadata, capture time, and bounded warnings. Existing CLI
capture inputs are unchanged. A browser clip using `open_existing` opens only a
note with the same stored `clipIdentity`; missing or different provenance is an
explicit conflict. `create_with_suffix` creates a distinct note.

Capture plans and writes the note under the shared write lease, like MCP and
REST capture; a lease held by another writer past the wait window returns the
busy error and writes nothing. If the note is written but lexical sync fails,
the command still succeeds with `sync.status: "failed"` and `sync.error`; run
`gno update` to index it. `open_existing` on a file that is not indexed yet
returns `sync.status: "skipped"`.

`--request-id <id>` makes a retry after lost output safe: rerun the exact same
command with the same ID. With an ID, a sync failure is an error and the
request stays pending until a retry finishes it. See
[Retries and Request IDs](guides/retries-and-request-ids.md).

```bash
id=$(uuidgen)
gno capture "Release moves to Friday" --collection notes --request-id "$id" --json
gno request-status "$id"
```

### gno request-status

Check whether a request ID sent with `gno capture`, `gno remember`, or a Web
UI/REST document save is `committed`, `pending`, `expired`, or `not_found`
before retrying it.

```bash
gno request-status 0f8e5c1a-3c1e-4d0b-9a57-2f4f3b8f2c11
gno request-status 0f8e5c1a-3c1e-4d0b-9a57-2f4f3b8f2c11 --json
```

The output is a content-free pointer followed by the next step to take. Honors
`--index`. Request ID errors carry their `REQUEST_*` code in the JSON error
envelope's `details.requestCode`. Statuses, codes with their exit codes, and
what to do for each are in
[Retries and Request IDs](guides/retries-and-request-ids.md).

## Memory Commands

`gno remember` and `gno recall` store and retrieve single facts in a
memory-managed collection (a collection with `memoryManaged: true` in the
config). Every call names explicit scopes; there is no implicit global scope.
Both commands call the core memory service, which takes the shared write lease
itself.

### gno remember

```bash
gno remember "Prod deploys from main only" --scope project:gno            # candidates only, no write
gno remember "Prod deploys from main only" --scope project:gno --add      # write a new fact
gno remember "Prod deploys from release/*" --scope project:gno \
  --supersede gno://memory/facts/... --predecessor-hash <hash> --json     # replace a fact
gno remember "..." --scope family --scope shared --collection memory --add
```

- `--scope <scope>` is required and repeatable (up to 8). Missing scope exits 1
  with a message naming the flag.
- `--collection <name>` may be omitted when exactly one memory-managed
  collection is configured. Other collections are refused with a message that
  names the `memoryManaged` flag.
- Without a decision, `remember` searches the same scopes for likely matches
  and returns them without writing (`outcome: "candidates"`). Decide with
  `--add` (or `--decision add`) for a new fact, or `--supersede <uri>` (or
  `--decision supersede --predecessor <uri>`) plus `--predecessor-hash <hash>`
  to replace one. An exact duplicate returns the existing record.
- Supersede is verified under the write lease: a second writer racing on the
  same predecessor exits 4 (`MEMORY_SUPERSEDE_CONFLICT`); recall the current
  fact and decide again.
- `--receipt <path>` (a saved `gno recall --json` output) fences replays of
  recalled spans; `--derived-from gno://...` declares GNO-derived origin and is
  rejected. Paraphrases without either cannot be fenced.
- `--source <text>` records free-text evidence with the fact; it is stored in
  the fact frontmatter and returned as `source` on the record in every result.
- `--caller` / `--session` default to `$GNO_MEMORY_CALLER` / `$GNO_MEMORY_SESSION`,
  then `cli:<user>` / `ppid:<parent pid>`.
- Success means the file exists and lexical sync completed: the fact is
  retrievable before the command returns. `--json` prints the shared result
  (`outcome`, `record`, `absPath`, `sync`, `matching`).
- `--request-id <id>` (with `--add` or `--supersede`) makes a retry safe; see
  [`gno request-status`](#gno-request-status) and
  [Retries and Request IDs](guides/retries-and-request-ids.md).

### gno recall

```bash
gno recall "deploy branch" --scope project:gno
gno recall "kindergarten" --scope family --max-facts 3 --max-tokens 256 --json
```

- Returns only current facts (superseded ones are excluded inside the query),
  at most `--max-facts` (default 8) under `--max-tokens` (default 512).
- Each fact carries its `gno://` URI, text, scopes, identity, `contentHash`,
  and egress lineage; the response includes a content-free receipt (caller,
  session, memory ids, span hashes, digest) to hand back to `remember --receipt`.
- Retrieval is BM25 plus vectors when the embedding model is already cached
  (`Retrieval: hybrid`); otherwise lexical with the reason. Recall never
  downloads a model.
- The lexical leg drops question words, so a question such as
  `gno recall "which branch does the canary deploy from?"` matches facts on
  their content words. Facts with every content word rank first; when none
  has them all, facts sharing any content word are returned, best match
  first.
- An empty result exits 0 with a hint that says why: nothing stored in scope
  (`No memories in scope yet. Store one with: gno remember ...`), nothing in
  scope matched (`No memories in scope matched this query. ...`), or the
  matches did not fit `--max-tokens`.

## Session Commands

`gno sessions` discovers local agent session stores and imports selected
conversations into a dedicated session archive: one config file carrying a
`sessions` block, paired with one named index. Nothing is imported, watched,
or scheduled unless you run a command or explicitly enable
[automation](SESSIONS.md#automation-opt-in) for a profile. The full guide, including the support
matrix, redaction, receipts, and recovery, is [Agent Sessions](SESSIONS.md).

Every subcommand except `discover` needs the archive pair on the command line:

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions <subcommand>
```

The pair is enforced before every `gno` command, not only `sessions` (exit 1,
`SESSIONS_BINDING_MISMATCH`; see
[archive binding](SESSIONS.md#archive-binding-one-config-one-index)), so your
curated `gno update` and `gno search` never touch the archive.

### gno sessions discover

```bash
gno sessions                 # same as discover
gno sessions discover --json
```

Previews the supported local roots (`$CODEX_HOME/sessions` or
`~/.codex/sessions`; `~/.claude/projects` and `$CLAUDE_CONFIG_DIR/projects`;
`$OPENCLAW_STATE_DIR` or `~/.openclaw`; `$HERMES_HOME` or `~/.hermes`) with
unit counts, sizes, and sampled format versions. Never imports and needs no
archive.

### gno sessions init

```bash
gno --config ~/gno-sessions/archive.yml --index sessions \
  sessions init --archive ~/gno-sessions/archive --collection sessions-work
```

| Option                | Description                                          |
| --------------------- | ---------------------------------------------------- |
| `--archive <dir>`     | Absolute archive root, outside GNO's own directories |
| `--collection <name>` | Archive collection to create                         |
| `--json`              | JSON output                                          |

Creates or extends the archive config (idempotent) and records the binding in
the named index. The refusal rules (default config, `default` index, reused
index, archive root placement) are in
[archive binding](SESSIONS.md#archive-binding-one-config-one-index) and
[where to put it](SESSIONS.md#where-to-put-it).

### gno sessions source add / remove

```bash
gno --config ~/gno-sessions/archive.yml --index sessions \
  sessions source add codex --harness codex --path ~/.codex/sessions \
  --collection sessions-work --project ~/work/api=sessions-api
gno --config ~/gno-sessions/archive.yml --index sessions sessions source remove codex
```

| Option                          | Description                                                      |
| ------------------------------- | ---------------------------------------------------------------- |
| `<id>`                          | Source ID: lowercase letters, digits, `-`, `_` (1-64)            |
| `--harness <harness>`           | `codex`, `claude-code`, `openclaw`, or `hermes`                  |
| `--path <path>`                 | Absolute session root, file, or database (must exist)            |
| `--collection <name>`           | Default archive collection (created under the root when missing) |
| `--project <prefix=collection>` | Repeatable working-directory mapping to another collection       |

Registration never imports. `source remove` unregisters the source and keeps
its archive.

### gno sessions import

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions import --source codex --dry-run
gno --config ~/gno-sessions/archive.yml --index sessions sessions import --source codex --limit 200 --json
gno --config ~/gno-sessions/archive.yml --index sessions \
  sessions import /absolute/path/to/session.jsonl --collection sessions-work --format codex
```

| Option                | Description                                                    |
| --------------------- | -------------------------------------------------------------- |
| `--source <id>`       | Registered source (uses its collection and project mappings)   |
| `[paths...]`          | Absolute session files or directories (instead of `--source`)  |
| `--collection <name>` | Destination for path imports (rejected with `--source`)        |
| `--format <harness>`  | Override structural format detection for path imports          |
| `--dry-run`           | Parse and report; write no archive files, checkpoint, or index |
| `--limit <n>`         | Maximum changed units this run; the rest are `deferredUnits`   |
| `--json`              | Print the `sessions-import-receipt` object                     |

Parses, classifies speakers structurally, redacts, writes one sanitized JSONL
file per thread, then syncs the changed files. Reruns skip unchanged units.
A unit cut mid-write or showing format drift is `incomplete` and retried by
the next run. Threads spanning differently mapped project directories are
[quarantined](SESSIONS.md#quarantined-threads) (`mixed_domain`). Receipt
`status` is `complete`, `partial`, `failed`, or `nothing_to_do`; a `partial`
import exits 0 and lists its units.
Import does not embed: run `embed` on the same archive pair.

### gno sessions status

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions status --json
```

Archive collections with thread counts and, per source, availability (`false`
when the root is missing or cannot be read), unit
counts (complete, incomplete, failed, pending), `sourceUnavailable`,
`staleParser`, and last import time. The `automation` block reports daemon
availability and, per profile, `state`, hook and schedule switches, pending
and running work, last run, last success, next due time (only with a running
daemon), and a recovery action; text output shows times in your local
timezone.

### gno sessions automation

Opt-in hooks and daemon schedules for registered sources. Every trigger is
off until you enable it; the imports always go through `sessions import`.
Full behaviour: [Automation](SESSIONS.md#automation-opt-in).

```bash
A="gno --config ~/gno-sessions/archive.yml --index sessions"
$A sessions automation set claude --source claude-code [--cadence 30m] [--limit 200] [--retries 3]
$A sessions automation preview claude [--settings <file>]
$A sessions automation enable claude --hook claude-code [--settings <file>]
$A sessions automation enable claude --schedule --cadence 30m
$A sessions automation run claude
$A sessions automation disable claude [--hook] [--schedule]
$A sessions automation remove claude
```

| Subcommand          | Description                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `set <profile>`     | Create or reconfigure a profile: `--source <id>` (repeatable), `--cadence`, `--limit`, `--retries`. Enables nothing.              |
| `preview <profile>` | Sources with paths, destinations, the exact hook command and settings file, schedule, budget, daemon prerequisite.                |
| `enable <profile>`  | `--hook claude-code` installs the owned SessionEnd entry; `--schedule --cadence <n>s\|m\|h\|d` (min `1m`) turns on ticks.         |
| `run <profile>`     | Run the profile now through the importer (exit 4 `SESSIONS_BUSY` when the archive is busy, exit 2 when the run failed otherwise). |
| `disable <profile>` | Pause: switch triggers off (all, or `--hook` / `--schedule`), remove the owned entry, clear pending work.                         |
| `remove <profile>`  | Uninstall owned integrations and delete the profile; archives are kept.                                                           |

All subcommands accept `--json`. `run --json` prints the
`sessions-automation-run` object.

### gno sessions hook

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions hook claude-code --profile claude
```

The command a Claude Code SessionEnd hook runs; `automation enable --hook`
installs it. It reads the event on stdin, durably marks the profile pending
and prints one line: `accepted (… pending, not yet archived …)`, `skipped
(…)`, or `not accepted (…)` with exit 2. It never imports. Set
`GNO_SESSIONS_HOOKS=off` to make every installed hook return immediately.

### gno sessions prune

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions prune --source codex
gno --config ~/gno-sessions/archive.yml --index sessions sessions prune --source codex --apply
```

Lists archive files whose source is gone (preview by default); `--apply`
deletes exactly those files and syncs the index. Deleting a source file never
removes its archive on its own. Prune refuses (`SESSIONS_SOURCE_UNAVAILABLE`,
exit 2) when part of the source cannot be read.

**Exit codes:** 1 for usage and validation errors, 2 for an unavailable
source, an import or automation run whose status is `failed`, or a hook that
was not accepted, 4 for `SESSIONS_BUSY`. `--json`
errors carry the code in `details.sessionsCode`; the full table is in
[error codes](SESSIONS.md#error-codes).

Search the archive with the normal commands on the same pair:

```bash
gno --config ~/gno-sessions/archive.yml --index sessions \
  query "why did we pick sqlite" --author human --category harness/codex
```

## Document Commands

### gno get

Retrieve document content by reference. Supports multiple reference formats:

- `#abc123` - Document ID (hash prefix)
- `gno://collection/path/to/file` - Virtual URI
- `collection/path` - Collection + relative path

```bash
gno get abc123def456
gno get "gno://notes/projects/readme.md"
gno get notes/projects/readme.md --json
gno get abc123 --from 50 -l 100  # Lines 50-150
```

Options:

- `--from <line>` - Start output at line number (1-indexed)
- `-l, --limit <lines>` - Limit to N lines
- `--line-numbers` - Prefix lines with numbers
- `--trace-id <id>` - Continue an open query receipt and record the exact returned span
- `--source` - Include source metadata

### gno multi-get

Retrieve multiple documents at once.

```bash
gno multi-get abc123 def456 ghi789
gno multi-get abc123 def456 --max-bytes 10000
```

Options:

- `--max-bytes <n>` - Limit bytes per document (truncates long docs)

### gno convert

Print the Markdown GNO would index for one file, without adding it to a collection. The output equals what `gno update` stores for the same file, and nothing is written: no config, index or cache is needed or touched.

```bash
gno convert report.pdf              # Markdown on stdout
gno convert report.pdf > report.md  # Save it
gno convert slides.pptx --json      # Markdown plus title, converter and mirror hash
```

Options:

- `--json` - Output `convert@1.0`: `source` (`path`, `mime`, `ext`, `sizeBytes`), `converter`, `title`, `languageHint`, `markdown`, `mirrorHash` and `warnings`

Conversion warnings go to stderr, so stdout is exactly the Markdown. Files over the indexing size limit (100 MB) are refused before they are read. Mail archives, calendars and other formats that GNO splits into several records are refused with `MULTI_DOCUMENT`; index them in a collection instead. Errors carry the reason in `details.reason` (`NOT_FOUND`, `TOO_LARGE`, `UNSUPPORTED` and `MULTI_DOCUMENT` exit 1; converter failures such as `CORRUPT` or `TIMEOUT` exit 2).

### gno ls

List indexed documents. Optional scope argument filters results.

```bash
gno ls                    # All documents
gno ls notes              # Documents in 'notes' collection
gno ls gno://notes/proj   # Documents under path prefix
gno ls --json
gno ls --files
gno ls notes --filter '{"op":"eq","key":"status","value":"draft"}'
```

Options:

- `[scope]` - Filter by collection name or URI prefix
- `--filter <json>` - List only documents whose [typed metadata](TYPED-METADATA.md) matches the predicate. Same syntax and semantics as `gno search --filter`; an invalid predicate fails with the same validation error (exit 1)
- `-n, --limit <num>` - Max documents (default 20)
- `--offset <num>` - Skip the first N documents
- `--json` - Output `{ documents, meta }`; `meta.total` counts every matching document before pagination

The filter applies before pagination, so `--limit`, `--offset` and `meta.total` count matching documents only. Documents with invalid or not-yet-extracted metadata never match a filter. When some were skipped for that reason, `--json` adds `meta.warnings` (`METADATA_COVERAGE_INCOMPLETE`) and the other formats print the warning on stderr. Without `--filter`, the output is unchanged.

```bash
gno ls work --filter '{"op":"in","key":"project","values":["atlas"]}' --json \
  | jq -r '.documents[].uri'
```

## Collection Commands

### gno collection add

Add a collection to index.

```bash
gno collection add ~/notes --name notes
gno collection add ~/code --name code --pattern "**/*.ts" --exclude node_modules
gno collection add ~/work/gno/src --name gno-code --embed-model "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf"
```

Options:

- `-n, --name <name>` - Collection identifier (required)
- `--pattern <glob>` - File matching pattern
- `--include <exts>` - Extension allowlist (CSV)
- `--exclude <patterns>` - Exclude patterns (CSV)
- `--embed-model <uri>` - Initial collection-specific embedding model override
- `--update <cmd>` - Shell command to run before indexing

Use `--embed-model` when one collection should use a different embedding model from the active global preset.

### gno collection list

List configured collections.

```bash
gno collection list
gno collection list --json
```

Each collection shows its link workspace, if any (`Links: workspace <folder>
(detected|configured)`, or `off` when `workspaceRoot: false`). JSON adds
`effectiveWorkspaceRoot` and `workspaceSource` next to the configured fields.

### gno collection remove

Remove a collection from the config and delete its documents from the index.

```bash
gno collection remove notes
```

Status, search, and the embedding backlog stop counting the collection at once.
Run `gno cleanup` afterwards to reclaim the space its content and vectors used.

### gno collection rename

Rename a collection, then index it under the new name.

```bash
gno collection rename notes work-notes
gno update
```

The collection has no documents until `gno update` (or `gno index`) runs.
Content and embeddings from before the rename are reused unless `gno cleanup`
ran in between.

### gno collection move

Tell the index about files you moved on disk to another collection or path,
without re-indexing them. Run it after the move and before `gno update`.

```bash
mv ~/notes/exports ~/data/exports
gno collection move notes/exports/ data/exports/   # a folder
gno collection move notes/plan.md work             # one document, same filename
gno collection move '#a1b2c3d4' work/plans/q3.md   # by docid, new path
gno collection move --from-file moves.tsv          # source<TAB>destination per line
gno collection move notes/exports/ data/ --dry-run --json
```

Each moved document keeps its identity, content, chunks, tags and embeddings;
its collection, path, URI, search path, content type, links and graph edges
follow the new location, and `gno changes` shows the move in both collections.
Embeddings are reused when both collections use the same embedding model; a
renamed file whose title came from its filename is re-embedded by the next
`gno embed`.

A move is refused, and left for `gno update`, when GNO cannot prove it is the
same file: the destination is missing, already indexed or excluded by the
collection's rules, a file is still at the old path (a copy), the bytes
changed, or the collections index it differently (language hint, record
containers, memory collections, a new extension). The command exits 1 when
anything was refused; the other moves are kept.

Run it before anything indexes the moved files: if `gno update`, or a running
`gno serve` or daemon watcher, indexes them first, the destination is already
indexed and the move is refused.

### gno collection clear-embeddings

Clear embeddings for one collection.

```bash
gno collection clear-embeddings notes          # Safe default: stale models only
gno collection clear-embeddings notes --all    # Remove every embedding for this collection
```

Behavior:

- default mode is `stale`
- `stale` removes models that are no longer the active embed model for that collection
- `all` removes every embedding for that collection and then you should run:

```bash
gno embed --collection notes
```

Shared vectors still referenced by other active collections are retained.

### gno collection policy

Collection policy controls where source and derived content may travel
(`egressPolicy`). It is **not** source availability:

```bash
gno collection policy get notes
gno collection policy set notes local_only
gno collection policy set notes remote --confirm-relaxation 7
gno collection policy check --action export --destination remote \
  --content-class retrieval_trace --collection notes \
  --authenticated --authorized --explain-egress
```

Policies become less restrictive in the order `local_only` → `lan` → `remote`.
Relaxation is never inferred: first run `get`, review the current value/source,
then pass its exact numeric `revision` to `--confirm-relaxation`. The revision
is durable and one-use: stale, replayed, cross-collection, and cross-target
confirmations fail closed. Tightening invalidates resident sessions and queued
work; stale jobs must be retried and rechecked.

### Source availability (`sourceAvailability`)

Configure on the collection in `index.yml` (no separate CLI subcommand or egress
flag). Exact values: `any` (default) | `local`.

- **`any`**: GNO reads every matching file (the default).
- **`local`**: GNO indexes only files already on disk and never makes a cloud
  provider download one. Supported on macOS with Google Drive (My Drive and
  individual Shared drives), iCloud Drive, and OneDrive SharePoint library
  roots directly under the SharedLibraries domain. Cloud-only files are skipped and reported; documents already indexed
  under a cloud-only folder stay in the index. Other platforms and filesystems
  fail with an error. Independent of `egressPolicy`. See
  [Configuration → Source availability](CONFIGURATION.md#source-availability).

On a 5,000-file collection with every file local, `local` scans about 1%
slower than `any`.

Local content-free receipts:

```bash
gno egress-audit list
gno egress-audit show <audit-id>
gno egress-audit status
gno egress-audit delete <audit-id>
gno egress-audit purge
```

Audit inspection/deletion remains local and usable even when an outbound action
is denied.

### gno audit

Inspect knowledge integrity without changing notes, config, the index, graph
edges, or daemon state:

```bash
gno audit
gno audit links --collection notes --path projects --max-findings 100
gno audit provenance --json
gno audit freshness --max-age-days 90 --json --output audit.json
```

The default `all` run evaluates parsed local links, explicitly declared capture
and logical-record provenance, and observable source/index freshness. External
URLs are outside the local-link graph; a collection can opt in to have
`gno audit links` report them, along with links into other collections and
documents outside an expected path layout (see
[Collection audit rules](CONFIGURATION.md#collection-audit-rules)). Age is only
a review signal when
`--max-age-days` is supplied; it is never presented as proof that content is
false. Use repeatable `--orphan-root` and `--orphan-ignore-prefix` inputs for an
explicit orphan policy.

Links are read only from Markdown notes and never from code spans or code
blocks, so link-shaped text in scripts, data files, converted documents or
code examples is not audited. In a link workspace, a wiki link, embed or
relative Markdown link whose target is not indexed but exists as a file in the
workspace (an image, a PDF, a script beside the note, a note in an unindexed
or excluded folder) is listed by `links.outside-index` as an `info` finding
instead of as an unresolved link. That rule always passes, so these links
never change the exit code; only targets that do not exist stay in
`links.local-targets`. See
[Links to files GNO does not index](CONFIGURATION.md#links-to-files-gno-does-not-index).

`--max-findings` defaults to 100 and accepts a number from 1 to 100000, or
`all` to export every finding (for example
`gno audit links --max-findings all --json --output links.json`). Returned
findings are bounded while `counts.findings.total` remains exact. The audit
reads a bounded snapshot of up to 50,000 documents and 50,000 links; when a
large index exceeds it, the report says so (`truncation.snapshotTruncated`, and
a `Snapshot: truncated` line in terminal output) and its totals cover only that
snapshot. `truncation.evidenceTruncated` marks findings whose evidence was
shortened, such as a very long list of tied link candidates. JSON finding IDs are stable
for identical rule, subject/location, and evidence. Terminal human mode reports
progress on stderr; JSON, `--quiet`, and `--no-progress` suppress it. `Ctrl-C`
returns partial evidence rather than a false clean report.

Reports written with `--output` are private to the current user. On Windows,
this requires built-in Windows PowerShell to establish and verify filesystem
permissions; the write fails if those checks are unavailable.

Exit codes: `0` clean, `1` invalid input, `2` runtime failure, `4` complete with
findings, and `5` partial, unavailable, inconclusive, cancelled, or repeatedly
changed during the run. This command is unrelated to `gno egress-audit`, which
manages content-free transport-policy receipts.

The `provenance` category also runs `provenance.memory-record`: every file in a
`memoryManaged` collection is checked against the managed memory record
contract, and each malformed file yields one warning per diagnostic code
(`MEMORY_FRONTMATTER_MISSING`, `MEMORY_SCOPES_EMPTY`,
`MEMORY_CONTENT_HASH_MISMATCH`, ...). Malformed files stay visible to ordinary
search but are excluded from managed recall until repaired.

### gno embed

Generate embeddings for all collections or one collection.

```bash
gno embed
gno embed travel
gno embed --collection travel
gno embed --no-wait          # Exit 4 immediately if a writer holds the lease
```

If you only want one collection to catch up after a model change, use the
positional collection argument or `--collection`.

If another of your machines already embedded the same notes, take its vectors
instead of computing them again:

```bash
gno embed --from desktop            # any host `ssh` can reach
gno embed --from desktop,server     # asked in order, the rest embedded here
gno embed --from ./docs.gnovec      # a file from `gno vec export`
gno embed --from desktop --fetch-only   # leave the rest pending
gno embed --from none               # ignore `embedSources` for this run
```

The receipt lists per source how many vectors were requested, received and
rejected (`sources` in `--json`), plus the chunks fetched and embedded here. A
source that is off or does not match never fails the run. `--force` computes
everything here. See [Several Machines](guides/several-machines.md) for the
setup, defaults and privacy.

To embed a large backlog in slices, bound each run:

```bash
gno embed --max-chunks 5000      # stop after the batch that reaches 5,000 chunks
gno embed notes --max-seconds 600
gno embed --max-chunks 5000 --json   # receipt includes "remaining" and "stopped"
```

`--max-chunks` counts every chunk sent to the embedding model, including
retries of a failed batch and the few stored chunks re-embedded to check a
changed runtime, so a run stops sooner when batches fail.

A bounded run stops at a batch boundary, keeps what it embedded, exits 0 and
releases the index lock, also when some chunks were deferred by index contention
(the receipt still counts them). The receipt reports `remaining`, the chunks
still to embed for that scope, and `"stopped": "limit"` when the limit ended the
run early. Run the same command again to continue: the next bounded run picks up
after the previous slice and wraps to the start, so a chunk that keeps failing
stays pending without holding up the rest. With a model that reports a verified
runtime identity, its first set of vectors becomes searchable once every
collection that uses it is fully embedded; after that, newly embedded chunks are
searchable as soon as each batch is written. With other models (for example an
HTTP embedding endpoint), each batch is searchable as soon as it is written.
`--dry-run` ignores the limits, and the limits cannot be combined with
`--force`.

While it runs, `gno embed` shows the backend, the speed, the chunks left and the
estimated time:

```text
Embedded 1,240/39,902 chunks | CPU | 0.48 chunks/s | 38,662 left, about 22.4 h
```

`--json` reports the same as `backend`, `chunksPerSecond` and
`estimatedSeconds`. GNO measures how fast this machine embeds and sizes its
batches to match: a slow CPU or a busy GPU gets small batches that finish well
within `models.inferenceTimeout`, a fast GPU full ones. `--batch-size` is the
upper limit (64 by default). If a batch still times out, GNO retries it in
smaller ones.

An integrated GPU can be slower than the CPU next to it. When GNO sees one embed
fewer than 2 chunks per second, it suggests a short comparison run with
`GNO_LLAMA_GPU=false`. `gno doctor` then names the faster backend. Your choice of
backend is never changed for you.

Switching backend (`GNO_LLAMA_GPU`), Bun version or thread count resumes the
backlog in the existing partition when a measured sample of stored chunks
reproduces its vectors. When it does not, embedding would build a separate
partition. The same holds when a vector-defining setting (weights, context size,
truncation) changes for a model that already has vectors. `gno embed` first
states that, with the full chunk count and an estimate from the measured
sample, then asks for confirmation. Non-interactive
runs need `--new-partition`; `--yes` alone never confirms a separate
partition, and MCP, SDK and resident embedding refuse it.

```bash
gno embed --new-partition   # confirm building a separate partition
```

For a model that provides verified runtime identity, backlog and `--dry-run`
counts refer to current document/chunk owners in that exact model partition.
Two documents sharing canonical content can need different vectors when their
titles produce different embedding inputs. `--force` processes all selected
owners and replaces their matching vectors. Equal inputs within a batch share
one inference; the reported owner count is not a model-call count.

Both normal and dry-run commands may initialize the cached model to determine
its actual dimensions, context and truncation policy. A dry run does not embed
pending inputs. Before a model's vectors are first activated, a normal run
repairs the vector index from stored variants once every collection that uses
the model is fully embedded. After activation, a run repairs it whenever the
stored vectors changed outside GNO's own writes (for example while sqlite-vec
was unavailable) or the row counts differ, even if other collections are still
pending; otherwise it does not re-check coverage of the whole index and only
compares the row counts. Vector index bytes edited directly with an unchanged
row count are not detected; `gno vec sync` repairs those incrementally, and
`gno vec rebuild` rebuilds the index. Repeated
unchanged runs reuse proven inputs. Providers without verified identity retain
legacy compatibility only before variant authority has been activated; missing
identity afterward is an error, not permission to reuse legacy vectors.

Legacy providers store one vector per canonical chunk and model. A change to the
selected title's formatted input invalidates the affected legacy vectors;
ambiguous inactive title histories may require recomputation on restoration.
Separate vectors for simultaneous differently titled owners require verified
embedding identity.

A deleted file restored with identical bytes becomes active on the next
successful `gno update` or `gno index`. Activation and one `reactivate` change
commit together. Repeated unchanged syncs do not add restoration events. Same-title duplicates
and canonical-equivalent whitespace edits preserve unchanged embedding inputs;
changed titles, text or model identity require matching coverage.

To explicitly recompute selected embeddings even when the model URI and
embedding identity are unchanged, use:

```bash
gno embed --force
```

For a per-collection reset, clear its vectors and then regenerate coverage:

```bash
gno collection clear-embeddings notes --all
gno embed --collection notes
```

If a run still hits model/runtime problems, use verbose mode to see concrete
sample failures and GNO's retry hint:

```bash
gno --verbose embed --force
gno --verbose embed --collection notes
```

If the error mentions `Object is disposed`, rerun the command once. GNO now
resets the embedding port automatically after that class of node-llama-cpp
failure, but a fresh rerun is still the safest last resort when a run was
interrupted mid-way.

## Indexing Commands

### gno update

Sync files from disk into the index (BM25/FTS only, no embeddings). Incremental - only processes files changed since last sync.

```bash
gno update
gno update --git-pull       # Pull git repos first
gno update --json           # Complete deterministic sync receipt
gno update --no-wait        # Fail immediately if another writer holds the lease
```

Options:

- `--git-pull` - Run `git pull` in git repositories
- `--json` - Emit the complete sync result on stdout
- `--lock-wait <duration>` - How long to wait for the write lease (default `120s`; `120`, `120s`, or `2m`)
- `--no-wait` - Do not wait; exit 4 immediately on contention

Use `gno update` when you only need keyword search, or when you want to quickly sync changes and run `gno embed` separately.

If the optional index-wide `chunking` configuration changed, update also
rechunks cached Markdown mirrors without rereading their sources. The receipt
adds `rechunkedMirrors` when work occurred; ordinary file counters still
describe source refresh. Changed chunks need new embeddings. See
[Chunking](CONFIGURATION.md#chunking) for defaults and isolated comparisons.

Password-protected PDFs and XLSX files are recorded as per-file `PERMISSION`
errors and skipped without aborting the rest of the run.

Portable JSONL, EML/MBOX, ICS, WebVTT/SRT, and explicit browser-export files
are streamed into independently searchable logical records. A malformed partial
snapshot preserves unseen records; only a complete snapshot can deactivate a
record removed from the export. Partial imports remain successful when valid
siblings were indexed, but terminal output always reports their warning count;
`--verbose` adds stable codes, source locators, retryability, and redacted
messages. See [File and Export Adapters](guides/file-export-adapters.md).

With `--json`, each `collections[].files[]` entry may contain a closed
`record-import@1.0` receipt: adapter identity and fingerprint, snapshot state,
per-action record identity/provenance/attachment inventory, partial-snapshot
warnings, bounded failures, and `itemsTruncated` when more than 1,000 actions
were reconciled. Receipt ordering is deterministic; progress and diagnostics
remain on stderr.

### gno index

Full index end-to-end: runs `gno update` then `gno embed`. This is the recommended command for most users.

```bash
gno index                   # Index all collections
gno index notes             # Index specific collection
gno index notes --path a.md sub/b.md   # Reindex only these files
printf 'a.md\nsub/b.md\n' | gno index notes --paths-stdin --no-embed  # Large path batches via stdin
printf 'a.md\n' | gno index notes --paths-stdin --no-embed --no-graph  # Defer graph projection
gno index --no-embed        # Skip embedding (same as gno update)
gno index --git-pull        # Pull git repos first
gno index --json            # Sync receipt plus embedding outcome
gno index --lock-wait 5m    # Wait longer if another writer is running
gno index --no-wait         # Fail immediately on contention (exit 4)
```

Options:

- `[collection]` - Name the collection to index, or omit it to index all collections
- `--path <path...>` - Reindex only these files of the collection (relative to its root, or absolute inside it). Needs a collection; at most 256 files, and directories are rejected (reindex the collection instead); a file that no longer exists is removed from the index. Cannot be combined with `--git-pull`
- `--paths-stdin` - Read newline-delimited file paths of the collection from stdin (blank/whitespace-only lines ignored, leading/trailing spaces in filenames preserved, deduplicated; can be combined with `--path`). Supports large batches (10,000+ paths) without hitting OS argv limits or the 256-path cap. Needs a collection; cannot be combined with `--git-pull`
- `--no-embed` - Skip embedding phase
- `--no-graph` - Skip the typed-edge graph projection, and the backlink lookups that feed it, for this run. Documents, chunks and parsed links still update; the graph stays marked dirty, and the next `gno index` or `gno update` without `--no-graph` (a whole collection or `--path`/`--paths-stdin`) reconciles every document changed in between. Useful for frequent large path batches on big, link-heavy indexes
- `--models-pull` - Download models if missing
- `--git-pull` - Run `git pull` in git repositories
- `--json` - Emit the per-stage `index-receipt@1.0` on stdout:
  `{ success, stages: { lexical, embed }, resumedFrom, syncResult, embedSkipped, embedResult? }`;
  logical-record receipts live at
  `syncResult.collections[].files[].recordImport`
- `--lock-wait <duration>` - How long to wait for the write lease (default `120s`; `120`, `120s`, or `2m`)
- `--no-wait` - Do not wait; exit 4 immediately on contention

**Stage receipts**: `gno index` runs two separable stages, `lexical` (the
`gno update` sync) and `embed`, and reports each with a state
(`completed`, `failed`, `skipped`, `interrupted`) and counts. The run exits 0
only when every attempted stage completed. An embed failure - model not
available, endpoint down, chunks that still fail after the same-run retry -
exits 2 and still prints the partial receipt (`success: false`, lexical
counts intact, `stages.embed.error`), so a scripted `gno index` can no
longer report success while the vectors never landed.

**Recovery**: the lexical index is never invalidated by a failed or killed
embed stage. Each stage keeps a lifecycle marker inside the index database;
a process that dies mid-stage (`kill -9`, native crash, power loss) leaves
its marker `running`, and the next `gno index` or `gno embed` reports it
before continuing:

```
Resuming: previous run (pid 41822, started 2026-09-03T06:00:02.000Z) was interrupted during the embed stage; lexical index intact; embedding resumes from persisted progress without re-embedding completed chunks.
```

In JSON mode the same information is `resumedFrom`. Vectors are committed
per batch, so the rerun only embeds the remaining backlog; unchanged files
are skipped by the lexical stage as usual. `gno index --no-embed` followed by
`gno embed` is the same two stages run as two processes and needs no
special handling. `gno index --no-embed` after a killed embed run reports the
interrupted embed stage once and settles the marker; `gno embed` still resumes
from the persisted vectors.

**Combined-run crash (field report 2026-09-01)**: one combined `gno index`
on Bun 1.3.14 / Linux x64 (CUDA build of node-llama-cpp 3.19.1) died
mid-run; `gno index --no-embed` then `gno embed` completed cleanly on the
same machine. The crash reproduced once in five combined runs (zero in four
split runs) while verifying this contract, with a core dump: the process
aborted with `pure virtual method called` on a native worker thread inside
`llama_model::build_graph` during `llama_init_from_model` (embedding-context
creation) while a second native worker was still inside
`llama_model_load` (`load_vocab`). Two node-llama-cpp async workers were
executing concurrently on one model at the point of the abort; GNO issues a
single deduplicated model load and creates contexts sequentially only after
that load resolves, so the overlap is inside the Bun Node-API async-work
path or the addon, not in GNO's call order. It is not root-caused and no
GNO-side guard can prevent it; the staged contract above is the guard:
whatever kills the process, the lexical stage survives, the next run names
the interrupted stage, and embedding resumes without rework (verified live
on the crashing run: the rerun reported the interrupted embed stage and
embedded all 800 chunks). If it recurs, keep the stderr tail and
`coredumpctl info` output for the upstream report, and run the two stages
as separate processes.

**Concurrency**: One writer at a time on the shared index. `index`, `update`,
`embed`, `cleanup`, `vec sync`, `vec rebuild`, `vec drop`, `vec prune`, `collection clear-embeddings`,
`tags add`, and `tags rm` wait by default for the same lease MCP write tools
use (`.mcp-write.lock` next to the database); `capture` takes the same lock
internally. Readers (`search`,
`query`, `get`) always proceed. `--no-wait` opts out. External serialising
wrappers are no longer required for CLI-vs-CLI and CLI-vs-MCP overlap. A
resident (`gno serve` / `gno daemon`) takes the same lease, without waiting, for
each watcher sync and each page of background embedding. When a CLI writer holds
it, the resident defers that work and retries later, so a CLI writer waiting on
a busy resident reports the lease `BUSY` outcome (exit 4), not a raw SQLite
`database is locked` error.

**Incremental**: Both `gno index` and `gno update` are incremental. Files are tracked by SHA-256 hash. Only new or modified files are processed. Unchanged files are skipped instantly.

**Collection scoping**: `gno index notes` now scopes both sync and embedding to
`notes`. It no longer burns through unrelated embedding backlog from other
collections.

### gno embed

Generate embeddings for indexed chunks.

On CPU-only machines, GNO uses a small adaptive pool of embedding contexts to
keep more cores busy. If RAM is tight, it automatically falls back to fewer
contexts.

```bash
gno embed
gno embed notes
gno embed --lock-wait 2m
gno embed --no-wait
```

## Private Retrieval Trace Commands

When retrieval traces are enabled, use the receipt ID printed on stderr to
inspect and explicitly label the local evidence path:

```bash
gno trace list --md
gno trace show <trace-id> --json
gno trace label <trace-id> --label relevant \
  --target gno://notes/decision.md
gno trace label <trace-id> --label missing-expected \
  --target '#abcdef'
```

Relevant and irrelevant labels must match evidence already recorded by that
trace. Missing-expected labels accept only a `gno://` URI, docid, or immutable
source hash; GNO does not copy document text into the judgment. Retrying the
same label is idempotent. A later correction is appended instead of rewriting
history.

Build one deterministic receipt from immutable terminal traces:

```bash
gno trace export <trace-id> <another-trace-id> --output traces.json
gno trace export <trace-id> --format qrels --output qrels.json
```

Open traces cannot be exported. Completed, partial, failed, and cancelled
outcomes stay distinct and never become implicit negative labels.
Qrels export additionally requires replay-mode receipts with complete query,
filter, rank, hash, and exact-span provenance. It writes only content-free
identities and outcomes; source and mirror text are not copied.

Compare that immutable qrels baseline with a candidate retrieval pipeline:

```bash
gno trace replay <qrels-export-id> --candidate bm25 --md
gno trace replay <qrels-export-id> --candidate hybrid \
  --candidate-limit 100 --no-expand --json
```

Replay verifies the local aggregate manifest before running, reports final
rank separately from planner rank, classifies sources as unchanged, stale,
missing, inactive, or unindexed, and preserves capability/fallback truth. It
can recommend promotion but always returns `applied: false`; it never edits
ranking, prompts, models, configuration, traces, or user files.

Delete one receipt or purge all local receipt data:

```bash
gno trace delete <trace-id>
gno --yes trace purge --json
```

The purge receipt reports `physicalCleanup` as `completed`, `wal_busy`, or
`failed`; only `completed` confirms the SQLite WAL was truncated. Recording
can be disabled without disabling management of receipts already stored.

## Context Commands

Contexts add semantic hints to improve search relevance.

### gno context add

```bash
gno context add "/" "Global search context"
gno context add "notes:" "Personal notes and journal entries"
gno context add "gno://notes/projects" "Active project documentation"
```

One scope may carry multiple distinct context texts. Re-adding the same text
after BOM, newline, Unicode, and surrounding-whitespace normalization is
rejected as a duplicate.

Matching contexts appear in structured retrieval output; they guide agents and
grounded answers but are not searched and do not boost ranking. Multiple scopes
compose from global to most-specific prefix. Results without a match omit the
optional `context` field.

### gno context list

```bash
gno context list
```

### gno context check

Validate context configuration.

```bash
gno context check
```

### gno context build

Compile a goal into a deterministic, citation-complete evidence Capsule:

```bash
gno context build "launch decision" --budget 12000 --json
gno context build "compare the proposals" --budget 16000 --collection work --md
gno context build "release evidence" --budget 12000 --fast --json --output capsule.json
gno context build "pure vector/lexical" --budget 12000 --no-graph --json
```

The budget applies to the complete canonical payload, not separately to each
document. Evidence keeps exact canonical-mirror line ranges and source, mirror,
and passage hashes. Selection collapses duplicates, rewards uncovered query
facets, and records every omission and gap. Keyword facet coverage does not
establish semantic completeness. Distinct relevant, nonoverlapping passages
remain eligible after their facets are covered, subject to budgets and per-source
share limits. `--fast` avoids model loading;
default and `--thorough` use available semantic/rerank capabilities plus
bounded graph expansion and record
fallbacks when attempted but unavailable. The persisted retrieval plan records
normalized author/language/query-mode filters, effective limits, graph request,
and requested/attempted/outcome state. A capability that was not requested is
reported as `not_requested`, not as an availability failure. Unknown requested
collections fail validation before retrieval. Tag filters are NFC-normalized,
lowercased, deduplicated, and validated. Result and candidate limits are global
across repeated collections: result admission is capped after the merged rank,
and rerank/graph candidate work is distributed deterministically in canonical
collection order.

JSON is deterministic and machine-readable. Markdown is a readable projection
of the same Capsule with untrusted passages explicitly delimited. Each passage,
metadata object, and canonical manifest uses a collision-resistant Markdown
fence whose width and character are derived from that block, so source text
cannot forge a closing boundary. Indexed title, heading, and configured-context
text remains JSON-escaped; passage bytes remain exact.
Use
`--output <file>` for explicit file output; GNO never saves Capsules implicitly.
Progress stays on stderr, leaving stdout or the output file clean.

Filters include repeatable `--collection`, `--uri-prefix`, `--tags-all`,
`--tags-any`, `--category`, `--author`, `--lang`, `--since`, and `--until`.
`--query` can separate the retrieval query from the stated goal; repeatable
`--query-mode term:...|intent:...|hyde:...` entries become part of the frozen
normalized retrieval request.

### gno context verify

Recheck a saved Capsule without rebuilding it:

```bash
gno context verify capsule.json --json
cat capsule.json | gno context verify - --md
```

The receipt classifies each evidence item as unchanged, stale, or missing and
ranking as unchanged, reranked, or unavailable. It includes fingerprint drift
independently from ranking plus current source, mirror, and passage hashes when
known. No rank resolver means `ranking_unavailable`; stale or missing content
is never ranked.

With no global `--index`, verification opens the Capsule's saved index. An
explicit global `--index` must match that index; mismatches fail before GNO
opens a store. Verification of an `active_tokenizer` Capsule requires the
matching tokenizer fingerprint and deterministic token counter before GNO
opens the store; runtimes without that tokenizer return `tokenizer_unavailable`
and never trust saved `usedTokens` alone.

### gno context watch

Register an explicitly saved Capsule file for automatic reverification:

```bash
gno context watch capsule.json --question "Who owns launch?" --label launch
gno context watch capsule.json --notify --json
```

GNO stores registration metadata and exact evidence hash references—not the
Capsule body or passage text. The original file remains caller-owned; GNO never
rewrites it. The file's canonical index is used unless an explicit global
`--index` is supplied, in which case it must match.

`serve` and `daemon` coalesce settled document-journal changes and reverify only
registrations whose evidence changed. Restart resumes from a durable journal
high-water mark; an expired cursor causes one conservative bounded pass. The
saved verification is the same canonical, non-generative receipt returned by
`gno context verify`. File changes, missing files, index mismatches, and other
operation failures remain distinct from completed receipts.

`--notify` publishes a local `capsule-reverified` event only after the result is
stored. The event is metadata-only: registration/Capsule identity, operation
status, affected-question state, and timestamp.

Manage registrations:

```bash
gno context watches
gno context watches --json
gno context reverify capsule-abc123 --json
gno context unwatch capsule-abc123
```

Registrations are scoped to one index database. `watches`, `reverify`, and
`unwatch` therefore use the matching global `--index` when the registration is
not in the default index. JSON is governed by the closed Draft-07
`saved-capsule-watch`, `saved-capsule-list`, `saved-capsule-unwatch`, and
`saved-capsule-reverification` schemas. Completed reverification contains a
canonical receipt; operation failure contains no receipt. These lifecycle
commands are CLI-only—REST, MCP, and SDK do not add persistent watch endpoints.

Manual reverification exits `0` only for a completed operation. A failed
operation remains visible: terminal output prints its code and message, while
`--json` preserves the closed structured failure object on stdout. The process
then exits `2`, so scripts cannot mistake a persisted failure for successful
verification.

### gno context rm

```bash
gno context rm "/"
gno context rm "/" "Global search context"
```

Scope-only removal remains convenient when exactly one context matches. When a
scope has multiple texts, pass the exact text; an ambiguous removal changes
nothing.

## Model Commands

### gno models list

List available and cached models.

```bash
gno models list
gno models list --json
```

### gno models use

Switch model preset. Changes take effect on next search.

```bash
gno models use slim-tuned # Current default, tuned expansion
gno models use slim       # Untuned slim expansion
gno models use balanced   # Qwen2.5 3B expansion + answers
gno models use quality    # Qwen3 4B expansion + answers
```

If the preset switch changes the embedding model, GNO now tells you directly:

```bash
gno models use quality
# ...
# Embedding model changed. Run: gno embed
```

That keeps old vectors intact, but marks the new model as the active target. Run
`gno embed` so vector and hybrid retrieval catch up to the new preset.

### gno models pull

Download models.

```bash
gno models pull --all
gno models pull --embed
gno models pull --rerank
gno models pull --expand
gno models pull --gen
gno models pull --force   # Re-download even if cached
```

GNO compares every download from Hugging Face with the SHA-256 published for the
file. A damaged download is deleted and fetched once more; if the second one is
damaged too, the command fails and shows both hashes. `--force` keeps the cached
file until the new one has been checked. If no published hash can be read, GNO
keeps the model, tells you, and `gno models verify` can check it later. In
offline mode nothing is downloaded.

Downloaded and cached local GGUF files are validated before use. If a proxy,
firewall, captive portal, or HTML error page is cached instead of a GGUF, GNO
removes the bad cached file and reports a specific recovery error. Explicit
`file:` or absolute model paths are validated but never deleted.

HTTP(S) rerank endpoints are external services, so `models pull` reports them
as skipped and never sends them through the local model cache, even with
`--force`.

### Using A Fine-Tuned GGUF

If you have exported a fine-tuned GGUF, point a custom preset at it:

```yaml
models:
  activePreset: slim-tuned
  presets:
    - id: slim-tuned
      name: GNO Slim Tuned
      embed: hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf
      rerank: hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf
      expand: hf:guiltylemon/gno-expansion-slim-retrieval-v1/gno-expansion-auto-entity-lock-default-mix-lr95-f16.gguf
      gen: hf:unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf
```

Then use it normally:

```bash
gno models use slim-tuned
gno query "ECONNREFUSED 127.0.0.1:5432" --thorough
```

Recommended workflow:

1. benchmark the exported model first
2. keep the tuned model in a custom preset
3. only replace defaults after repeated measured wins

See [Fine-Tuned Models](FINE-TUNED-MODELS.md) for the full promotion and troubleshooting workflow.

### gno models verify

Check the models on disk against the hashes Hugging Face publishes. Run it once
after updating: earlier versions did not check their downloads.

```bash
gno models verify
gno models verify --json
```

A damaged model can still load and return plausible but wrong results. When GNO
finds one, it exits with code 2 and prints the repair. For an embedding model:

```bash
gno models pull --embed --force   # download again
gno embed --new-partition         # re-embed; the old vectors cannot be reused
```

### gno models clear

Remove cached models.

```bash
gno models clear
```

### gno models path

Show model cache directory.

```bash
gno models path
```

### gno publish export

New exports include random stable note IDs for reader view totals. GNO keeps the
private `publish-identities.json` registry beside the loaded config file; custom
`--config` paths and `GNO_CONFIG_DIR` are respected. Back up this file with your
config. The collection root must be accessible when exporting so GNO can
resolve its canonical path. Content/title edits, published URL changes, and index rebuilds retain
IDs while the source-relative path and collection root stay the same. Moving a
source file or root, or losing the registry, starts a new identity and view total.
GNO never adds identity fields to your Markdown. A damaged or unwritable registry
stops export instead of silently resetting identities.

Plain artifacts carry each note's `id`. Encrypted artifacts expose only an
opaque UUID roster (`noteIds`) and its count; matching IDs remain inside the
encrypted note cards. Paths, titles, and note content stay encrypted. Legacy
plain artifacts remain supported; encrypted artifacts without the roster need
a fresh export before note view totals are available.

Export one active document or collection as a reader-safe gno.sh artifact:

```bash
gno publish export work-docs --out ~/Downloads/work-docs.json
gno publish export "gno://work-docs/runbooks/deploy.md"
gno publish export "gno://work-docs/runbooks/deploy.md" \
  --visibility encrypted \
  --passphrase "correct horse battery staple"
```

Options are `--out`, `--visibility`, `--passphrase`, `--slug`, `--title`,
`--summary`, `--preview`, and `--json`. Without `--out`, GNO writes to the
platform Downloads directory. A note with `publish: false` is refused; such
notes are omitted from collection exports.

`--visibility` accepts `public` (default), `secret-link`, `invite-only`, and
`encrypted`. The default remains public for CLI compatibility; use an explicit
mode for restricted content. Encrypted export requires `--passphrase` and
performs encryption locally. The result reports the selected mode in
`artifact.spaces[].visibility`.
Unlike the CLI, local Web UI dialogs require an explicit access choice.

Export does not upload or mutate an existing publication. In Studio, review the
artifact and explicitly select Update publication or Publish a copy; a matching
slug alone does not authorize replacement. Hosted entitlements and audience
checks still apply. Unpublish retains the hosted source, while Delete
permanently denies access before durable cleanup; neither changes local files.

Public artifacts include the canonical
`gno://schemas/publish-artifact@1.0` manifest: stable projection revision,
published Markdown paths and line locators, SHA-256 content/evidence identity,
and closed public reader capabilities. Local source paths and source URIs are
not exported. Metadata values containing embedded local path or GNO/file URI
tokens are omitted; canonical and image fields accept only uncredentialed
public HTTP(S) targets. Secret-link and invite-only artifacts contain the
requested reader projection but no agent manifest or capability flags.
Encrypted artifacts expose only ciphertext metadata and an opaque share token;
GNO never adds plaintext evidence outside the encrypted payload. The V2
builder emits a closed projection and validates bounded base64 payload fields,
the positive safe-integer KDF iteration count, route/source identity, and the
bounded opaque token before export.

Resolved local PNG, JPEG, GIF, WebP, and AVIF references are content-addressed,
deduplicated, and bundled into the artifact (AVIF must be AV1-decodable at
producer ingress); public HTTPS images remain external. `--json` and the local
API report asset/ref counts, raw and encoded bytes, dedup savings, exact final
upload bytes, and unresolved or unsupported diagnostics. The final serialized
body is capped at 100 MiB (ciphertext field bounds align to that envelope
budget; exact final UTF-8 measurement remains authoritative). Encrypted exports
place bundled raster bytes only inside ciphertext. gno.sh currently serves
bundled images for public, secret-link, and encrypted readers; invite-only
image delivery remains fail-closed.

See [Publishing to gno.sh](PUBLISHING.md) for the visibility, public-agent,
privacy, verification, and current commercial boundaries.

## Skill Commands

Install GNO as a skill for AI coding assistants (Claude Code, Codex, OpenCode, OpenClaw, Hermes Agent).

### gno skill install

Install the GNO skill files, including nested recipe playbooks.

```bash
gno skill install                    # Project scope, Claude target
gno skill install --scope user       # User-wide installation
gno skill install --target codex     # For Codex instead of Claude
gno skill install --target hermes    # For Hermes Agent
gno skill install --target all       # All supported agents
gno skill install --force            # Overwrite existing
```

Options:

- `--scope <project|user>` - Installation scope (default: project)
- `--target <claude|codex|opencode|openclaw|hermes|all>` - Target agent (default: claude)
- `--force` - Overwrite existing installation

Supported targets: Claude Code, Codex, OpenCode, OpenClaw, Hermes Agent. Use `all` to install to every target.

At user scope, the Claude target follows `CLAUDE_CONFIG_DIR` and the Codex target follows `CODEX_HOME` when they are set, the same way `gno agents` does: the skill goes to `$CLAUDE_CONFIG_DIR/skills/gno` or `$CODEX_HOME/skills/gno`, and the command prints that directory. The value must be an absolute path. To install into several profile directories, run the command once per profile:

```bash
CLAUDE_CONFIG_DIR=~/.claude-instances/work gno skill install --scope user --target claude
```

`gno skill uninstall` and `gno skill paths` resolve the same directories.

**Compatibility:** As of their current releases, Grok Build (the xAI grok CLI) automatically reads Claude skill directories (`.claude/skills/` and `~/.claude/skills/`) with no extra configuration, and Cursor loads agent skills from `.claude/skills/` and `.codex/skills/` (project and user scope) in addition to its own `.cursor/skills/`. `--target claude` therefore covers Grok Build and Cursor; `--target codex` is also read by Cursor. Other skill-capable clients can copy the installed files; `gno skill paths` prints their locations.

### gno skill uninstall

Remove installed skill.

```bash
gno skill uninstall
gno skill uninstall --scope user
gno skill uninstall --target all
```

Options:

- `-s, --scope <project|user>` - Scope to uninstall from (default: project)
- `-t, --target <claude|codex|opencode|openclaw|hermes|all>` - Target to uninstall from (default: claude)

### gno skill show

Preview skill files without installing.

```bash
gno skill show
gno skill show --file SKILL.md
gno skill show --file recipes/brain-first-lookup.md
gno skill show --all
```

Options:

- `--file <name>` - Show specific markdown file only, including safe nested paths like `recipes/brain-first-lookup.md`
- `--all` - Show all skill markdown files

`--file` accepts relative POSIX markdown paths inside the bundled skill asset directory. Absolute paths, `..`, backslashes, and non-markdown paths are rejected.

### gno skill paths

Show installation paths for all scope/target combinations.

```bash
gno skill paths
gno skill paths --json
```

See [Using GNO with AI Agents](USE-CASES.md#ai-agent-integration) for setup guide.

## Agents Commands

Install a compact, versioned GNO protocol block into the **global (user-scope)
instruction files** of every AI harness detected on the machine, so agents
discover and use GNO without hand-pasted blocks that rot. The block is bounded
by stable markers; only the owned block is ever touched — your content outside
the markers stays byte-identical. See
[AGENT-INSTRUCTIONS.md](AGENT-INSTRUCTIONS.md) for the full harness matrix and
operator practices.

### gno agents install

```bash
gno agents install                       # every detected harness
gno agents install --target claude
gno agents install --dry-run             # unified diff, writes nothing
gno agents install --extra-dir ~/.claude-instances/work-cli
gno agents install --json
```

- Detects harnesses by their standard config dirs; undetected harnesses are
  skipped (never fabricated).
- Backup-first (`<file>.gno-agents.bak.<timestamp>`), atomic write, idempotent
  (second run is a no-op), symlink-aware (writes through links; shared files
  written once).
- Grok Build imports the Claude global file, so it is reported
  `covered via claude` — no double block. `--target grok` resolves the
  covering claude target too, but only when Grok itself is detected.
- `--extra-dir` (repeatable) serves nonstandard/multi-instance layouts
  explicitly; discovery never guesses.
- If a file cannot be updated (malformed markers, not UTF-8, unwritable), the
  command reports the failure and prints the complete block so you can paste
  it yourself; other targets still proceed.

### gno agents update

Refresh an installed block in place after a GNO upgrade (block version bump):

```bash
gno agents update
```

`update` only touches files that already contain the GNO block. A file
without one is reported `absent` with a hint to run `gno agents install`, and
is left as it is; no file is created. Use `gno agents install` to add the
block.

### gno agents verify

Deterministic per-target checks: exactly one marker block, version + hash match
the installed release. Targets sharing one real file (symlink schemes) are
verified once via the same ownership order as install; the rest report
`covered`.

```bash
gno agents verify
gno agents verify --json    # exit 1 when any target is outdated/missing/malformed; exit 2 when a file could not be read (status "error")
```

### gno agents uninstall

Remove the block and markers cleanly:

```bash
gno agents uninstall
gno agents uninstall --dry-run
```

## Tag Commands

Manage document tags. Tags are extracted from markdown frontmatter during sync.

**Tag format**: lowercase alphanumeric, hyphens, dots, slashes for hierarchy (e.g., `project/web`, `status.active`).

### gno metadata

List the typed metadata keys documents carry, with observed types, document
counts and most common values. See
[Typed metadata filters](TYPED-METADATA.md#discover-keys-and-values).

```bash
gno metadata                         # All active documents
gno metadata --collection notes      # One collection
gno metadata --values 20 --json      # Up to 20 values per key, JSON
```

Options: `-c, --collection <name>`, `--values <n>` (1-100, default 10),
`--json`, `--md`.

### gno tags

List all tags with document counts.

```bash
gno tags                    # All tags
gno tags --collection notes # Tags in collection
gno tags --json
```

### gno tags add

Add tag(s) to a document.

```bash
gno tags add abc123 work
gno tags add abc123 project/alpha urgent
```

### gno tags rm

Remove tag(s) from a document.

```bash
gno tags rm abc123 obsolete
gno tags rm abc123 draft wip
```

Tag changes update the document's YAML frontmatter on disk.

## Link Commands

Navigate document relationships via wiki links and markdown links.

### gno links

List outgoing links from a document.

```bash
gno links gno://notes/source.md        # List all links
gno links #abc123 --type wiki          # Wiki links only
gno links source.md --edge-type mentions --json
gno links source.md --relation mentions --json
gno links source.md --json
```

Options:

- `--type <wiki|markdown>` - Filter positional links by syntax
- `--edge-type <type>`, `--relation <type>` - Filter semantic relationship edges
- `--json`, `--md` - Output format

Default output shows positional link type, target, display text, line/column, and whether the target resolves to an indexed document. Links resolve the same way as everywhere else in GNO, including across the collections of a [link workspace](CONFIGURATION.md#link-workspaces); JSON output names the resolved document's collection (`resolvedCollection`). A link that matches several equally good files is shown unresolved; `gno audit links` lists the candidates. `--edge-type`/`--relation` are aliases for the same semantic edge type filter; either switches to the semantic edge layer and returns `edgeType`, `relationType`, `confidence`, and `edgeSource`. They cannot be combined with `--type`, and if both aliases are supplied they must match.

### gno backlinks

List documents that link TO a target document.

```bash
gno backlinks gno://notes/target.md
gno backlinks #abc123 --collection notes
gno backlinks target.md --relation related_to --json
gno backlinks target.md --json
```

Options:

- `-c, --collection <name>` - Filter by source collection
- `--edge-type <type>`, `--relation <type>` - Filter semantic relationship backlinks
- `--json`, `--md` - Output format

Without `--collection`, backlinks come from every collection. In a [link workspace](CONFIGURATION.md#link-workspaces), a plain `[[Note]]` in a sibling collection counts as a backlink when it resolves to this document; JSON output names each linking document's collection (`sourceCollection`).

### gno similar

Find semantically similar documents using vector embeddings.

```bash
gno similar gno://notes/note.md
gno similar #abc123 --limit 10 --threshold 0.5
gno similar doc.md --cross-collection --json
```

Options:

- `-n, --limit <num>` - Max results (default: 5)
- `--threshold <num>` - Minimum similarity (default: 0.7)
- `--cross-collection` - Search across all collections
- `--json`, `--md` - Output format

**Requirements**: Embeddings must be generated with `gno embed` or `gno index`.
**Similarity basis**: Uses the stored embedding of the doc's first chunk (the lowest-seq chunk with a current embedding). MCP `gno_similar`, the REST API and graph similarity edges use the same rule, so scores match.

### gno graph

Export knowledge graph of document links (wiki links, markdown links, similarity edges).
JSON output includes a `report` block with hubs, bridge candidates, isolated
documents, unresolved-link counts, edge-type totals, and deterministic
community summaries.

```bash
gno graph                           # JSON output (default)
gno graph --dot                     # Graphviz DOT format
gno graph --mermaid                 # Mermaid diagram format
gno graph -c notes                  # Single collection
gno graph --include-similar         # Add similarity edges
gno graph --neighbors gno://notes/auth.md
gno graph --from gno://notes/a.md --to gno://notes/b.md
gno graph query gno://notes/auth.md --edge-type mentions --json
```

Options:

- `-c, --collection <name>` - Filter to single collection
- `--limit <n>` - Max nodes (default: 2000)
- `--edge-limit <n>` - Max edges (default: 10000)
- `--include-similar` - Include similarity edges
- `--threshold <num>` - Similarity threshold (default: 0.7)
- `--include-isolated` - Include nodes with no links
- `--similar-top-k <n>` - Similar docs per node (default: 5)
- `--neighbors <ref>` - Show incoming/outgoing graph neighbors for a document/node
- `--direction <both|out|in>` - Neighbor direction (default: `both`)
- `--from <ref>` / `--to <ref>` - Find shortest relationship path
- `--max-depth <n>` - Max path hops for `--from`/`--to` (default: 6)
- `--json` - JSON output (default)
- `--dot` - Graphviz DOT format
- `--mermaid` - Mermaid diagram format

#### `gno graph query`

Run a bounded typed-edge traversal from one document. It uses the typed
`doc_edges` projection, so `relations:` frontmatter and graph-hinted links can
be traversed by relation type.

Options:

- `--direction <both|out|in>` - Traversal direction (default: `both`)
- `--edge-type <type>` - Filter to one typed edge/relation
- `--max-depth <n>` - Maximum traversal depth (default: 2)
- `--max-nodes <n>` - Maximum returned nodes (default: 100)
- `--frontier-limit <n>` - Max frontier width per depth (default: 100)
- `--visited-limit <n>` - Max visited rows during traversal (default: 500)
- `--json` - JSON output using `graph-query.schema.json`

**Pipeline to Graphviz**:

```bash
gno graph --dot | dot -Tsvg > graph.svg
```

**Pipeline to Mermaid Live**:

```bash
gno graph --mermaid | pbcopy
# Paste into https://mermaid.live
```

Similarity edges use each document's first-chunk embedding, the same source vector as `gno similar`.

## Knowledge Change Commands

```bash
gno changes --since 2026-07-20T00:00:00Z --json
gno changes --follow --jsonl
gno changes --follow --jsonl --cursor "$(cat ~/.gno-changes.cursor)"
gno diff gno://notes/plan.md --json
gno impact gno://notes/plan.md --max-depth 3 --max-edges 250 --json
gno impact gno://notes/plan.md --collection notes --collection work --json
```

- `gno changes` lists retained metadata-only lifecycle entries. `--since`
  accepts an ISO-8601 time or an opaque cursor returned by an earlier response.
- `gno changes --follow --jsonl` streams new journal events as they land, one
  JSON object per line: `{"event": <change>, "postCursor": "<cursor>"}`.
  `postCursor` is the cursor after that event; persist it once you have handled
  the line and restart with `--cursor <postCursor>` to resume with no gap.
  Delivery is at-least-once (a line you received but never checkpointed comes
  again), so handle events idempotently by `event.id`. Without `--cursor` the
  stream starts at the current tail and never backfills. Quiet periods print
  nothing (no keepalive in v1). SIGINT/SIGTERM exit 0. If your cursor has
  fallen out of retention the stream prints one
  `{"error": "cursor_expired", "earliestCursor": ..., "latestCursor": ...}`
  line and exits 2: backfill from `earliestCursor` or tail from
  `latestCursor`, your call. `--follow` excludes `--since`, `--limit`, and
  `--json`; `--collection` filters the stream. Contract:
  `changes-follow-event.schema.json`.
- `gno diff` returns the latest retained structural delta; `--change <id>`
  selects an exact opaque change ID. Link changes are recorded only for
  Markdown notes, the only documents GNO reads links from; other documents
  still record their content changes. Source bodies are never retained, and
  missing prior structure is disclosed through `history` and
  `structureDelta.truncated`.
- `gno impact` follows inbound typed, wiki, and Markdown dependencies. Depth,
  node, edge, frontier, and visited-row caps are always enforced, and every result
  includes an evidence path back to the changed document. Without `--collection`
  it covers every collection; repeat `-c, --collection <name>` to limit it.
  A scoped run only visits documents in those collections, so a dependency that
  only reaches your document through another collection is not reported. Each
  impacted document names its collection.
- Journal entries retain metadata and bounded structural summaries, not source
  bodies. Retention may expire an opaque cursor; that response returns no
  fabricated history and directs the caller to restart from the disclosed
  earliest cursor.
- Machine-readable contracts: `changes.schema.json`,
  `changes-follow-event.schema.json`, `document-diff.schema.json`, and
  `impact.schema.json`.

## Admin Commands

### gno peek

Cheap read-only snapshot of index counts, backlog, recent files, and whether
serve is up. One invocation; no model or embedding initialization. Use this
instead of composing `gno status` + `gno ls` + `gno changes`. Keep
`gno status` for activation, onboarding, and the full health payload.

```bash
gno peek
gno peek --json
```

Uninitialized is success: `--json` returns `initialized: false` with pinned
nulls and `recent: []`, exit 0. Any subquery failure returns an atomic
`RUNTIME` envelope and exits 2. Peek never emits a half-filled snapshot.

JSON is `peek@1.0`. `recent[].absPath` is the path to open a recent file
without `gno get`. `serve.running` reads the serve pid-file written by
`gno serve --detach`. A foreground `gno serve` is not detected. There is no
HTTP probe. A stale pid reports `running: false` and `url: null`. When
`serve.running` is true, open a document in the Web UI with the frozen
template `{serveUrl}/doc?uri=<encodeURIComponent(uri)>` (`serve.url` +
document URI; optional `#anchor`). See
[Document deep links](./WEB-UI.md#document-deep-links).

### gno status

Show index status plus the shared retrieval activation contract.

```bash
gno status
gno status --json
```

Status lists configured collections only, and the embedding backlog counts
configured collections only. Opening an index never deletes a collection: if
the index holds documents of a collection the config does not list (you
removed it by editing the config file, or a different `--config` points at
this index), status lists it under `Collections not in this config` (JSON:
`staleCollections`), and every other command refuses to open the index with an
error naming that index until you open a separate index (`--index <name>`), add
the collection back, or run `gno cleanup` (targeting that index) to delete its
index data. A running `gno serve`, `gno daemon`,
`gno mcp` or SDK client refuses requests the same way (REST answers `409` with
code `STALE_COLLECTIONS`; MCP `gno_status` and `gno_peek` still answer). `gno collection remove` deletes a
collection's documents at once.

Status checks each configured collection's folder when it runs. A folder that
is missing or unreadable (an unmounted drive, an offline sync folder, a
renamed directory) is named under its collection, and its documents are kept
and still counted:

```text
  notes: 120 docs, 480 chunks
    Root unavailable: /Volumes/Drive/notes
      [SOURCE_AVAILABILITY_UNKNOWN] Collection root is missing or unreadable (ENOENT: no such file or directory); indexed documents were kept
```

JSON output adds `rootError` (`code`, `message`) to that collection, and
`healthy` is false. The report clears as soon as the folder is back, without
an update. For collections with `sourceAvailability: local`, status checks
that the folder exists and may be read without listing it, so it never
downloads a cloud folder's listing. See
[Troubleshooting](TROUBLESHOOTING.md#collection-root-could-not-be-resolved-after-an-update).

Each collection in a [link workspace](CONFIGURATION.md#link-workspaces) gets a
`Link workspace:` line with the workspace folder and whether it was detected
(nearest `.obsidian` folder) or configured (`workspaceRoot`). JSON output
carries `workspaceRoot` and `workspaceSource` per collection; `workspaceRoot`
is omitted for remote callers, like other folder paths.

`chunking` in JSON reports configured and applied size/overlap, an
`empty`, `legacy-default`, `current`, `pending`, or `mixed` state, and pending
document/mirror counts. `applied` is null for empty/mixed layouts. These counts
describe cached chunks; check source errors and embedding backlog separately.
Healthy default terminal output stays unchanged. Custom or pending settings
are shown with the applied policy and any required `gno update` work.

`activation.usable` means at least one configured collection passed a local,
corpus-derived lexical retrieval proof; `activation.healthy` means no
configured collection failed its proof. A collection with no documents yet is
informational, not a failure: status lists it as `no documents yet` with the
remediation `gno update`. Status exits 0 even when those fields are false
so automation can inspect remediation. It does not start connector children,
initialize/download models, or invoke remote inference.

Embedding backlog uses the partition this runtime's retrieval reads, so an
incomplete shadow partition never reads as lost embeddings. Status cannot load a model, so every query and embed records the identity it resolved under a key of its runtime (Bun and binding version, platform, the model URI and the `GNO_LLAMA_GPU`, `NODE_LLAMA_CPP_GPU`, `GNO_EMBED_*` settings). Status looks that record up for its own process and applies the same selection rule retrieval uses, so the partition it marks is the one this runtime's queries read.
When more than one partition exists (or one is legacy, or a runtime was
measured incompatible), status prints a `Vector partitions:` block: first
what this runtime reads (a partition, lexical retrieval only with the reason,
or not resolved yet: run a query or `gno embed`), then every partition with its
state, chunk count, provenance (for example `CUDA, Bun 1.4.2`) and the runtimes
that read it, and a `gno vec drop` hint for each shadow partition (legacy
shadows included) this runtime does not read and each active partition that a
newer one has replaced. JSON output carries `vectorRuntime` and
`vectorPartitions`. Until this runtime has resolved, counts fall back to the
activated runtime-independent partition.

Once exact-input storage is in use, the backlog counts pending document/chunk
owners, so documents sharing text can need separate embeddings when their
titles differ. Collection chunk totals stay deduplicated; a shared chunk counts
as embedded only when every active owner in that collection has matching input
coverage. Older indexes without exact-input storage retain legacy counts.
Status reads saved coverage without loading the model; `gno embed --dry-run`
also resolves the current runtime identity. `--force` is unnecessary for
correcting status.

Semantic availability is separate: unknown resident capability is
`semantic_not_checked`; only a positively known unavailable vector runtime is
`vector_unavailable`. Connector status is a bounded passive projection of
explicit verification receipts. Only the first 64
target/collection pairs are listed; `connectorProjection.truncated` marks that
more exist, and `connectorProjection.omitted` counts those unlisted pairs by
outcome. Every pair, listed or not, is evaluated from cached receipts, and
connector health is decided from all of them, so a large vault whose checks all
pass reports healthy. The terminal line reads, for example,
`Connector projection: 64/175 target/collection checks shown; 111 omitted (111 passed)`.

JSON output includes a safe `resident-status@1.0` lifecycle projection. A
direct `gno status` invocation reports `mode:"direct-cli"` and
`resident:false`; it does not pretend to be attached to a live server.

Status also projects `contentTypeBoost.rules` as redacted rule IDs and effective
factors plus the full `rulesFingerprint`. Configured path prefixes are never
included. The same projection is available from REST, MCP, and SDK status.

The `Memory:` section (JSON `memory`) counts valid managed memory records per
`memoryManaged` collection and lists malformed files with their diagnostic
codes; those files are excluded from managed recall until repaired. Without any
memory-managed collection it reads `Memory: no memory-managed collections`.

### gno doctor

Check system health.

```bash
gno doctor
gno doctor --json
```

Checks include:

- config + database presence
- code-chunking mode + supported extensions
- SQLite FTS5 availability
- vendored `fts5-snowball` extension loading
- `sqlite-vec` extension loading and effective SQLite memory-map size (`sqlite-mmap`)
- local model cache readiness
- embedding fingerprint freshness: current fingerprint, pending/stale chunks,
  legacy empty-fingerprint vectors, and mixed stored fingerprint groups
- embedding speed: backend, last measured chunks per second on this machine and
  the time to embed the pending chunks (`embedding-rate`; warns above one hour,
  or when another backend was measured at least 1.5 times faster here)
- downloaded models never verified against the published hash, or found damaged
  by `gno models verify` (`model-integrity`)
- vector partitions: the partition this runtime's retrieval uses, every other partition with
  state, chunk count and provenance, and runtimes measured incompatible
  (`vector-partitions`, warns when anything beyond one healthy partition exists)
- coarse vector mirror health (`coarse-mirror`): v2 bit mirror freshness (`clean`,
  `dirty`, `missing`, `unsupported`), stored build-time recall@10 self-check
  result, active routing state, and `gno vec sync` remediation when dirty or missing
- per-collection corpus-derived lexical retrieval proof
- collection folders that are missing or unreadable right now
  (`collection-roots`, warning): each names the collection, its folder and
  the error; indexed documents are kept
- passive projection of explicit connector proof receipts
- MCP registrations whose Bun or GNO path is missing or whose Bun is older
  than the supported minimum (`mcp-runtime`, error), or that use a different
  Bun than the one running doctor (information); each names the
  `gno mcp install --force` command that repairs it
- a running `serve` or `daemon` on a Bun older than the supported minimum
  (`resident-runtime`, error) or older than the current one (warning), with
  the steps to restart it; this also covers a resident started by an older
  GNO version, which `--stop` will not signal

Doctor exits 2 when lexical activation fails. A collection with no documents
yet is not a failure: doctor shows it as informational (`i`) with its
remediation (add files, then `gno update`). Connector failures, a truncated
projection, or a missing collection folder remain warnings for process-exit
purposes but make the structured doctor result non-healthy. Doctor never actively starts a connector or model.

### gno cleanup

Delete the documents of indexed collections the config does not list, then
orphaned content, chunks, and vectors. Before deleting, cleanup names each of
those collections on stderr (`Deleting collections not in this config:`, or
`{"deleting": [...]}` with `--json`). It deletes whatever the config you pass
omits, so run it with the config that owns the index. `--json` prints
`droppedCollections` and the orphan counts.

```bash
gno cleanup
gno cleanup --json
```

### gno reset

Reset to fresh state. The data directory is cleared except for the private
request ledger (`write-receipts/`), which is kept so recorded request IDs
cannot run again.

```bash
gno reset --confirm
```

### gno vec

Vector index maintenance. Use when vector search returns empty despite embeddings existing.

```bash
gno vec sync      # Sync the vec0 index with the stored vectors
gno vec rebuild   # Full rebuild of the vec0 index
gno vec drop 9a8b7c6d5e4f   # Drop an abandoned or replaced partition
gno vec export -c docs -o docs.gnovec   # Export finished vectors for another machine
gno vec gc --dry-run        # Report stored vectors no active document can use
gno vec gc                  # Remove them
gno vec gc --strict         # Remove every vector without its own active document
gno vec prune     # Remove superseded legacy vec_<hash> tables and content_vectors rows
gno vec prune --vacuum      # Prune and run in-place SQLite VACUUM to shrink the DB file
```

- `sync` - Fast incremental sync of both the float32 (`vec_v1_*`) and binary coarse (`vec_v2_*`) mirrors from stored vectors without re-embedding; runs the build-time recall self-check when the partition is above the exact cost budget
- `rebuild` - Full rebuild of the vector mirrors from stored vectors without re-embedding and re-runs the build-time recall self-check when eligible
- `drop <partition>` - Remove an abandoned shadow vector partition (legacy
  shadows included) or a replaced active one that this runtime's retrieval does
  not read (id prefix of at least 8 characters from `gno status`) with its
  vectors. A partition is replaced once you embedded everything again after the
  model file or a vector-defining setting changed. Status prints the hint for
  exactly the partitions drop accepts. Other active partitions, legacy ones
  included, are refused: another runtime may read them, and an active legacy
  partition may hold the only copy of the vectors until its one-time re-key.
- `export` - Write the finished vectors of the named collections (`-c`,
  repeatable) to a `.gnovec` file for `gno embed --from <file>` on another
  machine. It only reads: other GNO processes can keep running. The file holds no
  text, titles, paths or collection names, but vectors can partly reveal their
  text, so treat it like the notes. `--hashes-stdin` is how GNO answers another
  machine over SSH. See [Several Machines](guides/several-machines.md).
- `gc` - Remove stored vector variants that no active document can use, in
  every partition (active, shadow and legacy-keyed), with their owner bindings
  and vector index rows. A vector stays while any active document with the same
  content produces it, in any collection, including a moved file that has not
  been re-embedded yet (the next `gno embed` reuses it). `--dry-run` reads the
  index read-only, without the write lease, and reports per partition how many
  vectors and how many bytes of embeddings would go. Legacy `content_vectors`
  are left to `gno cleanup` (orphaned rows) and `prune` (superseded rows). `gc`
  removes at once: a deleted file brought back afterwards is embedded again.
- `gc --strict` - Keep a vector only while its own document is active and
  unchanged. Identical content elsewhere no longer keeps it: use this when a
  collection you only search by keyword (indexed, never embedded) holds copies
  of deleted notes, which keep their vectors under the default rule. A
  document whose vector goes this way is embedded again by its next
  `gno embed`. When a run removes a fifth of a partition or more (at least
  one vector for every 4 it keeps), it rebuilds the partition's vector
  indexes from the vectors that stay instead of deleting their rows one by
  one, and they end up compact (`rebuilt` in a strict `--json` report). Removing 199,000 of
  200,000 vectors of 1,024 dimensions took 24 s this way, against 44 s
  deleting rows, which freed 0.8 GB less inside the file. Stopping a strict run
  at any point (Ctrl-C, a timeout, a crash) is safe: search keeps working,
  reading the stored vectors directly until the indexes are rebuilt, and
  running the command again finishes the job. A restart preserves the same
  recall check as an uninterrupted run, so a failed check still keeps search
  exact. `--dry-run --strict` reports
  what a strict run would remove and rebuild.
- `prune` - Remove superseded legacy `vec_<hash>` tables and `content_vectors`
  rows for models that already have an activated v1 vector partition, plus
  orphaned `vec_v1_*` and `vec_v2_*` tables and mapping/state rows absent from
  `vector_partitions`. Models without an activated partition keep their legacy
  tables and rows. Pass `--vacuum` to reclaim OS disk space in-place, or run
  SQLite `VACUUM INTO` a new file for large databases.
- `--json` - JSON output format

**Automatic vector GC.** Every `gno embed` pass, including background
embedding in `gno serve` and `gno daemon`, ends by collecting, for the model it
embedded, the vectors that documents deactivated by `gno update` (deleted or
moved files) or re-embedded content left unused **at least 7 days ago**. Until
then a file brought back with the same content (restored, or a branch switched
back) reuses its vector without embedding. The check costs one indexed lookup
when nothing is due, and a pass handles at most 5,000 vectors (about a quarter
of a second), so a large backlog is collected over several passes, or at once
with `gno vec gc`. A pass stopped by `--max-chunks` or `--max-seconds` collects
too, so it can run up to that quarter second past the limit. A failure is shown
as a warning (`vectorGcError` in `--json`) and does not fail the run.
`gno serve` and `gno daemon` run a pass after content changes (and at start
when chunks are pending), so in an index that stops changing, vectors that
become due wait for the next pass or a `gno vec gc`. Turn it
off with `GNO_NO_AUTO_VECTOR_GC=1`. Run `gno vec gc` once
after upgrading to also collect vectors orphaned before this release, and for
other models' partitions.

**Reclaiming disk space.** Removing vectors makes their space reusable inside
the database, including the vector index space a `gc --strict` rebuild frees;
the file does not shrink (`gno vec gc` reports the file size and its free
space). To shrink it, compact the database as a separate step, either
with `gno vec prune --vacuum` (under the write lease; it also removes superseded
legacy vector tables and rows first, see `prune` above) or by hand:

```bash
# Stop gno serve, gno daemon and MCP servers using this index first.
cp ~/.local/share/gno/index-default.sqlite ~/index-backup.sqlite   # path: gno status
sqlite3 ~/.local/share/gno/index-default.sqlite \
  "PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);"
```

`VACUUM` rewrites the whole database: it needs free disk space of up to twice
the database size while it runs, holds an exclusive lock (every read and write
waits or fails with busy), and in WAL mode writes the rewritten pages through
the WAL, which the final checkpoint truncates. It is never run automatically.

`sync` and `rebuild` work on the active vector partition of the current
embedding model (the vectors `gno embed` writes since 2.7) and report its
counts. An index that never activated a partition keeps using its legacy
`content_vectors` vectors.

**When to use**: If `gno similar` returns empty results but embeddings exist, run `gno vec sync`.

## Output Formats

| Format   | Flag      | Use Case            |
| -------- | --------- | ------------------- |
| Terminal | (default) | Human reading       |
| JSON     | `--json`  | Scripting, parsing  |
| Files    | `--files` | Pipe to other tools |
| CSV      | `--csv`   | Spreadsheet import  |
| Markdown | `--md`    | Documentation       |
| XML      | `--xml`   | XML tooling         |

Example:

```bash
# Get file URIs for piping
gno search "important" --files | xargs gno get

# Parse JSON in scripts
gno search "test" --json | jq '.results[].uri'
```

## Exit Codes

| Code | Meaning                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------ |
| 0    | Success                                                                                                |
| 1    | Validation error (bad input)                                                                           |
| 2    | Runtime error (IO, DB, model)                                                                          |
| 3    | `NOT_RUNNING` — `--status` / `--stop` found no live matching process                                   |
| 4    | `BUSY` — write-lease contention, a lost `remember --supersede` race, or a concurrent `sessions import` |

Exit code `3` is reserved for `gno serve --status` / `--stop` and `gno daemon --status` / `--stop`. See [Long-Running Processes](#long-running-processes) below for the management contract. Exit code `4` on mutating index commands means another writer holds the lease — retry when it finishes, or raise `--lock-wait`. `gno audit` also uses `4` when the report contains findings.

## Long-Running Processes

Both `gno daemon` and `gno serve` ship with a symmetric set of management flags so you can self-background, inspect, and stop them without `nohup`, `launchd`, or `systemd` units. The contract is identical for both commands.

| Flag                | Purpose                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `--detach`          | Self-spawn a detached child; parent prints `pid` (+ url for serve) and exits 0. macOS/Linux only. |
| `--status`          | Read pid-file, check liveness, print status. Pair with `--json` for machine output.               |
| `--stop`            | SIGTERM the recorded pid, poll up to 12s, fall back to SIGKILL.                                   |
| `--pid-file <path>` | Override pid-file location (defaults to `{data}/{kind}.pid`).                                     |
| `--log-file <path>` | Override log-file location (append-only; defaults to `{data}/{kind}.log`).                        |

`--detach`, `--status`, and `--stop` are mutually exclusive (Commander emits a clean conflict error if you combine them).

**`--json` is gated to `--status`.** Passing `--json` with `--detach`, `--stop`, or the foreground path produces a `VALIDATION` error (exit 1). The message names the command you invoked:

```
--json is only supported with `gno serve --status`
--json is only supported with `gno daemon --status`
```

`--detach` writes a JSON pid-file at `{data}/{kind}.pid` containing `{pid, port, cmd, version, started_at}`. For `serve`, `port` hosts Web, REST, and MCP; for `daemon`, it hosts the headless MCP gateway. `{data}` resolves to `resolveDirs().data` (honours `GNO_DATA_DIR`); pass `--pid-file` to override.

**`--status` exit codes:**

- `0` — a live matching process was found; stdout carries the [process-status payload](../spec/output-schemas/process-status.schema.json) (terminal table without `--json`, JSON object with `--json`). JSON includes a best-effort copy of the live listener's redacted resident snapshot.
- `3` (`NOT_RUNNING`) — no live matching process. **The stdout payload is still emitted in JSON mode** so machine consumers always get the schema-shaped result; the `NOT_RUNNING` envelope only appears on stderr in JSON mode (and not at all in terminal mode).

**`--stop` exit codes:**

- `0` — process stopped (SIGTERM clean, or SIGKILL fallback).
- `3` (`NOT_RUNNING`) — no pid-file or the recorded pid is dead. **Silent**: nothing is written to stderr (no error envelope), so script `--stop` against the exit code, not stderr text.
- `1` (`VALIDATION`) — refusing to signal a live foreign-version pid (see live-foreign case below); the message tells the operator to terminate manually and delete the pid-file.
- `2` (`RUNTIME`) — SIGTERM + SIGKILL both timed out.

**Live-foreign case (operator upgraded gno mid-run).** If the pid-file records a live process whose `version` doesn't match the current binary, `--stop` refuses to signal it (the binary that started it is the only one trusted to manage its lifecycle). `--status --json` returns `running:false` plus a NOT_RUNNING envelope on stderr that carries:

```json
{
  "code": "NOT_RUNNING",
  "details": {
    "foreign_live": {
      "pid": 12345,
      "recorded_version": "1.0.4",
      "current_version": "1.1.0"
    }
  }
}
```

Operators should `kill <pid>` manually and remove the pid-file before relaunching.

### gno daemon

Start a headless long-running watcher process for continuous indexing.

```bash
gno daemon
gno daemon --port 8080
gno daemon --no-sync-on-start
gno daemon --detach
```

Options:

- `--no-sync-on-start` - Skip the initial sync pass and only watch future file changes
- `-p, --port <num>` - Streamable HTTP MCP port (default: 3000)
- `--host`, `--mcp-token-file`, repeatable `--mcp-allowed-host` /
  `--mcp-allowed-origin`, and `--mcp-enable-write` - see
  [Resident HTTP MCP security](MCP.md#resident-http-transport)
- `--mcp-tool-profile <core|full>` - advertised MCP tool set; overrides
  `gateway.toolProfile`, default `full`, read at listener start - see
  [Tool Profiles](MCP.md#tool-profiles)
- `--detach` / `--status` / `--stop` / `--pid-file <path>` / `--log-file <path>` - see [shared management contract](#long-running-processes) above

**Behavior:**

- Opens the selected index DB and loads config
- Starts the same watcher + embed scheduler used by `gno serve`
- Exact eligible paths always use content-hash synchronization; ambiguous
  atomic-save, directory, missing-name, and recursive-delete events use bounded
  failure-safe reconciliation and durable retry
- Unsupported anchored handles or bounded reconciliation overflow escalate to
  full collection sync; no network/removable filesystem guarantee is implied
- Runs an initial sync by default, then embeds backlog immediately
- Foreground: stays in the foreground until `SIGINT` / `SIGTERM` / `SIGHUP` (ignored under `nohup`), then shuts down gracefully
- Detached: parent prints `PID <pid>` and exits 0; child writes to `{data}/daemon.log` (or `--log-file`) in append mode
- Hosts `/mcp` without the Web UI or browser REST routes
- Hosts `GET /api/resident/status` alongside `/mcp`; full `GET /api/status`
  remains loopback-only because it includes local index and configuration
  details
- With `findings.enabled: true` in config, runs the read-only audit on
  `findings.cadence` and writes findings records into `findings.collection`
  (report-only, lease-aware, silent when clean). Startup fails when the
  collection is unset or unknown. `--status` prints a `findings` line and
  `--status --json` adds a `findings` object (`state`, timestamps, counts,
  `error`; `null` when the pass is not configured). See
  [Daemon Mode](DAEMON.md#scheduled-findings-pass).

**Notes:**

- Serve and daemon are mutually exclusive resident modes for one data
  directory. A second owner fails startup with the current owner hint.
- For normie/local UI usage, prefer the desktop app or `gno serve`.

**Managing the daemon:**

```bash
# Start detached
gno daemon --detach

# Check status (terminal)
gno daemon --status

# Check status (machine-readable; exits 3 when not running)
gno daemon --status --json

# Stop gracefully (SIGTERM with 12s timeout, SIGKILL fallback)
gno daemon --stop

# Override paths
gno daemon --detach --pid-file /tmp/gd.pid --log-file /tmp/gd.log
```

### gno serve

Start a local web server for visual search and document browsing.

```bash
gno serve
gno serve --port 8080
gno serve --detach
```

`gno peek --json` reports `serve.running` only for a detached child that wrote
the serve pid-file. A foreground `gno serve` stays invisible to peek.

Options:

- `-p, --port <num>` - Port to listen on (default: 3000)
- `--dev` - Serve the development bundle with HMR. Default `gno serve` is production (committed SPA snapshot; refresh with `bun scripts/build-spa-production.ts`).
- First-page-load bars (localhost production, cold JS cache): P95 first paint of home chrome ≤ 200ms; P95 TTI (Search click → `/search`) ≤ 1s. Measure with `bun run bench:webui-first-page`. Filled health data is not either bar; this is not a 200ms TTI claim.
- `--host`, `--mcp-token-file`, repeatable `--mcp-allowed-host` /
  `--mcp-allowed-origin`, and `--mcp-enable-write` - see
  [Resident HTTP MCP security](MCP.md#resident-http-transport)
- `--mcp-tool-profile <core|full>` - advertised MCP tool set; overrides
  `gateway.toolProfile`, default `full`, read at listener start - see
  [Tool Profiles](MCP.md#tool-profiles)
- `--detach` / `--status` / `--stop` / `--pid-file <path>` / `--log-file <path>` - see [shared management contract](#long-running-processes) above

**Features:**

- **Dashboard** (`/`) - Index stats, collection overview, health status
- **First run** (`/`) - Guided folder setup, preset chooser, and health center
- **Search** (`/search`) - Full-text BM25 search with highlighted snippets
- **Browse** (`/browse`) - Collection and document list with filtering
- **Document View** (`/doc`) - Rendered document content with syntax highlighting

**API Endpoints:**

- `GET /api/health` - Health check
- `GET /api/status` - Index status, onboarding, health center, and resident lifecycle
- `GET /api/resident/status` - Safe resident-only counters and lifecycle state
- `GET /api/collections` - List collections
- `GET /api/docs` - List documents (paginated: `?limit=20&offset=0&collection=name`)
- `GET /api/doc` - Get document content (`?uri=gno://collection/path`)
- `POST /api/search` - Search (`{"query": "...", "limit": 10}`)
- `/mcp` - Stateful MCP 2025-11-25 Streamable HTTP (POST/GET/DELETE)

**Security:**

- Binds to literal `127.0.0.1` and remains loopback-only even when MCP token
  settings are present
- `gno serve` rejects non-loopback hosts because Web and REST share the
  listener; use `gno daemon` for authenticated non-loopback MCP
- Content Security Policy headers
- CSRF protection for mutations
- DNS rebinding protection

**Managing the server:**

```bash
# Start in foreground
gno serve --port 3001

# Start detached (parent prints {pid, url} and exits 0)
gno serve --detach --port 3001

# Check status (exit 3 when not running)
gno serve --status
gno serve --status --json

# Stop gracefully
gno serve --stop
```

> Want live indexing without the browser? Use `gno daemon`.

> **Windows note**: `--detach` is **not supported** on Windows and returns a `VALIDATION` error pointing to WSL. `--status` / `--stop` / `--pid-file` / `--log-file` remain parseable but have nothing to manage in the absence of a detached child.

## Shell Completion

Enable tab completion for gno commands.

### Install Automatically

```bash
gno completion install
```

Auto-detects your shell and installs to the appropriate config file.

### Manual Installation

```bash
# Bash (add to ~/.bashrc)
gno completion bash >> ~/.bashrc

# Zsh (add to ~/.zshrc)
gno completion zsh >> ~/.zshrc

# Fish
gno completion fish > ~/.config/fish/completions/gno.fish
```

Restart your shell or source the config file to activate.

### Completion Features

- Commands and subcommands
- All flags and options
- Collection names (dynamic, when DB available)

## MCP Server

Start MCP server for AI assistant integration.

```bash
gno mcp
gno mcp --enable-write
gno mcp --tool-profile core
```

Options:

- `--enable-write` - Register the write tools (see [Write Tool Gating](MCP.md#write-tool-gating))
- `--tool-profile <core|full>` - Advertised tool set (default `full`); `core` is the 7-tool
  playbook set plus `gno_capture`/`gno_remember` with `--enable-write` - see
  [Tool Profiles](MCP.md#tool-profiles)

See [MCP Integration](MCP.md) for setup details.

`gno mcp install` writes an absolute, workspace-pinned entry: the current Bun
executable runs the current package's `src/index.ts`, followed by the active
`--index` and canonical absolute `--config` before `mcp`. It also persists
absolute `GNO_DATA_DIR` and `GNO_CACHE_DIR` values (`env` for standard clients
and Codex, `environment` for OpenCode). This is intentional; desktop clients
need not share the shell's `PATH` or GNO environment variables. Under a
version manager (mise, asdf, proto, Homebrew) the entry names the manager's
version-independent link to the same Bun and GNO when one exists, so upgrades
reach the registration; otherwise the output notes that the entry stays on the
current version. With `--force` on an existing entry, GNO rewrites only the Bun
and GNO paths and keeps the other settings unless you pass them again. Codex writes
native `~/.codex/config.toml` or project `.codex/config.toml` tables. Use
`gno mcp install --dry-run --json` to inspect the exact command, arguments, and
workspace values. If the target already has GNO configured, add `--force` to
preview the replacement without writing it.

## Custom metadata filters

Pass `--filter` with a JSON predicate to `search`, `vsearch`, `query` (including
structured input and `query diagnose`), `ask`, or `context build`:

```bash
gno search "rollout" --filter '{"op":"gte","key":"confidence","value":0.8}'
```

See [Typed metadata filters](TYPED-METADATA.md) for source YAML, operators,
missing-field truth tables, limits, and sync recovery. Fixed flags such as
`--tags-all` and `--collection` still intersect the custom predicate.

## Compiled project context

`gno context compiled` exports verified Capsules to owned Markdown artifacts.

```bash
gno context compiled preview --capsule capsule.json --budget 12000 --json
gno context compiled compile --capsule capsule.json --budget 12000 --output project.gno-context.md
gno context compiled check project.gno-context.md
gno context compiled refresh project.gno-context.md --capsule-output project-refresh-01.gno-context.capsule.json
```

Run `gno update` first when source files changed: freshness checks indexed state.
`check` exits 0 current, 3 stale, 4 conflict, 2 unverifiable; invalid input exits 1.
Compile requires a new output and creates an adjacent private ownership sidecar.
For each stale refresh choose a fresh Capsule output filename; current refresh is
a verified no-op. Budgets include all output bytes, and missing required facets
remain explicit. See [compiled context](COMPILED-CONTEXT.md) for bounds, inclusion
recipes, source privacy, and recovery. Existing `gno context check` is unchanged.
