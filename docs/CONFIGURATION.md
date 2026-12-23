---
title: Configuration
description: Configure collections, models, exclusions, remote inference endpoints, and runtime behavior for GNO's local knowledge workspace.
keywords: gno config, local search configuration, collections config, model presets, remote inference config
---

# Configuration

GNO configuration reference.

## Config File

Location varies by platform (see [File Locations](#file-locations) below).
Run `gno doctor` to see your resolved config path.

```yaml
version: "1.0"

# FTS tokenizer (set at init, cannot change)
ftsTokenizer: snowball english

# SQLite busy_timeout in ms (default 60000; range 1000-600000).
# Raise for long embedding passes on slow disks.
# busyTimeoutMs: 60000

# Per-file conversion budget for PDF/Office files (see "Conversion budget").
# conversion:
#   timeoutMs: 60000
#   maxMemoryMb: 8192

# Trusted local CLI project affinity
projectAffinity:
  enabled: true
  contribution: 0.03

# Collections
collections:
  - name: notes
    path: /Users/you/notes
    pattern: "**/*.md"
    egressPolicy: local_only
    # Source content availability (distinct from egressPolicy):
    # any (default) = legacy reads; local = opt-in no-materialization guard
    # for tested macOS File Provider layouts only.
    sourceAvailability: any
    # Memory substrate flag: only collections with memoryManaged: true accept
    # gno remember writes (omitted = false).
    # memoryManaged: true
    # Link workspace for [[Note]] links (omitted = auto-detect the nearest
    # .obsidian folder; an absolute path = join that workspace; false = keep
    # this collection's links inside the collection).
    # workspaceRoot: /Users/you/vault
    include: []
    exclude:
      - .git
      - node_modules
    languageHint: en

  - name: work
    path: /Users/you/work/docs
    pattern: "**/*"
    exclude:
      - dist
      - build

# Contexts (semantic hints)
contexts:
  - scopeType: global
    scopeKey: /
    text: Personal knowledge base and project documentation

  - scopeType: collection
    scopeKey: notes:
    text: Personal notes and journal entries

  - scopeType: prefix
    scopeKey: gno://work/api
    text: API documentation and specifications

# Model configuration
models:
  activePreset: slim-tuned

# Optional schema-lite content type rules
contentTypes:
  - id: person
    prefixes:
      - people/
      - contacts/
    preset: person
    graphHints:
      - mentions
      - works_at
    searchBoost: 1.15
  - id: meeting
    prefixes:
      - meetings/
    preset: meeting
    temporal: true

# Optional terminal hyperlink target template for CLI search output
editorUriTemplate: "vscode://file/{path}:{line}:{col}"

# Optional resident Streamable HTTP MCP gateway
gateway:
  host: 127.0.0.1
  enableWrite: false
  toolProfile: full

# Machines or files asked for finished embeddings before computing them here
# (see "Embedding sources").
# embedSources:
#   - desktop

# Private local retrieval receipts are absent/off by default.
retrievalTraces:
  enabled: false

# Daemon-only scheduled findings pass (report-only audit -> records). Off by default.
# findings:
#   enabled: true
#   cadence: 6h
#   collection: findings
```

`gno profile apply` also writes `projectProfileBindings` entries to this
config. GNO manages them: each entry records which `.gno/index.yml` a
collection came from. They stay on this machine and never appear in the
tracked profile or in profile receipts.

## Chunking

Chunk size and overlap are optional, index-wide settings:

```yaml
chunking:
  maxTokens: 256
  overlapPercent: 0
```

Omitting `chunking`, or explicitly setting `maxTokens: 800` and
`overlapPercent: 0.15`, preserves the existing defaults. Upgrading with those
settings does not rechunk or re-embed unchanged documents. Each omitted field
inherits its default.

- `maxTokens` is an integer of at least 10. GNO estimates four characters per
  token; this is not an exact embedding-model token count. The character
  estimate must fit a JavaScript safe integer.
- `overlapPercent` is a fraction from `0` through `0.5`. Use `0.15` for 15%
  overlap; `15` is invalid. Invalid configuration fails before indexing.

After changing the effective policy, run `gno index` to rechunk and embed.
`gno update` or `gno index --no-embed` rechunks without generating embeddings;
follow with `gno embed` for semantic search. Changed chunks lose obsolete
embeddings, while identical chunks retain theirs.

Rechunking uses cached canonical Markdown and retains code/language boundary
information. It does not reread or edit source files. The policy covers the
whole index, so even a collection-scoped or targeted sync can rechunk other
cached mirrors. Source refresh and collection-scoped embedding keep their
usual scope. Use unscoped `gno index` to finish the whole index.

`gno status --json` reports `chunking.configured`, `chunking.applied`, `state`,
`pendingDocuments`, and `pendingMirrors`. `applied` is null for empty or mixed
layouts. `legacy-default` means the existing default layout is current without
an eager metadata backfill. Failed or interrupted mirror work stays pending
for the next indexing run. Source errors and `embeddingBacklog` remain
separate; a current cached layout does not prove its original file was
refreshed.

If another client changes the policy, a stale client receives
`CHUNKING_POLICY_CONFLICT`. Reopen that client or restart its resident runtime
with the intended configuration. Chunking has no per-collection overrides or
temporary update flags.

### Comparing policies

Use a separate configuration file and named index for each experiment. Create
`research-256.yml` with this content, replacing the corpus path:

```yaml
version: "1.0"
collections:
  - name: research
    path: /absolute/path/to/research
    pattern: "**/*.md"
chunking:
  maxTokens: 256
  overlapPercent: 0.15
```

Copy it to `research-800.yml` and change only `maxTokens` to `800`. Then:

```bash
gno --config ./research-256.yml --index research-256 index --no-embed
gno --config ./research-800.yml --index research-800 index --no-embed
gno --config ./research-256.yml --index research-256 status --json
gno --config ./research-800.yml --index research-800 status --json
```

For vector or hybrid comparisons, use the same cached embedding model in both
configs, run `gno embed` with each matching `--config` and `--index`, and check
that both pending chunking counts and `embeddingBacklog` are zero. Save the
configs, GNO/model versions, corpus hashes, query set, and results. Repeating a
policy against unchanged input should preserve its layout.

BM25 ranks whole documents, so changing chunk size alone can leave lexical
ranking unchanged. Chunk boundaries affect semantic retrieval and selected
evidence spans. Hold content-type boosts and other ranking settings constant
when testing structural changes; boosting a type is a separate intervention.
No chunk size is promised to improve retrieval for every corpus.

## Conversion budget

Each file GNO indexes has a budget covering its conversion to Markdown and
the processing after it (metadata, code detection, change journal, chunking
and link extraction):

```yaml
conversion:
  timeoutMs: 120000 # per file; default 60000 (60 s)
  maxMemoryMb: 8192 # default: half of physical memory, at least 2048
```

- `timeoutMs` is the wall-clock time one file may take, in whole milliseconds
  from 1000 through 86400000.
- `maxMemoryMb` is the resident memory the GNO process may reach while a file
  is processed, in whole MB from 256 through 1048576. It measures the whole
  process, not just that file.

A file that runs past either limit is stopped. GNO records it with the error
code `TIMEOUT` or `MEMORY_LIMIT`, leaves it unindexed and goes on with the rest
of the collection. The next `gno update` or `gno index` (or resident sync)
tries the file again. If a file keeps being stopped, raise the limit that
stopped it, or exclude the file.

What is enforced, and how:

- Every file, Markdown and plain text included, is converted and processed
  in a separate worker, one file at a time. GNO stops the worker the moment
  the file runs out of time, or when a memory sample (every 200 ms) is over
  the limit, even in the middle of a step; the next file gets a fresh
  worker.
- Database reads and writes stay in the main process, after the worker has
  finished the file, so a stopped file is never half written.
- A standalone compiled executable cannot start the worker; it runs the
  same work in a child process of itself, stopped and replaced the same way.
  Its memory counts the child too (read from `/proc` on Linux and `ps` on
  macOS; on Windows the child is held to the time limit only). If neither
  can start, the file fails with `ISOLATION_UNAVAILABLE` rather than being
  processed without its budget. If a message between GNO and the worker or
  child is lost (the runtime cannot read it back), the file fails with
  `PROCESSOR_MESSAGE_FAILED`, the worker or child is replaced, and one log
  line names the file and the step; the next file continues normally. When GNO stops (Ctrl-C, SIGTERM, a
  resident shutting down, or a normal exit) it kills that child with it. On
  Linux the child also dies if GNO is killed outright (SIGKILL); on other
  systems such a child stops at the end of its current step.

While a file is still being processed after 10 seconds, or after half its
budget if that is sooner, `gno update` and `gno index` name it on stderr:

```text
Still converting work/reports/pivot-report.xlsx after 10s (budget 60s)
```

`gno update` output, `gno status` (under "Stopped at conversion budget") and
the `gno audit` finding `freshness.index-revision` name a stopped file and
its code.

## Project affinity

`projectAffinity.enabled` defaults to `true` and controls only the fallback
cwd-derived signal from user config. Set it to `false` to disable that fallback.
Explicit `--project-root` values and a valid nearest project profile retain
their higher-precedence request-local behavior. Use `--no-project-affinity` to
disable every affinity source for one request. `projectAffinity.contribution`
defaults to `0.03` and must stay within `0..0.03`.

Only canonicalized local CLI roots can match configured collection paths.
Explicit `--project-root` values replace profile/cwd inference. When no
explicit root is supplied, the nearest valid `.gno/index.yml` contributes its
compiled, request-local `affinityDefaults`; otherwise the user config applies
to the cwd-derived root. Profile defaults never overwrite this user default,
and source metadata/content types never become project identity.
Overlapping/duplicate roots never stack. SDK, REST, MCP, and Web UI
`projectHints` are opaque/untrusted (maximum 16) and deliberately produce zero
affinity without filesystem probing. All auxiliary contributions share the
`±0.08` cap; collection/tag/date/exclude/egress filters remain hard.

See [Project-Local Retrieval Profiles](guides/project-profiles.md).

## File and export adapters

Collections automatically recognize `.jsonl`, `.ndjson`, `.eml`, `.mbox`,
`.ics`, `.vtt`, `.srt`, and explicit `.browser-export` files. Optional
`recordAdapters` configuration provides closed JSONL field mappings and
explicit JSON/text transcript selection; it cannot execute code. See
[File and Export Adapters](guides/file-export-adapters.md) for the support
matrix, fixed resource and 60-second adapter deadline caps, partial-import
receipts, snapshot/tombstone semantics, and no-live-account security boundary.
When `include` is empty, configuring `recordAdapters.transcript.format: json`
also makes `.json` files discoverable. A nonempty `include` remains an explicit
allowlist and must list `.json`.

## Collection egress policy

Every collection has one effective boundary: `local_only`, `lan`, or `remote`.
An omitted value fails closed to `local_only`. Collections created before the
policy migration retain their indexed documents and lexical/vector data, but
their cached provenance is `legacy_default`; newly synchronized collections
without an explicit value report `config_default`. Neither default can imply
`lan` or `remote`.

| Policy       | Permitted destination                                                         |
| ------------ | ----------------------------------------------------------------------------- |
| `local_only` | Local process, local files, loopback clients, and loopback model servers only |
| `lan`        | `local_only` plus authenticated, proven private-network peers                 |
| `remote`     | `lan` plus authenticated public transport and pinned HTTPS model providers    |

Authentication and write permission remain separate gates. A token does not
relax collection policy; `gateway.enableWrite` does not relax it either.
Mixed evidence and derived artifacts use the most restrictive participating
collection. Explicit partial checks disclose every omitted collection and
reason; normal operations never silently drop restricted evidence.

[Embedding sources](#embedding-sources) work for every collection, `local_only`
included. GNO sends a source only hashes of text, and gets back vectors for text
this machine already has. It contacts only the sources you name.

### Collection limits

One egress decision covers at most 64 collections, and one policy lineage at
most 128. These limit the request's scope, not how many collections you
configure:

- A request that names its collections is judged on those collections, however
  many are configured.
- A request with no collection scope covers every configured collection. With
  more than 64 configured, it is denied with `COLLECTION_LIMIT_EXCEEDED`; name
  the collections it needs instead.
- A request naming more than 64 collections is denied the same way.
- `gno collection policy check` and MCP `gno_egress_check` accept at most 64
  explicit names. MCP `gno_egress_check` without a scope, with more than 128
  collections configured, returns a validation error that asks for named
  collections.

The denial is an ordinary egress denial (HTTP 403 over MCP) that names no
collection, never a server error.

## Link workspaces

If you index one Obsidian vault as several collections (for example one per
top-level folder), a plain `[[Note]]` link in one collection finds its target
in another, the way Obsidian does. Collections whose folders share one
**link workspace** resolve plain wiki links across each other.

GNO finds the workspace for you: it is the nearest folder, at or above the
collection folder, that contains an `.obsidian` folder. Collections under the
same vault join the same workspace with no configuration. A collection outside
any vault keeps today's behavior: its links resolve only inside itself.

Set `workspaceRoot` on a collection to change this:

```yaml
collections:
  # Join a workspace that has no .obsidian folder (Logseq, Foam, Dendron,
  # plain Markdown folders). Give every member the same root.
  - name: projects
    path: /Users/you/notes/projects
    workspaceRoot: /Users/you/notes
  - name: people
    path: /Users/you/notes/people
    workspaceRoot: /Users/you/notes

  # Keep this collection's links inside the collection, even inside a vault.
  - name: client-x
    path: /Users/you/vault/Clients/X
    workspaceRoot: false
```

`workspaceRoot` must be an absolute path to an existing folder that contains
the collection folder. Anything else stops GNO with a configuration error that
names the collection. Paths are compared after resolving symlinks, so a
symlinked collection joins the workspace its real folder belongs to. A vault
nested inside another vault (its own `.obsidian` folder) is its own workspace:
documents inside it do not resolve into the outer vault, and the outer vault
does not resolve into it.

`gno status` and `gno collection list` show each collection's link workspace
and whether it was detected or configured. After you change a workspace (move
an `.obsidian` folder, add a collection, change `workspaceRoot`), the next
`gno update` rebuilds the link graph and says so.

How links resolve inside a workspace, and why resolving a link never widens
what a search or answer can return, is described under
[Link resolution](ARCHITECTURE.md#resolution).

### Links to files GNO does not index

Obsidian also resolves links to files that GNO does not index: pasted images
and PDFs (`![[diagram.png]]`, `[[report.pdf]]`), notes in folders that no
collection indexes or that a collection excludes, and files beside a note that
a Markdown link names by path (`[doctor.sh](scripts/doctor.sh)` when the
collection indexes only `**/*.md`). `gno audit links` checks whether such a
target exists in the workspace folder. If it does, the link is
reported as `outside-index`, an informational finding that does not fail the
audit, instead of an unresolved link. Only genuinely missing targets stay
unresolved.

This check only asks whether a file with that name exists. GNO does not index,
open, or return the file, the link does not become part of the link graph,
and an excluded folder stays excluded. The target must match the way Obsidian
matches it: a file other than a note needs its extension (`[[diagram]]` does
not find `diagram.png`), `.md` is optional for notes, and a Markdown link must
name the file's path relative to the note. For this existence check `.md`
is optional in a Markdown link too: `[plan](Archive/Plan)` finds an unindexed
`Archive/Plan.md`. It does not make such a link resolve: a Markdown link
without `.md` to a note that _is_ indexed is still reported as an unresolved
local target, so write `[plan](Archive/Plan.md)` for links you want in the
link graph. Hidden folders such
as `.obsidian` and `.trash` are not checked, and a symlink counts only when it
points to a file inside the workspace. If a folder cannot be read, links into
it stay unresolved and the audit says once that the check was incomplete.

Wiki links in Markdown tables use Obsidian's escaped alias,
`[[Note\|Alias]]`. GNO reads it as a link to `Note` shown as `Alias`. After an
upgrade, the next `gno update` re-reads existing notes once so these links
resolve.

Like Obsidian, GNO reads links only in Markdown notes and only outside code.
Link-shaped text inside an inline code span (`` `[[Note]]` ``), a fenced code
block, or an indented code block is not a link, and neither is link-shaped text
in any other indexed file, such as a Python script, a JSON or text file, or a
converted PDF or Office document, when a collection indexes those with a
pattern like `**/*`. Those files stay searchable; they just have no links, no
backlinks, and no link findings. The next `gno update` after upgrading re-reads
existing files once so these rules take effect.

## Memory-managed collections

`collections[].memoryManaged` is optional (`true` | omitted). It declares the
collection as a GNO-managed memory substrate: `gno remember` writes one fact
file per record there (`facts/<date>/mem-<id>.md` with `memory:` frontmatter
carrying record id, scopes, caller/session identity, timestamp, content hash,
and `relations.supersedes` edges) and refuses to write into any collection
without the flag. `gno recall` reads only from memory-managed collections.
Ordinary indexing, search, and egress policy are unaffected by the flag;
malformed hand-edited records are reported by `gno status` and `gno audit`.

```yaml
collections:
  - name: memory
    path: /Users/you/notes/memory
    pattern: "**/*.md"
    memoryManaged: true
```

## Session archive (`sessions` block)

The `sessions` block turns a config file into a dedicated session-archive
config for [`gno sessions`](SESSIONS.md). It belongs only in that archive
config, never in your curated default config, and binds the file to one named
index and one archive root. `gno sessions init` and `gno sessions source add`
write it for you; editing it by hand is also supported.

```yaml
# ~/gno-sessions/archive.yml (used with --index sessions)
version: "1.0"
collections:
  - name: sessions-work
    path: /Users/you/gno-sessions/archive/sessions-work
    pattern: "**/*.jsonl"
    exclude: [.gno-sessions]
    recordAdapters:
      jsonl:
        fieldMapping:
          id: /id
          title: /title
          body: /body
          author: /author
          categories: /categories
          sessionId: /sessionId
          threadId: /threadId
          dateFields:
            recorded: /recordedAt
sessions:
  index: sessions
  archiveRoot: /Users/you/gno-sessions/archive
  sources:
    - id: codex
      harness: codex
      path: /Users/you/.codex/sessions
      collection: sessions-work
      projects:
        - prefix: /Users/you/work/api
          collection: sessions-api
  redaction:
    literals:
      - internal.example.net
  automation: # opt-in; written by `gno sessions automation`
    - id: codex
      sources: [codex]
      schedule:
        enabled: true
        cadence: 30m
```

| Field                   | Required | Rules                                                                                                                       |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `index`                 | yes      | The index name this config is bound to (1-64 chars); never `default`                                                        |
| `archiveRoot`           | yes      | Absolute path outside GNO's config/data/cache directories; collections live directly below it                               |
| `sources`               | no       | Up to 64 owner-registered sources with unique IDs (default `[]`)                                                            |
| `sources[].id`          | yes      | `^[a-z0-9][a-z0-9_-]{0,63}$`                                                                                                |
| `sources[].harness`     | yes      | `codex`, `claude-code`, `openclaw`, or `hermes`                                                                             |
| `sources[].path`        | yes      | Absolute session root, file, or database                                                                                    |
| `sources[].collection`  | yes      | Default archive collection (`^[a-z0-9][a-z0-9_-]{0,63}$`)                                                                   |
| `sources[].projects`    | no       | Up to 64 `{ prefix, collection }` working-directory mappings; `prefix` is absolute                                          |
| `redaction.literals`    | no       | Up to 256 exact strings (4-512 chars each) always redacted                                                                  |
| `automation`            | no       | Up to 16 opt-in automation profiles with unique IDs (absent means manual only)                                              |
| `automation[].id`       | yes      | `^[a-z0-9][a-z0-9_-]{0,63}$`                                                                                                |
| `automation[].sources`  | yes      | 1-64 unique IDs of registered sources; destinations stay on the sources                                                     |
| `automation[].hook`     | no       | `{ harness: claude-code, enabled, settings }`; `settings` is the absolute Claude Code settings file holding the owned entry |
| `automation[].schedule` | no       | `{ enabled, cadence }`; cadence `<n>s\|m\|h\|d`, 1m..30d, elapsed time, runs only in `gno daemon`                           |
| `automation[].limit`    | no       | Changed units per source per run (default 200)                                                                              |
| `automation[].retries`  | no       | Automatic retries after a failed run, 0-10 (default 3)                                                                      |

Unknown keys are rejected. Each archive collection is an ordinary collection
entry at `<archiveRoot>/<collection>` with the JSONL field mapping shown
above; keep that mapping intact, because author, tags, session identity, and
record dates come from it. Collection egress policy applies as usual.

Automation profiles start with every trigger off; `gno sessions automation
enable` switches a hook or schedule on, and nothing else ever does. See
[Automation](SESSIONS.md#automation-opt-in). Machine-written run state lives
in `<archiveRoot>/.gno-sessions/automation.json`, never in this file.

The config is bound to its named index; see
[Archive binding](SESSIONS.md#archive-binding-one-config-one-index). A change to `redaction.literals` takes effect on the next
import (sources that still exist are re-rendered; archive files whose source
is gone are rescanned in place).

`gno sessions discover` reads the harnesses' own location variables
(`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `OPENCLAW_STATE_DIR`, `HERMES_HOME`) to
find their default stores; GNO sets none of them.

## Source availability

`collections[].sourceAvailability` is optional and independent of
`egressPolicy`. Exact values: `any` | `local`. Omitted means `any`.

| Mode    | Behavior                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `any`   | Default. GNO reads every matching file the way it always has.                                                                                                                                           |
| `local` | Opt-in. GNO indexes only content already on this machine and never makes a cloud provider download a file. Works with the macOS File Provider setups listed below; any other setup fails with an error. |

In either mode, a collection root that cannot be resolved (an unmounted
drive, an offline sync folder, a network share that is down) is not treated as
an empty folder. `gno update`, `gno index`, the watcher in `gno serve` and
`gno daemon`, and targeted syncs keep that collection's documents as they are
and report `[SOURCE_AVAILABILITY_UNKNOWN] Collection root could not be
resolved (...)` with the path and the original error. `gno cleanup` run in the
meantime keeps their content, chunks and vectors. Once the root is back, the
next sync picks up real changes, including deletions. A root that exists but
is empty still counts as empty: its documents are marked inactive.

**What `local` does on macOS File Provider:**

- Reads only content that is already on disk. GNO never triggers a download of
  a cloud-only file.
- Skips cloud-only placeholders and partly downloaded files and reports them
  as `CLOUD_PLACEHOLDER` or `CLOUD_PARTIAL`, separate from conversion errors.
- Does not enter a cloud-only directory, or one whose availability GNO cannot
  determine, and reports `DATALESS_DIRECTORY` or another availability code.
  Documents already indexed under that directory stay in the index; GNO does
  not treat them as deleted.
- Applies the same check to full indexing, targeted sync, and watch updates.

**Supported setups:**

- Google Drive, iCloud Drive, and OneDrive on macOS.
- For Google Drive, point the collection at `My Drive` or at a Shared drive
  (`Shared drives/<drive>`), or at any folder inside either. The `Shared
drives` folder itself is not supported; use one collection per Shared
  drive.
- For OneDrive, point the collection at a SharePoint library root directly
  under the SharedLibraries domain. The aggregation root, deeper paths, and
  other library layouts are not supported. Two library roots have been tested.
- Windows Cloud Files and Linux/FUSE are not supported.
- The provider may still update its own metadata. `local` mode does not pin,
  evict, or download files.
- `sourceAvailability` decides which files GNO reads; `egressPolicy` decides
  where data derived from them may be sent.

**Scan cost:** on a 5,000-file Markdown collection with every file local,
`local` scanned about 1% slower than `any`.

```yaml
collections:
  - name: drive-notes
    path: /Users/you/Library/CloudStorage/GoogleDrive-…/My Drive/notes
    pattern: "**/*"
    sourceAvailability: local
    egressPolicy: local_only
  - name: team-drive
    path: /Users/you/Library/CloudStorage/GoogleDrive-…/Shared drives/Team
    pattern: "**/*"
    sourceAvailability: local
    egressPolicy: local_only
```

In a Shared drive, files you have never opened on this Mac stay cloud-only.
GNO indexes the files that are already local and reports the rest as
`CLOUD_PLACEHOLDER`.

Inspect and change one policy with:

```bash
gno collection policy get notes
gno collection policy check --action remote_inference \
  --destination remote --content-class source -c notes \
  --authenticated --authorized --explain-egress
gno collection policy set notes remote --confirm-relaxation 0
gno collection policy set notes local_only
```

The relaxation revision must exactly match the current `get` result. It is
single-use and becomes stale after any intervening policy change. Tightening
needs no confirmation and invalidates resident sessions, active streams,
queued jobs, and saved authorization state; callers must retry against the new
policy. Removing an explicit policy does not restore network access. The collection
returns to the local-only default.

Migration does not recall data already disclosed. Tightening a collection
blocks future GNO-controlled transfers, but an artifact previously uploaded to
a remote service may require deletion or takedown at that service. For gno.sh,
unpublish or delete the hosted item in Studio, including public publications.
Unpublish denies access but retains source and history; deletion denies access
before durable cleanup. Neither removes local files or independent copies.
Encrypted artifacts remain client-encrypted; gno.sh never receives
the passphrase and cannot decrypt or recover them.

Policy decisions create bounded, content-free local audit receipts. Use
`gno egress-audit list|show|status|delete|purge`; receipts contain stable reason
codes and redacted collection identity, never query text, document content,
credentials, target URLs, or sensitive absolute paths.

### Knowledge-integrity audit policy

Knowledge-integrity audits are run-scoped: there is no persisted baseline,
suppression list, or automatic repair. The only schedule is the daemon's opt-in
[scheduled findings pass](#scheduled-findings-pass) below, which runs the same
read-only audit and writes findings as records. Supply an age review threshold
only when wanted:

```bash
gno audit freshness --max-age-days 90
gno audit links --orphan-root gno://notes/index.md \
  --orphan-ignore-prefix templates --orphan-ignore-prefix archive
```

The equivalent MCP fields are `maxAgeDays`, `orphanRoots`, and
`orphanIgnorePrefixes`. Age is a review signal, not a factual-truth judgment.
`gno audit` reads the effective collection definitions from this config but
does not change them. Do not confuse its content-bearing local findings with
the content-free egress policy receipts above.

### Collection audit rules

A collection can opt into three extra checks for `gno audit links` with an
`audit` block. They help keep a collection tidy and publishable: they report
findings and never block indexing, search, editing or link resolution.

```yaml
collections:
  - name: published
    path: ~/notes/published
    audit:
      linkCollections: [reference] # other collections it may link to
      externalUrls: report # report | ignore (default ignore)
      paths: ["20??/**/*.md"] # each document path must match one glob
```

| Rule id                   | Enabled by                   | Reports                                                                                              |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `links.collection-policy` | `audit.linkCollections`      | A link that resolves into a collection the list does not name                                        |
| `links.external-url`      | `audit.externalUrls: report` | An external URL written in a document, or a document whose indexed text is unavailable (`unchecked`) |
| `links.path-layout`       | `audit.paths`                | A document whose collection-relative path matches none of the globs                                  |

- `linkCollections` lists the other collections this collection's links may
  point into; links inside the collection are always allowed. A link GNO
  cannot resolve is not a policy finding: the broken-link rules report it.
  Every name must be a configured collection, so remove a name here before
  removing that collection.
- `externalUrls: report` lists every `scheme://` URL in a document's indexed
  text, in link syntax or bare prose, with its line and column. Frontmatter,
  code and HTML comments are skipped, and `gno://` and `file://` URLs are
  local, not external. This rule only reports what is written in notes; it is
  unrelated to the collection's [egress policy](#collection-egress-policy),
  which governs where content may travel.
- `paths` takes globs in the same syntax as `pattern` (not regular
  expressions), relative to the collection root, without `..` segments. Up to
  64 globs.

Findings are `warning`s, so a run with findings exits `4` as usual, and a
truncated audit snapshot makes these rules `inconclusive`. The rules run only
when an audited collection configures them: without an `audit` block, reports
are unchanged. MCP `gno_audit` and the daemon's
[scheduled findings pass](#scheduled-findings-pass) pick them up from the same
config. An invalid block (an unknown collection name, an `externalUrls` value
other than `report` or `ignore`, an empty `paths` list or a malformed glob) is
a configuration error.

## Scheduled findings pass

`gno daemon` can run the read-only audit on a cadence and write each finding as
a Markdown record into a collection you already configured. Off by default;
`gno serve` and the CLI ignore the block.

```yaml
findings:
  enabled: true # default false
  cadence: 6h # <n>s|m|h|d between 10s and 30d (default 6h)
  collection: findings # name of an existing entry in `collections`
```

| Field        | Required when enabled | Notes                                                                                           |
| ------------ | --------------------- | ----------------------------------------------------------------------------------------------- |
| `enabled`    | -                     | `false` by default. The daemon never audits on cadence unless this is `true`.                   |
| `cadence`    | no                    | Run interval, validated at config parse. Cadence is a floor; an overrunning pass defers a tick. |
| `collection` | yes                   | Must name an existing collection. The daemon never creates it or writes anywhere else.          |

Startup fails closed with a clear message when `enabled` is `true` and
`collection` is unset or unknown, or when `cadence` is out of range. Records
are `finding-<id>.md` files with `type: finding` frontmatter and `finding` /
`audit` / category / severity tags; identity is the audit finding id (check +
target + evidence), so repeat runs upsert, vanished findings resolve, and
resolved records expire after 30 days (2000-record ceiling). Last-run state is
persisted next to the index database and surfaced by `gno daemon --status`
and `gno doctor`. Saved Context Capsule reverification is not part of this
schedule. Full contract: [Daemon Mode](DAEMON.md#scheduled-findings-pass).

## Resident HTTP MCP Gateway

`gno serve` and `gno daemon` expose `/mcp`. The default configuration binds
literal `127.0.0.1`, derives exact `127.0.0.1:<port>` and `localhost:<port>`
Host/Origin allowlists, and leaves mutation tools disabled.

```yaml
gateway:
  host: 0.0.0.0
  tokenFile: ~/.config/gno/mcp-token
  allowedHosts:
    - workstation.local:3000
  allowedOrigins:
    - https://trusted-client.example
  enableWrite: false
  toolProfile: full
  limits:
    maxBodyBytes: 1048576
    maxRequestsPerMinute: 120
    maxConcurrentRequests: 64
    maxQueuedRequests: 16
    maxSessions: 32
    sessionIdleTimeoutMs: 300000
```

Wildcard or non-loopback binding requires `tokenFile`, `allowedHosts`, and
`allowedOrigins`; every allowlist value is exact and wildcards are rejected.
`gno serve` remains loopback-only because its Web and REST surfaces share the
listener; use `gno daemon` for authenticated non-loopback MCP access.
An explicitly configured missing token file is generated with a random 256-bit
token and mode `0600` on POSIX. Authentication and mutation authorization are
separate: `enableWrite` must be true before HTTP write tools are registered or
dispatched. CLI gateway flags override config values for one invocation.
`toolProfile` (`core` | `full`, default `full`) picks the advertised MCP tool
set for every gateway client; `--mcp-tool-profile` overrides it, and the value
is read once at listener start, so changing it means restarting `gno serve` or
`gno daemon`. See [Tool Profiles](MCP.md#tool-profiles).

Upgrading from a stdio-only setup requires no client-config migration:
`gno mcp` remains supported. Start `gno serve` or `gno daemon` only for clients
that can use the resident URL `http://127.0.0.1:3000/mcp`. Stop any resident
owner for the same data directory before switching between serve and daemon.

### Browser clipper boundary

The browser clipper is not enabled by a gateway write flag. It exists only on
loopback `gno serve`, uses a dedicated visibly approved, origin-bound capture
grant, and is structurally absent from non-loopback listeners. MCP bearer
tokens, `GNO_API_TOKEN`, and `gateway.enableWrite` never authorize clipping.

The extension targets literal `http://127.0.0.1:<port>`; its unpacked manifest
grants only `activeTab`, `scripting`, `storage`, and
`http://127.0.0.1/*`. There is no configuration for remote clipper access,
cookie/history access, background surveillance, or source-URL fetching. See
[Browser Clipper](integrations/browser-clipper.md) for install, pairing,
storage, and recovery details.

## Private Retrieval Traces

Retrieval trace recording is local, opt-in, and disabled when
`retrievalTraces` is absent or `enabled: false`. Enabling it requires an
explicit redaction mode and every retention bound:

```yaml
retrievalTraces:
  enabled: true
  redactionMode: metadata
  retention:
    maxAgeDays: 30
    maxTraces: 1000
    maxRecordsPerTrace: 10000
    maxBytes: 16777216
```

`metadata` stores content-free query/goal/filter shapes plus validated evidence
identity such as source hashes, docids, ranks, and exact line spans. It does not
store raw query, goal, filter values, passages, filesystem paths, or external
URLs, and it is not replay-capable.

`replay` is separate, explicit consent to retain the normalized raw query,
goal, and validated retrieval filters. Even in replay mode, event/run payloads
use closed evidence schemas: no source passages, absolute paths, or external
URLs are accepted. Receipts stay in the active local index database; the
recorder has no telemetry or upload path.

Each traced application request creates one local session at the CLI, REST,
MCP, or SDK boundary. It records normalized retrieval stages, exact canonical
source spans, explicit open/cite/pin outcomes, capability fallbacks, and a
terminal outcome. Search-result planner details remain internal and do not
change public result JSON. Ask records only citations retained after final
citation validation; failures, partial answers, and cancellations are terminal
states, never implicit relevance judgments.

Random trace identity is response metadata only: CLI stderr, the
`X-GNO-Trace-ID` REST header, MCP `_meta.gno.retrievalTrace.traceId`, or the
SDK's non-enumerable `RETRIEVAL_TRACE_METADATA` symbol. It never enters a
canonical Context Capsule or changes `capsuleId`. Retrieval-only CLI calls may
be continued with `gno get --trace-id <id>`.

Retention uses epoch-millisecond timestamps and deterministically removes
expired traces first, then traces exceeding the per-trace record limit, then
the oldest traces until count and logical-storage byte bounds are satisfied.
Changing `maxAgeDays` applies the shorter current policy to existing receipts.

Per-trace deletion removes every owned run, event, judgment, and export link
transactionally, but SQLite WAL history may remain until checkpointed. Full
purge enables SQLite secure deletion for the transaction and requires a
successful truncating WAL checkpoint before reporting physical cleanup
complete. User-created exports and external backups remain user-owned and must
be deleted separately.

Disabling `retrievalTraces.enabled` stops new capture and fingerprint work; it
does not make existing local receipts unmanageable. `gno trace`, the SDK, and
the loopback REST/Web surfaces can still inspect, explicitly label, export, or
delete stored receipts. Metadata-mode label references use an index-local,
random redaction secret persisted in database metadata so retries stay stable
across restarts without exposing the secret through any surface.

### Trace schema upgrades and recovery

Trace storage is database schema v14. Existing v12 and v13 indexes upgrade
transactionally: a failed migration preserves the prior schema version and
does not leave partial trace tables. Stop the active resident owner and back up
the SQLite database together with live `-wal`/`-shm` companions before moving
an important index between GNO versions; never copy a database while it is
being written.

There is no in-place downgrade command. Disabling recording is reversible and
does not delete receipts. Use explicit export first when evidence must be
retained, `gno trace delete` for one receipt, or `gno --yes trace purge --json`
for all local trace rows. Only a purge receipt with
`physicalCleanup: completed` proves WAL truncation; exported artifacts and
external backups remain outside the purge boundary.

## Verified Folder Setup State

`gno setup <folder>` is the preferred first activation path. It may create the
default config, but the transaction itself stays direct and standalone: it
does not discover or attach to a resident listener. Its fixed lexical stages
are `preflight`, `config_saved`, `store_synced`, `lexical_indexed`,
`lexical_proved`, and `completed`.

Private state lives outside the indexed folder:

```text
<dataDir>/setup-receipts/<index>/<folder-fingerprint>.json
<dataDir>/setup-semantic/<index>/<folder-fingerprint>.json
<dataDir>/setup-semantic/<index>/<folder-fingerprint>.log
```

The closed `FolderSetupReceipt@1.0` contains no semantic-worker or connector
fields. `setup-command-result@1.0` composes it with `setup-semantic@1.0`;
`setup-activation-result@1.0` wraps that unchanged result only when explicit
connectors are selected. Stable semantic source identity ignores timestamps,
stage tokens, and created/reused disposition, but changes with material
folder, index, or activation evidence. `--no-semantic` starts no new work; a
live one-shot worker keeps ownership of its canonical receipt and PID.

Connector setup never overwrites an existing entry. Malformed configuration is
preserved for repair. Connector failures or unverifiable skill runtimes report
`completed_with_actions` after lexical proof without rolling back the
collection.

## Write Request Ledger

Writes sent with a request ID (`--request-id` on `gno capture` /
`gno remember`, `requestId` on MCP, REST, and SDK writes, and Web UI saves)
are recorded in one private SQLite ledger per index, next to the index
database:

```text
<dataDir>/write-receipts/<index db filename>
```

For the default index that is
`~/.local/share/gno/write-receipts/index-default.sqlite` on Linux,
`~/Library/Application Support/gno/data/write-receipts/index-default.sqlite`
on macOS, and `%LOCALAPPDATA%\gno\data\write-receipts\index-default.sqlite`
on Windows. On POSIX the directory is created `0700` and the file `0600`.
On Windows the directory is restricted to the current user and checked with
built-in Windows PowerShell. The first write with a request ID runs that check
and records it in `write-receipts/.owner-only-verified`; later writes skip it
until the directory is replaced or its permissions change, and then check
again. A directory another account can access is refused before anything is
written.

GNO never removes the ledger: index maintenance and `gno reset` keep it.
Include it when you back up private GNO state. Retention, the row cap, and what
deleting it by hand means are in
[Retries and Request IDs](guides/retries-and-request-ids.md#storage-and-retention).

## Collections

Collections define what gets indexed.

A running `gno serve` or `gno daemon` picks up collections added, removed or
edited in this file (by `gno collection add/remove` or by hand) without a
restart; run `gno update` to index the existing files of a new collection. An
unreadable file is reported as an error instead of serving the old
collections. A collection removed by hand keeps its documents: the server and
every command report it until you run `gno cleanup` (or add it back), so a
mistaken or truncated config never deletes indexed data. `gno collection
remove` deletes them at once.

### Collection Fields

| Field                | Type            | Default     | Description                                                               |
| -------------------- | --------------- | ----------- | ------------------------------------------------------------------------- |
| `name`               | string          | required    | Unique identifier (lowercase)                                             |
| `path`               | string          | required    | Absolute path to directory                                                |
| `pattern`            | glob            | `**/*`      | File matching pattern                                                     |
| `include`            | array           | see below   | Extension allowlist                                                       |
| `exclude`            | array           | see below   | Patterns to skip                                                          |
| `updateCmd`          | string          | -           | Shell command before indexing                                             |
| `updateCmdTimeoutMs` | number          | `600000`    | Stop `updateCmd` after this many milliseconds                             |
| `languageHint`       | string          | -           | BCP-47 language code                                                      |
| `models`             | object          | -           | Per-collection model overrides                                            |
| `workspaceRoot`      | path or `false` | auto-detect | Link workspace for wiki links; see [Link workspaces](#link-workspaces)    |
| `audit`              | object          | -           | Opt-in audit rules; see [Collection audit rules](#collection-audit-rules) |

### Default Include Extensions

When `include` is empty (default), only supported document types are indexed:

- `.md` - Markdown
- `.txt` - Plain text
- `.pdf` - PDF documents
- `.docx` - Word documents
- `.pptx` - PowerPoint
- `.xlsx` - Excel spreadsheets

To override the default and index only specific supported types:

```yaml
include:
  - .md
  - .txt
```

> **Note:** `include` controls which files are scanned, but files must still have converter support. Specifying unsupported extensions will result in conversion errors.
>
> Files larger than the conversion size limit (100MB default) are skipped via filesystem `stat` before GNO reads file bytes.

Files without extensions (e.g., `Makefile`, `LICENSE`) and dotfiles (e.g., `.env`, `.gitignore`) are always excluded.

### Default Excludes

```yaml
exclude:
  - .git
  - node_modules
  - .venv
  - .idea
  - dist
  - build
  - __pycache__
  - .DS_Store
  - Thumbs.db
```

### Examples

**Markdown notes:**

```yaml
- name: notes
  path: /Users/you/notes
  pattern: "**/*.md"
```

**Code docs with language hint:**

```yaml
- name: german-docs
  path: /Users/you/docs/german
  pattern: "**/*.md"
  languageHint: de
```

**Mixed documentation folder:**

```yaml
- name: project-docs
  path: /Users/you/project/docs
  pattern: "**/*"
  include:
    - .md
    - .txt
  exclude:
    - node_modules
    - dist
    - drafts
```

> **Note:** Exclude patterns match path components (directory or file names), not globs. Use `dist` to exclude a `dist/` directory, not `*.js`.

**With update command:**

```yaml
- name: wiki
  path: /Users/you/wiki
  updateCmd: "git pull"
```

The command runs in the collection's root directory before each `gno update`
or `gno index`. It stops when gno exits or is interrupted, and after
`updateCmdTimeoutMs` (10 minutes by default), together with anything it
started, so a hung `git` or `rsync` never keeps running on its own.

## Contexts

Contexts add semantic hints to improve search relevance.

### Scope Types

| Type         | Key Format              | Example                  |
| ------------ | ----------------------- | ------------------------ |
| `global`     | `/`                     | Applies to all documents |
| `collection` | `name:`                 | Applies to collection    |
| `prefix`     | `gno://collection/path` | Applies to path prefix   |

### Examples

```yaml
contexts:
  # Global context
  - scopeType: global
    scopeKey: /
    text: Technical knowledge base for software development

  # Collection context
  - scopeType: collection
    scopeKey: notes:
    text: Personal notes and daily journal entries

  # Path prefix context
  - scopeType: prefix
    scopeKey: gno://work/api
    text: REST API documentation and OpenAPI specs
```

Contexts are operational retrieval guidance, not labels stored and forgotten.
Structured CLI, REST, MCP, and SDK search results include an optional `context`
field whenever a scope matches. GNO composes matching text deterministically:
global first, collection second, then path prefixes from broadest to most
specific. Duplicate text is included once, and prefix matching respects path
segments (`projects/a` does not match `projects/ab`).

Context does not affect matching or ranking. Grounded Ask uses it as trusted
user configuration, delimited separately from retrieved document content. A
result with no matching context keeps the historical shape and omits the field.

## Models

Model configuration for embeddings and AI answers.

### Presets

| Preset       | Best For                                     |
| ------------ | -------------------------------------------- |
| `slim-tuned` | Current default; tuned query expansion       |
| `slim`       | Untuned slim query expansion                 |
| `balanced`   | Qwen2.5 3B expansion and answers             |
| `quality`    | Qwen3 4B expansion and standalone AI answers |

Actual download and cache use depends on the selected artifacts, quantization,
and files already present. Treat UI size labels as orientation, not measured
clean-install footprints.

> **Note**: When using GNO standalone with `--answer`, the **quality** preset is required for documents containing Markdown tables or other structured content. The smaller models in slim/balanced presets cannot reliably parse tabular data. When GNO is used via MCP, skill, or CLI by AI agents (Claude Code, Codex, etc.), the agent handles answer generation, so any preset works for retrieval.

### Per-collection model overrides

Collections can override model roles without replacing the global preset system.

Guides:

- [Per-Collection Models](guides/per-collection-models.md)
- [Code Embeddings](guides/code-embeddings.md)
- [Bring Your Own Models](guides/bring-your-own-models.md)

Example:

```yaml
collections:
  - name: work
    path: /Users/you/work/docs
    models:
      rerank: "file:/models/work-rerank.gguf"
      expand: "file:/models/work-expand.gguf"
```

Resolution order:

1. collection role override
2. active preset role
3. built-in default fallback

Notes:

- overrides are partial; you only set the roles you need
- global preset remains the base layer for everything else
- collection-scoped overrides are only meaningful when an operation resolves a specific collection
- the Web UI Collections page can now edit these overrides directly and shows effective per-role model resolution
- use collection overrides when one collection should intentionally diverge from the workspace default
- if a future benchmark shows a different code-specific embedding model wins on source-code retrieval, prefer using `models.embed` on code collections instead of replacing the global default for every collection

This still uses normal GNO model provisioning rules:

- it auto-downloads on first use by default
- it respects `GNO_NO_AUTO_DOWNLOAD` / offline policy the same way preset models do
- it is most useful when one collection should diverge from the global default or when migrating older configs explicitly

### Current general multilingual benchmark signal

<!-- public-truth:general-embedding-benchmark -->

The April 2026 FastAPI-docs run used 15 documents in five corpus
languages (`en`, `de`, `fr`, `es`, `zh`) and 13 queries:

- [bge-m3 incumbent](../evals/fixtures/general-embedding-benchmark/2026-04-06-bge-m3-incumbent.md): vector nDCG@10 `0.3503`, hybrid nDCG@10 `0.642`
- [Qwen3 Embedding 0.6B](../evals/fixtures/general-embedding-benchmark/2026-04-06-qwen3-embedding-0-6b.md): vector nDCG@10 `0.8594`, hybrid nDCG@10 `0.947`
<!-- /public-truth -->

A separate [July 2026 Nemotron screen](../research/embeddings/2026-07-21-nemotron-3-embed-1b.md)
measured Qwen at `0.9891` vector / `0.9891` hybrid nDCG@10 and Nemotron at
`0.9023` / `0.9461` on the same 13-query lane after runtime/profile changes.
Nemotron used a temporary PyTorch HTTP adapter, so timings are not comparable;
the screen did not validate an official production GGUF for Nemotron.

<!-- public-truth:default-embed-model -->

`Qwen3-Embedding-0.6B-GGUF` is the embedding model in all four built-in presets.

<!-- /public-truth -->

Operational consequences:

- existing users who upgrade may need a fresh `gno embed` pass because their old vectors were created with `bge-m3`
- GNO now counts readiness/backlog against the active embed model, so the need to re-embed is visible immediately after a preset/default change
- if a future release changes the formatting profile for an active embedding model, re-embed is also required because the stored document vectors were produced differently

Scope matters: query-language classification is distinct from indexed-document
language detection (`en`, `de`, `fr`, `it`, `zh`, `ja`, `ko`), and this small
semantic fixture covers only five languages.

<!-- public-truth:cjk-lexical-benchmark -->

Model-free lexical fallback has a separate
[July 22, 2026 CJK benchmark](../evals/fixtures/cjk-lexical-benchmark/2026-07-22.md).
Production BM25 lexical results and the promotion floors:

- Chinese: baseline Recall@10 `0.2222`, nDCG@10 `0.1481`, zero-result `0.7778`; promotion Recall@10 `0.4722`, nDCG@10 `0.3981`, maximum zero-result `0.5278`
- Japanese: baseline Recall@10 `0.125`, nDCG@10 `0.125`, zero-result `0.875`; promotion Recall@10 `0.375`, nDCG@10 `0.375`, maximum zero-result `0.625`
- Korean: baseline Recall@10 `0.5`, nDCG@10 `0.5`, zero-result `0.5`; promotion Recall@10 `0.75`, nDCG@10 `0.75`, maximum zero-result `0.25`

The "promotion" values are the floors a CJK-aware lexical analyzer must reach
before GNO ships one.
[promotion-gates.md](../evals/fixtures/cjk-lexical-benchmark/promotion-gates.md)
lists them along with MRR, non-regression, and cost requirements. No analyzer
has met them, so production BM25 tokenization is unchanged. These lexical
numbers do not measure semantic retrieval. All positive qrels use relevance
`3`, so nDCG measures placement but not distinctions among positive gain
grades.

<!-- /public-truth -->

### Model Details

All presets use:

- **Qwen3-Embedding-0.6B** for embeddings (multilingual)
- **Qwen3-Reranker-0.6B** for reranking (scores best chunk per document)

| Preset     | Embed                   | Rerank                 | Expand                  | Gen           |
| ---------- | ----------------------- | ---------------------- | ----------------------- | ------------- |
| slim-tuned | Qwen3-Embedding-0.6B-Q8 | Qwen3-Reranker-0.6B-Q8 | GNO slim retrieval tune | Qwen3-1.7B-Q4 |
| slim       | Qwen3-Embedding-0.6B-Q8 | Qwen3-Reranker-0.6B-Q8 | Qwen3-1.7B-Q4           | Qwen3-1.7B-Q4 |
| balanced   | Qwen3-Embedding-0.6B-Q8 | Qwen3-Reranker-0.6B-Q8 | Qwen2.5-3B-Q4           | Qwen2.5-3B-Q4 |
| quality    | Qwen3-Embedding-0.6B-Q8 | Qwen3-Reranker-0.6B-Q8 | Qwen3-4B-Q4             | Qwen3-4B-Q4   |

Reranking scores the best retrieved chunk per document, capped at 4K
characters. The model's larger advertised context window does not mean GNO
sends complete documents to the reranker.

## Terminal Hyperlinks

CLI retrieval commands (`gno search`, `gno vsearch`, `gno query`) can emit OSC 8 hyperlinks in terminal output when stdout is a TTY.

Configure the target URI template in YAML:

```yaml
editorUriTemplate: "vscode://file/{path}:{line}:{col}"
```

Or override it via environment:

```bash
export GNO_EDITOR_URI_TEMPLATE="vscode://file/{path}:{line}:{col}"
```

Precedence:

1. `GNO_EDITOR_URI_TEMPLATE`
2. `editorUriTemplate` in `index.yml`
3. default fallback `file://{path}`

Supported placeholders:

- `{path}` absolute filesystem path
- `{line}` best-effort line number from the result snippet, when available.
  Default snippets skip leading YAML frontmatter, so this line follows the
  trimmed display range rather than the raw source fence.
- `{col}` best-effort column placeholder (`1` when line is available)

If the chosen template requires `{line}` but a result has no line hint, GNO falls back to plain text for that result instead of inventing `:1`.

## Content Types

`contentTypes` is an opt-in, schema-lite typing layer for second-brain pages. It is not a mutable ontology. Empty or absent `contentTypes` keeps legacy behavior.

```yaml
contentTypes:
  - id: person
    prefixes: [people/, contacts/]
    preset: person
  - id: meeting
    prefixes: [meetings/]
    preset: meeting
    temporal: true
```

Fields:

| Field         | Type     | Description                                                           |
| ------------- | -------- | --------------------------------------------------------------------- |
| `id`          | string   | Stable content type ID, such as `person` or `meeting`                 |
| `prefixes`    | string[] | Relative path prefixes that map documents to this type                |
| `preset`      | string   | Note preset used by future type-aware creation and ingestion behavior |
| `temporal`    | boolean  | Accepted metadata flag for time-oriented pages                        |
| `searchBoost` | number   | Bounded soft ranking factor from `0.5` to `2`; default/neutral is `1` |
| `graphHints`  | string[] | Ordered typed-edge hints for link projection, traversal, and diagnose |

Validation is warning-based after YAML parsing:

- unknown `preset` references warn and the content type entry is dropped
- exact duplicate prefixes are deduped
- overlapping prefixes are retained, for example `people/` and `people/team/`
- rules are normalized longest-prefix-first for matching and edge derivation

`searchBoost` applies only after a document is already a valid retrieval
candidate. One canonical configured type wins: a configured frontmatter `type`
ID takes precedence, otherwise longest-prefix matching applies. Boosts never
stack and arbitrary categories cannot trigger them. Factors map linearly onto
a contribution from `-0.05` through `+0.05`; project affinity and all other
auxiliary signals share the final `±0.08` cap. BM25 and vector apply the
contribution after score normalization and before their existing cutoff/order;
hybrid applies it to normalized fusion before rerank blending, so rerank and
lexical top-hit protection remain the final ordering authority. Content-type
rules do not widen retrieval or disable `minScore`. Scores stay clamped to
`0..1`; collection, tag, date, category, author, and exclude filters remain
hard.

Use `gno query --explain` or `gno ask --explain` to inspect raw/base score,
configured factor, requested/capped contribution, combined auxiliary cap, final
score, rule source, and ranking fingerprint. `gno query diagnose` exposes the
same component as schema v1.2 when active. `gno status --json`, REST status,
MCP `gno_status`, and SDK `client.status()` show the effective rule IDs/factors
and fingerprint without exposing configured path prefixes. A boost-only config
edit takes effect immediately and does not reconvert documents or rebuild
vectors.

`graphHints` vocabulary is centralized in the config API. Supported hints are
`mentions`, `works_at`, `attended`, `decided`, and `related_to`. Hints do not
create standalone edges because they have no target. Instead, the first hint
types projected wiki/markdown links for matching documents, and remaining hints
surface in `gno graph query` and `gno query diagnose` metadata. Editing
`graphHints` changes the content-type fingerprint, so unchanged documents are
reprocessed on the next sync and typed edges are re-derived.

### Custom Models

Need a more example-driven guide?

- [Bring Your Own Models](guides/bring-your-own-models.md)

```yaml
models:
  activePreset: custom
  presets:
    - id: custom
      name: My Custom Setup
      embed: hf:user/model/embed.gguf
      rerank: hf:user/model/rerank.gguf
      expand: hf:user/model/expand.gguf
      gen: hf:user/model/gen.gguf
```

Model URIs support:

- `hf:org/repo/file.gguf` - Hugging Face download
- `file:/path/to/model.gguf` - Local file
- `http://host:port/path#modelname` - Remote HTTP endpoint (OpenAI-compatible)

### Download Policy

Model provisioning follows one of three modes:

- default: auto-download allowed on first use
- offline: cached models only (`HF_HUB_OFFLINE=1` or `GNO_OFFLINE=1`)
- manual: no auto-download, but explicit `gno models pull` still works (`GNO_NO_AUTO_DOWNLOAD=1`)

Downloads from Hugging Face are compared with the SHA-256 published there, which
takes one extra request per model. See
[`gno models verify`](CLI.md#gno-models-verify) for models already on disk.

The dashboard bootstrap panel reflects the active mode in plain language.
Starting serve or daemon does not resolve or download models. An empty or offline
model cache does not block listener startup, lexical search or metadata access.
The first operation requiring inference, including background embedding, resolves
its model under the policy captured for that context. Missing models or blocked
downloads follow the operation's existing error or fallback contract.

### Using A Fine-Tuned Local Model

Fine-tuned expansion models can be paired with a separate answer model via a custom preset:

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

Notes:

- training backend may be Mac-only (for example MLX LoRA on Apple Silicon)
- exported artifacts remain portable if you fuse and convert to GGUF
- keep embed/rerank unchanged unless you have benchmark evidence for changing them too
- `expand` drives retrieval-time query expansion
- `gen` drives standalone answer generation (`gno ask --answer`, Web Ask)

See [Fine-Tuned Models](FINE-TUNED-MODELS.md) for the full workflow and troubleshooting notes.

### HTTP Endpoints

GNO supports remote model servers using OpenAI-compatible APIs. This allows offloading inference to a more powerful machine (e.g., a GPU server on your network).

Remote endpoints receive the text sent to their configured role: queries and
document chunks for embedding/reranking, generated expansion input for
`expand`, or retrieved answer context for `gen`. Use HTTPS and server-side
access controls outside a trusted network; remote inference is not part of the
local privacy boundary.

Every inference port requires an explicit participating-collection scope;
corpus-wide use is represented explicitly rather than inferred from an omitted
filter. An empty or unknown scope fails before DNS. For a valid scope, GNO first
performs bounded DNS-only classification without sending HTTP headers, request
bodies, credentials, or model metadata, then intersects the proven endpoint
zone with every participating collection's policy. `local_only` permits
loopback model servers, `lan` permits private-address literals and hostnames
whose complete DNS answer is homogeneously private, and `remote` permits pinned
HTTPS public providers. DNS answers are pinned and rechecked before connection.
Mixed, public-for-LAN, special-use, or rebound answers fail before request
transfer. Redirects must remain on the same origin and are re-evaluated at every
hop; credentials and request bodies are never forwarded cross-origin.

```yaml
models:
  activePreset: remote
  presets:
    - id: remote
      name: Remote GPU Server
      embed: "http://192.168.1.100:8081/v1/embeddings#qwen3-embedding-0.6b"
      rerank: "http://192.168.1.100:8082/v1/completions#qwen3-reranker"
      expand: "http://192.168.1.100:8083/v1/chat/completions#gno-expand"
      gen: "http://192.168.1.100:8083/v1/chat/completions#qwen3-4b"
```

**URI Format:** `http://host:port/path#modelname`

| Component    | Description                                 |
| ------------ | ------------------------------------------- |
| `http(s)://` | Protocol (HTTP or HTTPS)                    |
| `host:port`  | Server address                              |
| `/path`      | API endpoint (e.g., `/v1/chat/completions`) |
| `#modelname` | Optional model identifier sent in requests  |

**Supported Endpoints:**

| Model Type | API Path               | OpenAI-Compatible API       |
| ---------- | ---------------------- | --------------------------- |
| `embed`    | `/v1/embeddings`       | Embeddings API              |
| `rerank`   | `/v1/completions`      | Completions API (text only) |
| `expand`   | `/v1/chat/completions` | Chat Completions API        |
| `gen`      | `/v1/chat/completions` | Chat Completions API        |

**Example with llama.cpp server:**

```bash
# Start llama-server for generation
llama-server -m model.gguf --host 0.0.0.0 --port 8083

# Configure GNO to use it
# gen: "http://192.168.1.100:8083/v1/chat/completions#my-model"
```

**Benefits:**

- Offload inference to a GPU server
- Share models across multiple machines
- Use larger models than local hardware supports
- Keep local machine responsive during inference

### Timeouts

```yaml
models:
  loadTimeout: 60000 # Model load timeout (ms)
  inferenceTimeout: 30000 # Inference timeout (ms)
  expandContextSize: 2048 # Context window used for query expansion generation
  warmModelTtl: 300000 # Keep-warm duration (ms)
```

| Key                 | Default          | What it controls                                                      |
| ------------------- | ---------------- | --------------------------------------------------------------------- |
| `loadTimeout`       | `60000` (60 s)   | Loading a local model and its context. Does not apply to remote HTTP. |
| `inferenceTimeout`  | `30000` (30 s)   | One inference request. See below for local and remote timing.         |
| `expandContextSize` | `2048`           | Context window for query expansion.                                   |
| `warmModelTtl`      | `300000` (5 min) | How long an idle model stays loaded before GNO unloads it.            |

`loadTimeout` and `inferenceTimeout` take whole milliseconds from 1 through
2,147,483,647. Zero, negative, fractional, and larger values fail config
validation. Neither timeout can be turned off.

For a local model, `inferenceTimeout` starts when the model begins evaluating
the request. Time spent waiting in the queue or loading the model does not
count, and `loadTimeout` covers loading separately. For a remote HTTP model,
`inferenceTimeout` covers the whole request: DNS, the HTTP call, and reading
the response. An SDK caller's `deadlineAt` covers queueing, loading, and the
response, and applies when it is shorter than these timeouts.

When a query expansion runs out of time, the query continues without
expansion. When the caller cancels or its deadline passes, the call fails with
an error; GNO does not quietly return lexical-only results instead. Timeouts
never change model choice, candidate counts, or ranking.

If a canceled local embedding or rerank request has not stopped after five
seconds, GNO restarts the model worker. Requests queued behind it fail with an
error and are not retried; run the command again. Local inference failures in
general return an error without an automatic retry.

Timeouts cannot interrupt a SQLite statement or a blocked system call that is
already running, so they are not an upper bound on total query time.

**Idle models.** After `warmModelTtl` without use, GNO unloads the model. When
no model is left loaded, the model worker process exits and frees its memory.
The next request reloads the model, and that first request pays for worker
startup and model loading (how long depends on the model and hardware). Lower
`warmModelTtl` to free memory sooner; raise it to avoid reload delays. Status
checks do not keep a model loaded, and background embedding does not keep the
generation or rerank model loaded. Remote HTTP models are not affected.

**Embedding batches.** GNO measures how long a local model takes per chunk and
sizes its embedding batches from that: about 10 seconds of work at most (5 in
the background), and never more than a third of `inferenceTimeout`. Slow CPUs
and busy GPUs work without changing the timeout. A batch that still exceeds it
is retried in batches of a quarter of the size or less. Raise `inferenceTimeout`
only if single chunks time out. The measured speed is stored per machine in
`embed-rates.json` in the cache directory; deleting it is safe.

**Background embedding.** The daemon and `gno serve` embed in batches of up to
32 chunks and let searches go first: after at most eight search-side model
calls, one background batch runs. None of this is configurable. A chunk that
fails to embed stays pending and is retried on the next pass, and later batches
still embed in the same pass. A pass starts 30 seconds after new chunks stop arriving, and no
later than five minutes after the first one. Chunks already pending when the
daemon or `gno serve` starts get a pass 30 seconds after startup.

**Shutdown.** `gno daemon` and `gno serve` take at most about 11 seconds to
stop: up to five seconds to finish in-flight work, five seconds for canceled
work to settle, and one second to stop the model worker. Finished embeddings
are kept, and unfinished chunks are embedded after the next start. See
[daemon shutdown](DAEMON.md#shutdown).

The loaded-model counts in status output show which models are loaded. They
do not measure GPU memory.

Local models need the npm package or the desktop app. A standalone
`bun build --compile` executable cannot run local inference and reports an
error.

## FTS Tokenizer

Set at `gno init`, cannot be changed without rebuilding.

| Tokenizer          | Description                        |
| ------------------ | ---------------------------------- |
| `snowball english` | English Snowball stemmer (default) |
| `unicode61`        | Unicode-aware, no stemming         |
| `porter`           | English-only stemming (legacy)     |
| `trigram`          | Substring matching                 |

The exposed Snowball tokenizer is specifically `snowball english`; it enables
English word-form matching such as "running" → "run" and "scored" → "score".
Use `unicode61` for language-neutral Unicode tokenization without stemming.

```bash
# Initialize with unicode61 (no stemming)
gno init --tokenizer unicode61
```

## SQLite busy timeout

`busyTimeoutMs` sets SQLite's `busy_timeout` pragma: how long a connection waits
for a lock before failing with `SQLITE_BUSY`. The default is `60000` (60
seconds). Valid values are integers from `1000` to `600000` milliseconds.

Raise this when embedding passes run for tens of seconds to minutes on slow
disks, so a brief overlap with another writer queues instead of failing in 5
seconds. Invalid values are rejected at config load.

```yaml
busyTimeoutMs: 120000
```

Inspect the live value (the pragma on the open database, not the config echo)
with `gno doctor` or `gno doctor --json`.

## Embedding sources

`embedSources` lists machines or files that may already have the embeddings of
your notes. `gno embed`, `gno index`, `gno serve` and `gno daemon` ask them in
order and embed only what is still missing. The default is no source.

```yaml
embedSources:
  - desktop # any host `ssh` can reach without a password prompt
  - host: me@server
    command: /opt/gno/bin/gno # optional: how to start GNO there
    index: work # optional: index name there
  - ~/shared/docs.gnovec # a file from `gno vec export`
```

- `gno embed --from <source>` replaces the list for one run, `--from none`
  ignores it.
- GNO connects only when chunks are pending. The background embedder asks a
  source that failed again after 15 minutes.
- `command` runs in a shell on that host, so it can set variables or a path.
- SSH hosts work on macOS and Linux. Files work everywhere and need an absolute or
  `~/` path here.
- Embeddings from HTTP endpoints are neither shared nor fetched.

A source learns the hashes of the text you ask about, never the text. Setup,
checks and privacy: [Several Machines](guides/several-machines.md).

## Coarse vector search

`coarseVectorSearch` controls the cost-routed two-stage binary (`bit`) coarse
`vec0` mirror with exact float32 rescore for large unfiltered or
collection-scoped vector searches. It is enabled by default (`true`); set it to
`false` to keep every search on the exact float32 paths.

```yaml
coarseVectorSearch: false
```

Even when enabled, every filtered search, every scope within the 100 ms exact
cost budget, queries with `k > 40`, partitions whose dimensions are not
divisible by 8, and partitions whose build-time recall self-check is absent or
below 95% remain on the exact paths. Returned scores and `minScore` cutoffs are
always exact float32 cosine. Inspect mirror freshness and stored recall with
`gno status` or `gno doctor`, and repair with `gno vec sync`.

## Environment Variables

Override paths (applied before platform defaults):

| Variable         | Description                 |
| ---------------- | --------------------------- |
| `GNO_CONFIG_DIR` | Override config directory   |
| `GNO_DATA_DIR`   | Override database directory |
| `GNO_CACHE_DIR`  | Override model cache        |

Runtime/model env vars:

| Variable                    | Description                                                           |
| --------------------------- | --------------------------------------------------------------------- |
| `GNO_LLAMA_GPU`             | Local llama backend: `auto`, `metal`, `vulkan`, `cuda`, or CPU off    |
| `NODE_LLAMA_CPP_GPU`        | Compatibility alias used when `GNO_LLAMA_GPU` is unset                |
| `GNO_LLAMA_BUILD`           | Backend build mode: default `never`; set `autoAttempt` to opt in      |
| `GNO_LLAMA_INIT_TIMEOUT_MS` | Backend initialization timeout; default `30000` ms                    |
| `GNO_EMBED_CONTEXTS`        | Override CPU embedding context count, clamped to `1`-`4`              |
| `GNO_EMBED_CONTEXT_SIZE`    | Override native embedding context size; minimum `128`                 |
| `GNO_EMBED_THREADS`         | Override CPU threads per embedding context                            |
| `GNO_NO_AUTO_DOWNLOAD`      | Disable automatic model downloads; explicit `models pull` allowed     |
| `GNO_NO_AUTO_VECTOR_GC`     | Disable vector GC at the end of embed passes; `gno vec gc` still runs |

Neither `GNO_LLAMA_GPU` nor `NODE_LLAMA_CPP_GPU` changes vector identity: a
backend switch reuses the existing vector partition when a measured sample of
stored chunks reproduces its vectors. See
[Switching backend or Bun version](TROUBLESHOOTING.md#switching-backend-or-bun-version).

On Windows CPU-only runs, GNO defaults to one embedding context below 16GB RAM,
and at most two contexts from 16GB upward. Increase `GNO_EMBED_CONTEXTS` only
when memory headroom is clear and a real benchmark shows a gain.

## File Locations

**Linux** (XDG):

| Path                                      | Purpose                                       |
| ----------------------------------------- | --------------------------------------------- |
| `~/.config/gno/index.yml`                 | Config                                        |
| `~/.local/share/gno/index-default.sqlite` | Database                                      |
| `~/.local/share/gno/write-receipts/`      | [Write request ledger](#write-request-ledger) |
| `~/.cache/gno/models/`                    | Model cache                                   |

**macOS**:

| Path                                                          | Purpose                                       |
| ------------------------------------------------------------- | --------------------------------------------- |
| `~/Library/Application Support/gno/config/index.yml`          | Config                                        |
| `~/Library/Application Support/gno/data/index-default.sqlite` | Database                                      |
| `~/Library/Application Support/gno/data/write-receipts/`      | [Write request ledger](#write-request-ledger) |
| `~/Library/Caches/gno/models/`                                | Model cache                                   |

Run `gno doctor` to see resolved paths for your system.

## Editing Config

Edit directly or use CLI:

```bash
# Add collection via CLI
gno collection add ~/notes --name notes

# View config (Linux)
cat ~/.config/gno/index.yml

# View config (macOS)
cat ~/Library/Application\ Support/gno/config/index.yml
```

After manual edits, run `gno update` to apply changes.

## Custom document metadata

Opt in per source note with a nested YAML `gno.metadata` map; no collection-wide
schema or model configuration is required. Ordinary tags/author/category fields
keep their existing behavior. See [Typed metadata filters](TYPED-METADATA.md)
for supported values, executable examples, limits, and normal sync backfill.

## Compiled context configuration

Compiled project context uses the active index, collection scope, egress policy,
and recorded Capsule tokenizer identity. It adds no background job or automatic
instruction-file inclusion. Budgets are explicit command/request arguments.
Keep artifacts within the source collection's privacy boundary. Generated
`.gno-context.*` files and recognized compiled content/sidecars are excluded from
ingestion, including renamed copies; index original sources instead. See
[compiled context](COMPILED-CONTEXT.md).
