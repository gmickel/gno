# GNO CLI Reference

Complete command reference for GNO.

## Global Flags

All commands accept:

| Flag              | Description                              |
| ----------------- | ---------------------------------------- |
| `--index <name>`  | Use alternate index (default: "default") |
| `--config <path>` | Override config file path                |
| `--no-color`      | Disable colored output                   |
| `--verbose`       | Enable verbose logging                   |
| `--yes`           | Non-interactive mode                     |
| `--json`          | JSON output (where supported)            |
| `--no-pager`      | Disable automatic paging                 |
| `--offline`       | Use cached models only                   |

Index names use 1–64 UTF-16 code units, start with a letter or number, and
reject trailing space/dot, `..`, separators, controls, and platform-invalid
punctuation. NFC/case-equivalent spellings share one identity. See
`docs/CLI.md` under Global Options for the complete canonical-byte contract.

## Initialization

### Optional index-wide chunking

User YAML can set `chunking: { maxTokens: 256, overlapPercent: 0.15 }`.
Defaults remain 800 approximate tokens and 0.15 overlap; unchanged/default
config does not force a rebuild. The token estimate uses four characters per
token, and overlap accepts a fraction from 0 through 0.5.

After changing policy, `gno index` rechunks cached mirrors and embeds changed
chunks. `gno update` performs the rechunking without embedding. The policy
applies across the index even for targeted source sync; original files are not
read merely to rechunk. `gno status --json` reports configured/applied policy,
pending mirrors/documents, and a separate embedding backlog. On
`CHUNKING_POLICY_CONFLICT`, reopen the client with the intended configuration.
Compare policies with separate `--config` files and `--index` names, holding
corpus, models, query set, and type boosts constant.

### gno setup

Preferred activation path: add one folder, prove a real exact lexical result,
then continue semantic indexing in the background.

```bash
gno setup <folder> --name <collection> [options]
```

| Option                    | Description                                               |
| ------------------------- | --------------------------------------------------------- |
| `--exclude <pattern>`     | Repeatable literal exclusion                              |
| `--authorize-secret-risk` | Explicitly allow likely-secret files                      |
| `--connector <id>`        | Install and smoke-test a connector; repeatable            |
| `--apply-profile`         | Apply a valid `.gno/index.yml` before setup               |
| `--no-semantic`           | Stop after lexical retrieval proof; start no model worker |
| `--json`                  | Structured activation receipt                             |

Setup is idempotent. Success means a corpus-derived BM25 query returned a
cited result; it does not imply that background semantic work already finished.

### gno init

```bash
gno init [<path>] [options]
```

| Option               | Description                                     |
| -------------------- | ----------------------------------------------- |
| `--name <name>`      | Collection name                                 |
| `--pattern <glob>`   | File pattern (default: `**/*`)                  |
| `--include <exts>`   | Extension allowlist (e.g., `.md,.pdf`)          |
| `--exclude <paths>`  | Exclude patterns (default: `.git,node_modules`) |
| `--tokenizer <type>` | FTS tokenizer: unicode61, porter, trigram       |
| `--language <code>`  | BCP-47 language hint                            |

## Collections

### gno collection add

```bash
gno collection add <path> --name <name> [options]
```

Options same as `init`, plus:

| Option                | Description                                          |
| --------------------- | ---------------------------------------------------- |
| `--embed-model <uri>` | Initial collection-specific embedding model override |

### gno collection list

```bash
gno collection list [--json|--md]
```

### gno collection remove

```bash
gno collection remove <name>
```

### gno collection rename

```bash
gno collection rename <old> <new>
```

### gno collection move

```bash
gno collection move <source> <destination> [--dry-run] [--json]
gno collection move --from-file <map> [--dry-run] [--json]
```

Index-only: after moving files on disk to another collection or path, keeps their identity, chunks and embeddings instead of re-indexing. Source: `#docid`, `collection/path` or a folder `collection/dir/`; destination: `collection`, `collection/dir/` or `collection/path`. Exits 1 when an item is refused (left for `gno update`).

### gno collection clear-embeddings

```bash
gno collection clear-embeddings <name> [--all] [--json]
```

### gno embed

```bash
gno embed [collection] [--collection <name>] [--from <source>[,<source>...]] [--fetch-only] [--force] [--model <uri>] [--batch-size <n>] [--max-chunks <n>] [--max-seconds <n>] [--dry-run] [--new-partition]
```

`--batch-size` is an upper limit, `64` by default (background embedding is capped at `32`): GNO sizes batches of a local model from its measured speed, so slow machines need no longer `models.inferenceTimeout`. Progress and `--json` report `backend`, `chunksPerSecond` and `estimatedSeconds`; `gno doctor` (`embedding-rate`) reports the last speed, the time to clear the backlog and a faster backend measured on this machine. Use `--max-chunks` or `--max-seconds` to process a large backlog in bounded slices.

Switching `GNO_LLAMA_GPU`, Bun version or thread count resumes the existing
vector partition when a measured sample of stored chunks matches. If it does
not, embed refuses to build a separate partition without `--new-partition`
(`--yes` alone never confirms); queries from that runtime fall back to lexical
retrieval with a `vector_runtime_incompatible` warning.

## Indexing

### gno update

Sync files from disk (no embedding).

```bash
gno update [--git-pull]
```

### gno index

Update and embed one collection, or all collections if you omit the name.

```bash
gno index [collection] [options]
gno index notes --path a.md sub/b.md
printf 'a.md\nsub/b.md\n' | gno index notes --paths-stdin --no-embed
```

| Option             | Description                                                |
| ------------------ | ---------------------------------------------------------- |
| `--path <path...>` | Reindex only the listed files (up to 256 paths)            |
| `--paths-stdin`    | Read one path per line from stdin without the 256-path cap |
| `--no-embed`       | Skip embedding                                             |
| `--no-graph`       | Skip typed-edge graph projection for this run              |
| `--models-pull`    | Download models if missing                                 |
| `--git-pull`       | Git pull before indexing                                   |

