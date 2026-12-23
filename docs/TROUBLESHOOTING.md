---
title: Troubleshooting
description: Diagnose and fix common GNO issues across installation, models, indexing, workspace UI, and agent integrations.
keywords: gno troubleshooting, local search issues, model install issues, indexing issues, mcp troubleshooting
---

# Troubleshooting

Common issues and solutions for GNO's local search engine, workspace UI, models, and agent integrations.

## Quick Diagnosis

Run `gno doctor` first:

```bash
gno doctor
```

This checks:

- Configuration validity
- Database accessibility
- SQLite extensions
- Model cache status
- Per-collection corpus-derived lexical retrieval

`gno status --json` always exits 0 after a successful read and exposes degraded
state under `.activation`. `gno doctor` exits 2 when lexical activation fails.
Semantic pending and connector-only warnings do not block lexical use.

## Exit Codes

| Code | Meaning          | Common Causes                                                                                      |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------- |
| 0    | Success          | Command completed                                                                                  |
| 1    | Validation error | Bad arguments, missing options                                                                     |
| 2    | Runtime error    | IO, database, model failures                                                                       |
| 3    | `NOT_RUNNING`    | `gno serve --status` / `--stop` or `gno daemon --status` / `--stop` found no live matching process |
| 4    | `BUSY`           | Another writer held the shared write lease; a request ID still in progress (`REQUEST_PENDING`)     |

## Installation Issues

### "Command not found: gno"

GNO not in PATH after install.

```bash
# Verify installation
which gno

# If not found, reinstall globally
bun install -g @gmickel/gno

# Or add to PATH
export PATH="$HOME/.bun/bin:$PATH"
```

### "sqlite-vec not available" (macOS)

Apple's bundled SQLite lacks extension support.

```bash
# Install Homebrew SQLite
brew install sqlite3

# Verify
ls /opt/homebrew/opt/sqlite3/lib/libsqlite3.dylib
```

GNO auto-detects Homebrew SQLite. If still failing:

```bash
# Check doctor output
gno doctor --json | jq '.checks[] | select(.name == "sqlite-vec")'
```

Runtime vector failures preserve the original sqlite-vec load/probe reason.
`gno vsearch` returns that reason directly; `gno query --explain` includes it
while degrading to BM25-only. Repeated status/API checks should not spam the
same warning.

### Bun Version Too Old

```bash
# Check version
bun --version

# Update Bun
bun upgrade
```

## Indexing Issues

### `gno setup` completed with actions

Lexical setup succeeded. Inspect `connectors[]` in
`setup-activation-result@1.0`: MCP targets can pass a bounded retrieval proof,
while skill targets normally report `target_runtime_unverifiable`. Repair the
target and rerun the same command. Existing entries are reused and malformed
config is not overwritten.

`semantic.status` is independent. `pending` or `failed` keeps BM25 usable; run
the receipt's `resumeCommand` in the foreground. `--no-semantic` starts no
worker and records `skipped`. A previous live worker keeps its PID until exit
instead of being replaced.

Without connectors, JSON is `setup-command-result@1.0`; with one or more
`--connector` flags it is `setup-activation-result@1.0` around the unchanged
setup result. Argument or lexical failure keeps the original nonzero exit code,
returns `connectors: []`, and performs no connector action. Setup receipts are
under `setup-receipts/<index>/` and `setup-semantic/<index>/` in the configured
data directory. Setup is direct and never uses a running serve/daemon/MCP
process.

### Cloud placeholders downloaded during indexing / “local mode” skipped files

`sourceAvailability: local` (collection config) is opt-in and distinct from
`egressPolicy`. On the macOS File Provider layouts covered by physical evidence
it refuses content that would require materialization:

| Receipt code                          | Meaning                                                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `CLOUD_PLACEHOLDER` / `CLOUD_PARTIAL` | File skipped (not a conversion error); content not local                                                                |
| `DATALESS_DIRECTORY`                  | Directory not descended; previously indexed descendants preserved                                                       |
| `SOURCE_AVAILABILITY_UNSUPPORTED`     | Path outside the supported layouts (see below), e.g. the Google `Shared drives` folder itself or a non-macOS filesystem |
| `SOURCE_AVAILABILITY_POLICY_FAILED`   | No-materialization I/O policy could not be established                                                                  |
| `SOURCE_AVAILABILITY_UNKNOWN`         | Availability could not be proven; fail closed                                                                           |

Evidence scope: Google Drive (`My Drive` and individual Shared drives under
`Shared drives/<drive>`), iCloud Drive, and OneDrive only for the tested
OS/provider configuration; OneDrive only for SharePoint library roots directly
under the SharedLibraries domain (two tested). If a collection points at the
`Shared drives` folder itself, create one collection per Shared drive instead.
No Windows/Linux cloud-filesystem guarantee. Local mode does not
pin, evict, or download as product behavior; metadata/provider bookkeeping may
still occur. Use `sourceAvailability: any` (default) for legacy reads, or make
content available locally in the provider UI before indexing under `local`.

### "Collection root could not be resolved" after an update

`gno update` (or the watcher) printed
`[SOURCE_AVAILABILITY_UNKNOWN] Collection root could not be resolved (...)`
for a collection. Its folder was missing when the sync ran: an unmounted
drive, an offline Google Drive or other sync folder, or a network share that
was down. GNO kept the collection's documents searchable and changed nothing.

While the folder is away, `gno status` names the collection, its folder and
the error (`rootError` in `--json`), `gno doctor` reports a
`collection-roots` warning and is not healthy, and the Web UI shows a
"Folder access" item in the Health Center and a note on the collection's card.
These checks run each time you look, so they clear as soon as the folder is
back.

Bring the folder back (mount the drive, start the sync client) and run
`gno update` again to pick up changes made meanwhile. If the folder moved for
good, change the collection's `path` in the config file and run `gno update`,
or remove the collection with `gno collection remove`.

### Retrieval activation failed

Inspect the exact collection, stage, code, and remediation:

```bash
gno status --json | jq '.activation.collections[] | select(.ready == false)'
```

- `no_documents`: the collection has no indexed documents yet. This is
  informational, not a failure: `gno doctor` shows it with `i`, and
  `gno status` lists it as `no documents yet`. Add supported files to the
  collection's folder, then run `gno update`.
- `no_probe_term`: the bounded document prefixes contain no safe searchable
  term; check filters/content and reindex.
- `index_out_of_sync`: an owned FTS row or sync marker is missing/stale; run
  `gno index <collection> --no-embed`.
- `index_query_failed` or `retrieval_mismatch`: transient/recoverable failures
  are retried on the next check; rebuild the collection if they persist.

