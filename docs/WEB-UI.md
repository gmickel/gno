---
title: Web UI
description: GNO's local web workspace for search, browse tree navigation, graph exploration, safe editing, and AI answers.
keywords: gno web ui, local knowledge workspace, browse tree, knowledge graph ui, note search app
---

# Web UI

A local knowledge workspace for visual search, cross-collection browsing, graph exploration, safe editing, and AI-powered answers.

```bash
gno serve
# Open http://localhost:3000
```

![GNO Web UI Dashboard](../assets/screenshots/webui-home.jpg)

---

## Overview

The GNO Web UI provides a complete graphical interface to your local knowledge
index. Create, edit, search, and manage documents on your machine. Model
downloads, explicitly configured HTTP inference,
[embedding sources](CONFIGURATION.md#embedding-sources) you name, and gno.sh
publishing are separate network boundaries.

The browser does not infer a project root. Web UI retrieval uses the same REST
trust boundary: any `projectHints` input is opaque/untrusted and has zero
affinity effect. Use CLI cwd or `--project-root` when trusted local
project-aware ranking is desired.

| Page              | Purpose                                                                |
| :---------------- | :--------------------------------------------------------------------- |
| **Dashboard**     | First-run onboarding, health center, stats, and quick capture          |
| **Search**        | Fast/Balanced/Thorough depth + advanced retrieval controls, tag facets |
| **Browse**        | Cross-collection tree workspace with folder detail panes               |
| **Doc View**      | View document with edit/delete actions and tag editing                 |
| **Editor**        | Split-view markdown editor with live preview                           |
| **Collections**   | Add, remove, and re-index collections                                  |
| **Connectors**    | Install and verify core agent integrations                             |
| **Ask**           | AI-powered Q&A or closed-Capsule verified synthesis                    |
| **Graph**         | Interactive knowledge graph visualization                              |
| **Trace History** | Inspect, label, export, delete, and purge private receipts             |
| **Sessions**      | Agent-session import, opt-in automation, search (archive servers only) |

### Export for gno.sh

Use **Export for gno.sh** in Document view or a Collections menu. Both dialogs
start with no access mode selected. Review the audience and choose Public,
Secret link, Invite-only, or Encrypted before exporting. Local GNO does not
know your hosted subscription: the dialog explains plan availability and links
to hosted pricing, where account-specific access is checked.

Encrypted export requires a passphrase and encrypts on your local GNO boundary
before the artifact is uploaded. Cancelling, an invalid mode, or missing
required encryption input produces no artifact. Export downloads a file; it
does not publish it. Upload that file to [Studio](https://gno.sh/studio), review
its declared and effective access, and explicitly publish.

Studio keeps a source library with publication status and history. Select an
existing publication to update it or deliberately publish a separate copy.
Unpublish stops access but retains the hosted source; Delete permanently stops
access before background cleanup and does not delete your local files. Failed
cleanup stays denied and can be retried. See [Publishing](PUBLISHING.md) for
audiences, access changes, independent copies, and retention boundaries.

### App-Level Tabs

GNO now keeps an app-level tab strip inside the workspace itself.

Current behavior:

- multiple app tabs can stay open at once
- each tab remembers its current route
- the last workspace tab set is restored after reload
- tabs live in GNO app state, not native shell BrowserView tabs

This is the foundation for the later multi-document and split-pane workspace.

### Trace History

Open **Trace history** from the Dashboard or footer to inspect local retrieval
receipts. The list is bounded and metadata-only, even when an individual trace
was captured in replay mode. Select a receipt to load bounded runs, events,
judgments, and export links.

Capture is off by default and has no hidden Web toggle. Enable it deliberately
in `retrievalTraces` configuration with a redaction mode and all retention
bounds; see [Configuration](CONFIGURATION.md#private-retrieval-traces).
`metadata` is diagnostic-only, while `replay` additionally consents to storing
the normalized query/goal/filter values needed for local replay. Disabling
capture stops new receipts but leaves this page available for inspection,
explicit labels, export, deletion, and purge of existing local data.

The page supports:

- selecting multiple terminal traces for one deterministic JSON export
- explicit relevant, irrelevant, or missing-expected judgments
- deleting one receipt with confirmation
- purging every receipt with confirmation
- visibly distinct open, completed, partial, failed, and cancelled states

No click, open, failed request, or missing citation is treated as negative
feedback. Labels are always explicit. The Web page uses loopback REST only;
it is not exposed by the non-loopback daemon.

Replay never changes live ranking, prompts, models, or files. Purge keeps a
visible `completed`, `wal_busy`, or `failed` physical-cleanup receipt; only
`completed` confirms WAL truncation. Exported files and backups remain
user-owned.

The same local event stream also carries `capsule-reverified` metadata after a
CLI-registered saved Capsule has committed a freshness result. The browser uses
that event only to refresh local state. Its closed payload contains
registration/Capsule identity, operation status, affected-question state, and
timestamp—never the question, label, path, URI, hashes, receipt, credentials,
Capsule bytes, passages, or source content.

---

## Quick Start

### 1. Start the Server

```bash
gno serve                    # Default port 3000 (foreground)
gno serve --port 8080        # Custom port
gno serve --index research   # Use named index
gno serve --detach           # Background (macOS/Linux only)
```

If you want live indexing without a browser session, use `gno daemon` instead.

### Manage the Detached Server

```bash
gno serve --detach           # Start; parent prints {pid, url} and exits 0
gno serve --status           # Inspect the running process
gno serve --status --json    # Machine-readable status (exits 3 when not running)
gno serve --stop             # Graceful SIGTERM with 10s timeout, SIGKILL fallback
```

See [CLI reference](CLI.md#long-running-processes) for the full management
contract (mutex flags, `--json` gating, exit codes, `--pid-file` / `--log-file`
overrides, live-foreign handling).

Foreground Ctrl+C and SIGTERM both wait for the HTTP server, background
runtime, and SQLite handles to close before the process exits.

### 2. Open Your Browser

Navigate to `http://localhost:3000`. The dashboard now handles both first-run setup and ongoing health:

- **First-run checklist**: Add folders, review preset, and finish the first sync
- **Health Center**: Real status for folders, indexing, models, disk, and the
  shared resident lifecycle (listener, sessions, requests, queues, and models).
  A folder that is missing or unreadable (an unmounted drive, an offline sync
  folder) shows as **Folder access** with the collection and the error, and
  its card on the Collections page carries the same note; indexed documents
  stay searchable, and both clear as soon as the folder is back
- **Document count**: Total indexed documents
- **Chunk count**: Text segments for search
- **Quick Capture**: Create new notes instantly

### 3. Capture a Note

Press **N** (or click the floating + button) to open Quick Capture:

1. Enter a title
2. Write your content (markdown supported)
3. Select a collection
4. Choose a note preset when you want a scaffold
5. Add tags (optional, with autocomplete)
6. Open **Source** when you want provenance metadata such as kind, URL, author,
   observed time, or external id
7. Click **Create note**

The document is saved to disk with structured `source:` frontmatter. The
success state shows the write result, FTS sync state, and embedding state
separately. Quick Capture syncs for FTS when possible, but it does not imply
embedding; run embed/index when vector search should include the new note.

Each submitted capture carries a request ID. If the request fails or its
response is lost and you click **Try again** without changing anything, the
dialog reuses the same ID, so the server returns the note it already created
instead of writing a suffixed copy. Changing the content, title, tags, or
source starts a new capture with a new ID, and so does the next capture after
a success. See [Retries and Request IDs](guides/retries-and-request-ids.md).

### 4. Search

Click **Search** or press **/**. Choose a depth, then open **Advanced Retrieval** for:

- Collection filter
- Date range (`since` / `until`)
- Category + author filters
- Tag match mode (`any` / `all`)
- Query modes (`term`, `intent`, `hyde`)

Choose a depth (press **t** to cycle):

| Depth    | What runs                                                            |
| :------- | :------------------------------------------------------------------- |
| Fast     | Hybrid (keyword + vector) without expansion, reranking or graph hops |
| Balanced | Hybrid with reranking, plus query expansion on the Slim presets      |
| Thorough | Hybrid with expansion, reranking and a wider candidate pool          |

Fast is the same path as `gno query --fast`. When vector search is unavailable,
Fast runs keyword (BM25) search and Balanced/Thorough are disabled; see
[Search Depth](#search-depth).

### 5. Ask Questions

Click **Ask** for AI-powered answers. Use **Advanced Retrieval** to scope by collection/date/category/author/tags and add optional `intent` / candidate-limit / exclude / query-mode controls for ambiguous questions.

Enable **Verified** when the answer must be checked against one closed Context
Capsule. The Ask page then shows answer status, coverage, four-state claim
verdicts, exact evidence line spans, gaps, freshness, semantic-verifier state,
and explicit abstention. GNO withholds the draft unless every substantive claim
is supported. Semantic verification failures remain uncertain and fail closed.
This mode classifies support against retained evidence; it does not guarantee
that the corpus is complete or its sources are true.

Open source citations and check the actual passages, especially when a question
compares several documents or dates. A relevant document in Search does not mean
all required passages survived into the answer's context. Preserve displayed
gaps, freshness warnings, and abstention; a supported answer can still leave part
of a broader question unanswered. For a known missing source, use
[`gno query diagnose`](CLI.md#gno-query) to inspect retrieval and filter state.

Both **Search** and **Ask** accept multi-line structured query documents. Press `Shift+Enter` to add a new line, then use:

```text
auth flow
term: "refresh token"
intent: token rotation
hyde: Refresh tokens rotate on each use.
```

> **Note**: Models auto-download on first use. The dashboard also exposes model download state and a one-click recovery path if the active preset still needs files. For instant startup, set `GNO_NO_AUTO_DOWNLOAD=1` and download explicitly with `gno models pull`. Cached GGUF files are validated before load; intercepted HTML/non-GGUF cache entries are removed and surfaced as actionable model download errors.

---

## Document Editing

### Editor Features

![GNO Document Editor](../assets/screenshots/webui-editor.jpg)

The split-view editor provides:

| Feature              | Description                                               |
| :------------------- | :-------------------------------------------------------- |
| **CodeMirror 6**     | Modern editor with markdown syntax support                |
| **Live Preview**     | Side-by-side markdown rendering                           |
| **Local Images**     | Relative markdown images resolve against the current note |
| **Auto-save**        | 2-second debounced saves                                  |
| **Syntax Highlight** | Code blocks with Shiki highlighting                       |
| **Unsaved Warning**  | Confirmation dialog before losing changes                 |
| **Toggle Preview**   | Show/hide preview pane                                    |
| **Safe Editing**     | Converted source formats stay read-only                   |
| **Wiki Linking**     | `[[...]]` autocomplete and linked-note creation           |
| **Preset Insert**    | Insert structured note scaffolds from presets             |

### Save Conflicts and Retries

Saves (auto-save, Cmd/Ctrl+S, and tag edits on the document view) send the
revision the editor loaded, and the server checks it under the shared write
lease. If the file changed on disk since you loaded it, the save is refused
with "Document changed on disk" and nothing is overwritten; reload before
saving again. If another writer holds the lease past the wait window, the save
fails with a `LOCKED` error and nothing is written; save again once it
finishes.

Each save also carries a request ID tied to the loaded revision and the
content (or tag set) being saved. Retrying the same save after a network error
reuses that ID, so a save that reached disk but lost its response returns the
committed result instead of a false "Document changed on disk" conflict.
While a save's response is lost, the editor says the save may have completed
and offers **Retry save** instead of reporting an outside change; the reload
banner appears only for a change the retry shows came from elsewhere.
Edited content or a different tag set gets a new ID. Pending and conflict
errors show the server's message. The unconfirmed request ID is kept for the
browser tab, so retrying the same capture or save after a page refresh still
replays instead of writing twice; after a refresh the editor reloads the
current document from disk.

### Keyboard Shortcuts

Press **?** to view all shortcuts. Single-key shortcuts (no modifier needed) work anywhere outside text inputs, like GitHub and Gmail.

#### Global Shortcuts

| Shortcut   | Action             |
| :--------- | :----------------- |
| N          | New note           |
| Cmd/Ctrl+K | Command palette    |
| /          | Focus search       |
| T          | Cycle search depth |
| ?          | Show help          |
| Esc        | Close modal        |

#### Editor Shortcuts

| Shortcut | Action           |
| :------- | :--------------- |
| Ctrl+S   | Save immediately |
| Ctrl+B   | Bold selection   |
| Ctrl+I   | Italic selection |
| Ctrl+K   | Insert link      |
| Escape   | Close editor     |

### Opening the Editor

From any document view, click **Edit** to open the split-view editor. Changes are auto-saved after 2 seconds of inactivity.

### Read-only Converted Documents

PDF, DOCX, PPTX, XLSX, and other converted source formats stay **read-only** in the Web UI. GNO shows their converted markdown/text for browsing and search, but it does not write edits back into the original binary file.

For those documents, use **Create editable copy**. GNO creates a new markdown note with source provenance frontmatter and opens that copy in the editor.

#### Native PDF Viewer

PDFs render as actual pages, not just converted text. GNO ships PDF.js and
serves its worker, character maps, and standard fonts same-origin from the
installed package, so page rendering works fully offline with no CDN.

A **Pages / Text** toggle sits at the top of every PDF document view:

- **Pages** — the native viewer: rendered pages with a selectable, searchable
  text layer aligned over each one. The toolbar carries page navigation, a page
  number field, zoom in/out, fixed zoom levels (50%–400%), fit-width and
  fit-page, and **Download original**. With the page area focused, `PageDown` /
  `Right` and `PageUp` / `Left` change pages, `+` / `-` zoom, and `0` resets to
  100%. Arrow-up/down, `Home`, `End`, and `Space` scroll normally. Only pages
  near the viewport are rendered, so long documents stay responsive.
- **Text** — the extracted text that search and the rest of GNO already index.

**Transport.** The viewer loads the original file bytes over
[`GET /api/doc-asset`](API.md#get-document-asset). It first sends one `HEAD`
request to learn the file size, then picks a transport tier: a PDF under 8 MB
is fetched whole in a single GET, while a PDF at or above that bound is fetched
in 1 MB HTTP `Range` requests with background fetching, so PDF.js keeps pulling
the rest of the file without waiting for the parser to ask for each piece. If
the size probe fails or reports no length, the viewer uses the ranged tier.
Over a high-latency link (a VPN or a tunnel to the host) this keeps the first
page a few round trips away instead of one round trip per 64 KB. The asset
carries an `ETag` and a `private, max-age=0, must-revalidate` cache policy, so
reopening an unchanged PDF revalidates once and reuses the browser's cached
bytes; the Web UI's own hashed JavaScript is cached for a year, so a second
visit to a document page transfers no script at all.

**First paint.** Page 1 renders as soon as its own size is known. The remaining
pages get placeholder slots sized like page 1 and are corrected in one step
when their real sizes arrive, with the scroll position adjusted so the page in
view stays where it was. If a later page cannot be loaded, that page shows its
own error slot and the pages already drawn stay on screen; only a failure on
page 1 or on the document itself triggers the fallback below.

**Fallback.** When a PDF cannot be rendered **and extracted text is available**,
GNO switches to the Text view and shows a notice explaining why, alongside a
**Download original** button. There are four reasons:

| Reason      | Notice             | When                                                 |
| :---------- | :----------------- | :--------------------------------------------------- |
| `corrupt`   | Cannot render      | The file is damaged or not a readable PDF            |
| `password`  | Password protected | The PDF is encrypted and needs a password            |
| `network`   | Could not load     | The bytes could not be fetched in this session       |
| `bootstrap` | Viewer unavailable | PDF.js itself could not start in this browser window |

If the document has no extracted text, the Pages view keeps the designed error
card and its retry/download actions. Selecting **Text** manually shows **"No
extracted text for this document."** with a **Download original** button instead
of an empty pane.

**Limits.** Printing from the viewer is not supported — download the original and
print it from a PDF reader. Viewer state (page, zoom, fit mode, Pages/Text
choice) is per visit and resets when you leave the document.

> `globalThis.__gnoPdfMetrics` is an **unstable local diagnostic surface** used
> by GNO's own browser tests. It is not an API contract, is not versioned, and
> may change or disappear in any release. Do not build against it.

### Creating Documents

Use Quick Capture (N) for new notes:

1. Enter a title (generates filename automatically)
2. Write content in markdown
3. Select target collection and optional preset
4. Create directly in the current Browse folder when opened from Browse or the command palette
5. Click **Create note**

The file is written to the collection's folder and indexed immediately.

Quick Capture now supports:

- place-aware creation from the current Browse collection/folder
- preset-aware note scaffolds
- typed second-brain scaffolds: `idea-original`, `person`, `company-project`,
  and `meeting`
- command-palette create flows without losing current workspace context

The typed second-brain presets use a synthesis/timeline pattern: keep the current
assessment above `## Timeline`, then put dated evidence, transcript excerpts, raw
meeting notes, or action items below it. When `contentTypes` rules are configured,
matching preset frontmatter or folder prefixes are indexed as `contentType` for
JSON search/query results.

### Quick Switcher

Press **Cmd/Ctrl+K** to open the global command palette. It uses the fast BM25 path to:

- jump to recent notes
- jump straight to matching documents
- open exact line-target deep links from search-driven flows
- create a new note with the typed query as the suggested title
- create in the current Browse location when context is available
- jump to core workspace surfaces
- trigger current-note actions like rename, move, and duplicate
- jump directly to named sections in the current note
- create from note presets without opening a separate picker first

Quick Switcher loads headings by the open note's URI, so notes that share a
document ID keep their own headings. If the headings are unavailable, the
switcher omits the Sections group.

Press **?** to see both keyboard shortcuts and example command-palette phrases.

### Wiki-Link Autocomplete

While editing markdown, type `[[` to open note suggestions. GNO fuzzy-matches existing document titles and lets you create a linked markdown note in the current collection when no exact match exists.

### Deleting Documents

From document view, the file lifecycle actions now depend on the document type:

- **Editable markdown/plaintext files**: you can rename them, reveal them in Finder, or move them to Trash
- **Converted read-only source files**: you can reveal/open the original source, but destructive actions stay index-only unless you handle the file outside GNO

**Reveal** and the `file://` form of **Open original** act on the server's
host, so they render only when the server reports the browser as a local
client (see [Security](#security)). Over a proxy or tunnel, **Open original**
for any document with a source file instead opens it inline in a new tab through the asset
endpoint, and **Download original** keeps working. If the capabilities call
fails, the view treats the client as remote and hides the host-local actions.

For read-only source material, **Remove from index**:

- Removes the document from the search index
- Does **NOT** delete the file from disk
- The document may re-appear on next sync unless excluded

For editable local files, **Move to Trash**:

- Moves the file to your system Trash
- Removes it from the current index after refresh
- Keeps recovery semantics aligned with normal desktop expectations

### File Operations

Editable notes now support richer organization flows:

- **Rename** in place
- **Move** to another folder in the same collection
- **Duplicate** into the current or another folder
- **Create folder** from Browse

Rename and move first show a reference-impact preview. GNO rewrites supported
wiki links and Markdown destinations together with the file move, preserving
aliases, headings, link labels, titles, fragments, and relative-path meaning.
Ambiguous, malformed, unsupported, read-only, occupied, or stale plans cannot
be confirmed. The filesystem change and accepted reference edits commit as one
all-or-rollback boundary; if only the later index refresh fails, the UI reports
**Applied, sync pending** and tells you to run **Update All**. Duplicate and
folder creation keep their existing semantics and do not retarget backlinks.

---

## Collections Management

### Collections Page

![GNO Collections](../assets/screenshots/webui-collections.jpg)

View and manage your document collections:

- **Document count**: Files indexed
- **Chunk count**: Text segments created
- **Embedded %**: Vector embedding progress
- **Model settings**: Per-collection override editor with inherited-vs-overridden role display
- **Data boundary**: Effective `local_only`, `lan`, or `remote` policy with provenance
- **Embedding cleanup**: Clear stale or all embeddings for one collection
- **Re-index**: Update collection index
- **Remove**: Delete collection from config
- **Quick picks**: Suggested local folders on first run

### Adding Collections

On first run, the dashboard and collections page both offer quick-pick folders such as `Documents`, `Desktop`, and common Obsidian locations when they exist.

Click **Add Collection** and provide:

1. **Path**: Folder path (e.g., `~/Documents/notes`)
2. **Name**: Optional (defaults to folder name)
3. **Pattern**: Glob pattern (e.g., `**/*.md`)

The collection is added to config and indexed immediately.

### Removing Collections

Click the menu (⋮) on any collection card and select **Remove**. This:

- Removes collection from configuration
- Keeps indexed documents in database
- Documents won't appear in future syncs

### Collection Model Settings

Use the menu (⋮) on any collection card and select **Model settings**.

The dialog shows:

- the active preset backing the rest of the workspace
- one row per role: `embed`, `rerank`, `expand`, `gen`
- the effective model URI for each role
- whether the role is inherited from the active preset or overridden on the collection
- the collection-owned data boundary and whether it is explicit or defaulted

You can:

- paste a model URI into one role without redefining the rest
- clear one role override and return it to preset inheritance
- keep the global preset unchanged for all other collections
- tighten the data boundary immediately
- relax it only after checking the visible confirmation; the confirmation is
  bound to the collection, current policy, durable revision, and target loaded
  by the dialog, so stale tabs and replayed confirmations cannot relax a newer
  policy
- explain a proposed action, destination, caller state, content class, and
  collection scope without performing the action
- search the bounded existing-collection list and select up to 64 unique
  collections; the open collection starts selected
- enable explicit partial results only for a multi-collection scope, then see
  every allowed and omitted collection identifier, stable omission reason,
  disclosure code, and remediation
- inspect newest-first content-free local audit receipts, open exact receipt
  details, and delete one or purge all only after visible confirmation

Audit pagination cursors remain opaque. Delete and purge results show the exact
deleted count, checkpointed frames, remaining WAL frames, and physical cleanup
status.

If you change the collection's **embed** model on an already-indexed collection, GNO warns that vector search quality will depend on running embeddings for that collection again.

### Embedding Cleanup

Use the menu (⋮) on any collection card and select **Embedding cleanup**.

Choices:

- **Clear stale embeddings**: removes embeddings for models that are no longer the active embed model for that collection
- **Clear all embeddings**: removes every embedding for that collection

Notes:

- shared vectors still referenced by other active collections are retained
- after **Clear all embeddings**, run embeddings again for that collection

---

## Features

### Model Presets

Switch between model presets without restarting:

1. Click the preset selector in the header or onboarding panel
2. Choose: **Slim Tuned** (current default), **Slim** (fastest setup), **Balanced**, or **Quality**
3. GNO reloads models automatically

The preset controls both retrieval expansion and standalone answer generation.

| Preset     | Best For                                     |
| :--------- | :------------------------------------------- |
| Slim Tuned | Current default; tuned query expansion       |
| Slim       | Untuned slim query expansion                 |
| Balanced   | Qwen2.5 3B expansion and answers             |
| Quality    | Qwen3 4B expansion and standalone AI answers |

Actual download and cache use depends on artifact versions, quantization, and
which shared model files are already present. The UI's legacy approximate size
labels are orientation only, not clean-install measurements.

### Model Download

If models aren't downloaded, the preset selector shows a warning icon. Download directly from the UI:

1. Click the preset selector
2. Click **Download Models** button
3. Watch progress bar as models download
4. Capabilities auto-enable when complete

The Health Center surfaces the same issue in plain language and points you to the same fix action.

### Background Reliability

The dashboard health model now includes background-service state:

- live watcher coverage for each configured folder
- queued or actively syncing watcher work
- background embedding backlog and next scheduled run
- event-stream retry support for long-running tabs after disconnects or server restarts

This is meant to reduce the “why didn’t it refresh?” class of failures in long sessions.

At startup, `gno serve` reconciles each watched folder with the disk in the
background, so notes added, edited or deleted while it was not running reach
the index without a manual sync. Search and status stay available while this
runs; a folder that keeps failing is retried with the same backoff as live
watcher syncs.

Exact watcher paths use content-hash synchronization. Ambiguous atomic-save,
directory, missing-name, and recursive-delete events reconcile a bounded dirty
scope against filesystem/index evidence, selecting proven candidates and
removals without routinely resyncing untouched siblings. Failure retains work;
unsupported anchored handles or bounded overflow escalate to full collection
sync. Changed documents and known backlinks refresh graph projection, while a
full sync still performs one exact global graph reconciliation. Status
aggregation is set-based, concurrent status requests share the same in-flight
build, and the dashboard reuses that response for its model selector instead
of issuing a duplicate request.

### Bootstrap & Storage

The dashboard also shows a **Bootstrap & Storage** section for first-run explainability:

- current beta runtime strategy (`Bun` today, not yet bundled by the app)
- whether local models can auto-download or require manual pull
- current cache path and total disk usage
- per-role model readiness for the active preset (`embed`, `rerank`, `expand`, `answer`)

This is the user-facing source of truth for “what will download?”, “where does it live?”, and “why is this preset still incomplete?”.

The terminal fast path is `gno setup <folder>`. It performs a direct,
receipt-backed lexical transaction and can schedule one-shot semantic work or
install explicit connectors. Web/Desktop onboarding continues to use the
resident collection and job APIs; it does not proxy the CLI transaction or
claim its private setup receipts. Both paths share retrieval-proof semantics,
but lifecycle ownership remains explicit.

### Recents and Favorites

Navigation is no longer only a hidden keyboard trick.

GNO now keeps:

- **Recent documents** so you can jump back to what you were just reading
- **Favorite documents** for high-traffic notes
- **Pinned collections** for the folders you live in every day

These shortcuts are visible on the dashboard and shared with the quick-switcher, so the same navigation model works with or without the keyboard.

### Agent Connectors

The **Connectors** page gives one place to:

- detect whether core agent integrations are already installed
- install supported Skill or MCP connectors without manually editing config files
- explicitly verify an installed MCP target against one configured collection;
  this read-only action checks tools, status, and retrieval without rewriting
  client config
- distinguish installed Skill files from client execution: skill runtimes stay
  unverifiable until the owning client provides a safe verification hook

CLI setup supports the seven IDs listed in [CLI](CLI.md#verified-folder-setup).
Its MCP proof and `target_runtime_unverifiable` skill result are separate from
these Web-triggered install/verify actions.

- understand the default mode in plain language:
  - read/search by default
  - write-capable MCP remains an advanced opt-in path

### Indexing Progress

When syncing or adding collections, a progress indicator shows:

- Current phase (scanning, parsing, chunking, embedding)
- Files processed
- Elapsed time

Leaving the progress view stops its status polling; indexing continues on the
server. Returning to an active job resumes status updates.

### Search Depth

![GNO Search](../assets/screenshots/webui-search.jpg)

The Search page offers three depths. All of them combine keyword (BM25) and
vector results when embeddings are available:

**Fast**: Hybrid retrieval without query expansion, reranking or graph hops,
the same as `gno query --fast` and MCP `gno_query` with `fast`. Use it first
for natural-language questions and quick lookups.

**Balanced** (default with vectors): Hybrid retrieval with reranking. On the
Slim and Slim Tuned presets it also expands the query.

**Thorough**: Query expansion, reranking and a wider candidate pool. Slowest;
use it for hard or ambiguous questions.

When the server reports vector search unavailable, Fast runs keyword search
through `/api/search` and Balanced/Thorough are disabled; query modes or an
intent still send Fast to the hybrid endpoint. Before anything is embedded (or
without an embedding model), every depth returns keyword-only results and the
results header shows no **vectors** badge. For exact terms, add a `term` query
mode or use the command palette (**Cmd/Ctrl+K**), which always uses keyword
search.

Advanced retrieval panel adds structured controls:

- **Collection**: target one source or search all
- **Date range**: explicit lower/upper document date filters
- **Category/author**: frontmatter metadata filters
- **Tag mode**: switch between tag OR (`any`) and tag AND (`all`)
- **Query modes**: inject `term`, `intent`, or `hyde` entries for structured hybrid expansion

### Document Browser

Browse all indexed documents:

- Cross-collection tree sidebar with collection roots and nested folders
- Folder detail pane with subfolders and direct documents for the selected node
- New note and new folder actions from the current Browse context
- Tab-scoped browse state so each workspace tab can keep its own expanded tree context
- Sort by modified time or extracted frontmatter date fields inside the current folder scope
- Paginated direct-document results (25 per page)
- Click any document to view content
- URL query state (`/browse?collection=...&path=...`, `/doc?uri=...`) updates reactively on in-app navigation and browser back/forward
- Breadcrumb navigation within collections and folders
- Pin collections and favorite documents from the browser itself

### Document deep links

The document page URL is a frozen contract, stable across releases:

```text
{serveUrl}/doc?uri=<encodeURIComponent(uri)>
```

Optional section fragment: `{serveUrl}/doc?uri=<encodeURIComponent(uri)>#anchor`.

`serveUrl` is the operator-facing serve origin (`http://localhost:${port}` when
bound to loopback). Integrations derive it from `gno peek --json` `serve.url`
plus a document URI. Peek reports `serve.running` only when `gno serve --detach`
wrote a live pid-file. A foreground `gno serve` is not detected. There is no
HTTP probe. There is no CLI resolver and no CLI error surface for unknown URIs.
They stay on this page and use the Web UI's own not-found handling.

This page URL is distinct from the REST document endpoint
`GET /api/doc?uri=`. See [Get Document](./API.md#get-document).

### AI Answers

![GNO AI Answers](../assets/screenshots/webui-ask-answer.jpg)

The Ask page provides RAG-powered Q&A:

1. Enter your question
2. Optionally enable **Verified** for a closed-Capsule support contract
3. GNO runs hybrid search
4. Local LLM synthesizes from ordinary answer context or retained Capsule spans
5. Citations link to source documents; verified mode exposes exact lines,
   claim verdicts, gaps, coverage, and abstention

### Knowledge Graph

The Graph page (`/graph`) provides an interactive visualization of document relationships:

**Features**:

- Force-directed graph using react-force-graph-2d
- Nodes represent documents, edges represent links
- Three edge types: wiki links, markdown links, similarity edges
- Collection filter dropdown
- Community color legend and filter when graph analysis is available
- Similarity toggle (when embeddings available)
- Header health stats for top degree, unresolved links, and isolated documents
- Truncation warning when graph exceeds limits
- Click any node to navigate to that document

**Navigation**:

- Dashboard "Graph" button or `/graph` URL
- Zoom with scroll wheel
- Pan by dragging background
- Click node to open document view

**Filtering**:

- **Collection**: Filter to single collection or view all
- **Similarity**: Toggle similarity edges (requires embeddings)
- Isolated nodes (no links) are hidden by default

After a successful sync, reopen or refresh the graph to see updated references.
Changes to a target also update incoming references from other collections,
including links that previously had no matching target. Missing or interrupted
graph state is rebuilt during sync; unchanged syncs with current graph state
skip graph projection.

> **Note**: When filtering by collection, node degrees may reflect links to documents outside the current view (used for importance ranking).

**Visual Indicators**:

- Node size indicates degree (more connections = larger)
- Wiki links shown as solid lines
- Similarity edges shown as dashed lines
- Hover reveals document title

### Document Sidebar

The document view includes a collapsible sidebar with link information:

**Backlinks Panel**: Shows documents that link TO the current document. Useful for seeing what notes reference this one, enabling Zettelkasten-style navigation.

**Outgoing Links Panel**: Shows links FROM the current document to other documents.

- Wiki links: `[[Note Name]]`
- Markdown links: `[text](path.md)`
- Broken links shown with red indicator when target doesn't exist

**Related Notes Panel**: Shows semantically similar documents based on vector similarity. Toggle on/off, with similarity scores shown as percentage bars. Great for discovering connections you didn't know existed.

### Document Outline

Long notes expose a heading-aware outline in the facts rail:

- jump to sections quickly
- copy readable deep links to section anchors (`/doc?uri=…#anchor`) using the
  frozen template above
- optionally copy a citation link that adds a bounded, versioned `st`
  selector for durable recovery
- keep a live sense of where you are in long notes

Readable `#anchor` links remain the human default and stay compatible with
older bookmarks. Citation links are for local/agent citation safety: they
carry bounded quote/context evidence, never a full section body, and resolve
conservatively. Exact and uniquely recovered targets navigate to the current
anchor and show a short status; ambiguous, stale, missing, or invalid
selectors never navigate and never silently cite a different section.
Quick Switcher section jumps continue to use readable anchors only.

### Wiki Link Autocomplete

When editing documents, type `[[` to trigger wiki link autocomplete:

- Fuzzy matching against all indexed documents
- Cross-collection suggestions with `collection:` prefix
- Keyboard navigation: ↑/↓ to select, Enter to insert, Escape to cancel
- "Create [[query]]" option to create new notes
- Maximum 8 suggestions shown

### Tags

Tags provide hierarchical classification for your documents. Use the Search page sidebar and document views to filter and manage tags.

#### Tag Format

Tags follow a simple grammar:

- Lowercase letters, numbers, hyphens, dots
- Hierarchical with `/` separator (e.g., `project/web`, `status/in-progress`)
- Unicode letters supported

#### Search Page Tag Facets

The Search page includes a sidebar with tag facets:

- **Browse tags**: View all tags grouped by hierarchy
- **Filter by tag**: Click a tag to filter search results
- **Active filters**: Tags shown as chips above results
- **Clear filters**: Click chip X or "Clear all" to remove

#### Quick Capture Tags

When creating notes via Quick Capture (N):

1. Fill in title and content
2. Add tags using the tag input field
3. Type to search existing tags (autocomplete)
4. Press Enter to add new tags
5. Click X on chips to remove

#### Document View Tags

From any document view:

1. See current tags displayed as badges
2. Click **Edit** to modify tags
3. Use the tag input with autocomplete
4. Click **Save** to update

Tag changes are saved to the document's frontmatter (for markdown files).

---

## Agent Sessions

The **Sessions** page (`/sessions`) manages a dedicated
[session archive](SESSIONS.md): imported Codex, Claude Code, OpenClaw, and
Hermes conversations kept in their own config file and named index. It is
useful only on a server started with that archive pair:

```bash
gno --config ~/gno-sessions/archive.yml --index sessions serve --port 3001
```

Only one `gno serve` or `gno daemon` may own a GNO data directory, so while
your curated server runs, start the archive server with its own
`GNO_DATA_DIR` (and a free `--port`); see
[Daemon schedule](SESSIONS.md#daemon-schedule). A curated server never
attaches an archive, and its broad search does not include archived sessions.

What the page does:

- **Archive setup.** When the server is not an archive yet, the page shows
  the `sessions init` and `serve` commands. A same-host browser also gets a
  form that initializes this server's own config/index pair (the default
  config and the `default` index are refused).
- **Sources.** Lists registered sources with availability, unit counts
  (complete, incomplete, failed, pending), sources that disappeared, stale
  parser counts, and the last import time. A same-host browser also sees the
  stores discovered on this machine and can register one (source ID,
  destination collection, optional `prefix=collection` project mappings) or
  remove a source; removal keeps its archive.
- **Preview and import.** **Preview (dry run)** parses a source and reports
  counts, redactions, skipped injected context, destination collections, and
  per-unit outcomes without writing anything. **Import** runs the manual
  import. A `partial` receipt stays on screen with each incomplete, failed,
  deferred, or quarantined unit and its reason; importing again retries them.
- **Automation.** Off by default. A browser on this machine can create a profile
  from registered sources and switch the Claude Code SessionEnd hook and the
  daemon schedule on separately; each switch first shows a preview of the
  sources, destinations, the settings file it edits, and the daemon
  prerequisite, and waits for **Enable**. Each profile shows its state
  (off, idle, pending, running, retrying, partial, needs attention), pending
  and running work, last run and last success (in the server's timezone),
  the next due time only while a daemon runs (otherwise `not running: no
daemon`), and a recovery action. **Run now** works for any allowed client;
  **Pause** and **Remove** (which uninstalls the owned hook entry and keeps
  archives) are same-host only. While a run is in progress the page refreshes
  its status every 2 seconds, so the profile shows `running`, and after each
  action keyboard focus moves to the resulting status, switch, or error.
  Status requests to a `gno serve` that is itself running an import can take
  several seconds.
- **Session search.** Searches the archive with harness, project, role
  (human only, assistant only, or both), and archive-collection filters. Each
  result carries an explicit **Human** or **Assistant** badge and opens the
  turn in the document view with its provenance block.

The page never imports on its own, and `gno serve` does not run hooks'
pending work or schedules: they run in `gno daemon` on the archive (see
[Automation](SESSIONS.md#automation-opt-in)). Discovery, registration,
removal, archive init, and automation changes are refused (403) for anything
other than a same-host client; status, import by source ID, automation
runs, and search follow the normal API rules. See
[Agent Sessions](SESSIONS.md) and the [REST endpoints](API.md#agent-sessions).

## Configuration

### Command Line Options

```bash
gno serve [options]
```

| Flag                | Description                                                               | Default            |
| :------------------ | :------------------------------------------------------------------------ | :----------------- |
| `-p, --port <num>`  | Port to listen on                                                         | 3000               |
| `--dev`             | Serve the development bundle with HMR                                     | false              |
| `--index <name>`    | Use named index                                                           | default            |
| `--detach`          | Self-spawn a detached background process (macOS/Linux only)               | false              |
| `--status`          | Read pid-file, check liveness, print status (`--json` for machine output) | false              |
| `--stop`            | SIGTERM the running process with 10s timeout, SIGKILL fallback            | false              |
| `--pid-file <path>` | Override pid-file location                                                | `{data}/serve.pid` |
| `--log-file <path>` | Override log-file location (append-only)                                  | `{data}/serve.log` |

Default `gno serve` is the production bundle. Source and compiled binaries
load the committed SPA snapshot (`assets/spa-production.json.gz`) so first
listen does not wait on `Bun.build`. Refresh that snapshot with
`bun scripts/build-spa-production.ts`. Use `--dev` (or `bun run serve:dev`
/ `bun --hot … serve --dev`) for HMR. `--dev` does not apply to `--status` or
`--stop`. A detached child inherits the production default unless the parent
was started with `--dev`.

`--detach`, `--status`, `--stop` are mutually exclusive. `--json` is gated to
`--status`. See [CLI reference](CLI.md#long-running-processes) for the full
management contract.

### Environment Variables

| Variable                 | Description                                                                          |
| :----------------------- | :----------------------------------------------------------------------------------- |
| `NODE_ENV`               | Default `gno serve` sets `production`. `--dev` sets `development` (HMR + `ws:` CSP). |
| `GNO_VERBOSE=1`          | Enable debug logging                                                                 |
| `HF_HUB_OFFLINE=1`       | Offline mode: use cached models only                                                 |
| `GNO_NO_AUTO_DOWNLOAD=1` | Disable auto-download (allow explicit `gno models pull`)                             |

`gno serve` is not the only live-refresh path anymore. For headless continuous
indexing without the Web UI, use `gno daemon`.

### First page load bars

Two bars, same localhost production harness, cold JS cache:

| Bar         | Meaning                                                                                                           |     P95 |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | ------: |
| First paint | Navigation start → Dashboard chrome painted visible (`h1` GNO plus the Search nav button; not mere DOM insertion) | ≤ 200ms |
| TTI         | Same navigation start → Search click starts in-app navigation to `/search`                                        |    ≤ 1s |

Filled Dashboard health data is not either bar. This is not a 200ms TTI claim.

```bash
bun run test:e2e:install   # once — Chromium
bun run bench:webui-first-page
# optional: bun run bench:webui-first-page -- --n 20
```

The script prints N, every sample, nearest-rank P95 (19th of 20 sorted), the
cache rule (`Network.setCacheDisabled` plus a new browser context per sample),
and the selectors. First paint waits until the heading and Search button have
a non-zero painted box (not `display`/`visibility`/`opacity` hidden) and a
following paint frame has committed. A warm JS cache, unreachable server, or
missing shell selector exits non-zero and does not publish a P95.

---

## Security

Browser-clipper approval is a separate same-origin Web action. The page obtains
the runtime's in-memory CSRF token, and the user confirms the eight-digit code
shown by the extension. Approval never displays or receives the final bearer
grant: the exact extension origin polls a high-entropy pairing ID once, then
stores its origin-bound capture-only grant. Restarting `gno serve` discards
unfinished pairings and preview tickets. Revocation persists.

The extension opens
`/clipper/pair#pairId=<64-hex-id>`. Before the workspace router or persisted tab
state initializes, GNO validates the exact fragment and replaces browser
history with `/clipper/pair`. The approval code is never placed in the URL:
the user types the eight digits shown by the extension. The page keeps the pair
ID and CSRF token only in memory, never receives the bearer grant, and fails
closed for unknown response versions, fields, or error codes.

Clip previews are non-mutating. They show the server-normalized Markdown,
provenance, destination, collision outcome, and digest before a write. The
server accepts a write only for the unchanged preview plus an idempotency key.
Pending writes persist a content-free destination/hash plan. After an
interrupted write, retries reconcile only the exact local file and provenance
hashes; they never choose a new destination or create a duplicate suffix.
It never downloads the source page; only content already visible in the browser
payload is processed.

### Chromium Browser Clipper

GNO ships the Chromium Manifest V3 clipper as an unpacked artifact inside the
npm package. For install, update, checksum, and privacy instructions, see
[Browser Clipper](integrations/browser-clipper.md). Contributors can rebuild it
locally:

```bash
bun run build:clipper
```

Load `browser-extension/dist` as an unpacked Chromium extension, run
`gno serve`, then pair against the default
`http://127.0.0.1:3000` gateway. GNO does not claim Chrome Web Store
availability or Firefox parity.

Chrome 142 and newer may show a Local Network Access permission prompt on the
first pairing attempt. The user-opened popup sends the credentialless closed
pairing-start request so Chrome can show that prompt, then the service worker
re-validates and retains the transient pairing state. Bearer grant polling and
all grant-bearing capture calls remain service-worker-only.

The manifest grants only `activeTab`, `scripting`, `storage`, and
`http://127.0.0.1/*`. Extraction runs only after a popup action. It emits exact
selection text or a constrained visible Reader AST of paragraphs, headings,
quotes, lists, code, horizontal rules, text, and HTTP(S) links. It never reads
history, cookies, sessions, background tabs, raw HTML, images, or iframe
documents. Cross-frame selections are deliberately unsupported under this
minimal permission boundary; select top-frame text or use Reader mode.

The popup marks every content, metadata, destination, tag, mode, or
authenticated-content change stale and requires a fresh server preview.
Pending writes retain one visible-ASCII idempotency key across service-worker
restart or offline retries. A lost preview is refreshed for the same payload;
key/recovery conflicts stop without selecting another destination. Reopening
the popup shows the saved destination and source, with explicit controls to
retry the exact stored logical write or stop recovery and discard it.

`chrome.storage.session` holds only an unfinished pairing request. Protected
`chrome.storage.local` holds the loopback origin, plaintext grant ID/token and
expiry, plus at most one pending payload, preview digest, and idempotency key.
The extension does not use browser sync storage. Revoking clears the usable
grant and pending write in the extension and persists revocation in GNO.

The server owns normalization, preview, provenance, destination planning, and
write receipts. Browser-clip provenance uses exactly `extractionHash`,
`finalBodyHash`, `clipIdentity`, and `previewDigest`; it never uses
`sourceHash`. HTTP 200 is valid only for `opened_existing`, HTTP 202 for
`created`, `created_with_suffix`, or `overwritten`, and HTTP 409 for either a
valid `conflict` receipt or the matching closed clipper error. The client rejects
unknown versions, fields, codes, non-JSON bodies, and impossible status/body
combinations.

The Web UI is designed for local use only:

| Protection                | Description                                                                                                                                                                                 |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Loopback only**         | Binds to `127.0.0.1`; another machine reaches it only through a proxy or tunnel you run on the host; a proxy is treated as a remote client, an SSH tunnel to `localhost` is not (see below) |
| **CSP headers**           | Strict Content-Security-Policy on all responses                                                                                                                                             |
| **CORS protection**       | Cross-origin requests blocked                                                                                                                                                               |
| **No external resources** | No CDN fonts, scripts, or tracking                                                                                                                                                          |
| **Path traversal guard**  | Write operations validate paths stay within root                                                                                                                                            |
| **Locality gate**         | Reveal and `file://` Open original are offered only to a local client; the reveal endpoint refuses non-local clients (403)                                                                  |

The server judges a request local only when the socket peer is loopback, the
`Host` header names a loopback host, and no `Forwarded` / `Via` /
`X-Forwarded-*` header is present; forwarding headers only ever make a client
remote. A reverse proxy that adds forwarding headers (Caddy, Apache, Tailscale
`serve`), a plain port forwarder, or a kernel-level redirect on the host all
report remote. Two setups are indistinguishable from a local client and are an
accepted limit (host-local actions still show there): an SSH tunnel to
`localhost`, and a reverse proxy that rewrites `Host` to loopback without
adding forwarding headers, which is what nginx's default `proxy_pass` does;
add `proxy_set_header X-Forwarded-For $remote_addr;` to make it read remote.

The Content-Security-Policy is `'self'`-only for every fetch directive:

| Directive         | Value                                         |
| :---------------- | :-------------------------------------------- |
| `default-src`     | `'self'`                                      |
| `script-src`      | `'self'`                                      |
| `worker-src`      | `'self'` — the PDF.js module worker           |
| `style-src`       | `'self' 'unsafe-inline'`                      |
| `font-src`        | `'self'`                                      |
| `img-src`         | `'self' data: blob:`                          |
| `connect-src`     | `'self'` (dev mode also allows `ws:` for HMR) |
| `frame-ancestors` | `'none'`                                      |
| `base-uri`        | `'none'`                                      |
| `object-src`      | `'none'`                                      |

The PDF.js worker, character maps, and standard fonts are served same-origin
from the installed `pdfjs-dist` package under `/vendor/pdfjs/`, which is what
lets `worker-src` and `font-src` stay at `'self'`. PDF rendering adds no
external network dependency.

> **Warning**: Do not expose `gno serve` to the internet. It has no authentication.

Remote Web UI access is not a GNO feature. GNO does not configure or validate
tunnels, authentication proxies, TLS, or multi-user isolation; keep the server
on loopback unless you independently own and audit that security boundary.

---

## Architecture

```
Browser
   │
   ▼
┌─────────────────────────────────────┐
│  Bun.serve() on 127.0.0.1:3000     │
│  ├── React SPA                      │
│  │   ├── Dashboard (/, stats)       │
│  │   ├── Search (/search)           │
│  │   ├── Browse (/browse)           │
│  │   ├── DocView (/doc)             │
│  │   ├── Editor (/edit)             │
│  │   ├── Collections (/collections) │
│  │   ├── Ask (/ask)                 │
│  │   └── Graph (/graph)             │
│  └── REST API (/api/*)              │
├─────────────────────────────────────┤
│  ServerContext                      │
│  ├── SqliteAdapter (FTS5)          │
│  ├── EmbeddingPort (vectors)       │
│  ├── GenerationPort (answers)      │
│  └── RerankPort (reranking)        │
└─────────────────────────────────────┘
```

---

## Troubleshooting

### "Port already in use"

```bash
gno serve --port 3001
# Or find and kill the process:
lsof -i :3000
kill -9 <PID>
```

### Update All reports an invalid PDF

A damaged PDF is isolated as a non-fatal `CORRUPT` document. Other documents
continue indexing and the workspace remains usable. GNO will retry it after the
file is replaced or re-exported, not on every unchanged update. See
[Troubleshooting](./TROUBLESHOOTING.md#invalid-pdf-structure-while-indexing).

### "No results" in search

```bash
gno status
gno ls
# If empty, run:
gno index
```

### AI answers not working

```bash
gno models list
gno models pull
```

### Editor not loading content

Refresh the page. If content still doesn't appear, check browser console for errors.

### Changes not saving

- "Document changed on disk": the file was edited elsewhere since you opened
  it. Reload the document, then reapply your change.
- `LOCKED`: another write (an index run, a CLI or MCP write) held the shared
  write lease for the whole wait window. Nothing was written; save again.
- Check browser console for API errors
- Verify collection folder has write permissions
- Check disk space

---

## API Access

The Web UI is powered by a REST API. See [API Reference](./API.md) for details.

```bash
# Create document
curl -X POST http://localhost:3000/api/docs \
  -H "Content-Type: application/json" \
  -d '{"collection": "notes", "relPath": "new-note.md", "content": "# Hello"}'

# Update document
curl -X PUT http://localhost:3000/api/docs/abc123 \
  -H "Content-Type: application/json" \
  -d '{"content": "# Updated content"}'

# Get outgoing links
curl http://localhost:3000/api/doc/abc123/links

# Get backlinks (who links to this doc)
curl http://localhost:3000/api/doc/abc123/backlinks

# Get similar documents
curl "http://localhost:3000/api/doc/abc123/similar?limit=5&threshold=0.5"
```

## Custom metadata filters

Search and Ask include **Custom metadata** controls. Add a field and operator;
enter the value as JSON (`"approved"`, `0.8`, `false`, or `["ana","sam"]`).
Use **Advanced filter (JSON)** for nested `and`, `or`, and `not` predicates.
Invalid edits stay visible for correction and block submission rather than
silently running a broader query. Clear the filter explicitly to remove it.

Search navigation preserves the active predicate in query state where supported;
a shared URL can disclose filter values. Document details display the indexed
typed map and extraction diagnostics instead of guessing types from frontmatter.
Coverage warnings require sync/source repair before interpreting empty results.
See [Typed metadata filters](TYPED-METADATA.md).

## Compiled project context

Open **Compiled context** from the dashboard or footer (`/context/compiled`).
Upload/paste Capsule JSON (up to 4 MiB), set token/optional byte budgets, and
preview verified evidence. Inspect exact cost, covered/unresolved facets,
omissions, and digests. Markdown is displayed as inert text; Download Markdown
saves exactly the returned bytes, without installing agent instructions.
Upload/paste a compiled artifact alongside its Capsule to check freshness and
see current/stale/conflict/unverifiable reasons. Edits invalidate old results.

The browser never submits server output paths or starts background refresh.
Downloads lack the local ownership sidecar; use the displayed CLI recipe for
managed compile/refresh. Run `gno update` after source edits before checking
indexed freshness. See [compiled context](COMPILED-CONTEXT.md).