Both path options require a collection and cannot be used with `--git-pull`.
List at least one file, relative to the collection root or absolute within it.
GNO rejects directories and paths outside the collection. It skips the
collection's update command and marks missing files on the list as inactive.

`--paths-stdin` ignores blank and whitespace-only lines and preserves spaces
in filenames. Combine it with `--path` to merge and deduplicate both lists
without the 256-path limit.

`--no-graph` still updates documents, chunks and parsed links, but leaves the
graph marked dirty. The next `gno index` or `gno update` without `--no-graph`
reconciles every document changed in between.

### gno convert

Print the Markdown GNO would index for one file. Needs no config or index and
writes nothing.

```bash
gno convert <file> [--json]
```

`--json` adds `title`, `converter`, `mirrorHash` and `warnings`. Mail archives,
calendars and other multi-record formats are refused (`MULTI_DOCUMENT`); index
them in a collection instead.

### gno embed

Generate embeddings only.

```bash
gno embed [--from <source>[,<source>...]] [--fetch-only] [--force] [--model <uri>] [--batch-size <n>] [--max-chunks <n>] [--max-seconds <n>] [--dry-run] [--new-partition]
```

`--from desktop` (an SSH host) or `--from ./docs.gnovec` (a file from `gno vec
export`) takes finished vectors from another machine with the same notes and
embeds only the rest here. Both need the same embedding model. `--fetch-only`
leaves the rest pending. `embedSources` in `index.yml` is the default list;
`--from none` ignores it. Name only machines the user named.

## Project Profiles

Project-local `.gno/index.yml` files describe portable collection, context,
content-type, source-metadata, and retrieval-default intent. They never relocate
the database into the repository and are never applied implicitly.

```bash
gno profile check [path]
gno profile show [path]
gno profile diff [path]
gno profile apply [path]
gno setup . --apply-profile
```

`check` validates only. `show` emits normalized state. `diff` compares the
profile with local configuration. `apply` is additive/update-oriented and does
not infer deletions. Profile project roots are trusted local affinity inputs;
MCP/SDK/REST hints remain opaque and cannot become filesystem paths.

## Capture

### gno capture

Capture a note into an editable collection with provenance.

```bash
gno capture "thought to remember"
gno capture --stdin --collection notes --preset source-summary --tags inbox,gno
gno capture --file ./clip.md --source-url https://example.com --source-kind web --json
gno capture "meeting note" --quiet
```

Preset IDs: `blank`, `project-note`, `research-note`, `decision-note`,
`prompt-pattern`, `source-summary`, `idea-original`, `person`,
`company-project`, `meeting`.

Second-brain presets keep current synthesis above `## Timeline` and dated
evidence below it. Use `idea-original` for exact idea wording, `person` for
relationship/current-state notes, `company-project` for organizations or active
workstreams, and `meeting` for analysis above transcript/raw notes/action items.

Important behavior:

- Inline content, `--stdin`, and `--file` are mutually exclusive.
- Capture accepts text only; binary-like file/stdin content is rejected before
  writing.
- Without `--path`, `--folder`, or `--title`, captures use
  `inbox/YYYY-MM-DD/capture-<body-hash>.md` in UTC.
- Capture writes fail instead of replacing a late-arriving file.
- `--json` returns a capture receipt with separate write, sync, and embed status.
- Capture syncs the file into FTS but does not imply embedding unless
  `embed.status` is `completed`.