A cold proof reads at most 64 document prefixes of 32,768 characters and tries
at most 64 terms. Receipts persist hashes and result identity, never the raw
probe term, query, snippet, or passage.

Supported GNO writers maintain `fts_mirror_hash` transactionally. Migration 013
compares legacy FTS bodies once before trusting/backfilling that marker. Direct
post-migration mutation of internal FTS bodies outside GNO is unsupported and
may not change the metadata-only passive identity; rebuild through
`gno index <collection> --no-embed`.

### Connector is installed but not verified

Installation and `gno mcp status` confirm config presence only. From the Web
Connectors page, run **Verify retrieval** for a configured MCP target and choose
the collection to test. The proof checks tool discovery, `gno_status`, and a
scoped `gno_search` without rewriting client config. Skill-only integrations
remain `target_runtime_unverifiable`; the client must load and use them itself.

### "Index \"<name>\" holds collections the config does not list"

A command opened an index that contains documents of collections its config
does not list, and refused so nothing is deleted. The error names the opened
index (for example `Index "default"`, or the database path for a custom SDK
`dbPath`), suggests opening a separate index first, and states what any cleanup
action would affect. For CLI-managed indexes under `GNO_DATA_DIR`, the hint
names the matching `gno cleanup` (or `gno --index <name> cleanup`) command; for
a custom SDK `dbPath` outside `GNO_DATA_DIR`, no `gno cleanup` command is
suggested because `gno cleanup` only targets indexes in `GNO_DATA_DIR`. This
happens when you remove a collection by editing the config file, or when a
different config (`--config other.yml`, or an SDK client given a config but no
`dbPath`) points at your normal index. `gno status` lists them under
`Collections not in this config`.

- The config is wrong (a test or second config): use a separate index with
  `--index <name>` (SDK: pass `dbPath`), or run with your usual config.
- You want the collection back: add it to the config again.
- You meant to remove the collection from a CLI-managed index: run
  `gno cleanup` (with `--index <name>` for a non-default index) using your
  usual config; it names each collection it deletes. `gno collection remove <name>`
  does this in one step next time. For a custom SDK `dbPath` outside
  `GNO_DATA_DIR`, restore the omitted collection in the config or open a
  separate `dbPath` instead.

### "Collection not found"

Collection name doesn't exist.

```bash
# List collections
gno collection list

# Add collection
gno collection add /path/to/folder --name myname
```

### "Path does not exist"

Collection path is invalid or moved.

```bash
# Check path
ls /path/in/config

# Update config manually or re-add
gno collection remove oldname
gno collection add /correct/path --name newname
```

### "No documents indexed"

No files match patterns.

```bash
# Check what would be indexed
gno ls

# Verify patterns
cat ~/.config/gno/config/index.yml
```

Common causes:

- Pattern doesn't match files (`**/*.md` vs actual extensions)
- Exclude patterns too aggressive
- Empty directory

### "Invalid PDF structure" while indexing

The PDF is incomplete or damaged. GNO records it as a non-fatal `CORRUPT`
document, keeps the rest of the collection and Web UI available, and does not
retry the unchanged file on every update.

Validate the source independently:

```bash
qpdf --check /path/to/file.pdf
```

Replace or re-export the PDF, then run `gno update` or **Update All** in the Web
UI. A changed source hash makes GNO try the repaired file again.

### A large spreadsheet never finishes indexing, or is stopped with `TIMEOUT` / `MEMORY_LIMIT`

GNO 2.8.2 could spend hours and tens of gigabytes on one large Excel workbook
(for example a pivot report with a sheet of tens of thousands of rows) and
write nothing to the index; 2.8.1 also used tens of gigabytes on such a file.
Converting a sheet went through an HTML table whose cost grew with the square
of its rows and used about 20 KB per cell, and 2.8.2 added Markdown code
detection over the converted table, which grew with the square of its cells.
Current versions build each sheet's table directly from the sheet data, never
run code detection on converted files, and parse very large Markdown tables
without the table rules, so such a workbook indexes in seconds. A Markdown
note that is mostly one such table indexes in time proportional to its size
too: a note of 23 columns by 40,000 rows takes a few seconds, including rows
with an unmatched `]`, an unclosed `[[` or an unclosed `<!--`, which used to
stop it at the per-file budget.

Each file is also indexed under a per-file budget covering conversion and the
processing after it, and is stopped mid-step when it runs over. While a file
is still being processed after 10 seconds, `gno update` and `gno index` print
its path:

```text
Still converting work/reports/pivot-report.xlsx after 10s (budget 60s)
```

A file that runs past its time budget or pushes GNO's memory past the memory
budget is stopped and recorded as `TIMEOUT` or `MEMORY_LIMIT`; the rest of the
collection still indexes. `gno update` output, `gno status` and `gno audit`
name the file. The next update tries it again.

To let a legitimately large file finish, raise the budget in the config:

```yaml
conversion:
  timeoutMs: 300000
  maxMemoryMb: 12288
```