- `--request-id <id>` makes a retry safe; see
  [Retry-safe writes](#retry-safe-writes-request-ids).

## Memory

Fact-granular agent memory in a collection configured with
`memoryManaged: true`. Use `gno capture` for documents; use `remember` for one
fact that may later be superseded. Full contract: `docs/MEMORY.md`.

### gno remember

Store one fact, or propose candidates without writing.

```bash
gno remember "Prod deploys from main only" --scope project:gno            # candidates only, no write
gno remember "Prod deploys from main only" --scope project:gno --add      # write a new fact
gno remember "Prod deploys from release/*" --scope project:gno \
  --supersede gno://memory/facts/... --predecessor-hash <hash> --json     # replace a fact
gno remember "..." --scope family --scope shared --collection memory --add --source "standup 2026-09-03"
```

- `--scope` is required and repeatable (1-8); there is no implicit global
  scope. `--collection` may be omitted only when exactly one memory-managed
  collection exists.
- No decision flag returns `outcome: "candidates"` (likely matches in scope)
  and writes nothing. Decide with `--add`, or `--supersede <uri>` plus
  `--predecessor-hash <hash>` taken from `gno recall`.
- An exact duplicate returns `existing`; a lost supersede race exits 4
  (`MEMORY_SUPERSEDE_CONFLICT`): recall again and decide again.
- `--receipt <recall.json>` fences replays of recalled spans;
  `--derived-from gno://...` is rejected. `--source <text>` stores evidence.
- `--caller` / `--session` default from `$GNO_MEMORY_CALLER` /
  `$GNO_MEMORY_SESSION`, then `cli:<user>` / `ppid:<pid>`.
- `--request-id <id>` needs `--add` or `--supersede`; a candidates-only call
  with an ID is rejected `REQUEST_ID_INVALID`. It is unrelated to
  `--receipt`.

### gno recall

Budgeted, cited recall of current facts (superseded ones excluded).

```bash
gno recall "deploy branch" --scope project:gno
gno recall "kindergarten" --scope family --max-facts 3 --max-tokens 256 --json > receipt.json
```

- Same `--scope` / `--collection` / identity rules as `remember`.
- Each fact carries its `gno://` URI, `contentHash`, scopes, identity, and
  egress lineage; the result includes a content-free `receipt` to hand back
  to `remember --receipt`.
- Retrieval is hybrid when the embedding model is already cached, else
  lexical with the reason; recall never downloads a model.
- Nothing in scope prints the self-teaching line naming `gno remember`.

## Sessions

Manual import (plus opt-in automation) of local agent conversations (Codex,
Claude Code, OpenClaw, Hermes) into a dedicated archive: one config file with a `sessions` block
plus one named index. Every command except `discover` passes both flags;
the archive config with another index (or the archive index with another
config) fails with `SESSIONS_BINDING_MISMATCH`. Full guide: `docs/SESSIONS.md`.

```bash
gno sessions discover [--json]            # preview local stores; never imports
gno --config ~/gno-sessions/archive.yml --index sessions sessions init --archive ~/gno-sessions/archive --collection sessions-work
gno --config ~/gno-sessions/archive.yml --index sessions sessions source add codex --harness codex --path ~/.codex/sessions --collection sessions-work --project ~/work/api=sessions-api
gno --config ~/gno-sessions/archive.yml --index sessions sessions import --source codex --dry-run
gno --config ~/gno-sessions/archive.yml --index sessions sessions import --source codex --limit 200 --json
gno --config ~/gno-sessions/archive.yml --index sessions sessions import /abs/session.jsonl --collection sessions-work --format codex
gno --config ~/gno-sessions/archive.yml --index sessions sessions status --json
gno --config ~/gno-sessions/archive.yml --index sessions sessions prune --source codex [--apply]
gno --config ~/gno-sessions/archive.yml --index sessions sessions source remove codex   # archive kept

# Opt-in automation (off until enabled; imports run in `gno daemon` on the pair)
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation set claude --source claude-code [--cadence 30m] [--limit 200] [--retries 3]
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation preview claude [--json]
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation enable claude --hook claude-code [--settings <abs settings.json>]
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation enable claude --schedule --cadence 30m
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation run claude [--json]
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation disable claude [--hook] [--schedule]
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation remove claude
gno --config ~/gno-sessions/archive.yml --index sessions daemon --detach
```

- `--harness`/`--format`: `codex`, `claude-code`, `openclaw`, `hermes`. Paths
  are absolute. `--collection` is for path imports and rejected with
  `--source`.
- Receipt `status`: `complete`, `partial` (incomplete, failed, unsupported,
  or deferred units; exit 0), `failed` (exit 2), `nothing_to_do`. Reasons
  include `truncated_tail`, `format_drift`, `snapshot_read_failed`,
  `mixed_domain` (quarantined thread), `over_limit`. Reruns are incremental
  and retry incomplete units. Exit 4 = `SESSIONS_BUSY`.
- Import does not embed: `gno --config … --index sessions embed`.
- Automation: only the Claude Code SessionEnd hook is supported
  (`SESSIONS_UNSUPPORTED_INTEGRATION` otherwise); cadence `<n>s|m|h|d`, min
  `1m`, elapsed. `sessions hook claude-code --profile <id>` is what the hook
  runs: it prints `accepted (… pending, not yet archived …)`, `skipped`, or
  `not accepted` (exit 2) and never imports. `sessions status` shows the
  `automation` block with `state`, `recovery`, and `not running: no daemon`
  when no daemon on the pair is ticking. Run outcomes: `complete`,
  `up_to_date`, `partial`, `failed`, `not_started`.
- Search with the normal commands on the pair: `--author human|assistant`,
  `--category harness/<h>`, `--tags-all role/<r>,project/<name>`,
  `-c <collection>`. `--since`/`--until` use import time.

## Retry-safe writes (request IDs)

An optional request ID lets a write be retried after a lost response
(timeout, dropped connection, crash, restart) without a duplicate capture, a
double supersede, or overwriting a newer document edit. Calls without an ID
behave as before.

| Write                  | CLI                                        | MCP / REST / SDK field                                                     |
| ---------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| Capture                | `gno capture ... --request-id <id>`        | `gno_capture`, `POST /api/capture`, `client.capture` `requestId`           |
| Remember add/supersede | `gno remember ... --add --request-id <id>` | `gno_remember`, `POST /api/memory/remember`, `client.remember` `requestId` |
| Document save/tags     | none                                       | REST `PUT /api/docs/:id` body `requestId`                                  |

The browser-clipper route `POST /api/capture/clip` keeps its
`Idempotency-Key` header and rejects `requestId`.

IDs are 1-128 characters of letters, digits, `.`, `_`, `:`, `-`, starting with
a letter or digit; a UUID works.

```bash
ID=$(uuidgen)                                   # one ID per write intent; save it first
gno capture "Launch moved to Oct 3" --request-id "$ID" --json
# response lost? check before retrying:
gno request-status "$ID" --json
```

### gno request-status

`gno request-status <request-id> [--json]` (MCP `gno_request_status`
`{ requestId }`, REST `GET /api/requests/:requestId`, SDK
`client.requestStatus(id)`). Read-only and content-free: `requestId`,
`status`, `operation` (`capture` | `remember` | `document.update`),
timestamps, and for committed requests a `result` with `uri`, `docid`, and
`contentHash` (or `sourceHash` for a document save).

| `status`    | Meaning                                          | Next step                                  |
| ----------- | ------------------------------------------------ | ------------------------------------------ |
| `committed` | The write finished                               | Use `result`; do not resend                |
| `pending`   | Accepted and written but not finished            | Resend the identical call with the same ID |
| `not_found` | Nothing accepted under this ID                   | Resend the identical call with the same ID |
| `expired`   | Ran before; full receipt compacted after 30 days | Do not resend; it will not run again       |

Retry rules:

- Identical retry of a committed request replays the stored outcome with
  `request.replayed: true`; nothing is written again. Retrying a `pending`
  request with the same ID finishes the recorded write instead of writing
  again. Retrying with a new ID is a new write; do not.
- Successful writes sent with an ID include
  `request: { requestId, status, replayed, committedAt }`; CLI text prints
  `Request: <id> committed`.
- Never reuse an ID for a changed payload, destination, revision, or
  predecessor: `REQUEST_ID_CONFLICT`. New intent, new ID.
- `REQUEST_RECOVERY_CONFLICT` (the interrupted target changed on disk),
  `CONFLICT` (document revision moved), `MEMORY_PREDECESSOR_HASH_MISMATCH`, or
  `MEMORY_SUPERSEDE_CONFLICT`: re-read with `gno get` or `gno recall` and
  decide again. Never force-overwrite.
- `REQUEST_PENDING` (exit 4): another caller is still executing it; retry the
  same ID later. `REQUEST_EXPIRED`: do not resend.
- A rejected write (validation, stale hash, conflict) records nothing, so
  status reads `not_found` and a same-ID retry re-evaluates current state.
- Request IDs are not recall receipts: `--receipt` / `receipt` fences recalled
  text; `requestId` identifies one write for retries.
- Other codes: `REQUEST_ID_INVALID`, `REQUEST_CAPACITY_EXHAUSTED`,
  `REQUEST_LEDGER_UNAVAILABLE` (all rejected before any write). CLI errors
  carry the code in `details.requestCode`.

## Search Commands

### gno search

BM25 keyword search.

```bash
gno search <query> [options]
```

| Option             | Default | Description                                            |
| ------------------ | ------- | ------------------------------------------------------ |
| `-n`               | 5       | Max results                                            |
| `--min-score`      | 0       | Minimum score (0-1)                                    |
| `-c, --collection` | all     | Filter to collection; repeat (`-c a -c b`) for several |
| `--tags-any`       | -       | Filter: has ANY tag (comma-sep)                        |
| `--tags-all`       | -       | Filter: has ALL tags (comma-sep)                       |
| `--full`           | false   | Full content (not snippets)                            |
| `--line-numbers`   | false   | Include line numbers                                   |
| `--lang`           | auto    | Language filter                                        |

Output formats: `--json`, `--files`, `--csv`, `--md`, `--xml`

### gno vsearch

Vector semantic search. Same options as `search`.

```bash
gno vsearch <query> [options]
```

### gno query

Hybrid search with expansion and reranking.

```bash
gno query <query> [options]
```

**Search modes** (pick one):

| Flag         | Time                     | Description                    |
| ------------ | ------------------------ | ------------------------------ |
| `--fast`     | ~2s CLI / ~0.2s resident | Skip expansion, graph, rerank  |
| (default)    | ~6s CLI / ~2-3s resident | Balanced, graph + reranking    |
| `--thorough` | ~7s CLI                  | Wider expansion + graph/rerank |

Additional options:

| Option        | Description                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--no-expand` | Disable query expansion                                                                                                                                    |
| `--no-rerank` | Disable reranking                                                                                                                                          |
| `--graph`     | Explicitly enable default graph candidates                                                                                                                 |
| `--no-graph`  | Disable graph-neighbor candidates                                                                                                                          |
| `--explain`   | Print retrieval details to stderr (timings, score breakdown, and vector route: `exact-sql`, `exact-vec0`, or `coarse-bit` with `N`, `coarseK`, `rescored`) |

### gno ask

AI-powered Q&A with citations.

```bash
gno ask <question> [options]
```

| Option                    | Description                            |
| ------------------------- | -------------------------------------- |
| `--fast`                  | Skip expansion and reranking (fastest) |
| `--thorough`              | Enable query expansion (better recall) |
| `--answer`                | Generate grounded answer               |
| `--verify`                | Closed-Capsule answer or abstention    |
| `--no-answer`             | Retrieval only                         |
| `--max-answer-tokens <n>` | Cap answer length                      |
| `--context-budget-tokens` | Global verified-Capsule token budget   |
| `--context-budget-bytes`  | Global verified-Capsule byte budget    |
| `--show-sources`          | Show all sources                       |

`--verify` is distinct from `--answer`: generation receives only a closed
Context Capsule, every substantive claim is checked against exact retained
spans, and GNO releases the answer only at 100% support coverage. Failed or
unavailable semantic verification forces an explicit abstention. This proves
support against retained evidence, not corpus completeness or source truth.

## Document Retrieval

### gno get

Get single document.

```bash
gno get <ref> [--from <line>] [-l <lines>] [--line-numbers] [--source]
```

Ref formats:

- `gno://collection/path` — Full URI
- `gno://collection/path?index=name` — Full URI emitted from a non-default index
- `collection/path` — Relative path
- `#docid` — Document ID
- `gno://docs/file.md:120` — With line number

### gno multi-get

Get multiple documents.

```bash
gno multi-get <pattern> [--max-bytes <n>] [--line-numbers]
```

### gno ls

List documents.

```bash
gno ls [<scope>] [--filter <json>] [-n <num>] [--offset <num>] [--json|--files|--md]
```

- `<scope>`: collection name or `gno://collection/prefix`
- `--filter <json>`: list only documents whose typed metadata (`gno.metadata`) matches; same predicate syntax and semantics as `gno search --filter`. Applies before pagination
- `--json` returns `{documents: [{docid, uri, title, source}], meta: {total, returned, offset}}`; `meta.total` counts all matches
- With `--filter`, `meta.warnings` (`METADATA_COVERAGE_INCOMPLETE`) appears when documents with invalid or pending metadata were skipped; other formats print it on stderr

## Context Management

### gno context add

```bash
gno context add <scope> "<text>"
```

Scope formats:

- `/` — Global
- `collection:` — Collection prefix
- `gno://collection/path` — Path prefix

### gno context list

```bash
gno context list [--json|--md]
```

### gno context rm

```bash
gno context rm <scope>
```

### gno context check

Validate context configuration.

```bash
gno context check [--json]
```

### gno context build

Compile one deterministic, extractive evidence bundle under global token and
byte budgets:

```bash
gno context build "<goal>" --budget 12000 --json --output capsule.json
gno context build "compare proposals" --budget 16000 --collection work --md
gno context build "release evidence" --budget 12000 --fast --json
```

The Capsule retains exact URI/heading/line spans, source/mirror/passage hashes,
normalized retrieval inputs, fingerprints, capability outcomes, omissions,
coverage, and explicit gaps. Selection collapses overlaps and rewards uncovered
facets. `--fast` avoids model loading; `--thorough` widens retrieval. GNO writes
only to stdout or an explicit `--output`; it never persists Capsules implicitly.

### gno context verify

Recheck a saved canonical JSON Capsule without rebuilding or mutating it:

```bash
gno context verify capsule.json --json
cat capsule.json | gno context verify - --md
```

The receipt classifies evidence as unchanged, stale, or missing; ranking as
unchanged, reranked, or unavailable; and reports fingerprint drift separately.
Verification uses the Capsule's index and refuses an explicitly mismatched
global `--index`.

### Saved Capsule watches

Register a caller-owned Capsule file for evidence-triggered reverification:

```bash
gno context watch capsule.json --question "Who owns launch?" --notify --json
gno context watches --json
gno context reverify <registration-id> --json
gno context unwatch <registration-id> --json
```

GNO stores only bounded registration metadata and evidence hashes—not Capsule
or passage bytes. `serve`/`daemon` reverify after relevant settled index
changes. Watch lifecycle operations are CLI-only. Reverification never rebuilds
or overwrites the saved Capsule.

## Knowledge Delta

Inspect retained metadata-only change history and bounded dependency impact:

```bash
gno changes --since 2026-07-20T00:00:00Z --json
gno diff gno://notes/plan.md --json
gno impact gno://notes/plan.md --max-depth 3 --json
```

`changes` accepts an ISO time or opaque cursor and optional collection/limit.
`diff` reports structural headings, links, and typed-relationship changes for
one retained change. `impact` follows inbound evidence edges with explicit
depth/node/edge/frontier/visited bounds; repeat `-c, --collection <name>` to
keep the traversal (and every path step) inside those collections. Expired journal history is reported,
not reconstructed.

## Private Retrieval Traces

Trace recording is local and off by default. Metadata mode excludes raw
query/goal/filter values; replay mode is separate explicit consent.

```bash
gno trace list --json
gno trace show <trace-id> --json
gno trace label <trace-id> --label relevant --target <uri> \
  --target-kind document
gno trace export <trace-id> --format qrels --output qrels.json
gno trace replay <export-id> --candidate hybrid --md
gno trace delete <trace-id>
gno trace purge
```

Only append relevance labels the user explicitly supplied. Export, delete, and
purge are explicit mutations. Replay compares one candidate with an immutable
local baseline and always reports `applied: false`; it never changes live
ranking.

## Collection Egress

Collections can be restricted to `local_only`, `lan`, or `remote`. Egress is
checked before non-loopback serving, remote model calls, network export, or
publishing and remains separate from authentication or write permission.

```bash
gno collection policy get work
gno collection policy check --action remote_model \
  --destination remote --content-class internal -c work --explain-egress
gno collection policy set work remote --confirm-relaxation <revision>
gno egress-audit list
gno egress-audit show <audit-id>
gno egress-audit status
gno egress-audit delete <audit-id>
gno egress-audit purge
```

Denied egress is terminal for that route; do not retry through another network
surface. Relaxing policy requires the current revision; tightening to
`local_only` does not. Audit receipts are local and content-free.
`COLLECTION_LIMIT_EXCEEDED` is the one denial to retry: the request covered more
than 64 collections (128 for lineage), so name only the collections it needs
(`-c <name>`).
Deletion/purge must remain explicit.

## Note Linking

### gno links

List outgoing links from a document.

```bash
gno links <ref> [options]
```

| Option        | Description                  |
| ------------- | ---------------------------- |
| `--type`      | Filter: `wiki` or `markdown` |
| `--edge-type` | Filter by semantic edge type |
| `--relation`  | Alias for `--edge-type`      |
| `--json`      | JSON output                  |
| `--md`        | Markdown output              |

### gno backlinks

Find documents linking TO a target.

```bash
gno backlinks <ref> [options]
```

| Option             | Description                  |
| ------------------ | ---------------------------- |
| `-c, --collection` | Filter by collection         |
| `--edge-type`      | Filter by semantic edge type |
| `--relation`       | Alias for `--edge-type`      |
| `--json`           | JSON output                  |
| `--md`             | Markdown output              |

`gno links` and `gno backlinks` also accept `--edge-type <type>` or
`--relation <type>` to query semantic typed edges instead of positional
wiki/markdown links. Do not combine `--type` with `--edge-type`.

Plain `[[Note]]` and `[[Folder/Note]]` links resolve across all collections
that share one vault (the nearest `.obsidian` folder, or `workspaceRoot` in
the config): exact path, then same folder, then shallowest file; ties stay
unresolved and are listed by `gno audit links`. JSON names the other
collection (`resolvedCollection` for links, `sourceCollection` for backlinks).

### gno graph query

Bounded typed-edge traversal from a document.

```bash
gno graph query <ref> [--edge-type <type>] [--max-depth <n>] [--direction out|in|both] [--json]
```

Use this when relation meaning matters:

```bash
gno graph query gno://notes/people/alice.md --edge-type works_at --max-depth 2 --json
```

### gno query diagnose

Explain why a target document did or did not surface for a query.

```bash
gno query diagnose "<query>" --target <ref> [--fast|--thorough] [--json]
```

The JSON output reports target status, filters, typed metadata, and per-stage
presence across BM25, vector, fusion, graph expansion, and rerank. Use `--fast`
for BM25-only diagnosis without vector/rerank startup.

### gno similar

Find semantically similar documents.

```bash
gno similar <ref> [options]
```

| Option               | Description                   |
| -------------------- | ----------------------------- |
| `-n`                 | Max results (default: 5)      |
| `--threshold`        | Min similarity (0-1)          |
| `--cross-collection` | Search across all collections |
| `--json`             | JSON output                   |

**Requirements**: Embeddings must exist for source and target documents.

### gno graph

Generate knowledge graph of document connections.

```bash
gno graph [options]
gno graph --neighbors <ref> [--direction both|out|in]
gno graph --from <ref> --to <ref> [--max-depth 6]
```

| Option               | Default | Description                    |
| -------------------- | ------- | ------------------------------ |
| `-c, --collection`   | all     | Filter to single collection    |
| `--limit`            | 2000    | Max nodes                      |
| `--edge-limit`       | 10000   | Max edges                      |
| `--include-similar`  | false   | Include similarity edges       |
| `--threshold`        | 0.7     | Similarity threshold (0-1)     |
| `--include-isolated` | false   | Include isolated nodes         |
| `--similar-top-k`    | 5       | Similar docs per node (max 20) |
| `--neighbors`        | -       | Show graph neighbors for ref   |
| `--direction`        | both    | Neighbor direction             |
| `--from`, `--to`     | -       | Find shortest graph path       |
| `--max-depth`        | 6       | Max path hops                  |
| `--json`             | -       | JSON output                    |

**Edge types**: `wiki` (wiki links), `markdown` (md links), `similar` (vector similarity).
JSON edges include `confidence` (`explicit`, `inferred`, `ambiguous`, `similarity`) and `audit` metadata so agents can prefer exact links over fallback or collision-prone matches.

**Web UI**: Access interactive graph at `http://localhost:3000/graph` via `gno serve`.

## Tags

### gno tags

List tags with document counts.

```bash
gno tags [options]
```

| Option             | Description           |
| ------------------ | --------------------- |
| `-c, --collection` | Filter by collection  |
| `--prefix`         | Filter by tag prefix  |
| `--json`           | JSON output           |
| `--md`             | Markdown table output |

### gno tags add

Add tag to document.

```bash
gno tags add <doc> <tag>
```

- `doc`: URI (`gno://...`) or docid (`#abc123`)
- `tag`: Tag string (lowercase, alphanumeric, hyphens, dots, `/` for hierarchy)

### gno tags rm

Remove tag from document.

```bash
gno tags rm <doc> <tag>
```

## Models

### gno models list

```bash
gno models list [--json|--md]
```

### gno models use

```bash
gno models use <preset>
```

Built-ins: `slim-tuned` (default), `slim`, `balanced`, `quality`. Actual
download/cache use depends on the selected artifacts and existing shared cache.

### gno models pull

```bash
gno models pull [--all|--embed|--rerank|--gen] [--force]
```

Cached/local model files are validated as GGUF before use. If the cache contains
HTML or another non-GGUF response, rerun with `--force` after fixing network
access. Downloads are compared with the SHA-256 Hugging Face publishes; a second
damaged download fails.

### gno models verify

```bash
gno models verify [--json]
```

Checks downloaded models against the published SHA-256. Exits 2 and prints the
repair steps when one is damaged: for an embedding model
`gno models pull --embed --force`, then `gno embed --new-partition`. Use it when
semantic results look wrong although indexing succeeded.

### gno models clear

```bash
gno models clear [--all|--embed|--rerank|--gen]
```

### gno models path

```bash
gno models path [--json]
```

## Maintenance

### gno audit

Read-only workspace integrity report. Exit 4 = complete with findings, 5 =
partial/inconclusive.

```bash
gno audit [links|provenance|freshness|all] [-c <collection>] [--json]
gno audit links -c published --json
```

Opt-in, report-only collection rules come from an `audit` block on a
collection in the config file (`gno doctor` shows its path); there are no CLI
flags for them:

```yaml
collections:
  - name: published
    path: ~/notes/published
    audit:
      linkCollections: [reference] # other collections it may link to
      externalUrls: report # report | ignore (default ignore)
      paths: ["20??/**/*.md"] # globs every document path must match
```

| Rule id                   | Reports                                                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `links.collection-policy` | A link into a collection `linkCollections` does not list                                                                   |
| `links.external-url`      | A URL written in a document (outside frontmatter, code, comments), or `unchecked` when the text is unavailable. Not egress |
| `links.path-layout`       | A document whose path matches none of the `paths` globs                                                                    |

### gno peek

Cheap counts, backlog, recent files, and serve liveness. Same `peek@1.0`
snapshot as MCP `gno_peek`. Do not compose `status` + `ls` + `changes`.

```bash
gno peek [--json]
```

### gno status

```bash
gno status [--json|--md]
```

Reports index counts, active vector partitions, and each partition's `coarseMirror` state (`clean`, `dirty`, `missing`, `unsupported`) and build-time recall self-check result.

### gno doctor

```bash
gno doctor [--json|--md]
```

Checks config, database, `sqlite-vec`, effective SQLite `mmap_size` (`sqlite-mmap`), embedding fingerprints, vector partitions, and `coarse-mirror` freshness/recall (`gno vec sync` repairs dirty or missing mirrors).

### gno cleanup

```bash
gno cleanup
```

### gno vec

Vector index maintenance. Use when `gno similar` returns empty despite embeddings, when `gno doctor` flags a dirty/missing `coarse-mirror`, or to reclaim superseded legacy vector tables.

```bash
gno vec sync               # Incremental sync of float32 (v1) and bit coarse (v2) mirrors + recall self-check
gno vec rebuild            # Full rebuild of v1 and v2 mirrors from stored vectors (no re-embedding)
gno vec drop <partition>   # Drop an abandoned or replaced partition (id prefix from gno status)
gno vec gc [--dry-run]     # Remove stored vectors no active document can use (all partitions)
gno vec gc --strict        # Also remove vectors only identical unembedded content keeps (keyword-only collections)
gno vec export -c <name> -o <file>.gnovec   # Vectors for another machine (read-only; treat the file like the notes)
gno vec prune              # Drop superseded legacy vec_<hash> tables, content_vectors rows, and orphan mirrors
gno vec prune --vacuum     # Prune and run in-place SQLite VACUUM to shrink the DB file
```

`gno embed` passes also collect vectors unused for 7+ days automatically (bounded per pass;
`GNO_NO_AUTO_VECTOR_GC=1` turns it off). `vec gc` never shrinks the file; see
docs/CLI.md for compaction.

| Option      | Description                                                |
| ----------- | ---------------------------------------------------------- |
| `--dry-run` | (`gc` only) Report without writing (read-only, no lease)   |
| `--strict`  | (`gc` only) Keep only vectors whose own document is active |
| `--vacuum`  | (`prune` only) Run SQLite `VACUUM` in-place after pruning  |
| `--json`    | JSON output                                                |

## MCP Server

### gno mcp

Start MCP server (stdio transport).

```bash
gno mcp
```

### gno mcp install

Install GNO as MCP server in client configurations.

```bash
gno mcp install [options]
```

| Option           | Default        | Description                                                                                                                                                            |
| ---------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-t, --target`   | claude-desktop | Target client (see below)                                                                                                                                              |
| `-s, --scope`    | target default | Scope: `user`, `project`                                                                                                                                               |
| `-f, --force`    | false          | Overwrite existing config                                                                                                                                              |
| `--dry-run`      | false          | Preview changes                                                                                                                                                        |
| `--enable-write` | false          | Registered server starts with write tools enabled                                                                                                                      |
| `--tool-profile` | full           | Advertised tool set the registration starts with: `core` (7 read tools, plus `gno_capture` and `gno_remember` with `--enable-write`) or `full`; omitted writes no flag |

Targets: `claude-desktop`, `claude-code`, `codex`, `cursor`, `zed`,
`windsurf`, `opencode`, `amp`, `lmstudio`, and `librechat`. Project scope is
supported by Claude Code, Codex, Cursor, OpenCode, and LibreChat.
LibreChat is project-only; all other targets default to user scope.

Examples:

```bash
# Claude Desktop (default)
gno mcp install

# Claude Code (user scope)
gno mcp install -t claude-code

# Claude Code on the slim core profile, with capture and remember enabled
gno mcp install -t claude-code --tool-profile core --enable-write

# Switch an existing registration to core (nothing migrates on its own)
gno mcp install -t cursor --tool-profile core --force

# Claude Code (project scope)
gno mcp install -t claude-code -s project
```

### gno mcp uninstall

Remove GNO MCP server from client configuration.

```bash
gno mcp uninstall [-t <target>] [-s <scope>]
```

### gno mcp status

Show MCP installation status.

```bash
gno mcp status [--json]
```

## Web UI

### gno serve

Start web UI for browsing, searching, and querying documents.

```bash
gno serve [options]
```

| Option       | Default | Description      |
| ------------ | ------- | ---------------- |
| `-p, --port` | 3000    | Port to serve on |

Features: Dashboard, search, browse collections, document viewer, AI Q&A with citations.

#### Long-running process flags (shared with `gno daemon`)

`gno serve` and `gno daemon` share an identical management contract.
The full spec is reproduced in this section so installed copies of this
skill stay self-contained. The canonical source in the gno repo is
`docs/CLI.md#long-running-processes` (kept in sync with this section
on every release).