To skip it instead, add it to the collection's `exclude` list. See
[Conversion budget](CONFIGURATION.md#conversion-budget).

### Saved Context Capsule reverification failed

Inspect the registration in its index:

```bash
gno --index <name> context watches --json
gno --index <name> context reverify <capsule-registration-id> --json
```

`context reverify` exit `2` means the operation record was persisted but
verification failed. In terminal mode, read the printed failure code/message.
With `--json`, parse the structured stdout object: `operationStatus` is
`failed`, `receipt` is `null`, and `errorCode`/`errorMessage` explain the
failure.

- `capsule_file_changed`: the exact saved bytes no longer match the registered
  hash. Unwatch and register the intended canonical Capsule again.
- `capsule_file_missing`: restore the caller-owned file at its absolute path,
  then retry.
- `capsule_read_failed`: replace invalid JSON with a valid canonical Capsule
  and register it again.
- `invalid_filter`: the active index does not match the Capsule's canonical
  index; rerun with the matching global `--index`.

Failures never rewrite the file and never masquerade as a freshness receipt.
If the resident journal cursor expired under bounded retention, the next
settled cycle runs one conservative bounded pass over registrations and moves
the durable high-water mark only after non-cancelled work completes.

### "I changed a collection embedding model and vector results look stale"

Collection-level `models.embed` overrides do not rewrite old vectors immediately.

After changing the embed model for an existing collection:

```bash
# Re-run embeddings for that collection
gno embed --collection my-collection
```

Or re-index that collection from the Web UI / API and let embedding catch up.

Until that finishes:

- BM25 still works
- vector/hybrid quality may lag behind the new collection setting
- the Collections page warns about this when you save an embed override

### "The collection model override I entered does not load"

Check:

- the URI is valid (`hf:` or `file:` or your configured HTTP embedding backend)
- the model is available locally or auto-download is allowed
- `GNO_NO_AUTO_DOWNLOAD` / offline mode is not blocking first use

Useful commands:

```bash
gno doctor
gno models pull
```

## Recovery

### I overwrote or mangled a note in the editor

For editable markdown/plaintext files, GNO now keeps local snapshots before successful in-app saves.

Use the editor's **History** button to:

- inspect recent local snapshots
- restore a prior version into the editor
- recover first before touching the file in Finder or asking for support

This local history is meant for common self-recovery cases, not long-term version control.

### Slow Indexing

Large collections take time.

Tips:

- Use specific patterns (`**/*.md` vs `**/*`)
- Add excludes (`node_modules`, `dist`)
- First run is slowest (subsequent runs are incremental)

**See where a slow or stuck command spends its time:** set `GNO_PHASE_TRACE=1`.
Each startup phase (write lease, index open, migrations, collection walk, each
file, the file processor) then prints one line to stderr, with milliseconds
since the process started:

```bash
GNO_PHASE_TRACE=1 gno update
# gno-phase 461 4856 sync: file a.md
# gno-phase 473 4856 sync: record adapter selected
```

The last line a stuck command printed names the phase it is in.

### Embeddings are not taken from the other machine

`gno embed --from <host>` says per source why it was not used and then embeds
here. The common reasons:

- `not reachable`: `ssh <host> true` must work without asking for a password or a
  host key.
- `GNO could not be started there`: set `command` for that source in
  `embedSources` to the full path of `gno`.
- `has a different model file` or `its vectors do not match this machine's`: run
  `gno models verify` on both machines. A damaged download is the usual cause.

All messages are listed in
[Several Machines](guides/several-machines.md#if-it-does-not-work).

### Slow Indexing on Windows

Windows can be significantly slower due to NTFS overhead and real-time antivirus scanning.

**Exclude GNO data directory from Windows Defender:**

1. Open Windows Security → Virus & threat protection
2. Under "Virus & threat protection settings", click "Manage settings"
3. Scroll to "Exclusions" and click "Add or remove exclusions"
4. Add folder: `%LOCALAPPDATA%\gno\data`

This can improve indexing speed by 2-4x on Windows.

## Write and Retry Issues

### "Capture written to ... but lexical sync failed"

MCP `gno_capture` and `POST /api/capture` return `CAPTURE_SYNC_FAILED`, and
`gno capture` / `client.capture()` return it when a request ID was sent, when
the note file was written but could not be indexed. Without a request ID, CLI
and SDK capture instead succeed with `sync.status: "failed"`.

- The file is on disk at the reported path. Do not capture it again without a
  request ID; that can create a second note.
- Run `gno update` to index it, or, if you sent a request ID, rerun the exact
  same capture with the same ID to finish indexing the written note.

### Document save returns `LOCKED`

`PUT /api/docs/:id` (Web UI editor, auto-save, tag edits) runs its revision
check and write under the shared write lease. `409 LOCKED` means another
writer (`gno index`, `gno update`, a CLI or MCP write) held the lease for the
whole wait window. Nothing was written. Save again once that writer finishes.

A save refused with `409 CONFLICT` ("Document changed on disk") means the file
changed since the editor loaded it; reload and reapply your change. GNO never
force-overwrites the newer version.

### Request ID errors

These codes appear only on writes that carry a request ID and on request
lookups. What each code means is in
[Retries and Request IDs](guides/retries-and-request-ids.md#errors); this
section lists what to do.

| Code                         | What to do                                                                                                                                                                                                                                          |
| :--------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REQUEST_ID_INVALID`         | Use 1-128 letters, digits, `.`, `_`, `:` or `-`, starting with a letter or digit (a UUID works). On `remember`, add `--add` / `--supersede` (or `decision`).                                                                                        |
| `REQUEST_ID_CONFLICT`        | To retry, resend the original call unchanged. If the content changed on purpose, send it with a new ID.                                                                                                                                             |
| `REQUEST_EXPIRED`            | Check the current state (`gno get`, `gno recall`) before deciding whether a new write with a new ID is needed.                                                                                                                                      |
| `REQUEST_PENDING`            | Wait, check `gno request-status <id>`, then retry the same call with the same ID.                                                                                                                                                                   |
| `REQUEST_RECOVERY_CONFLICT`  | Inspect the target (it was edited, reverted, or deleted after the write). GNO will not recreate or overwrite it. If the write is still wanted, send it with a new ID.                                                                               |
| `REQUEST_CAPACITY_EXHAUSTED` | Send the write without a request ID, which still works. `gno reset` keeps the ledger; the only way to free it is to move the `write-receipts` directory aside, which lets every recorded ID run again.                                              |
| `REQUEST_LEDGER_UNAVAILABLE` | Check that the data directory (`<dataDir>/write-receipts/`, see [Write Request Ledger](CONFIGURATION.md#write-request-ledger)) is writable, has free space, and holds an intact file, then retry with the same ID. Writes without an ID still work. |

## Browser Clipper Issues

### Pairing page does not approve

Keep `gno serve` running on the same literal `127.0.0.1` origin and port shown
in the extension. Start pairing again, confirm the eight-digit code in the
extension, then type it into the Web approval page. Pairings expire after five
minutes, stop after five wrong guesses, are one-time, and disappear when
`gno serve` restarts.

Chrome 142 and newer may first show a Local Network Access prompt. Approve it
from the user-opened popup. Chrome service workers cannot trigger that prompt
themselves; the popup sends the credentialless pairing-start request, then the
service worker validates and retains the returned transient pairing state.

The approval URL temporarily carries only the high-entropy pair ID in the
fragment. GNO scrubs that fragment before normal workspace state starts. The
approval page never receives the bearer grant.

If you moved or rebuilt the unpacked extension at a different path, Chromium
may assign a different extension ID. Remove/reload the artifact and pair again;
grants are bound to the exact `chrome-extension://<id>` origin.

### Clipper reports offline or invalid response

- `CLIPPER_OFFLINE`: the loopback listener was unavailable; start
  `gno serve`, then retry the saved write.
- `CLIPPER_INVALID_RESPONSE`: the response was non-JSON, had an unknown
  version/field/code, or did not match its HTTP status. Update GNO and reload
  the matching packaged extension.
- `CLIPPER_CLIENT`: the popup/service worker rejected a local operation before
  a valid wire response existed.

These are client classifications, not server `clipper-error@1.0` codes. Do not
substitute an MCP/API bearer token or set `gateway.enableWrite`; neither
authorizes browser clipping.

### A saved browser write is awaiting recovery

Open the extension and use **Retry saved write** to resume the exact stored
`{payload, previewDigest, idempotencyKey}`. If the server lost its preview
ticket, the service worker refreshes the preview for the same payload and
retries with the same idempotency key. It refuses a different capture while
that recovery is pending.

Use **Stop recovery** only when you deliberately want to discard the saved
pending payload. Plan, file, key, or provenance drift fails closed; GNO does
not choose a new path or silently add a suffix during recovery.

### Reader or selection omitted content

The clipper captures only rendered, visible content in the active top frame.
Hidden/inert/`aria-hidden` content, navigation/aside/form content, images,
media, canvas, SVG, MathML, iframe/embed/object content, scripts/styles,
dangerous links, background tabs, cookies, sessions, history, and raw HTML are
outside the contract. `reader_partial`, `selection_truncated`, `spa_snapshot`,
and `authenticated_visible_content` warnings disclose relevant limits without
bypassing them.

## Daemon Issues

### "Daemon not refreshing after I changed config"

A running `gno daemon` or `gno serve` picks up added, removed or edited
collections from the config file within about two seconds (and before the next
request). Files already in a newly added collection are indexed by
`gno update`. If a change does not show, check the config file is valid:
`gno doctor` reports a config it cannot read.

Other settings (models, gateway, findings, session automation) are read on
startup. After changing those, restart it:

```bash
# Foreground: Ctrl+C, then re-run gno daemon
# Detached: stop and re-launch
gno daemon --stop
gno daemon --detach
```

### "Daemon is running but nothing updates"

Check:

```bash
gno collection list
gno ls
gno daemon --status
```

Common causes:

- no collections configured
- file changes happened outside configured patterns
- the daemon was started with `--no-sync-on-start` and is only watching future changes

On supported local filesystems, atomic replacements and recursive directory
deletions should settle without `gno update`. Exact file events are
content-hashed; temp/directory/missing-name events are reconciled from bounded
filesystem/index evidence. A failed scan or store query is retried and never
used as deletion proof. While a collection keeps failing the same way (an
unreadable file, or `sourceAvailability: local` on a path GNO cannot verify),
the retry waits 0.5 seconds at first and doubles up to 5 minutes, so it does
not keep the resident busy; the next successful sync resets it. New file
changes in that collection, and syncs started with `gno update` or from the Web
UI, are not delayed by this backoff. Changing the collection's configuration
(for example fixing `sourceAvailability`) also syncs it right away and restarts
the backoff from 0.5 seconds. On Windows, or when native anchored directory handles
are unavailable, ambiguous work safely escalates to full collection sync.

If changes remain stale, verify the collection root is mounted and readable,
then inspect resident watcher failures in `gno status --json` or the dashboard.
Network shares, removable volumes, and coarse-timestamp filesystems can expose
watcher behavior outside the tested local-filesystem guarantee; run
`gno update` after reconnecting or remounting them.

### "I ran gno serve and gno daemon together"

Serve and daemon are two modes of the same resident owner. The second process
fails startup with an owner-status hint instead of opening a competing store.

Use one of:

- `gno serve` for browser/desktop sessions
- `gno daemon` for headless continuous indexing

Stop the current owner before switching modes.

### Resident `/mcp` returns 401 or 403

- `401`: a daemon non-loopback listener did not receive the current bearer
  token. Read the restrictive token file locally and send
  `Authorization: Bearer <token>`; rotating the file revokes existing sessions.
- `403`: the socket peer, exact Host, present Origin, session identity, or write
  authorization failed. Do not add wildcards. Authentication alone never
  enables writes; set `gateway.enableWrite: true` or `--mcp-enable-write`
  separately.
- `gno serve --host 0.0.0.0` always fails. Serve carries Web/REST on the same
  listener and remains loopback-only; use the headless daemon for an explicitly
  secured non-loopback MCP listener.

### Detached status has `"resident": null`

`gno serve|daemon --status --json` fetches the live redacted snapshot on a
best-effort 500 ms budget. The process can still be running when its listener is
starting, stopping, blocked, or otherwise unreachable. Confirm the recorded
port, then retry `GET /api/resident/status`; never treat a null snapshot as
permission to start a second owner.

### "pid-file exists but `--status` says not running"

The recorded pid is dead. `--status` reports stale pid-files as `running:false`
and exits with code `3` (`NOT_RUNNING`). The next `--detach` cleans the stale
pid-file automatically before spawning the new child — no manual cleanup
needed.

```bash
gno daemon --status      # exits 3, "running no"
gno daemon --detach      # succeeds, replaces stale pid-file
```

### "live-foreign pid: refusing to signal"

You upgraded gno while a detached `serve` or `daemon` was still running. The
new binary refuses to manage the old process because it was started by a
different version. `--stop` errors with `VALIDATION` (exit 1):

```
gno daemon (pid 12345) is live but was started by gno 1.0.4; this binary is 1.1.0.
Refusing to signal pid 12345; terminate it manually and delete /path/to/daemon.pid.
```

Resolve manually:

```bash
kill 12345
rm /path/to/daemon.pid
gno daemon --detach
```

`--status --json` exposes the same metadata to machine consumers via a
`NOT_RUNNING` envelope on stderr:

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

The stdout payload is still schema-shaped (`running:false`); foreign-live
clients can rely on `details.foreign_live` to distinguish "nothing running"
from "live but unmanageable".

### "another serve/daemon start is in progress"

`--detach` takes out an atomic start-lock (a `.startlock` sidecar next to the
pid-file) for the duration of the spawn. Two parallel `--detach` invocations
race for the same lock; the loser sees:

```
another gno daemon start is in progress (lock-file /path/to/daemon.pid.startlock)
```

Stale locks (>30s old) auto-recover on the next attempt. If a fresh lock is
stuck inside the 30s window — for example because the racing process was
killed mid-spawn — delete the `.startlock` sidecar manually before retrying.

### "`--stop` exited 3 but printed nothing"

That's by design. `--stop` is silent when there is no pid-file (or the
recorded pid is dead): no error envelope, no stderr text, just exit code 3
(`NOT_RUNNING`). Script `--stop` against the exit code, not stderr.

## Search Issues

### No Results

```bash
# Check if indexed
gno ls --json | jq '.documents | length'

# Try broader search
gno search "test"

# Check doctor
gno doctor
```

### Results Disappear After Idle

Native inference normally retires its child after five minutes of inactivity and
reloads on the next model request. That request may be slower, but retirement
must not silently turn a successful semantic query into an empty result set.

Inspect query metadata and explain diagnostics. Hybrid retrieval may use lexical
fallback when embedding or vector search fails. `vectorsUsed` is false if no
vector search succeeded; wholly lexical fallback reports `mode: "bm25_only"`.
A successful vector search with no matches can legitimately report
`vectorsUsed: true`.

Compare the same request, collection and query options before and after idle.
Preserve full responses, relevant stderr, model URIs, runtime version and child
lifecycle state. A later explicit request can acquire a fresh worker after native
failure. A successful fresh-process workaround alone does not explain the
original failure.

### Poor Relevance

**Diagnose with --explain:**

```bash
gno query "my search" --explain
```

This shows scoring breakdown for each result:

- `bm25`: Keyword match score (high = exact terms found)
- `vector`: Semantic similarity (high = meaning matches)
- `fusion`: Combined RRF score
- `rerank`: Cross-encoder judgment (if enabled)
- `blended`: Final score

**Common Issues:**

| Symptom                  | Cause                      | Fix                                       |
| ------------------------ | -------------------------- | ----------------------------------------- |
| High BM25, low vector    | Query too keyword-specific | Use `gno query` not `gno search`          |
| Low BM25, high vector    | Query too abstract         | Add specific keywords                     |
| Good scores, wrong order | Fusion needs tuning        | Use `gno query` (reranking on by default) |
| All low scores           | Content not indexed        | Check `gno ls`, re-index                  |

**Improve Results:**

1. **Add contexts** - Semantic hints improve relevance
2. **Use reranking** - `gno query` has reranking on by default (slower but better)
3. **Choose right mode:**
   - `gno search` - Exact keyword matching
   - `gno vsearch` - Conceptual/semantic matching
   - `gno query` - Combined (usually best)
4. **Adjust min-score** - Filter low-confidence results: `--min-score 0.3`
5. **Try expansion** - On `slim` / `slim-tuned`, balanced mode already expands by default. On larger presets, try `--thorough` or remove `--no-expand` if recall seems too low.

**Lexical edge cases:**

- hyphenated technical terms like `real-time`, `gpt-4`, and `DEC-0054` are handled intentionally by BM25 search
- quoted phrases are supported: `gno search '"zero downtime deploy"'`
- negation requires at least one positive term: `gno search 'dashboard -lag'`
- unmatched quotes fail as a validation error instead of surfacing raw SQLite FTS syntax noise

## Terminal Links Not Clickable

CLI OSC 8 hyperlinks only appear when:

- you are using terminal output (not `--json`, `--csv`, `--xml`, `--files`, or `--md`)
- stdout is a TTY
- the result has an absolute path available

If you want editor-specific deep links, configure either:

- `editorUriTemplate` in `~/.config/gno/index.yml`
- `GNO_EDITOR_URI_TEMPLATE` in the environment

Env override wins over YAML config.

If your template uses `{line}` but a result has no line hint, GNO falls back to plain text for that result rather than inventing `:1`.

**Score Interpretation:**

Scores are normalized 0-1 per query. A 0.8 doesn't mean "80% confident" - it means "ranked high relative to other results for this query." Scores are NOT comparable across different queries.

See [How Search Works](HOW-SEARCH-WORKS.md) for full pipeline details.

### "Embed model not cached"

Vector search requires embedding model.

```bash
# Download embed model
gno models pull --embed

# Or all models
gno models pull --all
```

### Code-aware chunking not active

Run `gno doctor` and look for the `code-chunking` check.

- automatic first pass currently applies to `.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.go`, and `.rs`
- unsupported extensions fall back to the default markdown chunker
- files without useful structural boundaries also fall back to the default chunker

Default search and query snippets skip leading YAML frontmatter. `--full` and
`--line-numbers` still emit the raw source, including the fence. If a snippet
still opens on metadata, the FTS window was frontmatter-dominated and the
chunk prose fallback had nothing left to show.

If search snippets still look oddly split for a supported code file:

1. confirm the file extension is one of the supported code types
2. re-sync the collection
3. use `gno query --explain` to inspect the retrieval path

### Collection model overrides not taking effect

Collection-specific model overrides only apply when the operation resolves a specific collection.

Resolution order:

1. collection role override
2. active preset role
3. built-in default fallback

Checks:

1. confirm the collection name in `index.yml` matches exactly
2. confirm the override is nested under that collection's `models:` block
3. confirm the operation actually targets that collection
4. if a CLI command also passes an explicit `--model`/`--embed-model`/`--rerank-model` style override, that explicit CLI override still wins

### I switched the global preset and vector search looks stale

If `gno models use <preset>` changes the active embedding model:

- old vectors are kept
- GNO now counts backlog/readiness against the new embed model
- vector and hybrid retrieval may look incomplete until embeddings catch up

Fix:

```bash
gno models use quality
gno embed
```

The same idea applies in the Web UI after switching the active preset.

The same logic also applies after upgrading to a release where the built-in
default embedding model changed. Old vectors are kept, but GNO counts backlog
against the new active embed model so the need to re-embed is visible.

The same is true if a release changes the formatting profile for your active
embedding model. If document/query vectors are produced differently after the
upgrade, run `gno embed` again so stored vectors match the new formatter.

`gno doctor` reports this as the `embedding-fingerprint` check. It shows the
current fingerprint, pending/stale chunks, legacy empty-fingerprint vectors, and
stored fingerprint groups (on an index embedded since 2.7, the active vector
partition and its chunk count). Warnings mean vector search can still run, but you
should re-embed:

```bash
gno doctor
gno embed
```

If doctor still reports stale or mixed vectors after a normal embed, force a
full refresh:

```bash
gno embed --force
```

### I want to remove old embeddings after switching models

Use collection-level cleanup when you want to reclaim space or remove stale
models explicitly:

```bash
gno collection clear-embeddings my-collection         # stale models only
gno collection clear-embeddings my-collection --all   # remove everything
```

Then, if you used `--all`:

```bash
gno embed --collection my-collection
```

### Reclaiming disk space from superseded legacy vector tables

After upgrading an older index that already has an activated vector partition,
legacy `vec_<hash>` tables and `content_vectors` rows (plus any orphaned
`vec_v1_*` or `vec_v2_*` tables) can remain in the SQLite database. Prune them
safely without touching models that still rely on legacy vectors:

```bash
gno vec prune
```

Pruning frees pages inside the SQLite file. To shrink the file on disk as well,
pass `--vacuum` (in-place `VACUUM`) or use SQLite `VACUUM INTO` a new file for
very large databases so you keep the original file as a rollback copy.

### `gno doctor` warns about `coarse-mirror`

For large unfiltered or collection-scoped vector searches, GNO maintains a
binary (`bit`) coarse mirror (`vec_v2_*`) alongside the float32 vectors and
rescores candidates with exact float32 cosine. When `gno doctor` reports
`coarse-mirror` as `missing` or `dirty`, searches automatically stay on the
exact paths; repair the mirror without re-embedding:

```bash
gno vec sync
```

If `gno doctor` reports that the build-time recall@10 self-check is below the
95% floor, two-stage routing stays disabled for that partition automatically.
To force exact float32 paths for every query on an index, set
`coarseVectorSearch: false` in your config file (`gno doctor` prints its path).

### Embedding run says `Object is disposed` or a batch failed partway through

GNO now retries smaller batches, resets the embedding port when node-llama-cpp
disposes a context unexpectedly, and prints sample failures in verbose mode.

The safest retry commands are:

```bash
gno --verbose embed --force
```

or for one collection:

```bash
gno --verbose embed --collection my-collection
```

If you changed embedding formatting/profile behavior for the same model URI,
prefer a full reset first:

```bash
gno collection clear-embeddings my-collection --all
gno embed --collection my-collection
```

### GPU Backend Selection

Before forcing a backend, check what `node-llama-cpp` actually detects on this
machine. This works on Linux, Windows, and macOS and reports the active GPU
backend (CUDA / Vulkan / Metal), available VRAM, and which prebuilt binary is in
use:

```bash
bunx --bun node-llama-cpp inspect gpu
```

(`npx --no node-llama-cpp inspect gpu` works too.) Read the result before
reaching for `GNO_LLAMA_GPU`:

- If CUDA or Vulkan shows as `available` here but GNO still runs on CPU, the
  backend is being selected or initialized incorrectly — continue below.
- If it does _not_ show as available, the GPU driver/toolchain is the problem,
  not GNO (e.g. missing CUDA runtime, no WSL GPU passthrough, stale Vulkan ICD).

Set `GNO_LLAMA_GPU` to force a local backend while debugging runtime issues.
`GNO_LLAMA_GPU` takes precedence over `NODE_LLAMA_CPP_GPU`.

```bash
GNO_LLAMA_GPU=metal gno embed --yes
GNO_LLAMA_GPU=vulkan gno doctor --json
GNO_LLAMA_GPU=false gno embed --yes
```

Accepted values: `auto`, `metal`, `vulkan`, `cuda`, `false`, `off`, `none`,
`disable`, `disabled`, `0`. If an explicit GPU backend fails during init, GNO
warns once and retries CPU. On Windows, GNO also retries CPU when automatic
backend selection fails, because broken Vulkan/CUDA probes can otherwise fall
into native build tooling.

GNO uses prebuilt `node-llama-cpp` backends by default and does not source-build
native backends during normal commands. If you intentionally want local source
build fallback, set:

```bash
GNO_LLAMA_BUILD=autoAttempt gno doctor
```

Backend initialization times out after 30 seconds by default. Override only for
debugging:

```bash
GNO_LLAMA_INIT_TIMEOUT_MS=60000 gno doctor
```

CPU embedding uses a small adaptive context pool. On Windows, GNO keeps one
context below 16GB RAM and uses at most two contexts from 16GB upward. Override
only if you have headroom and `bench:cpu-embeddings -- --real` shows a gain:

```bash
GNO_EMBED_CONTEXTS=2 gno embed --yes
```

### Switching Backend Or Bun Version

What changes vector identity, and therefore needs a full re-embed: the
embedding model weights, the embedding formatter, dimensions, context size and
truncation policy. What does not: `GNO_LLAMA_GPU` / `NODE_LLAMA_CPP_GPU`, the
Bun version (for example a scheduled CLI and the desktop app on different Bun
releases), the `node-llama-cpp` version and the CPU thread count
(`GNO_EMBED_THREADS`, `GNO_EMBED_CONTEXTS`). Those are recorded as provenance.

The first time a runtime meets an existing vector partition, GNO re-embeds up
to 8 stored chunks and compares them with the stored vectors. Every sampled
chunk must reach cosine 0.99. Measured on the default model, Bun versions and
thread counts produced bit-identical vectors and GPU (Vulkan) vs CPU stayed
above 0.9993, so these switches resume the backlog in the same partition:

```bash
GNO_LLAMA_GPU=false gno embed --yes   # resumes, no re-embed of stored chunks
```

The verdict is cached per partition and runtime. If a runtime falls below the
threshold:

- queries from it use lexical retrieval only; results carry a
  `vector_runtime_incompatible` warning and `gno vsearch` reports why;
- `gno status` lists that runtime as incompatible under the partition;
- `gno embed` states that it would build a separate partition, the full chunk
  count and an estimate, then asks for confirmation. Non-interactive runs need
  `gno embed --new-partition`; `--yes` alone does not confirm.

The confirmed partition is shared by later versions of that runtime too: after
a Bun or binding upgrade GNO measures every partition of the same vector space
and reuses the first compatible one. The same confirmation applies when a
vector-defining setting changes for a model that already has vectors (for
example `GNO_EMBED_CONTEXT_SIZE`). Status counts the runtime-independent
partition and lists which runtimes read each partition.

Existing indexes are re-keyed once, on first contact after upgrading: the most
complete partition that passes the check becomes the runtime-independent
partition without re-embedding, and the others stay as `shadow`. If two
partitions are equally complete, nothing is re-keyed; status and embed report
the ambiguity. Neither can be dropped at that point, so continue with
`gno embed --new-partition`: once the new runtime-independent partition
activates, the pre-upgrade partitions become shadows you can drop.

`gno status` reports against the partition this runtime's queries read and
lists every other partition with its state, chunk count, provenance and
readers, so an incomplete shadow partition never looks like lost embeddings.
Status cannot load a model, so every query and embed records the identity it resolved under a key of its runtime (Bun and binding version, platform, the model URI and the `GNO_LLAMA_GPU`, `NODE_LLAMA_CPP_GPU`, `GNO_EMBED_*` settings). Status looks that record up for its own process and applies the same selection rule retrieval uses, so the partition it marks is the one this runtime's queries read. Remove an abandoned or replaced partition with its id
prefix from status:

```bash
gno status            # Vector partitions: ... (drop with: gno vec drop 9a8b7c6d5e4f)
gno vec drop 9a8b7c6d5e4f
```

`gno vec drop` accepts exactly the partitions status offers a drop hint for:
shadow partitions (legacy shadows included) this runtime does not read, and
active partitions that a newer one has replaced. A partition is replaced when
the model file or a vector-defining setting changed, `gno embed --new-partition`
has finished, and no other configuration of the current model has used the old
partition. Other active partitions are refused: another runtime may read them,
and an active legacy partition may be the only copy until its one-time re-key.

`gno vsearch` has no lexical fallback: from a runtime without a usable
partition it fails with `Vector search unavailable for this runtime` and points
to `gno query` / `gno search` or `gno embed --new-partition`.

## Model Issues

### Downloaded Model Is Not GGUF

GNO validates the first bytes of every local GGUF model before loading it. If a
cached Hugging Face download is actually HTML or another non-GGUF response, GNO
removes the bad cache entry and reports whether it looked like proxy, firewall,
or captive portal interception.

Recovery:

```bash
gno models pull --force --all
gno doctor
```

Explicit `file:` and absolute model paths are validated too, but GNO never
deletes user-owned model files. Replace the file with a real `.gguf` export if
the error names a user path.

### Embedding Is Slow Or Times Out

`gno embed` shows the backend, the speed and the estimated time while it runs,
and `gno doctor` reports the last measured speed and how long the pending chunks
will take.

```bash
gno doctor                      # speed, time to clear the backlog, faster backend
gno embed --max-seconds 300     # embed in slices; run it again to continue
```

On a machine with an integrated GPU, compare it once with the CPU. `gno doctor`
then says which one is faster:

```bash
GNO_LLAMA_GPU=false gno embed --max-chunks 32
gno doctor
```

"Inference deadline exceeded" on a slow machine should no longer need a longer
`models.inferenceTimeout`: GNO sizes its batches from the measured speed and
retries a batch that timed out in smaller ones. If embedding stops because
single chunks time out, the machine is overloaded or needs a higher
`inferenceTimeout`.

### Search Results Are Poor After A Damaged Download

A model file with the right size but damaged content loads normally and returns
wrong vectors. Check the files on disk:

```bash
gno models verify
```

For a damaged embedding model, download it again and re-embed. Once
that finishes, searches use the new vectors. The old ones stay in the index until you drop
them; `gno status` then shows the command.

```bash
gno models pull --embed --force
gno embed --new-partition
```

### Large Document Or Native Embedding Failure

GNO chunks large documents before embedding and clamps oversized direct
embedding inputs to the active model context when tokenizer metadata is
available. If native inference still fails on a pathological document, run:

```bash
gno update
gno embed --force --verbose
```

Check the sample error path, then split the document or remove generated
single-line blobs from the collection.

### Models Fail to Download

```bash
# Check network
ping huggingface.co

# Check disk space
df -h

# Clear and retry
gno models clear
gno models pull --all
```

### Model Load Timeout

First use and the first request after native retirement include worker startup,
model loading and context creation. Compare complete cold requests separately
from warm calls before changing timeouts. Model-load and generation-inference
timeouts are separate: raising `loadTimeout` does not extend `inferenceTimeout`.
For local models, evaluation timing starts after loading; an absolute caller
`deadlineAt` also covers queue and load time. For HTTP inference, `inferenceTimeout`
covers preparation, fetch and response-body consumption, since remote model
loading cannot be observed. See [Timeouts](CONFIGURATION.md#timeouts).

Query expansion uses the same timeouts: its model load runs under
`models.loadTimeout` and its generation under `models.inferenceTimeout`. On CPU,
expansion generation can take 15 to 20 seconds. If it reaches
`inferenceTimeout`, the query continues without expansion; raise
`inferenceTimeout` on slower hardware. Inspect expansion diagnostics rather than
treating a successful hybrid fallback as proof that expansion ran.

```bash
# Increase timeout in config
# models:
#   loadTimeout: 120000  # 2 minutes
```

### Native Resource Estimation Failure

GNO installs a simulator lifetime guard for the pinned node-llama-cpp 3.20.0
package before native initialization. It retains active simulator model/backend
handles until context disposal completes, without rewriting dependency files or
changing model inputs. Unexpected package/source changes fail explicitly with
`Unsupported node-llama-cpp simulator source` rather than bypassing the guard.
Use the dependency version supplied with the GNO package; do not patch installed
native files to suppress this error.

The guard and owned-child failure containment do not establish that every native
crash has the same cause. The historical Metal `GGML_ASSERT(buft)` case remains a
separate validation concern; do not infer its resolution from idle recovery or
Linux success alone.

### Out of Memory

The parent, native child and short-lived binding probes have separate allocations.
Include the owned child when measuring RSS or GPU usage; parent-only readings and
resident loaded-model counts do not measure total native memory. Backend flags
express selection intent, so verify the actual runtime backend when diagnosing
allocation failures.

Large models need RAM. A smaller preset is an explicit tradeoff:

```yaml
# In config
models:
  activePreset: slim-tuned
```

## Session Archive Issues

Session archive problems (`SESSIONS_BINDING_MISMATCH`, `partial` receipts,
quarantined `mixed_domain` threads, `SESSIONS_BUSY`, sessions missing from
search) are covered in [Agent Sessions troubleshooting](SESSIONS.md#troubleshooting),
with every code in [error codes](SESSIONS.md#error-codes).

Automation problems (a hook that says `accepted` but nothing was archived,
`not running: no daemon`, a missing hook entry, retries and backoff) are
covered in [Automation](SESSIONS.md#failures-retries-and-recovery). The
quickest checks:

```bash
gno --config ~/gno-sessions/archive.yml --index sessions sessions status        # state and recovery action
gno --config ~/gno-sessions/archive.yml --index sessions sessions automation run <profile>
GNO_SESSIONS_HOOKS=off claude                                                  # run Claude Code with the hook disabled
```

## Database Issues

### "Database locked"

Another process holds the SQLite write lock. GNO writers (`gno index`,
`update`, `embed`, MCP write tools, and a resident's background writes) share
the `.mcp-write.lock` lease, so a GNO-vs-GNO overlap reports `BUSY` (exit 4)
after `--lock-wait` rather than this raw error. A raw `database is locked`
therefore points at a writer outside the lease: an older GNO version, or
another tool with the index open for writing.

```bash
# Find processes
lsof ~/.local/share/gno/*.sqlite

# Or wait and retry
```

### Resident uses CPU, embeddings stay pending, or `--stop` needs SIGKILL

Check `gno status` (or `gno serve --status` / `gno daemon --status`) for
`Background issues`:

- `background embed failing` / `parked`: every background embed pass failed.
  Common causes are an inference deadline on a slow CPU batch or a crashing
  native worker. A batch past its deadline fails only itself: later batches
  still embed, and the pass counts as failed while that batch stays pending. The log (`serve.log` / `daemon.log`) has one line per retry
  step with the error. Run `gno embed` in the foreground to see per-chunk
  errors; a parked resident does not retry by itself until files change.
- `overrunning`: a single background pass has run for over 15 minutes.
- `resident did not answer its status request`: the process is alive but its
  event loop is busy or stopped. `gno serve --stop` still sends SIGTERM first;
  a SIGKILL report means it stayed unresponsive for the full 12s grace.

The serve/daemon log is append-only across runs, so repeated `GNO server
running` / `Shutting down...` blocks are separate starts and stops, not a
restart loop.

### A resident or MCP server keeps running an old Bun

A running `serve` or `daemon` keeps the Bun it started with, and a client
registration keeps the Bun path written when it was installed. `gno status`
lists both under `Bun runtime:`, and `gno doctor` reports them as
`resident-runtime` and `mcp-runtime`, each with its repair:

- Registration on an old or missing Bun: run the printed
  `gno mcp install --target <client> --scope <scope> --force`. It rewrites only
  the Bun and GNO paths and keeps the rest of the entry.
- Resident on an old Bun: restart it with `gno serve --stop` and
  `gno serve --detach` (or `gno daemon`). A resident started by an older GNO
  version is not signalled by `--stop`; stop it with the printed `kill <pid>`,
  then start it again.

GNO needs Bun 1.4.1 or later; `gno serve`, `gno daemon` and `gno mcp` print a
warning when they start on an older Bun.

### Corrupted Database

```bash
# Reset database (loses indexed data)
gno reset --confirm

# Re-index
gno update
```

### Retrieval trace migration or replay failed

Private retrieval receipts use schema migration v14. Opening a v12 or v13
index applies the remaining migrations and the trace tables in one
transaction. A failed upgrade leaves the previous schema version and existing
documents intact; it does not leave a partial trace schema.

Before moving an important index between GNO versions, stop its resident
`serve`/`daemon` owner and back up the active SQLite database together with any
`-wal` and `-shm` companions. Do not copy a live database. GNO does not expose
an in-place migration downgrade command. Existing receipts can be exported or
removed with `gno trace` even after new recording is disabled.

Replay failures are deliberately fail-closed:

- `manifest_missing` or `manifest_hash_mismatch`: the saved aggregate export
  is absent or its linked membership changed; create a fresh export from the
  intended terminal traces.
- `trace_missing`: retention or deletion removed a linked receipt.
- `redaction_incompatible`, `query_missing`, or `filters_incomplete`: the
  receipt is diagnostic-only or lacks the replay inputs; record a new trace
  with explicit `replay` consent.
- `source_stale`, `source_missing`, `inactive`, or `no_indexed_content`: inspect
  the reported source state, re-index if appropriate, then deliberately create
  a new baseline. Do not silently treat changed evidence as equivalent.

### Trace purge reports `wal_busy` or `failed`

Full purge deletes trace rows transactionally first, then separately attempts
secure physical cleanup and a truncating WAL checkpoint. Only
`physicalCleanup: "completed"` confirms that the WAL was truncated.

`wal_busy` usually means another reader still holds a database snapshot. Close
other GNO/SQLite readers and run `gno --yes trace purge --json` again.
`failed` means the checkpoint itself could not be verified; preserve the
receipt, stop the resident owner, check filesystem permissions and free space,
then retry. User-created export files and external backups are not owned by the
database purge and must be removed separately.

## MCP Issues

### "Tool not found" in Claude

GNO not properly configured.

1. Check global installation:

   ```bash
   which gno
   ```

2. Verify config path:
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

3. Restart Claude Desktop

### MCP Server Not Responding

```bash
# Test manually
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | gno mcp
```

Should return valid JSON-RPC response.

### Audit exits 5 or reports partial evidence

`gno audit` never converts missing evidence into a clean result. Inspect the
rule `status`, `message`, and `skipReason` in JSON:

```bash
gno audit --json
gno audit freshness --json
```

- `source-readable` unavailable: restore/mount the collection path and verify
  file permissions, then rerun.
- `snapshot_truncated`: narrow with `--collection`, `--path`, or `--tag`.
- `changed_during_audit`: stop concurrent bulk edits/indexing and rerun; GNO
  already made one bounded retry.
- `cancelled`: rerun without interrupting if a complete result is required.
- missing index/runtime failure: run `gno index`, then retry the audit.

Exit `4` means the report is complete and findings exist; it is not a command
failure. Exit `5` means evidence is partial, unavailable, inconclusive,
cancelled, or repeatedly changed. `gno audit` never repairs findings. Review
the evidence and choose any follow-up explicitly. `gno egress-audit` is a
different command for local transport-policy receipts.

## Permission Issues

### Cannot Write Config

```bash
# Check directory permissions
ls -la ~/.config/gno
ls -la ~/.local/share/gno

# Fix permissions
chmod 755 ~/.config/gno
chmod 755 ~/.local/share/gno
```

### Cannot Write Models

```bash
# Check cache directory
ls -la ~/.cache/gno  # Linux
ls -la ~/Library/Caches/gno  # macOS

# Fix permissions
chmod 755 ~/.cache/gno
```

## Debug Mode

Enable verbose logging:

```bash
# CLI verbose mode
gno --verbose search "test"

# Environment variable
GNO_VERBOSE=1 gno search "test"

# MCP debug
GNO_VERBOSE=1 gno mcp
```

## Getting Help

1. Run `gno doctor --json` and share output
2. Check [GitHub Issues](https://github.com/gmickel/gno/issues)
3. Include version: `gno --version`

## Common Error Messages

| Error                       | Solution                           |
| --------------------------- | ---------------------------------- |
| "missing required argument" | Check command usage with `--help`  |
| "unknown command"           | Check spelling, run `gno --help`   |
| "collection already exists" | Use different name or remove first |
| "invalid path"              | Use absolute path                  |
| "database not initialized"  | Run `gno init`                     |
| "model not cached"          | Run `gno models pull`              |

## Typed metadata query is empty or incomplete

Check response warnings before treating an empty result as absence. Run
`gno update` to repair older extraction versions, correct invalid `gno.metadata`
YAML, then sync again. Numeric `0.8` and string `"0.8"` are different values;
`ne`/`nin` require a present field. Diagnose the expected target with the same
filter before broadening the query. See [Typed metadata filters](TYPED-METADATA.md).