| Flag                | Purpose                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `--detach`          | Self-spawn a detached child; parent prints `pid` (+ `url` for serve) and exits 0. Unix-only. |
| `--status`          | Read pid-file, check liveness, print status. Pair with `--json` for machine output.          |
| `--stop`            | SIGTERM the recorded pid, poll up to 10s, fall back to SIGKILL.                              |
| `--pid-file <path>` | Override pid-file location (defaults to `{data}/serve.pid`).                                 |
| `--log-file <path>` | Override log-file location (append-only; defaults to `{data}/serve.log`).                    |

`--detach`, `--status`, and `--stop` are mutually exclusive (Commander conflict error).

**`--json` is gated to `--status` only.** Passing `--json` with `--detach`,
`--stop`, or the foreground path produces a `VALIDATION` error (exit 1).
The literal stderr message is:

```
--json is only supported with `gno serve --status`
```

Do **not** try to parse a NOT_RUNNING envelope from stderr in this case —
it isn't there. Match on the literal string above (or just on exit code 1
plus the absence of structured output) and fall back to a status call.

**Exit codes:**

- `gno serve --status` → `0` when running, `3` (`NOT_RUNNING`) when not.
  The stdout JSON payload is still emitted in JSON mode on exit 3 so
  consumers always get a schema-shaped result; the NOT_RUNNING envelope
  rides on stderr (JSON mode only).
- `gno serve --stop` → `0` when stopped, `3` (`NOT_RUNNING`) when there
  was nothing to stop. **Silent on `3`** — no stderr envelope. Branch on
  `$?`, not stderr text. `1` when refusing to signal a foreign-version
  live pid; `2` when SIGTERM + SIGKILL both timed out.

Examples:

```bash
gno serve --detach                            # self-spawn, parent exits 0
gno serve --status                            # terminal table
gno serve --status --json                     # process-status schema
gno serve --stop                              # graceful stop
gno serve --detach --pid-file /tmp/gs.pid \
                   --log-file /tmp/gs.log
```

> **Windows note**: `--detach` returns a clean `VALIDATION` error pointing
> to WSL. `--status` / `--stop` / `--pid-file` / `--log-file` remain
> parseable but have nothing to manage in the absence of a detached child.

### gno daemon

Headless long-running watcher process. Same watch + sync + embed loop as
`gno serve`, no web UI, no port.

```bash
gno daemon [options]
```

| Option               | Description                                                 |
| -------------------- | ----------------------------------------------------------- |
| `--no-sync-on-start` | Skip the initial sync pass; only watch future file changes. |

Plus the shared long-running-process flags listed in [`gno serve`](#gno-serve)
above (`--detach` / `--status` / `--stop` / `--pid-file` / `--log-file`).
Defaults: `{data}/daemon.pid`, `{data}/daemon.log` (`{data}` =
`resolveDirs().data`, honours `GNO_DATA_DIR`).

**`--json` gating** mirrors `gno serve` exactly. The literal stderr
message on a misuse is:

```
--json is only supported with `gno daemon --status`
```

**Exit codes** are identical to `gno serve` (`0` / `1` / `2` / `3`
`NOT_RUNNING`). `--stop` is silent on `3`.

Examples:

```bash
gno daemon                                    # foreground
gno daemon --no-sync-on-start                 # watcher-only
gno daemon --detach                           # self-spawn
gno daemon --detach --log-file /tmp/gd.log
gno daemon --status
gno daemon --status --json
gno daemon --stop
```

Avoid running `gno daemon` and `gno serve` against the same index at the
same time until cross-process coordination exists.

## Publish

### gno publish export

Export a note or collection as a gno.sh publish artifact JSON.

```bash
gno publish export <target> [--out <path.json>] [options]
```

| Option         | Default | Description                                                                |
| -------------- | ------- | -------------------------------------------------------------------------- |
| `--out`        | auto    | Output path, defaults to `~/Downloads/<slug>-<YYYYMMDD>.json`              |
| `--visibility` | public  | One of `public`, `secret-link`, `invite-only`, `encrypted`                 |
| `--slug`       | auto    | Override the published route slug                                          |
| `--title`      | auto    | Override the exported title                                                |
| `--summary`    | auto    | Override the exported summary                                              |
| `--passphrase` | none    | Required for `--visibility encrypted`; encrypts locally before upload      |
| `--preview`    | false   | Print sanitized markdown + preprocessor report instead of writing artifact |
| `--json`       | false   | Structured result output                                                   |

Examples:

```bash
gno publish export work-docs --out ~/Downloads/work-docs.json
gno publish export "gno://work-docs/runbooks/deploy.md" --out ~/Downloads/deploy.json

# Encrypted share — ciphertext produced locally before upload
gno publish export "gno://work-docs/offer-letter.md" \
  --visibility encrypted --passphrase "correct horse battery staple"

# Inspect what the sanitizer strips before writing anything
gno publish export "gno://vault/my-note.md" --preview
```

On success, upload the JSON file at `https://gno.sh/studio`.

**Obsidian pre-processor (v1.0.2+)**: before the artifact is written, the
export pipeline runs a sanitizer over each note's markdown. It:

- drops the navigation-sidebar idiom (`[[Hub]] | [[Related]]` immediately
  under the frontmatter)
- strips any `[[_internal/...]]` references (privacy guard — the
  `_internal/` convention is treated as never-publish)
- converts `[[Target|Alias]]` to the alias text, and `[[Target]]` to the
  tail segment of the target
- resolves local `![[image.png]]` / Markdown image refs for PNG/JPEG/GIF/WebP/
  AVIF (AVIF must be AV1-decodable at producer ingress) into content-addressed
  `gno-asset:<sha256>` sentinels (deduped; exact 100 MiB serialized ceiling;
  ciphertext field bounds align to that envelope); preserves external HTTPS
  images; skips fenced code (backtick and tilde); drops unsupported/missing/
  unsafe refs with diagnostics
- refuses to export a note whose frontmatter contains `publish: false`
  (single-note export errors; collection export silently skips)

Successful exports include `assetSummary` in `--json`. Encrypted visibility
keeps raster bytes inside ciphertext only. Hosted invite-only image delivery
is currently fail-closed on gno.sh.

Every sanitizer decision surfaces in the CLI output as a "Preprocessor
notes" section, on the `--json` response under `warnings`, and on
`--preview` as a structured report — so nothing is silently lost.

## Skill Management

### gno skill install

Install GNO skill for AI coding assistants.

```bash
gno skill install [options]
```

| Option         | Default | Description                                                        |
| -------------- | ------- | ------------------------------------------------------------------ |
| `-t, --target` | claude  | Target: `claude`, `codex`, `opencode`, `openclaw`, `hermes`, `all` |
| `-s, --scope`  | project | Scope: `project`, `user`                                           |
| `-f, --force`  | false   | Overwrite existing                                                 |

Examples:

```bash
gno skill install --target claude --scope project
gno skill install --target codex --scope user
gno skill install --target openclaw --scope user
gno skill install --target hermes --scope user
gno skill install --target all --force   # Install to all targets
```

### gno skill uninstall

Remove GNO skill from AI assistant.

```bash
gno skill uninstall [-t <target>] [-s <scope>]
```

### gno skill show

Preview skill files that would be installed.

```bash
gno skill show [--file <name>] [--all]
```

### gno skill paths

Show skill installation paths for each target.

```bash
gno skill paths [--json]
```

## Additional Admin Commands

### gno reset

Delete all GNO data (database, embeddings, config). Use with caution.

```bash
gno reset --confirm [--keep-config] [--keep-cache]
```

### gno completion

Install shell tab completion.

```bash
gno completion install [--shell <bash|zsh|fish>]
gno completion output <bash|zsh|fish>
```

## Exit Codes

| Code | Description                                                          |
| ---- | -------------------------------------------------------------------- |
| 0    | Success                                                              |
| 1    | Validation error (bad args)                                          |
| 2    | Runtime error (IO, DB, model)                                        |
| 3    | `NOT_RUNNING` — `--status` / `--stop` found no live matching process |

## Custom metadata filters

```bash
gno metadata --collection docs --values 20   # keys, types, counts, common values
gno search "rollout" --filter '{"op":"eq","key":"status","value":"approved"}'
gno query diagnose "rollout" --target gno://docs/decision.md --filter '{"op":"gte","key":"confidence","value":0.8}'
```

The same `--filter` JSON works on `vsearch`, `query`, `ask`, and `context build`.
Use only indexed `gno.metadata` fields. See SKILL.md for strict types,
missing-field semantics, and diagnose-before-relaxing guidance. Repair metadata
with `gno update` when authorized; no predicate expands existing scope.

## Compiled project context

```bash
gno update
gno context compiled preview --capsule capsule.json --budget 12000 --bytes 65536 --json
gno context compiled compile --capsule capsule.json --budget 12000 --output project.gno-context.md
gno context compiled check project.gno-context.md
gno context compiled refresh project.gno-context.md --capsule-output project-refresh-01.gno-context.capsule.json
```

Check exits: 0 current, 3 stale, 4 conflict, 2 unverifiable; invalid input 1.
Freshness checks indexed state. Compile requires a new output; stale refresh
requires a fresh explicit Capsule filename. Sidecars preserve ownership and
hand-edit conflicts. Current refresh is a no-op. Bounds: 4 MiB inputs/output,
1,000,000 tokens; framing and citations count. Existing `context check` is
configuration validation and is unchanged.
