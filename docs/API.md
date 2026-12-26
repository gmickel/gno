---
title: REST API
description: HTTP API for GNO search, retrieval, documents, graph data, model state, and workspace automation from the same local knowledge engine.
keywords: gno api, local search api, retrieval api, document api, local rag api, knowledge graph api
---

# REST API

Programmatic access to the same local knowledge workspace that powers the CLI, web UI, desktop shell, and agent integrations.

```bash
gno serve
# API available at http://localhost:3000/api/*
```

---

## Request cancellation

Disconnecting a REST query or Ask request, or aborting its admitted resident
request, propagates through retrieval, expansion, generation and verification.
The API suppresses late results and successful fallback after caller cancellation.
Remote inference uses HTTP fetch cancellation. Native generation receives an
evaluation abort; noncooperative embedding/ranking retains native capacity until
settlement or controlled child exit. Cancellation does not replay inference.
The existing unavailable/error response schema is unchanged.

Accepted asynchronous jobs own their lifetime after the job ID has been returned;
normal client disconnect does not cancel them. Explicit job cancellation or resident
shutdown stops subsequent work and suppresses late publication.

## Overview

The GNO REST API provides programmatic access to your local knowledge index. Use it to:

- Search documents from scripts and applications
- Build custom integrations
- Automate workflows
- Create dashboards and tools

All endpoints are JSON-based and run entirely on your machine.

`gno setup` intentionally has no REST endpoint. It is a direct standalone CLI
transaction with private lexical and semantic receipts and never discovers or
attaches to this resident API. Web/Desktop onboarding uses the collection,
sync, model, and connector endpoints below; those separate operations do not
produce `FolderSetupReceipt@1.0` or `setup-activation-result@1.0`.

## Semantic document ownership

Semantic retrieval binds vectors to exact formatted inputs and the actual
model/runtime identity. After the partition activates, same-body documents with
different titles retain their own vector ranks; only current owners satisfying
request filters enter the nearest-neighbor budget. Public result IDs, URIs,
mirror hashes and JSON shapes are unchanged.

During incomplete shadow backfill the legacy path remains authoritative. Initial
activation requires complete current coverage and an atomic mutation-epoch
check. After activation, ordinary edits can leave affected owners awaiting
embedding but cannot restore legacy authority. Missing identity, an unactivated
selected partition or a missing/corrupt variant index produces semantic failure;
hybrid retrieval may continue lexically with explicit fallback diagnostics.
`gno embed` completes or repairs semantic coverage.

Providers without verified identity retain one legacy vector for each canonical
chunk and model before activation. A change to the selected owner's
formatted title input invalidates the affected legacy vectors. Ambiguous
inactive title histories may require recomputation on restore; separate vectors
for simultaneous differently titled owners require verified identity.

## Project hints

Search, vector search, hybrid query, Ask, diagnose, and context request bodies
may include `projectHints` with at most 16 strings. REST treats these values as
opaque, untrusted metadata: it performs no filesystem probing, returns no raw
hint/path reflection, and deliberately applies zero project-affinity boost.
Omitting the optional field preserves the existing request/output contract; no
schema-version bump is required. Trusted local cwd inference exists only on the
CLI.

---

## Quick Reference

### Read Operations

| Endpoint                               | Method | Description                                                 |
| :------------------------------------- | :----- | :---------------------------------------------------------- |
| `/api/health`                          | GET    | Health check                                                |
| `/api/status`                          | GET    | Index statistics, onboarding, health, background, bootstrap |
| `/api/resident/status`                 | GET    | Redacted resident lifecycle and bounded counters            |
| `/api/capabilities`                    | GET    | Available features                                          |
| `/api/collections`                     | GET    | List collections                                            |
| `/api/connectors`                      | GET    | Detect in-app connector install state                       |
| `/api/connectors/verify`               | POST   | Explicit read-only connector retrieval proof                |
| `/api/docs`                            | GET    | List documents                                              |
| `/api/docs/autocomplete`               | GET    | Title/path suggestions for wiki-linking and quick switcher  |
| `/api/note-presets`                    | GET    | List note presets and scaffold previews                     |
| `/api/doc`                             | GET    | Get document content                                        |
| `/api/doc-asset`                       | GET    | Get the original source file bytes (Range-capable)          |
| `/api/doc/:id/sections`                | GET    | Get extracted heading/section structure                     |
| `/api/doc/:id/section-targets`         | POST   | Create a durable SectionTargetV1 for a heading              |
| `/api/doc/:id/section-targets/resolve` | POST   | Conservatively resolve a SectionTargetV1                    |
| `/api/events`                          | GET    | Server-sent document change events                          |
| `/api/doc/:id/links`                   | GET    | Get outgoing links from doc                                 |
| `/api/doc/:id/backlinks`               | GET    | Get docs linking to this                                    |
| `/api/doc/:id/similar`                 | GET    | Find semantically similar                                   |
| `/api/graph`                           | GET    | Knowledge graph of links                                    |
| `/api/graph/query`                     | POST   | Bounded typed-edge graph traversal                          |
| `/api/tags`                            | GET    | List tags with counts                                       |
| `/api/metadata`                        | GET    | List typed metadata keys, types, counts and common values   |
| `/api/search`                          | POST   | BM25 keyword search                                         |
| `/api/query`                           | POST   | Hybrid search                                               |
| `/api/query/diagnose`                  | POST   | Diagnose why a target document does or does not retrieve    |
| `/api/ask`                             | POST   | AI-powered Q&A                                              |
| `/api/context`                         | POST   | Compile a deterministic, budgeted evidence Capsule          |
| `/api/context/verify`                  | POST   | Verify a saved Capsule against the active index             |
| `/api/presets`                         | GET    | List model presets                                          |
| `/api/presets`                         | POST   | Switch preset                                               |
| `/api/models/status`                   | GET    | Download status                                             |
| `/api/models/pull`                     | POST   | Start model download                                        |
| `/api/memory/recall`                   | POST   | Budgeted, cited recall of current facts with a receipt      |
| `/api/sessions/status`                 | GET    | Session archive and per-source status (archive pair only)   |
| `/api/sessions/discover`               | GET    | Preview local agent session stores (same host only)         |

| `/api/requests/:requestId` | GET | Look up a write request ID before retrying it |

### Write Operations

| Endpoint                      | Method | Description                            |
| :---------------------------- | :----- | :------------------------------------- |
| `/api/collections`            | POST   | Add new collection                     |
| `/api/connectors/install`     | POST   | Install connector                      |
| `/api/connectors/verify`      | POST   | Verify configured MCP retrieval        |
| `/api/collections/:name`      | DELETE | Remove collection                      |
| `/api/sync`                   | POST   | Trigger re-index                       |
| `/api/capture`                | POST   | Capture note with provenance receipt   |
| `/api/capture/clip/preview`   | POST   | Preview a paired browser clip          |
| `/api/capture/clip`           | POST   | Commit a matching browser-clip preview |
| `/api/memory/remember`        | POST   | Store or supersede one fact (memory)   |
| `/api/sessions/import`        | POST   | Import a registered session source     |
| `/api/sessions/sources`       | POST   | Register a session source (same host)  |
| `/api/sessions/sources/:id`   | DELETE | Unregister a session source            |
| `/api/sessions/init`          | POST   | Create a session archive (same host)   |
| `/api/docs`                   | POST   | Create new document                    |
| `/api/docs/:id`               | PUT    | Update document                        |
| `/api/docs/:id/refactor-plan` | POST   | Preview a reference-safe rename/move   |
| `/api/docs/:id/rename`        | POST   | Apply an exact confirmed rename plan   |
| `/api/docs/:id/move`          | POST   | Apply an exact confirmed move plan     |
| `/api/docs/:id/duplicate`     | POST   | Duplicate editable document            |
| `/api/docs/:id/deactivate`    | POST   | Unindex document                       |
| `/api/docs/:id/reveal`        | POST   | Reveal source file (local client only) |
| `/api/folders`                | POST   | Create folder in collection            |
| `/api/jobs/active`            | GET    | Get active job                         |
| `/api/jobs/:id`               | GET    | Poll job status                        |

---

## Authentication & Security

The full browser REST API is served by `gno serve`, which binds to
`127.0.0.1` only. `gno daemon` exposes `/mcp` and the redacted
`/api/resident/status`; full `/api/status` is available only on loopback because
it includes local index and configuration details. An explicit non-loopback
daemon bind requires the MCP token file plus exact Host and Origin allowlists.
The resident status projection never exposes tokens, paths, queries, content,
or caller identities. On a non-loopback daemon listener, it also requires a
compatible collection egress policy; authentication and policy remain
independent gates.

### Host Paths and Remote Callers

A host absolute path reveals the owner's home directory and folder layout, so
only callers on the owner's machine receive one. Every other caller
identifies a document by its `gno://` URI plus the collection-relative
`relPath`, which is all `GET /api/doc?uri=`, `GET /api/doc-asset`, `gno get`,
and MCP `gno_get` need to fetch or open it.

"Remote" uses the existing classifications; there is no new auth model:

- **REST** (`gno serve`): any `/api/*` JSON response to a caller whose
  request is not judged local by the [`localClient`](#capabilities) rule
  (loopback peer, loopback `Host`, no forwarding headers) has every `absPath`
  field removed. The same-host Web UI keeps it for Reveal and the `file://`
  "Open original"; a remote Web UI opens originals through
  `/api/doc-asset?uri=`. The status, collection, and connector routes also
  drop their owner configuration paths for that caller (table below).
- **MCP**: stdio callers keep host paths. Every Streamable HTTP caller
  (`gno serve` or `gno daemon` `/mcp`, loopback or not) gets none.
- **CLI** and the **SDK** run on the owner's machine and are unchanged.

Inventory of result fields that carry a host absolute path:

| Field                                 | Carried by                                                                                  | Remote-reachable surfaces                                                                                                                                                 | Remote caller gets       |
| :------------------------------------ | :------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------- |
| `source.absPath`                      | search, vsearch, query, and ask results; get, multi-get, and `/api/doc` documents           | REST `/api/search`, `/api/query`, `/api/ask`, `/api/doc`; HTTP MCP `gno_search`, `gno_vsearch`, `gno_query`, `gno_ask`, `gno_get`, `gno_multi_get`                        | field omitted            |
| `absPath`                             | capture and remember receipts                                                               | REST `/api/capture`, `/api/memory/remember`; HTTP MCP `gno_capture`, `gno_remember`                                                                                       | field omitted            |
| `error.details.absPath`               | `CAPTURE_SYNC_FAILED` capture error                                                         | REST `/api/capture`                                                                                                                                                       | field omitted            |
| `similar[].absPath`                   | similar-document results                                                                    | HTTP MCP `gno_similar`                                                                                                                                                    | field omitted            |
| `recent[].absPath`                    | peek snapshot                                                                               | HTTP MCP `gno_peek`                                                                                                                                                       | field omitted            |
| `source:` line of a `gno://` resource | MCP resource read header                                                                    | HTTP MCP resource reads                                                                                                                                                   | collection-relative path |
| `path`                                | document create, editable copy, rename, move, duplicate, trash, and create-folder responses | REST `POST /api/docs`, `/api/docs/:id/editable-copy`, `/api/docs/:id/rename`, `/api/docs/:id/move`, `/api/docs/:id/duplicate`, `/api/docs/:id/trash`, `POST /api/folders` | field omitted            |
| `path`, `file://` `uri`               | document save response                                                                      | REST `PUT /api/docs/:id`                                                                                                                                                  | fields omitted           |

Owner configuration paths reveal the same layout and follow the same rule. A
remote caller identifies a collection by its `name`:

| Field                                                     | Carried by                                 | Remote-reachable surfaces                                        | Remote caller gets |
| :-------------------------------------------------------- | :----------------------------------------- | :--------------------------------------------------------------- | :----------------- |
| `configPath`, `dbPath`                                    | index status                               | REST `/api/status`; HTTP MCP `gno_status` (and its text summary) | field omitted      |
| `collections[].path`                                      | collection root in index status            | REST `/api/status`; HTTP MCP `gno_status`                        | field omitted      |
| `path`, `collection.path`                                 | collection list, create, and update        | REST `/api/collections`, `/api/collections/:name`                | field omitted      |
| `onboarding.suggestedCollections[].path`                  | suggested folders to add                   | REST `/api/status`                                               | field omitted      |
| `bootstrap.cache.path`, `bootstrap.models.entries[].path` | model cache directory and model files      | REST `/api/status`                                               | field omitted      |
| `connectors[].path`, `connector.path`                     | connector skill directory or client config | REST `/api/connectors`, `/api/connectors/install`                | field omitted      |

The same-host Web UI keeps these fields for the Collections page, the
dashboard, and the connector list. A remote Web UI shows the same pages without
the path lines and offers no suggested-folder quick picks, because it has no
host path to prefill. The disk health check reports free space for the model
cache without naming its location, for every caller. The CLI, stdio MCP, and
the SDK are unchanged.

Context Capsules, retrieval traces, and publish exports carry no host paths.
A capture or remember whose file was written but not indexed names the file by
its `gno://` URI in the error message. `/api/doc-asset` streams the original
file's bytes unchanged.

### Browser Clipper Boundary

`gno serve` mounts a separate loopback-only browser-clipper gateway. Its grants
are not the optional REST API token or the `/mcp` bearer token, and
`gateway.enableWrite` does not authorize clipping.

| Endpoint                    | Method | Purpose                                       |
| :-------------------------- | :----- | :-------------------------------------------- |
| `/api/clipper/pair/start`   | POST   | Create a five-minute extension pairing        |
| `/api/clipper/pair/csrf`    | GET    | Read the same-origin approval CSRF token      |
| `/api/clipper/pair/approve` | POST   | Approve the displayed code from the Web UI    |
| `/api/clipper/pair/:id`     | POST   | Poll once for the approved capture grant      |
| `/api/clipper/revoke`       | POST   | Revoke the authenticated capture grant        |
| `/api/capture/clip/preview` | POST   | Validate, normalize, and plan without writing |
| `/api/capture/clip`         | POST   | Write an unchanged preview with idempotency   |

Every request requires the actual TCP peer to be loopback, the exact listener
`Host`, and an explicit exact `Origin`. Extension calls accept only
`chrome-extension://<32-character Chromium id>`. Pair approval accepts only the
Web UI origin and requires `X-GNO-CSRF`. CORS and Private Network Access
preflights echo the one validated extension origin; there is no wildcard or
credentials mode.

Pair IDs and delivered grants use 256 bits of randomness. The user-visible
eight-digit approval code expires after five minutes and is invalidated after
five failed guesses. Unfinished pairings, plaintext grants awaiting their
one-time delivery, CSRF state, and preview tickets exist only in memory.
SQLite stores only the grant-token hash, exact extension origin, fixed capture
scope, expiry/revocation state, and bounded idempotency receipts. A pending
receipt retains only the exact collection/path, collision outcome, and content
and clip-identity hashes needed to reconcile an interrupted atomic write.

Preview accepts the closed
[`browser-clip@1.0`](../spec/output-schemas/browser-clip.schema.json) payload
and returns the normalized body, full provenance, preview digest, and collision
plan without writing. The preview also includes the destination collection's
server-resolved `egressLineage`; the extension cannot submit or override it.
The preview digest binds that lineage, so a policy change invalidates the
preview without changing the content-derived `clipIdentity`. Commit requires
the same payload and digest plus a visible-ASCII `Idempotency-Key` header. The
server reparses and replans before using the shared capture writer; completed
retries replay the stored receipt.
If the process is interrupted after the file write but before receipt
persistence, a retry verifies those exact local hashes and completes the
receipt without choosing a new path or creating a suffixed duplicate. Plan or
file drift fails closed as an idempotency recovery conflict.
The gateway never fetches the source URL or any content referenced by the
page. Browser content is untrusted input.

Successful response contracts are closed:
[`clipper-pair-start@1.0`](../spec/output-schemas/clipper-pair-start.schema.json),
[`clipper-pair-status@1.0`](../spec/output-schemas/clipper-pair-status.schema.json),
[`clipper-pair-approval@1.0`](../spec/output-schemas/clipper-pair-approval.schema.json),
[`clipper-revoke@1.0`](../spec/output-schemas/clipper-revoke.schema.json), and
[`browser-clip-preview@1.0`](../spec/output-schemas/browser-clip-preview.schema.json).
The write response uses the shared
[`capture-receipt@1.0`](../spec/output-schemas/capture-receipt.schema.json).
Browser-clipper HTTP receipts always include `schemaVersion: "1.0"` and are
closed at the receipt, source, and indexing-status levels. A valid provenance
conflict remains a versioned receipt with HTTP 409; clients must distinguish it
from a closed `clipper-error@1.0` body instead of treating every 409 as failure.
CSRF and failure responses use
[`clipper-csrf@1.0`](../spec/output-schemas/clipper-csrf.schema.json) and
[`clipper-error@1.0`](../spec/output-schemas/clipper-error.schema.json).

The Chromium client uses `credentials: "omit"` for every extension-origin
request. Its service worker is the only component that sees the bearer grant.
It persists the exact loopback origin, approved grant, and at most one pending
`{payload, previewDigest, idempotencyKey}` logical write in protected local
extension storage. Page extraction and the Web approval page never receive
that state.

The client validates the closed receipt before interpreting the HTTP status:

| Status | Valid body                                                                                   |
| :----- | :------------------------------------------------------------------------------------------- |
| `200`  | capture receipt with `collisionPolicyResult: "opened_existing"`                              |
| `202`  | capture receipt with `created`, `created_with_suffix`, or `overwritten`                      |
| `409`  | capture receipt with `collisionPolicyResult: "conflict"`, or a matching closed clipper error |

Unknown fields, schema versions, result codes, non-JSON bodies, and
status/body mismatches are invalid responses. `CLIPPER_OFFLINE`,
`CLIPPER_INVALID_RESPONSE`, and `CLIPPER_CLIENT` are local client
classifications; they never appear as `clipper-error@1.0` wire codes.

Browser-clip provenance names exactly four hashes:
`extractionHash`, `finalBodyHash`, `clipIdentity`, and `previewDigest`.
`extractionHash` covers the visible selection or constrained Reader
extraction; `finalBodyHash` covers the final Markdown; `clipIdentity` binds the
source and extracted/final content; `previewDigest` binds the server-owned
preview and destination plan. Browser clips do not have a `sourceHash`.
Warnings are closed to `authenticated_visible_content`,
`canonical_url_differs`, `edited_content`, `line_endings_normalized`,
`reader_partial`, `selection_truncated`, `spa_snapshot`, and
`unicode_normalized`.

### CSRF Protection

All mutating requests (POST, DELETE) require one of:

1. **Same-origin request**: No `Origin` header (curl, scripts)
2. **Valid Origin**: `Origin: http://localhost:<port>` or `http://127.0.0.1:<port>`
3. **API Token**: `X-GNO-Token` header (for non-browser clients)

Cross-origin requests from other domains are rejected with `403 Forbidden`.

### Token Authentication

For non-browser clients (Raycast, scripts), set the `GNO_API_TOKEN` environment variable:

```bash
export GNO_API_TOKEN="your-secret-token"
gno serve
```

Then include the token in requests:

```bash
curl -X POST http://localhost:3000/api/collections \
  -H "X-GNO-Token: your-secret-token" \
  -H "Content-Type: application/json" \
  -d '{"path": "/path/to/folder"}'
```

> **Note**: Token auth is optional. Requests without an `Origin` header (like curl) work without a token.

### Private Retrieval Trace Header

When opt-in retrieval traces are enabled, `/api/search`, `/api/query`,
`/api/ask`, and `/api/context` return the local trace identity in:

```http
X-GNO-Trace-ID: <trace-id>
```

The header is transport metadata. It is never inserted into response JSON,
Markdown, search-result items, or the canonical Context Capsule, so enabling
tracing does not change body bytes or Capsule identity. Validation failures
that occur before trace creation have no trace header. Failures after trace
creation return the header and finalize the receipt as `failed` or
`cancelled`; Ask responses without supported cited evidence finalize as
`partial`.

Search and query receipts remain open for an explicit follow-up document read.
Pass their response header back on `GET /api/doc` to append exact `get` and
`open` evidence to the same local trace:

```bash
trace_id="$(
  curl -sS -D - -o /tmp/gno-search.json \
    -X POST http://localhost:3000/api/search \
    -H "Content-Type: application/json" \
    -d '{"query":"authentication"}' |
  awk 'tolower($1) == "x-gno-trace-id:" { print $2 }' |
  tr -d '\r'
)"

curl -sS "http://localhost:3000/api/doc?uri=gno://notes/auth.md" \
  -H "X-GNO-Trace-ID: ${trace_id}"
```

The continuation header is ignored when recording is disabled. It does not
enable tracing or authorize any mutation.

### Retrieval Trace Management

Stored receipts remain manageable after new recording is disabled:

| Method   | Endpoint                               | Purpose                                |
| -------- | -------------------------------------- | -------------------------------------- |
| `GET`    | `/api/traces?limit=50&cursor=...`      | Bounded metadata-only history          |
| `GET`    | `/api/traces/:traceId?detailLimit=500` | Bounded detail with exact totals       |
| `POST`   | `/api/traces/:traceId/judgments`       | Append an explicit judgment            |
| `POST`   | `/api/traces/export`                   | Export one immutable aggregate receipt |
| `DELETE` | `/api/traces/:traceId`                 | Delete one trace and owned records     |
| `DELETE` | `/api/traces`                          | Purge all local trace receipts         |

Example explicit label:

```bash
curl -sS -X POST \
  http://127.0.0.1:3000/api/traces/TRACKED_ID/judgments \
  -H "Content-Type: application/json" \
  -d '{
    "label": "relevant",
    "targetRef": "gno://notes/decision.md"
  }'
```

`label` is `relevant`, `irrelevant`, or `missing_expected`. Relevant and
irrelevant targets must resolve to exact evidence stored in the trace.
Missing-expected accepts only a content-free `gno://` URI, docid, or source
hash. Retries are idempotent; corrections append new judgments.

Export accepts `{ "traceIds": ["..."], "format": "agentic-receipt" }`. It
rejects open or missing traces, sorts and deduplicates membership, and keeps
completed, partial, failed, and cancelled outcomes distinct. Purge returns
exact deletion counts plus `physicalCleanup`; only `completed` confirms the
SQLite WAL was truncated.

These endpoints are available only on loopback `gno serve`. Unsafe methods use
the same same-origin/token CSRF boundary as other Web mutations. Gateway bearer
authentication identifies a caller but does not authorize trace mutation, and
the non-loopback daemon does not mount these REST routes.

---

## Endpoints

### Health Check

```http
GET /api/health
```

This endpoint proves only that the local HTTP process is alive. Use
`GET /api/status` and its `activation` object for retrieval readiness.

**Response**:

```json
{
  "ok": true
}
```

---

### Index Status

```http
GET /api/status
```

Returns index statistics plus first-run onboarding, health-center state, background-service telemetry, and bootstrap/runtime-model provisioning state for the dashboard.

`configPath`, `dbPath`, and every `path` field (collection roots, suggested
folders, model cache and model files) reach same-host callers only; a remote
caller's response omits them (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)).

**Response**:

```json
{
  "resident": {
    "schemaVersion": "1.0",
    "mode": "serve",
    "resident": true,
    "uptimeSeconds": 42,
    "listenerPort": 3000,
    "admission": { "state": "accepting", "activeRequests": 1 },
    "shutdown": { "state": "none" },
    "transport": {
      "activeRequests": 1,
      "activeSessions": 2,
      "queuedRequests": 0,
      "maxConcurrentRequests": 64,
      "maxQueuedRequests": 16,
      "maxSessions": 32
    },
    "readers": { "active": 0, "queued": 0, "limit": 8, "maxQueued": 64 },
    "models": {
      "activeLeases": 0,
      "leaseAcquisitions": 4,
      "leaseReleases": 4,
      "loadedModels": 2,
      "loadAttempts": 2,
      "loadSuccesses": 2,
      "loadFailures": 0,
      "inflightLoads": 0
    },
    "jobs": { "active": 0, "recent": 1, "failed": 0 },
    "generations": { "content": 7, "index": 5 }
  },
  "indexName": "default",
  "configPath": "/Users/you/.config/gno/index.yml",
  "dbPath": "/Users/you/.local/share/gno/index-default.sqlite",
  "collections": [
    {
      "name": "notes",
      "path": "/Users/you/notes",
      "documentCount": 142,
      "chunkCount": 1853,
      "embeddedCount": 1853
    }
  ],
  "totalDocuments": 142,
  "totalChunks": 1853,
  "embeddingBacklog": 0,
  "vectorPartitions": [
    {
      "id": "3f2a9c1b2d4e...",
      "model": "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf",
      "dimensions": 1024,
      "state": "active",
      "legacy": false,
      "retrieval": true,
      "droppable": false,
      "owners": 1853,
      "provenance": "CUDA, Bun 1.4.2",
      "compatibleRuntimes": ["CUDA, Bun 1.4.2", "CPU, Bun 1.3.14"],
      "incompatibleRuntimes": []
    }
  ],
  "recentErrors": 0,
  "lastUpdated": "2025-01-15T10:30:00Z",
  "healthy": true,
  "activation": {
    "schemaVersion": "1.0",
    "usable": true,
    "healthy": true,
    "collections": [
      {
        "collection": "notes",
        "ready": true,
        "generatedAt": "2026-07-22T10:30:00Z",
        "stages": {
          "index": {
            "status": "passed",
            "startedAt": "2026-07-22T10:29:59Z",
            "completedAt": "2026-07-22T10:30:00Z",
            "latencyMs": 3
          },
          "lexical": {
            "status": "passed",
            "startedAt": "2026-07-22T10:30:00Z",
            "completedAt": "2026-07-22T10:30:00Z",
            "latencyMs": 2
          },
          "semantic": {
            "status": "pending",
            "startedAt": null,
            "completedAt": null,
            "latencyMs": null,
            "code": "semantic_not_checked"
          },
          "connector": {
            "status": "skipped",
            "startedAt": null,
            "completedAt": null,
            "latencyMs": null,
            "code": "connector_not_requested"
          }
        },
        "semanticAvailability": {
          "status": "pending",
          "code": "semantic_not_checked",
          "command": "gno status"
        },
        "remediation": null
      }
    ],
    "connectors": [],
    "connectorProjection": {
      "total": 0,
      "projected": 0,
      "truncated": false
    }
  },
  "activePreset": {
    "id": "slim-tuned",
    "name": "GNO Slim Tuned (Default, ~1GB)"
  },
  "capabilities": {
    "bm25": true,
    "vector": true,
    "hybrid": true,
    "answer": true
  },
  "contentTypeBoost": {
    "rulesFingerprint": "<sha256>",
    "rules": [{ "id": "meeting", "searchBoost": 1.15 }]
  },
  "onboarding": {
    "ready": false,
    "stage": "indexing",
    "headline": "GNO is almost ready. Finish the first indexing run",
    "detail": "Run the first sync to populate the index from the folders you connected.",
    "suggestedCollections": [
      {
        "label": "Documents",
        "path": "/Users/you/Documents",
        "reason": "Good default for notes and docs"
      }
    ],
    "steps": [
      {
        "id": "folders",
        "title": "Pick folders",
        "status": "complete",
        "detail": "1 folder connected."
      }
    ]
  },
  "health": {
    "state": "needs-attention",
    "summary": "GNO works, but a few issues still need attention before it feels reliable.",
    "checks": [
      {
        "id": "models",
        "title": "Models",
        "status": "warn",
        "summary": "Balanced is usable, but answer models are still missing",
        "detail": "Core search is ready. Download the rest of the preset for best ranking and local AI answers.",
        "actionLabel": "Download models",
        "actionKind": "download-models"
      }
    ]
  },
  "background": {
    "watcher": {
      "expectedCollections": ["notes"],
      "activeCollections": ["notes"],
      "failedCollections": [],
      "queuedCollections": [],
      "syncingCollections": [],
      "lastEventAt": "2025-01-15T10:31:00Z",
      "lastSyncAt": "2025-01-15T10:31:02Z"
    },
    "embedding": {
      "available": true,
      "pendingDocCount": 0,
      "running": false,
      "nextRunAt": null,
      "lastRunAt": 1736937062000,
      "lastResult": {
        "embedded": 12,
        "errors": 0
      }
    },
    "events": {
      "connectedClients": 2,
      "retryMs": 2000
    }
  },
  "bootstrap": {
    "runtime": {
      "kind": "bun",
      "strategy": "manual-install-beta",
      "currentVersion": "1.3.6",
      "requiredVersion": ">=1.4.1",
      "ready": true,
      "managedByApp": false,
      "summary": "This beta runs on Bun 1.3.6.",
      "detail": "Current beta installs still expect Bun to be present on the machine. Final desktop packaging work is separate."
    },
    "policy": {
      "offline": false,
      "allowDownload": true,
      "source": "default",
      "summary": "Models can auto-download on first use."
    },
    "cache": {
      "path": "/Users/you/Library/Caches/gno",
      "totalSizeBytes": 2147483648,
      "totalSizeLabel": "2.0 GB"
    },
    "models": {
      "activePresetId": "slim-tuned",
      "activePresetName": "GNO Slim Tuned (Default, ~1GB)",
      "estimatedFootprint": "~1GB",
      "downloading": false,
      "cachedCount": 4,
      "totalCount": 4,
      "summary": "GNO Slim Tuned (Default, ~1GB) is fully cached.",
      "entries": []
    }
  }
}
```

`vectorPartitions` (omitted when none exist) is the same list `gno status
--json` reports: `embeddingBacklog` and embedded counts use the partition with
`retrieval: true`, the one this server's queries read under retrieval's own
selection rule (`vectorRuntime`: `vectors`, `unavailable` with a reason, or
`unresolved` before its first query or embed), and every other partition appears with its `state`,
`owners` and `provenance`, so an incomplete shadow partition never reads as
lost embeddings. Search results from a runtime that cannot reproduce the stored
vectors fall back to lexical retrieval and carry a
`meta.warnings[].code: "vector_runtime_incompatible"` notice.

Each status request checks every configured collection folder, the same way
`gno status` does. While a folder is missing or unreadable, its collection
carries `rootError`, its documents stay indexed and counted, `healthy` is
false, and `health.checks` includes a `folder-access` warning that names the
collection and points to the Collections page:

```json
"rootError": {
  "code": "SOURCE_AVAILABILITY_UNKNOWN",
  "message": "Collection root is missing or unreadable (ENOENT: no such file or directory); indexed documents were kept"
}
```

The message never contains the folder path, so remote callers see the error
without the path. Both clear on the next request once the folder is back.

The activation object is identical to the `gno status --json`/doctor/Web model.
Lexical readiness is proven per collection; semantic availability remains
independent. A collection with no documents yet (`no_documents`, remediation
`gno update`) is informational: it keeps `activation.healthy` true and leaves the
`retrieval-activation` health check `ok`, whose summary names it. Connector entries are fingerprint-current persisted receipts only.
If `connectorProjection.truncated` is true, only the first 64 pairs are listed,
but every pair is still evaluated: `connectorProjection.omitted` counts the
unlisted pairs as `passed`, `failed`, `incomplete` or `notApplicable`, and the
connector health check is decided from all of them. A truncated projection
whose pairs all passed is healthy; a failed or pending pair beyond the list is
not. Status may perform a bounded local lexical proof on
a receipt miss, but it never starts connector children or remote inference.

`contentTypeBoost` is the live ranking configuration shared with CLI, MCP, and
SDK status. It exposes only rule IDs, normalized factors, and the full ranking
fingerprint; configured path prefixes remain private.

`chunking` reports the shared index-wide layout state. `configured` and
`applied` contain `maxTokens` and `overlapPercent`; `applied` is null for
empty/mixed layouts. `state` is `empty`, `legacy-default`, `current`, `pending`,
or `mixed`. `pendingDocuments` and `pendingMirrors` count active cached content
that needs rechunking. Source-refresh errors and embedding backlog are
independent. See [Chunking](CONFIGURATION.md#chunking).

`activePreset.name`, `bootstrap.models.estimatedFootprint`, and the footprint
text inside `bootstrap.models.summary` preserve legacy approximate labels from
the built-in preset name. They are not measurements of a clean download or the
current cache; use `bootstrap.cache.totalSizeBytes` for observed cache use.

### Verify Connector Retrieval

```http
POST /api/connectors/verify
Content-Type: application/json

{"connectorId":"cursor-mcp","collection":"notes"}
```

This is the explicit, read-only action that may start the configured local MCP
process. It requires a configured collection and returns a bounded verification
projection (`lexicalReady`, `connectorReady`, timestamp, and connector stage
only). `connectorReady` is true only when the explicit connector stage passes;
`lexicalReady` reports the prerequisite local proof separately. The proof checks
the tool list, `gno_status`, and a collection-scoped `gno_search`; it does not
edit client configuration. Skill-only targets return
`skipped/target_runtime_unverifiable` because file installation cannot prove
that the client loaded or executed the skill.

`onboarding.stage` is one of `add-collection`, `models`, `indexing`, or `ready`.

`health.checks` gives per-area status cards for folders, indexing, models,
vector runtime, and disk. When sqlite-vec cannot load, the `vector-runtime`
check preserves the loader error and recovery guidance while confirming that
BM25 remains available. Actions map to dashboard buttons such as add folder,
run sync, or download models.

`background` is the reliability block:

- `watcher` shows which collections are expected, actively watched, queued, syncing, or failed
- `embedding` reports pending/running background embedding state
- `events` reports current SSE clients and recommended reconnect retry

Concurrent requests for the same live server context share one in-flight status
build. Completed responses are not retained, so each later request still sees
fresh index and background state.

`bootstrap` is the install/runtime/model block:

- `runtime` explains the current beta runtime strategy and version
- `policy` explains whether models auto-download, stay offline, or require manual pull
- `cache` shows where models live and how much disk they use
- `models` shows active preset readiness role by role

**Example**:

```bash
curl http://localhost:3000/api/status | jq
```

---

### Resident Lifecycle Status

```http
GET /api/resident/status
```

Returns only the `resident-status@1.0` object shown under
`/api/status.resident`. The snapshot is safe for Web/Desktop/process-status
consumers: no config/data paths, token material, request queries, document
content, or caller/session identity. Detached `gno serve|daemon --status --json`
copies this object on a best-effort 500 ms listener read and returns
`resident:null` when that listener snapshot is unavailable.

While a background job is in trouble the object carries `backgroundIssues`
(absent otherwise): items with `job` (`embed`), `state` (`failing`, `parked`,
or `overrunning`), `consecutiveFailures`, and `runningSeconds` (set for an
overrunning pass). Error text stays in the resident log, never in this object.

```bash
curl http://127.0.0.1:3000/api/resident/status | jq
```

---

### Capabilities

```http
GET /api/capabilities
```

Returns available features based on loaded models, plus whether the caller is
a same-host client.

**Response**:

```json
{
  "bm25": true,
  "vector": true,
  "hybrid": true,
  "answer": true,
  "localClient": true
}
```

| Field         | Description                                   |
| :------------ | :-------------------------------------------- |
| `bm25`        | BM25 search (always true)                     |
| `vector`      | Vector search available                       |
| `hybrid`      | Hybrid search available                       |
| `answer`      | AI answer generation available                |
| `localClient` | Request judged to come from the server's host |

`localClient` is `true` only when all three hold: the socket peer address is
loopback (`127.0.0.0/8`, `::1`, or an IPv4-mapped form of either), the `Host`
header names a loopback host (`localhost`, `127.x.x.x`, or `[::1]`, with or
without a port), and the request carries no `Forwarded`, `Via`,
`X-Forwarded-For`, `X-Forwarded-Host`, or `X-Forwarded-Proto` header. Any
other combination yields `false`. Forwarding headers only ever make a client
remote, never local. A reverse proxy that adds forwarding headers (Caddy,
Apache `mod_proxy`, Tailscale `serve`), a plain port forwarder (non-loopback
`Host`), and a kernel-level redirect (non-loopback peer) all report `false`.
Two same-host setups are indistinguishable from a local client and report
`true`: an SSH tunnel to `localhost`, and a reverse proxy configured to
rewrite `Host` to loopback without adding forwarding headers (nginx's default
`proxy_pass` does exactly this; add `proxy_set_header X-Forwarded-For
$remote_addr;` or `proxy_set_header Host $host;` to make it read remote).
That is an accepted limit.

The web UI uses this field to decide whether host-local actions (Reveal,
`file://` Open original) are offered. The
[reveal endpoint](#reveal-document) enforces the same rule server-side.

---

### List Collections

```http
GET /api/collections
```

Each collection's root `path` reaches same-host callers only; a remote
caller's response omits it (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)).

**Response**:

```json
[
  {
    "name": "corpus",
    "path": "/home/you/docs/corpus",
    "pattern": "**/*",
    "include": [],
    "exclude": [
      ".git",
      "node_modules",
      ".venv",
      ".idea",
      "dist",
      "build",
      "__pycache__",
      ".DS_Store",
      "Thumbs.db"
    ],
    "effectiveModels": {
      "embed": "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf",
      "rerank": "hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf",
      "expand": "hf:guiltylemon/gno-expansion-slim-retrieval-v1/gno-expansion-auto-entity-lock-default-mix-lr95-f16.gguf",
      "gen": "hf:unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf"
    },
    "modelSources": {
      "embed": "preset",
      "rerank": "preset",
      "expand": "preset",
      "gen": "preset"
    },
    "activePresetId": "slim-tuned",
    "egressPolicy": {
      "schemaVersion": "1.0",
      "collection": "corpus",
      "configuredPolicy": null,
      "effectivePolicy": "local_only",
      "source": "config_default",
      "revision": 0,
      "version": "egress-policy-v1:ae29ee652c0380dc54c5db0449f3974780bf86f3d3dd4ba61ea5bc76eb6fd0f0"
    }
  }
]
```

`effectiveModels` and `modelSources` exist so clients can show inherited-vs-overridden collection model state without re-implementing preset resolution logic.
Each item also includes `egressPolicy`: configured/effective policy, provenance
source, durable monotonic `revision`, and a diagnostic version fingerprint.

---

### Collection Egress Policy

```http
GET /api/collections/:name/egress-policy
PUT /api/collections/:name/egress-policy
POST /api/egress/check
```

`PUT` accepts `{ "policy": "local_only|lan|remote" }`. A relaxation additionally
requires:

```json
{
  "confirmation": {
    "collection": "private-notes",
    "currentPolicy": "local_only",
    "currentRevision": 7,
    "targetPolicy": "remote",
    "acknowledged": true
  }
}
```

The durable revision and all confirmation fields must match the current locked
config state. A confirmation cannot be replayed or reused for another
collection or target. Successful policy changes sync config and DB projection,
rotate the authorization epoch, close resident MCP sessions, and invalidate
queued work. Older active responses fail with a content-free
`EGRESS_POLICY_CHANGED` retry result before protected bytes are emitted.
`POST /api/egress/check` accepts exact `collections`, `action`,
`destinationZone`, `caller`, and `contentClass`; optional
`partialResults: "explicit"` returns allowed and omitted collections with
disclosure. An explicit collection scope must contain 1–64 unique canonical
collection names. Unknown collections return stable `VALIDATION` without
revealing configured paths. Omit `collections` to check every configured
collection. The endpoint performs no protected action.

Content-free local audit controls:

```http
GET    /api/egress/audits
GET    /api/egress/audits/status
GET    /api/egress/audits/:auditId
DELETE /api/egress/audits/:auditId
DELETE /api/egress/audits
```

Listing is newest-first with an opaque cursor. Deletion/purge returns exact
counts and physical cleanup status.

---

### Add Collection

```http
POST /api/collections
```

Add a folder to the index as a new collection. Starts background indexing job.

**Request Body**:

```json
{
  "path": "/Users/you/notes",
  "name": "notes",
  "pattern": "**/*.md",
  "include": "docs/**",
  "exclude": "node_modules/**",
  "gitPull": false
}
```

| Field     | Type    | Required | Description                                 |
| :-------- | :------ | :------- | :------------------------------------------ |
| `path`    | string  | Yes      | Absolute path to folder                     |
| `name`    | string  | No       | Collection name (defaults to folder name)   |
| `pattern` | string  | No       | Glob pattern for files (default: `**/*.md`) |
| `include` | string  | No       | Additional include patterns                 |
| `exclude` | string  | No       | Exclude patterns                            |
| `gitPull` | boolean | No       | Run `git pull` before indexing              |

**Response** (202 Accepted):

```json
{
  "jobId": "550e8400-e29b-41d4-a716-446655440000",
  "collection": {
    "name": "notes",
    "path": "/Users/you/notes"
  }
}
```

**Errors**:

| Code             | Status | Description                    |
| :--------------- | :----- | :----------------------------- |
| `VALIDATION`     | 400    | Missing or invalid path        |
| `PATH_NOT_FOUND` | 400    | Path does not exist            |
| `DUPLICATE`      | 409    | Collection name already exists |
| `CONFLICT`       | 409    | Another job is running         |

**Example**:

```bash
curl -X POST http://localhost:3000/api/collections \
  -H "Content-Type: application/json" \
  -d '{"path": "/Users/you/notes", "name": "notes"}'
```

---

### Delete Collection

```http
DELETE /api/collections/:name
```

Remove a collection from the config and delete its documents from the index. Content, chunks and vectors stay until `gno cleanup`.

**Response**:

```json
{
  "success": true,
  "collection": "notes",
  "note": "Collection removed from config and its documents deleted from the index. Content, chunks and vectors stay until gno cleanup."
}
```

**Errors**:

| Code             | Status | Description                       |
| :--------------- | :----- | :-------------------------------- |
| `NOT_FOUND`      | 404    | Collection does not exist         |
| `HAS_REFERENCES` | 400    | Collection has context references |

**Example**:

```bash
curl -X DELETE http://localhost:3000/api/collections/notes
```

---

### Update Collection Model Overrides

```http
PATCH /api/collections/:name
```

Update per-collection model overrides without changing the global active preset.

**Request Body**:

```json
{
  "models": {
    "embed": "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf",
    "rerank": null
  }
}
```

Rules:

- omitted roles are left unchanged
- string values set/replace one override
- `null` clears one override and returns that role to preset inheritance

**Response**:

```json
{
  "success": true,
  "collection": {
    "name": "notes",
    "path": "/Users/you/notes",
    "models": {
      "embed": "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf"
    },
    "effectiveModels": {
      "embed": "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf",
      "rerank": "hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf",
      "expand": "hf:guiltylemon/gno-expansion-slim-retrieval-v1/gno-expansion-auto-entity-lock-default-mix-lr95-f16.gguf",
      "gen": "hf:unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf"
    },
    "modelSources": {
      "embed": "override",
      "rerank": "preset",
      "expand": "preset",
      "gen": "preset"
    },
    "activePresetId": "slim-tuned"
  }
}
```

**Errors**:

| Code         | Status | Description                        |
| :----------- | :----- | :--------------------------------- |
| `VALIDATION` | 400    | Invalid body or invalid role value |
| `NOT_FOUND`  | 404    | Collection does not exist          |

**Example**:

```bash
curl -X PATCH http://localhost:3000/api/collections/notes \
  -H "Content-Type: application/json" \
  -d '{"models":{"embed":"hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf"}}'
```

---

### Clear Collection Embeddings

```http
POST /api/collections/:name/embeddings/clear
```

Clear embeddings for one collection.

**Request Body**:

```json
{
  "mode": "stale"
}
```

Modes:

- `stale` - remove embeddings for models other than the active embed model for that collection
- `all` - remove all embeddings for that collection

**Response**:

```json
{
  "success": true,
  "stats": {
    "collection": "notes",
    "mode": "stale",
    "deletedVectors": 24,
    "deletedModels": ["hf:old/model.gguf"],
    "protectedSharedVectors": 3
  },
  "note": "Some shared vectors were retained because other active collections still use the same content."
}
```

If `mode` is `all`, the response note points users to `gno embed --collection <name>`.

---

### Sync / Re-index

```http
POST /api/sync
```

Trigger re-indexing of all collections or a specific one.

Successful sync updates graph references affected by changed targets, including
incoming references from other collections and previously unresolved links.
Missing, stale, or interrupted graph state triggers a full reconciliation.
An unchanged sync with current graph state skips graph projection.

An identical file restored at the same path becomes active on its next successful
sync. Activation and one `reactivate` change with unchanged source and mirror
hashes commit together. Another unchanged sync emits no change. Existing exact-input vectors are retained;
changed titles, content, or model identity require matching embedding coverage for
the current document owner. With verified variant identity, semantic results
remain owner-specific even when documents share a canonical mirror.

**Note**: After sync completes, embeddings are automatically generated for any new/updated chunks (debounced, runs in background).

**Request Body**:

```json
{
  "collection": "notes",
  "gitPull": false,
  "paths": ["meeting-notes.md", "projects/plan.md"]
}
```

| Field        | Type     | Required | Description                                                                                                                                                     |
| :----------- | :------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collection` | string   | No       | Specific collection to sync (case-insensitive)                                                                                                                  |
| `gitPull`    | boolean  | No       | Run `git pull` before sync                                                                                                                                      |
| `paths`      | string[] | No       | Re-read only these files of `collection` (1-256 files, relative to its root, or absolute inside it; not directories). Requires `collection`; not with `gitPull` |

**Response** (202 Accepted):

```json
{
  "jobId": "550e8400-e29b-41d4-a716-446655440000",
  "status": "queued"
}
```

`status` is `running` when the sync starts at once, or `queued` when another
job is running or waiting. A sync that arrives while one for the same
collection waits joins it and returns the same `jobId`, so many requests cause
at most one more pass: listed files are added to it, and a whole-collection
sync widens it to the whole collection. `GET /api/jobs/:id` reports `queued`
until the pass starts, plus its `scope` (`collection`, and `paths` or `null`
for the whole collection). A listed file that no longer exists is removed from
the index.

**Errors**:

| Status | Code           | When                                                                                                                      |
| :----- | :------------- | :------------------------------------------------------------------------------------------------------------------------ |
| 400    | `VALIDATION`   | Bad body, empty `paths` or more than 256, `paths` without `collection` or with `gitPull`                                  |
| 400    | `INVALID_PATH` | A path is a directory, is outside the collection root (including through a symlink), or the collection's rules exclude it |
| 409    | `CONFLICT`     | Another process holds the index write lease when the sync would start at once                                             |
| 429    | `QUEUE_FULL`   | Too many distinct syncs are already waiting; retry after the running job finishes                                         |

**Example**:

```bash
# Sync all collections
curl -X POST http://localhost:3000/api/sync

# Sync specific collection
curl -X POST http://localhost:3000/api/sync \
  -H "Content-Type: application/json" \
  -d '{"collection": "notes"}'

# Re-read two files only
curl -X POST http://localhost:3000/api/sync \
  -H "Content-Type: application/json" \
  -d '{"collection": "notes", "paths": ["a.md", "sub/b.md"]}'
```

---

### Job Status

```http
GET /api/jobs/:id
```

Poll the status of a background job (indexing, sync).

**Response** (running):

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "add",
  "status": "running",
  "createdAt": 1704067200000
}
```

**Response** (completed):

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "sync",
  "status": "completed",
  "createdAt": 1704067200000,
  "result": {
    "collections": [
      {
        "collection": "notes",
        "filesProcessed": 42,
        "filesAdded": 5,
        "filesUpdated": 3,
        "filesUnchanged": 34,
        "filesErrored": 0,
        "filesSkipped": 0,
        "durationMs": 1250
      }
    ],
    "totalDurationMs": 1250,
    "totalFilesProcessed": 42,
    "totalFilesAdded": 5,
    "totalFilesUpdated": 3,
    "totalFilesErrored": 0,
    "totalFilesSkipped": 0
  }
}
```

**Response** (failed):

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "add",
  "status": "failed",
  "createdAt": 1704067200000,
  "error": "Permission denied: /private/folder"
}
```

| Status      | Description               |
| :---------- | :------------------------ |
| `running`   | Job in progress           |
| `completed` | Job finished successfully |
| `failed`    | Job failed with error     |

**Example**:

```bash
# Poll until complete
JOB_ID="550e8400-e29b-41d4-a716-446655440000"
while true; do
  STATUS=$(curl -s "http://localhost:3000/api/jobs/$JOB_ID" | jq -r '.status')
  echo "Status: $STATUS"
  [ "$STATUS" != "running" ] && break
  sleep 1
done
```

---

### Active Job

```http
GET /api/jobs/active
```

Return the current active background job in structured form, or `null` when the
server is idle.

**Response** (idle):

```json
{
  "activeJob": null
}
```

**Response** (running):

```json
{
  "activeJob": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "type": "sync",
    "status": "running",
    "createdAt": 1704067200000
  }
}
```

Use this when a client needs the active job id without scraping it out of a
`409 CONFLICT` message.

---

### List Typed Metadata

```http
GET /api/metadata?collection=notes&values=20
```

Returns `{ collection, documents, documentsWithMetadata, keys }`; each key has
`key`, `types`, `documents`, `values` (`{ value, documents }`) and
`valuesTruncated`. `values` must be 1-100 (default 10); anything else returns
`400 VALIDATION`.

---

### List Tags

```http
GET /api/tags?collection=notes&prefix=project
```

List all tags with document counts.

**Query Parameters**:

| Param        | Type   | Default | Description                         |
| :----------- | :----- | :------ | :---------------------------------- |
| `collection` | string | —       | Filter by collection name           |
| `prefix`     | string | —       | Filter by tag prefix (hierarchical) |

**Response**:

```json
{
  "tags": [
    { "tag": "work", "count": 15 },
    { "tag": "project/alpha", "count": 8 },
    { "tag": "urgent", "count": 3 }
  ],
  "meta": {
    "total": 3,
    "collection": "notes",
    "prefix": "project"
  }
}
```

**Example**:

```bash
# All tags
curl http://localhost:3000/api/tags | jq

# Tags in collection
curl "http://localhost:3000/api/tags?collection=notes" | jq

# Tags with prefix
curl "http://localhost:3000/api/tags?prefix=project" | jq
```

---

### List Documents

```http
GET /api/docs?collection=notes&limit=20&offset=0&tagsAll=work&tagsAny=urgent,meeting&sortField=published_at&sortOrder=desc
```

**Query Parameters**:

| Param        | Type   | Default  | Description                          |
| :----------- | :----- | :------- | :----------------------------------- |
| `collection` | string | —        | Filter by collection name            |
| `limit`      | number | 20       | Results per page (max 100)           |
| `offset`     | number | 0        | Pagination offset                    |
| `tagsAll`    | string | —        | Comma-separated tags (must have ALL) |
| `tagsAny`    | string | —        | Comma-separated tags (must have ANY) |
| `sortField`  | string | modified | `modified` or frontmatter date key   |
| `sortOrder`  | string | desc     | `asc` or `desc`                      |

**Response**:

```json
{
  "documents": [
    {
      "docid": "#0e3978ba",
      "uri": "gno://corpus/de/deployment-anleitung.md",
      "title": "Deployment-Anleitung",
      "collection": "corpus",
      "relPath": "de/deployment-anleitung.md",
      "sourceExt": ".md",
      "sourceMime": "text/markdown",
      "updatedAt": "2026-08-30 12:04:41"
    },
    {
      "docid": "#804c26f5",
      "uri": "gno://corpus/de/fehlerbehandlung.md",
      "title": "Fehlerbehandlung und Logging",
      "collection": "corpus",
      "relPath": "de/fehlerbehandlung.md",
      "sourceExt": ".md",
      "sourceMime": "text/markdown",
      "updatedAt": "2026-08-30 12:04:41"
    }
  ],
  "total": 9,
  "limit": 2,
  "offset": 0,
  "pathPrefix": "",
  "directChildrenOnly": false,
  "availableDateFields": [],
  "sortField": "modified",
  "sortOrder": "desc"
}
```

**Example**:

```bash
curl "http://localhost:3000/api/docs?collection=notes&limit=10" | jq
```

---

### Get Document

```http
GET /api/doc?uri=gno://notes/projects/readme.md
```

This is the **REST** document endpoint (JSON body). It is not the Web UI page
URL. The frozen Web UI deep-link template, stable across releases, is:

```text
{serveUrl}/doc?uri=<encodeURIComponent(uri)>
```

Optional section fragment: `#anchor`. Unknown URIs are handled by the Web UI
not-found path on `/doc`; they do not produce a CLI error. See
[Document deep links](./WEB-UI.md#document-deep-links).

**Query Parameters**:

| Param | Type   | Required | Description  |
| :---- | :----- | :------- | :----------- |
| `uri` | string | Yes      | Document URI |

**Response**:

````json
{
  "docid": "#9a856271",
  "uri": "gno://corpus/en/api-reference.md",
  "title": "REST API Reference",
  "content": "# REST API Reference\n\nComplete API documentation for the data processing service.\n\n## Authentication\n\nAll API requests require Bearer token authentication:\n\n```bash\ncurl -H \"Authorization: Bearer $TOKEN\" https://api.example.com/v1/data\n```\n\n...",
  "contentAvailable": true,
  "collection": "corpus",
  "relPath": "en/api-reference.md",
  "tags": [],
  "source": {
    "absPath": "/home/you/docs/corpus/en/api-reference.md",
    "relPath": "en/api-reference.md",
    "mime": "text/markdown",
    "ext": ".md",
    "modifiedAt": "2026-08-15T13:19:21.428Z",
    "sizeBytes": 2299,
    "sourceHash": "9a8562714b7bba0f1172dc0c44721cb4800cc8759dc8b6166c74ec2fb9dee11e"
  },
  "capabilities": {
    "editable": true,
    "tagsEditable": true,
    "tagsWriteback": true,
    "canCreateEditableCopy": false,
    "mode": "editable"
  }
}
````

`source.absPath` is present only for a same-host caller; a remote caller
opens the document by `uri` (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)).

For converted source formats such as PDF or DOCX, `capabilities.editable` is `false` and `capabilities.canCreateEditableCopy` is `true`. Those documents remain viewable/searchable, but GNO will not write converted markdown back into the original binary source file.

Logical records derived from JSONL, mail, calendar, transcript, or browser
exports are also read-only. Their top-level `relPath` and `source.relPath`
identify the real export container while the `uri` identifies the virtual
record. These responses additionally include a bounded `record` object:

```json
{
  "record": {
    "recordKey": "a1b2...",
    "sourceLocator": "lines:1-3",
    "anchors": [
      {
        "kind": "timestamp",
        "value": "00:01.000",
        "endValue": "00:03.000"
      }
    ],
    "adapter": {
      "id": "adapter/transcript",
      "version": "1.0.0",
      "fingerprint": "b3c4..."
    },
    "author": "Ada",
    "participants": ["Ada"],
    "sessionId": "session-7"
  },
  "capabilities": {
    "editable": false,
    "mode": "read_only"
  }
}
```

Regenerate or edit the source export to change a logical record; GNO never
writes through its reserved virtual-record path.

**Example**:

```bash
curl "http://localhost:3000/api/doc?uri=gno://notes/readme.md" | jq '.content'
```

To attach this explicit read to an open search/query receipt, send the
`X-GNO-Trace-ID` response header from the earlier request. The response echoes
the same header after exact full-document `get` and `open` spans are recorded.

---

### Get Document Asset

```http
GET /api/doc-asset?uri=gno://notes/papers/spec.pdf&path=spec.pdf
```

Streams the **original source file bytes** for an indexed document, rather than
its converted text. The Web UI uses it to feed the native PDF viewer, to serve
"Download original", and, for a client the server judges remote (see
[`localClient`](#capabilities)), as the inline "Open original" target. `HEAD`
is supported and returns the identical headers with an empty body; the PDF
viewer sends one `HEAD` per document load and uses the `Content-Length` to pick
its transport (a single GET under 8 MB, 1 MB `Range` requests at or above).

**Query Parameters**:

| Param  | Type   | Required    | Description                                                                                  |
| :----- | :----- | :---------- | :------------------------------------------------------------------------------------------- |
| `path` | string | Yes         | Absolute path inside a configured collection, or a path relative to the document's directory |
| `uri`  | string | Conditional | Document URI. Required whenever `path` is relative; ignored when `path` is absolute          |

A relative `path` is resolved against `dirname()` of the file that `uri`
resolves to, then re-checked for containment inside that collection's root. An
absolute `path` must resolve inside one of the configured collection roots.

**Response**: raw file bytes (not JSON), with:

| Header                | Value                                                              |
| :-------------------- | :----------------------------------------------------------------- |
| `Content-Type`        | Detected file type, else `application/octet-stream`                |
| `Content-Length`      | Full size, or the slice length on a `206`                          |
| `Accept-Ranges`       | `bytes`                                                            |
| `Content-Disposition` | `inline; filename*=UTF-8''<encoded basename>`                      |
| `Cache-Control`       | `private, max-age=0, must-revalidate`                              |
| `ETag`                | Strong validator derived from file size and modification time      |
| `Content-Range`       | On `206`: `bytes <start>-<end>/<size>`; on `416`: `bytes */<size>` |

The browser revalidates on every open and reuses its cached bytes when the
file is unchanged: send `If-None-Match` with the stored `ETag` and a matching
value answers `304 Not Modified` with an empty body (carrying `ETag`,
`Cache-Control`, and `Accept-Ranges`). The conditional check runs before
`Range` handling, so a ranged request with a matching validator also gets
`304`; a mismatched validator serves the requested bytes normally (`200` or
`206`). A file that changes within the same millisecond while keeping the same size is
an accepted limit of an mtime-based validator.

**Status Codes**:

| Status | Meaning                                                                                  |
| :----- | :--------------------------------------------------------------------------------------- |
| `200`  | Full body (no `Range` header sent)                                                       |
| `206`  | Single byte range satisfied                                                              |
| `304`  | `If-None-Match` matched the current `ETag`; empty body                                   |
| `400`  | `VALIDATION` — `path` missing, or `path` relative with no `uri`                          |
| `403`  | `FORBIDDEN` — path escapes the collection root, or is outside all collections            |
| `404`  | `NOT_FOUND` — document, resolved document path, or file on disk not found                |
| `416`  | Unsatisfiable range, or a multi-range request (multi-range is intentionally unsupported) |

**Examples**:

```bash
# Full file
curl "http://localhost:3000/api/doc-asset?uri=gno://notes/papers/spec.pdf&path=spec.pdf" \
  --output spec.pdf

# First 1024 bytes (206 Partial Content)
curl -i -H "Range: bytes=0-1023" \
  "http://localhost:3000/api/doc-asset?uri=gno://notes/papers/spec.pdf&path=spec.pdf"

# Size probe without a body
curl -I "http://localhost:3000/api/doc-asset?uri=gno://notes/papers/spec.pdf&path=spec.pdf"

# Revalidate a cached copy (304 when unchanged)
curl -i -H 'If-None-Match: "1a2b-19c0ffee"' \
  "http://localhost:3000/api/doc-asset?uri=gno://notes/papers/spec.pdf&path=spec.pdf"
```

---

### Web UI Static Assets

The production Web UI is served as an entry HTML page plus hashed chunks
(`/chunk-<hash>.js`, `/chunk-<hash>.css`). Chunk names change whenever their
content does, so they carry `Cache-Control: public, max-age=31536000,
immutable` and are delivered gzip-encoded (`Content-Encoding: gzip`,
`Vary: Accept-Encoding`, `Content-Length` of the encoded body) to any client
whose `Accept-Encoding` lists gzip. A client without gzip acceptance receives
the identity bytes with the same cache headers. The entry HTML keeps its
existing headers (no long-lived cache), so a reload picks up a new snapshot.

```bash
curl -I -H "Accept-Encoding: gzip" http://localhost:3000/chunk-<hash>.js
```

---

### PDF.js Vendor Assets

```http
GET /vendor/pdfjs/pdf.worker.min.mjs
GET /vendor/pdfjs/cmaps/:file
GET /vendor/pdfjs/standard_fonts/:file
```

Serves the pinned `pdfjs-dist` worker, character maps, and standard fonts
**same-origin from the installed package** — GNO never loads PDF.js assets from
a CDN, which is what keeps `worker-src 'self'` and the offline-first guarantee
intact. `GET` and `HEAD` only.

`:file` is a single path segment; `cmaps` accepts `.bcmap` and
`standard_fonts` accepts `.pfb` / `.ttf`. Every resolved path is verified to
live inside the real `pdfjs-dist` package directory, so traversal attempts and
unknown subpaths return `404` rather than escaping it.

| Status | Meaning                                                            |
| :----- | :----------------------------------------------------------------- |
| `200`  | Asset bytes, `Cache-Control: public, max-age=31536000, immutable`  |
| `404`  | `NOT_FOUND` — unknown asset, rejected filename, or missing install |
| `405`  | `METHOD_NOT_ALLOWED` — any method other than `GET` or `HEAD`       |

```bash
curl -I http://localhost:3000/vendor/pdfjs/pdf.worker.min.mjs
```

---

### Document Autocomplete

```http
GET /api/docs/autocomplete?query=auth&collection=notes&limit=8
```

Returns lightweight document suggestions for title/path-driven UIs such as wiki-link autocomplete and the quick switcher.

---

### Document Events

```http
GET /api/events
```

Server-sent event stream used by the Web UI to refresh document/search state
after local edits and external file changes. It also carries opt-in,
metadata-only saved Capsule notifications:

```text
event: capsule-reverified
data: {"type":"capsule-reverified","registrationId":"capsule-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","capsuleId":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","operationStatus":"completed","affectedQuestionState":"affected","changedAt":"2026-07-23T12:00:00.000Z"}
```

The event is emitted only after the canonical verification receipt or separate
operation failure has committed. It never includes a question, file path, URI,
hash, passage, Capsule body, receipt body, credential, or source content.
Event data uses the closed `capsule-reverified-event.schema.json` contract.
Saved-Capsule registration management remains CLI-only.

Each event stream is bound to the collection-policy authorization epoch
admitted when it connects. GNO rechecks that epoch before every document event
and heartbeat. After policy rotation, the stream suppresses document URI,
collection, and relative-path metadata, sends a content-free
`EGRESS_POLICY_CHANGED` retry event, closes, and unsubscribes.

---

### Document Sections

```http
GET /api/doc/:id/sections
GET /api/doc/by-uri/sections?uri=gno%3A%2F%2Fnotes%2Fpilot.md
```

Returns the document's headings in order as
`{ "sections": [ { "anchor", "level", "line", "title" }, ... ] }`.

Pass the URL-encoded document URI to select the exact note when document IDs
collide. A nonblank `uri` takes precedence over `:id`. An unknown URI returns
404 without falling back to the ID. With an absent or blank `uri`, the server
looks up `:id` as a document ID.

### Create Section Target

```http
POST /api/doc/:id/section-targets
Content-Type: application/json

{ "anchor": "setup" }
```

Create a bounded, versioned `SectionTargetV1` for one heading. Provide exactly
one selector: `anchor` **or** `line` (1-based heading line). The canonical
document URI always comes from the resolved stored document — never from the
caller.

**Response** (`section-target-create-result.schema.json`):

```json
{
  "uri": "gno://notes/pilot.md",
  "target": {
    "schemaVersion": "1",
    "document": { "uri": "gno://notes/pilot.md" },
    "anchor": "setup",
    "headingPath": ["Guide", "Setup"],
    "occurrence": 1,
    "quote": {
      "exact": "Install Bun first.",
      "prefix": "\n\n",
      "suffix": "\n"
    },
    "sourceFingerprint": "…64-char sha256…",
    "hints": { "line": 3, "startOffset": 20, "endOffset": 38 }
  }
}
```

Validation failures (missing/both selectors, malformed JSON, oversized body)
return `400`. Unknown section → `404`. Faithful target that cannot fit bounds →
`422`. Stored canonical document URI that exceeds transport `uri` maxLength
(`1024`) → `422` `VALIDATION` before target creation (never truncated).

### Resolve Section Target

```http
POST /api/doc/:id/section-targets/resolve
Content-Type: application/json

{ "target": { "schemaVersion": "1", "...": "…" } }
```

Conservatively resolve a previously created target against the stored document.
Statuses: `exact`, `recovered`, `ambiguous`, `stale`, `missing`. A URI mismatch
between the target and the stored document yields `missing` with
`diagnostics.reason: "document_uri_mismatch"`.

Navigable (`exact` / `recovered`) responses include `citation` with canonical
`uri`, current `anchor`/`title`, inclusive `lineStart`/`lineEnd`, and
`sourceFingerprint`. Non-navigable responses omit `citation` and any navigation
fields. If a navigable citation cannot fit transport bounds without truncating
identity, the result becomes non-navigable `stale` with
`diagnostics.reason: "citation_exceeds_transport_bounds"`. If the stored
canonical document URI itself exceeds transport `uri` maxLength, resolve returns
`422` `VALIDATION` before projection (top-level `uri` is not truncated; citation
fail-closed does not repair it). Ambiguous/stale candidate lists are filtered to
schema bounds (no identity truncation), capped at 32 items, and report
`candidateCount` / `candidatesTruncated`.

**Response** (`section-target-resolve-result.schema.json`):

```json
{
  "uri": "gno://notes/pilot.md",
  "status": "exact",
  "currentFingerprint": "…",
  "target": { "schemaVersion": "1" },
  "diagnostics": {},
  "citation": {
    "uri": "gno://notes/pilot.md",
    "anchor": "setup",
    "title": "Setup",
    "lineStart": 3,
    "lineEnd": 6,
    "sourceFingerprint": "…"
  }
}
```

Human Web UI copy-link uses readable `#anchor` fragments only. Optional UI
citation links add a bounded versioned `st` query param for local recovery;
they must not be treated as a public sharing format. Agents should prefer
`gno_section` / REST create+resolve over scraping `st` from URLs.

---

### Get Document Links

```http
GET /api/doc/:id/links?type=wiki
```

Get outgoing links from a document (wiki links and markdown links).

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Query Parameters**:

| Param  | Type   | Default | Description                               |
| :----- | :----- | :------ | :---------------------------------------- |
| `type` | string | —       | Filter by link type: `wiki` or `markdown` |

**Response**:

```json
{
  "links": [
    {
      "targetRef": "Other Note",
      "targetRefNorm": "other note",
      "linkType": "wiki",
      "startLine": 5,
      "startCol": 1,
      "endLine": 5,
      "endCol": 17,
      "source": "parsed",
      "resolved": true,
      "resolvedDocid": "#def456",
      "resolvedUri": "gno://notes/other.md",
      "resolvedTitle": "Other Note"
    },
    {
      "targetRef": "./related.md",
      "targetRefNorm": "related.md",
      "targetAnchor": "section",
      "linkType": "markdown",
      "linkText": "see related",
      "startLine": 10,
      "startCol": 1,
      "endLine": 10,
      "endCol": 30,
      "source": "parsed"
    }
  ],
  "meta": {
    "docid": "#abc123",
    "totalLinks": 2,
    "resolvedCount": 1,
    "resolutionAvailable": true,
    "typeFilter": "wiki"
  }
}
```

| Field                | Description                                                                                          |
| :------------------- | :--------------------------------------------------------------------------------------------------- |
| `targetRef`          | Target path or wiki name                                                                             |
| `linkType`           | `wiki` ([[Name]]) or `markdown` ([](path))                                                           |
| `targetAnchor`       | Fragment/anchor without #                                                                            |
| `linkText`           | Display text of the link                                                                             |
| `source`             | `parsed`, `user`, or `suggested`                                                                     |
| `resolved`           | Whether target doc exists in index                                                                   |
| `resolvedDocid`      | Docid of resolved target (if found)                                                                  |
| `resolvedUri`        | URI of resolved target (if found)                                                                    |
| `resolvedTitle`      | Title of resolved target (if found)                                                                  |
| `resolvedCollection` | Collection of resolved target (if found); can differ from the linking document's in a link workspace |

Resolution fields are only included when `meta.resolutionAvailable` is true.

| Meta Field            | Description                           |
| :-------------------- | :------------------------------------ |
| `resolvedCount`       | Number of links resolved              |
| `resolutionAvailable` | Whether resolution completed normally |

**Example**:

```bash
# All links
curl "http://localhost:3000/api/doc/%23abc123/links" | jq

# Only wiki links
curl "http://localhost:3000/api/doc/%23abc123/links?type=wiki" | jq
```

---

### Get Document Backlinks

```http
GET /api/doc/:id/backlinks
```

Get documents that link TO this document.

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Response**:

```json
{
  "backlinks": [
    {
      "sourceDocid": "#def456",
      "sourceUri": "gno://notes/source.md",
      "sourceTitle": "Source Document",
      "linkText": "see also",
      "startLine": 10,
      "startCol": 5
    }
  ],
  "meta": {
    "docid": "#abc123",
    "totalBacklinks": 1
  }
}
```

| Field              | Description                                                                          |
| :----------------- | :----------------------------------------------------------------------------------- |
| `sourceDocid`      | Docid of the linking document                                                        |
| `sourceUri`        | URI of the linking document                                                          |
| `sourceTitle`      | Title of the linking document                                                        |
| `sourceCollection` | Collection of the linking document; can differ from the target's in a link workspace |
| `linkText`         | Display text of the link                                                             |
| `startLine`        | Line number where link appears                                                       |

**Example**:

```bash
curl "http://localhost:3000/api/doc/%23abc123/backlinks" | jq
```

---

### Find Similar Documents

```http
GET /api/doc/:id/similar?limit=5&threshold=0.7&crossCollection=true
```

Find semantically similar documents using vector embeddings. Uses the stored
embedding of the doc's first chunk (the lowest-seq chunk with a current
embedding), the same source vector as `gno similar` and MCP `gno_similar`, so
scores match.

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Query Parameters**:

| Param             | Type    | Default | Description                   |
| :---------------- | :------ | :------ | :---------------------------- |
| `limit`           | number  | 5       | Max results (1-20)            |
| `threshold`       | number  | 0.5     | Min similarity score (0-1)    |
| `crossCollection` | boolean | false   | Search across all collections |

**Response**:

```json
{
  "similar": [
    {
      "docid": "#def456",
      "uri": "gno://notes/similar.md",
      "title": "Similar Note",
      "collection": "notes",
      "score": 0.85
    },
    {
      "docid": "#ghi789",
      "uri": "gno://notes/related.md",
      "score": 0.72
    }
  ],
  "meta": {
    "docid": "#abc123",
    "totalResults": 2,
    "threshold": 0.7,
    "crossCollection": true
  }
}
```

| Field   | Description                                   |
| :------ | :-------------------------------------------- |
| `score` | Similarity score (0-1, higher = more similar) |

**Errors**:

| Code          | Status | Description                                  |
| :------------ | :----- | :------------------------------------------- |
| `NOT_FOUND`   | 404    | Document not found                           |
| `UNAVAILABLE` | 503    | Vector search not available. Run `gno embed` |

**Example**:

```bash
# Find similar docs in same collection
curl "http://localhost:3000/api/doc/%23abc123/similar?limit=10" | jq

# Find similar across all collections
curl "http://localhost:3000/api/doc/%23abc123/similar?crossCollection=true&threshold=0.6" | jq
```

---

### Get Knowledge Graph

```http
GET /api/graph
```

Returns a knowledge graph of document links (wiki links, markdown links, and optionally similarity edges).

**Query Parameters**:

| Param            | Type    | Default | Description                       |
| :--------------- | :------ | :------ | :-------------------------------- |
| `collection`     | string  | -       | Filter to single collection       |
| `limit`          | number  | 2000    | Max nodes (1-5000)                |
| `edgeLimit`      | number  | 10000   | Max edges (1-50000)               |
| `includeSimilar` | boolean | false   | Include similarity edges          |
| `threshold`      | number  | 0.7     | Similarity threshold (0-1)        |
| `linkedOnly`     | boolean | true    | Exclude isolated nodes (no links) |
| `similarTopK`    | number  | 5       | Similar docs per node (1-20)      |

> **Note**: When `collection` is specified, nodes are limited to that collection and edges are drawn only between those nodes, but node `degree` may reflect links to documents outside the filtered view.
> **Note**: Similarity edges use each document's first-chunk embedding, the same source vector as `/api/doc/:id/similar`.

**Response**:

```json
{
  "nodes": [
    {
      "id": "#abc123",
      "uri": "gno://notes/readme.md",
      "title": "Project README",
      "collection": "notes",
      "relPath": "readme.md",
      "degree": 5,
      "communityId": "c1"
    }
  ],
  "links": [
    {
      "source": "#abc123",
      "target": "#def456",
      "type": "wiki",
      "weight": 1
    },
    {
      "source": "#abc123",
      "target": "#ghi789",
      "type": "similar",
      "weight": 0.85,
      "confidence": "similarity",
      "audit": { "resolution": "similarity", "score": 0.85 }
    }
  ],
  "report": {
    "hubs": [
      {
        "id": "#abc123",
        "uri": "gno://notes/readme.md",
        "title": "Project README",
        "collection": "notes",
        "relPath": "readme.md",
        "degree": 5
      }
    ],
    "bridgeCandidates": [],
    "isolated": { "total": 3, "examples": [] },
    "unresolvedLinks": {
      "total": 2,
      "byType": { "wiki": 2, "markdown": 0 }
    },
    "edgeTypes": { "wiki": 55, "markdown": 12, "similar": 0 },
    "edgeConfidence": {
      "explicit": 60,
      "inferred": 6,
      "ambiguous": 1,
      "similarity": 0
    },
    "audit": { "inferredEdges": 6, "ambiguousEdges": 1, "similarityEdges": 0 },
    "communities": {
      "total": 2,
      "algorithm": "deterministic-label-propagation",
      "skipped": false,
      "assignments": { "#abc123": "c1" },
      "top": [
        {
          "id": "c1",
          "label": "Project README",
          "size": 12,
          "edgeCount": 18,
          "density": 0.27,
          "topNodes": []
        }
      ]
    }
  },
  "meta": {
    "collection": null,
    "nodeLimit": 2000,
    "edgeLimit": 10000,
    "totalNodes": 42,
    "totalEdges": 67,
    "totalEdgesUnresolved": 0,
    "returnedNodes": 42,
    "returnedEdges": 67,
    "truncated": false,
    "linkedOnly": true,
    "includedSimilar": false,
    "similarAvailable": true,
    "similarTopK": 5,
    "similarTruncatedByComputeBudget": false,
    "warnings": []
  }
}
```

| Field                     | Description                                                                            |
| :------------------------ | :------------------------------------------------------------------------------------- |
| `nodes[].id`              | Document ID (hash)                                                                     |
| `nodes[].uri`             | Virtual URI                                                                            |
| `nodes[].title`           | Document title                                                                         |
| `nodes[].collection`      | Source collection                                                                      |
| `nodes[].relPath`         | Relative path in collection                                                            |
| `nodes[].degree`          | Number of connections (in + out)                                                       |
| `nodes[].communityId`     | Optional deterministic community id                                                    |
| `links[].source`          | Source node ID                                                                         |
| `links[].target`          | Target node ID                                                                         |
| `links[].type`            | Link type: `wiki`, `markdown`, or `similar`                                            |
| `links[].weight`          | Edge weight (count for links, score for similar)                                       |
| `links[].confidence`      | `explicit`, `inferred`, `ambiguous`, or `similarity`                                   |
| `links[].audit`           | Resolution metadata such as exact title/path, fallback, ambiguity, or similarity score |
| `report.communities`      | Deterministic cluster summary; skipped with warning for very large returned graphs     |
| `report.hubs`             | Highest-degree documents                                                               |
| `report.bridgeCandidates` | Documents with both incoming and outgoing links                                        |
| `report.isolated`         | Count and examples of documents with no links                                          |
| `report.unresolvedLinks`  | Count of links whose target could not resolve                                          |
| `report.edgeTypes`        | Edge counts by `wiki`, `markdown`, and `similar`                                       |
| `report.edgeConfidence`   | Edge counts by confidence class                                                        |
| `report.audit`            | Rollups for inferred, ambiguous, and similarity edges                                  |
| `meta.truncated`          | True if results hit limit                                                              |
| `meta.similarAvailable`   | True if similarity edges can be computed                                               |

**Example**:

```bash
# Get graph for notes collection
curl "http://localhost:3000/api/graph?collection=notes" | jq

# Include similarity edges with 0.8 threshold
curl "http://localhost:3000/api/graph?includeSimilar=true&threshold=0.8" | jq

# Get all nodes including isolated ones
curl "http://localhost:3000/api/graph?linkedOnly=false&limit=500" | jq
```

---

### Query Typed Graph

```http
POST /api/graph/query
```

Bounded traversal over the typed `doc_edges` relationship layer from a resolved root document.

**Request Body**:

```json
{
  "doc": "gno://notes/people/alice.md",
  "direction": "both",
  "edgeType": "mentions",
  "maxDepth": 2,
  "maxNodes": 100,
  "frontierLimit": 100,
  "visitedLimit": 500
}
```

| Field           | Type   | Default | Description                                      |
| :-------------- | :----- | :------ | :----------------------------------------------- |
| `doc` / `root`  | string | —       | Root document ref (required)                     |
| `direction`     | string | `both`  | `out`, `in`, or `both`                           |
| `edgeType`      | string | —       | Semantic edge type filter                        |
| `relation`      | string | —       | Alias for `edgeType`; must match if both are set |
| `maxDepth`      | number | 2       | Traversal depth (1-6)                            |
| `depth`         | number | —       | Alias for `maxDepth`                             |
| `maxNodes`      | number | 100     | Returned node cap (1-1000)                       |
| `frontierLimit` | number | 100     | Per-depth frontier cap (1-1000)                  |
| `visitedLimit`  | number | 500     | SQL traversal visited-row cap (1-5000)           |

**Response**: `graph-query.schema.json`.

Top-level fields:

- `schemaVersion` - Graph query schema version
- `root` - Resolved root document node
- `nodes` - Returned graph nodes with depth and graph hints
- `edges` - Typed relationship edges with depth, confidence, and source
- `meta` - Direction, caps, returned counts, truncation flag, and warnings

**Example**:

```bash
curl -X POST http://localhost:3000/api/graph/query \
  -H "Content-Type: application/json" \
  -d '{"doc":"gno://notes/people/alice.md","direction":"both","edgeType":"mentions","maxDepth":2}' | jq
```

---

### Knowledge Changes

```http
GET /api/changes?since=<ISO-8601-or-cursor>&collection=<name>&limit=100
GET /api/diff?ref=<document-ref>&change=<opaque-change-id>
GET /api/impact?ref=<document-ref>&collection=<name>&maxDepth=3&maxNodes=100&maxEdges=250&frontierLimit=100&visitedLimit=500
```

All three endpoints are read-only and share their exact structured contracts
with CLI, MCP, and SDK:

- `/api/changes` returns `changes.schema.json`, including opaque stable
  cursors, cursor-expiry, pagination, and retention-truncation disclosure.
- `/api/diff` returns `document-diff.schema.json`. The journal is metadata-only,
  so `content.status` is `not_retained`; unavailable prior structure is derived
  from `structureDelta.truncated`.
- `/api/impact` returns `impact.schema.json`. Inbound typed/wiki/Markdown
  traversal is cycle-safe and bounded by every supplied cap. Each impacted
  document contains a deterministic dependency-to-root evidence path. Repeat
  `collection=` to limit the traversal to those collections (omitted: all).

---

### Request IDs

`POST /api/capture`, `POST /api/memory/remember`, and `PUT /api/docs/:id`
accept an optional `requestId` string in the JSON body. Retrying the same write
with the same ID returns the recorded outcome instead of writing again. With an
ID, a successful response gains a `request` object
(`{ requestId, status: "committed", replayed, committedAt }`), and a replay
keeps the original HTTP status. `/api/capture/clip` does not accept
`requestId`; it keeps its `Idempotency-Key` header.

Look an ID up before retrying:

```http
GET /api/requests/:requestId
```

```bash
curl http://localhost:3000/api/requests/0f8e5c1a-3c1e-4d0b-9a57-2f4f3b8f2c11
```

The response follows
[`request-status.schema.json`](../spec/output-schemas/request-status.schema.json)
(`pending`, `committed`, `expired`, or `not_found`, with a content-free result
pointer). Errors use the stable `REQUEST_*` codes in the standard error body.
ID format, retry semantics, the codes and their HTTP statuses, namespaces, and
retention are in [Retries and Request IDs](guides/retries-and-request-ids.md).

---

### Capture Note

```http
POST /api/capture
```

Capture a note into an editable collection with structured provenance. This is
the API equivalent of `gno capture`; use `/api/docs` for lower-level raw note
creation without capture semantics.

**Request Body**:

```json
{
  "collection": "notes",
  "content": "thought to remember",
  "presetId": "person",
  "source": {
    "kind": "web",
    "url": "https://example.com"
  },
  "tags": ["inbox", "research"]
}
```

Path defaults match the CLI: without `relPath`, `folderPath`, or `title`, GNO
writes to `inbox/YYYY-MM-DD/capture-<body-hash>.md` using UTC capture time.
`presetId` accepts `blank`, `project-note`, `research-note`, `decision-note`,
`prompt-pattern`, `source-summary`, `idea-original`, `person`,
`company-project`, or `meeting`; content is optional when the preset scaffolds
a note.
`collisionPolicy` accepts `error`, `open_existing`, or `create_with_suffix`;
`/api/capture` does not accept legacy `overwrite`. Collision checks include
indexed documents and disk-only files. Capture content must be text, and capture
writes use exclusive create semantics so a late-arriving file fails instead of
being replaced.

Add `"requestId": "<id>"` to make a retry after a lost response safe; see
[Request IDs](#request-ids).

**Response** (`201 Created`, or `200 OK` for `opened_existing`):

The response is the shared capture receipt, and it is synchronous: the write
and its lexical sync complete under the shared write lease (`.mcp-write.lock`,
the same lease the CLI and MCP writers use) before the response, so a captured
note is searchable the moment `201` arrives and `sync.status` is `completed`.
`open_existing` on a file that is on disk but not indexed yet syncs it first
and still returns `200` with `sync.status: "completed"`. The receipt keeps the
write half (`created`, `contentHash`, and, for a same-host caller, `absPath`)
separate from `sync`; embed
state stays separate and `embed.status` is `not_requested` unless a separate
embed job completes.

Capture never reports success with a failed sync:

| Status | Code                  | Meaning                                                                                                                                                                                                    |
| :----- | :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `409`  | `LOCKED`              | The write lease stayed busy for the whole wait window (120s, the v1.38 `--lock-wait` default); nothing was written. Retry once the concurrent writer finishes.                                             |
| `500`  | `CAPTURE_SYNC_FAILED` | The file was written but lexical sync failed; `error.details` carries the write receipt half (`relPath`, `uri`, `contentHash`, plus `absPath` for a same-host caller). Run `gno update` to retry indexing. |

The browser-clip route (`/api/capture/clip`) keeps its own `202` + sync-job
contract described under [Browser Clipper](#browser-clipper).

Receipts produced by the browser-clip flow may also include normalized
`source.canonicalUrl`, `source.site`, `source.publishedAt`, and a closed
`source.browserClip` provenance object. That object records the extraction mode,
exact selection when applicable, extraction and final-body hashes, deterministic
clip and preview digests, browser metadata, capture time, and bounded extraction
warnings. Existing capture requests and receipts remain compatible.

Browser clips accept a closed, credential-free HTTP(S) URL subset: ASCII DNS
or punycode hosts (or IPv4), optional ports from 1 through 65535, and ASCII
RFC 3986 path/query/fragment characters with well-formed percent escapes. Raw
Unicode hosts and IPv6 literals are rejected; browser clients should submit
their serialized IDNA/punycode URL. Free-form clip strings reject C0/C1 control
characters except tab, LF, and CR.

For browser clips, `open_existing` succeeds only when the stored
`clipIdentity` matches. Missing or different stored provenance returns
`collisionPolicyResult: "conflict"` and does not write. Use
`create_with_suffix` when the intended outcome is a distinct captured note.

```json
{
  "uri": "gno://notes/inbox/2026-06-04/capture-abc123.md",
  "collection": "notes",
  "relPath": "inbox/2026-06-04/capture-abc123.md",
  "created": true,
  "openedExisting": false,
  "createdWithSuffix": false,
  "contentHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "source": {
    "kind": "web",
    "url": "https://example.com",
    "capturedAt": "2026-06-04T12:34:56.000Z"
  },
  "tags": ["inbox", "research"],
  "sync": { "status": "completed" },
  "embed": { "status": "not_requested" },
  "collisionPolicyResult": "created"
}
```

---

### Remember a Fact

```http
POST /api/memory/remember
```

Store one fact in a memory-managed collection (`memoryManaged: true` in the
collection config), or ask for candidates first. This is the REST binding of
`gno remember`; the request and response are the shared memory contract used
by the CLI, MCP `gno_remember`, and `client.remember()`, and the response
validates against `spec/output-schemas/memory-remember.schema.json`.

Remember is fact-granular with supersession, not a second capture: use
`/api/capture` for a genuinely new document.

**Request Body**:

```json
{
  "text": "Finn likes trains.",
  "collection": "memory",
  "scopes": ["project:gno"],
  "caller": "codex",
  "session": "session-1",
  "decision": "add"
}
```

| Field             | Required         | Description                                                                        |
| :---------------- | :--------------- | :--------------------------------------------------------------------------------- |
| `text`            | yes              | The fact (text only, at most 4096 bytes)                                           |
| `collection`      | yes              | A memory-managed collection                                                        |
| `scopes`          | yes              | 1..8 explicit scopes (trimmed, lowercased, deduplicated); no implicit global scope |
| `caller`          | yes              | Client identity the receipt binds to                                               |
| `session`         | yes              | Session identity the receipt binds to                                              |
| `decision`        | no               | `add` or `supersede`; omitted returns candidates and writes nothing                |
| `predecessorUri`  | with `supersede` | `gno://` virtual URI of the fact being superseded                                  |
| `predecessorHash` | with `supersede` | `contentHash` of that predecessor as last recalled                                 |
| `receipt`         | no               | A recall receipt; replaying one of its spans is rejected                           |
| `derivedFrom`     | no               | Declared origins; any `gno://` origin is rejected                                  |
| `source`          | no               | Free-form source evidence                                                          |
| `requestId`       | no               | Retry identity for `add` / `supersede` ([Request IDs](#request-ids))               |

**Response**: `201 Created` when a record was written (`outcome: "added"` or
`"superseded"`), otherwise `200 OK` (`"existing"` for an exact duplicate,
`"candidates"` when no decision was given). The write and its lexical sync
complete under the shared write lease before the response, so a written fact
is immediately recallable; `sync.status` is therefore `completed`.

`requestId` requires a `decision`. With an ID, the response gains `request`;
see [Request IDs](#request-ids). It is unrelated to the recall `receipt`.

```json
{
  "outcome": "added",
  "record": {
    "uri": "gno://memory/project-gno/2026/09/mem-3f9c….md",
    "docid": "#a1b2c3",
    "recordId": "mem-3f9c…",
    "text": "Finn likes trains.",
    "scopes": ["project:gno"],
    "caller": "codex",
    "session": "session-1",
    "createdAt": "2026-09-03T10:00:00.000Z",
    "contentHash": "3f9c…",
    "supersedes": []
  },
  "absPath": "/home/me/vault/memory/project-gno/2026/09/mem-3f9c….md",
  "sync": { "status": "completed" },
  "matching": {
    "mode": "lexical",
    "semanticUnavailable": "no embedding model available",
    "threshold": 0.5
  }
}
```

`absPath` is returned to a same-host caller only (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)).

A `candidates` response lists current same-scope facts with `similarity` and
`match` (`exact`, `likely`, `weak`); the caller decides between `add` and
`supersede`. `matching.mode` is `semantic` (cosine, threshold 0.83) when the
resident embedding model is loaded and `lexical` (Jaccard, threshold 0.5)
otherwise.

---

### Recall Facts

```http
POST /api/memory/recall
```

Budgeted, cited recall of current facts in the caller's explicit scopes.
Superseded facts are excluded inside the retrieval query. This is the REST
binding of `gno recall`; the response is the shared memory contract used by the
CLI, MCP `gno_recall`, and `client.recall()`, and validates against
`spec/output-schemas/memory-recall.schema.json`.

**Request Body**:

```json
{
  "query": "trains",
  "collection": "memory",
  "scopes": ["project:gno"],
  "caller": "codex",
  "session": "session-1",
  "maxFacts": 8,
  "maxTokens": 512
}
```

`maxFacts` (default 8) and `maxTokens` (default 512) are optional positive
integers; identity and scopes are required exactly as for remember.

**Response** (200 OK):

```json
{
  "facts": [
    {
      "uri": "gno://memory/project-gno/2026/09/mem-3f9c….md",
      "docid": "#a1b2c3",
      "recordId": "mem-3f9c…",
      "text": "Finn likes trains.",
      "scopes": ["project:gno"],
      "caller": "codex",
      "session": "session-1",
      "createdAt": "2026-09-03T10:00:00.000Z",
      "contentHash": "3f9c…",
      "supersedes": [],
      "score": 0.0164,
      "spanHash": "3f9c…",
      "egressLineage": {
        "effectivePolicy": "local_only",
        "digest": "…",
        "sources": [
          {
            "collection": "memory",
            "policy": "local_only",
            "source": "config_default"
          }
        ]
      }
    }
  ],
  "receipt": {
    "caller": "codex",
    "session": "session-1",
    "issuedAt": "2026-09-03T10:00:01.000Z",
    "memoryIds": ["#a1b2c3"],
    "spanHashes": ["3f9c…"],
    "digest": "…"
  },
  "budget": { "maxFacts": 8, "maxTokens": 512, "usedTokens": 5, "omitted": 0 },
  "retrieval": {
    "mode": "lexical",
    "semanticUnavailable": "no embedding model available"
  },
  "egressLineage": {
    "effectivePolicy": "local_only",
    "digest": "…",
    "sources": []
  }
}
```

Every fact carries its `gno://` cite and `egressLineage`; the top-level
`egressLineage` is the strictest policy across the returned facts and is absent
when nothing was returned. The `receipt` is content-free (identity, memory ids,
span hashes, digest): pass it back on `remember` so a recalled span cannot be
re-stored as a new fact. A paraphrase that carries neither the receipt nor a
`derivedFrom` origin cannot be fenced. An empty recall omits `egressLineage`
and carries `hint`, the self-teaching line naming `gno remember`.

**Memory errors**: both endpoints answer with the standard error envelope
whose `code` is the stable memory code shared by every surface:

| Code                                                                                                                                                                                                                                                                                                                                                     | HTTP Status |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------- |
| `MEMORY_TEXT_REQUIRED`, `MEMORY_TEXT_TOO_LARGE`, `MEMORY_QUERY_REQUIRED`, `MEMORY_BUDGET_INVALID`, `MEMORY_COLLECTION_REQUIRED`, `MEMORY_COLLECTION_UNMANAGED`, `MEMORY_SCOPES_REQUIRED`, `MEMORY_SCOPES_INVALID`, `MEMORY_IDENTITY_REQUIRED`, `MEMORY_DECISION_INVALID`, `MEMORY_PREDECESSOR_REQUIRED`, `MEMORY_FENCED_REPLAY`, `MEMORY_FENCED_DERIVED` | 400         |
| `MEMORY_COLLECTION_NOT_FOUND`, `MEMORY_PREDECESSOR_NOT_FOUND`                                                                                                                                                                                                                                                                                            | 404         |
| `MEMORY_PREDECESSOR_HASH_MISMATCH`, `MEMORY_SUPERSEDE_CONFLICT`, `MEMORY_WRITE_LEASE_BUSY`                                                                                                                                                                                                                                                               | 409         |
| `MEMORY_SYNC_FAILED`, `MEMORY_SUPERSEDE_PROJECTION_FAILED`, `MEMORY_QUERY_FAILED`                                                                                                                                                                                                                                                                        | 500         |

Both endpoints are loopback-only like the rest of the API and require the
[CSRF](#csrf-protection) conditions for mutating requests. The memory service
takes the shared write lease itself for `remember`; a concurrent supersede of
the same predecessor returns `MEMORY_SUPERSEDE_CONFLICT`.

---

### Agent Sessions

Session archive endpoints are thin adapters over the same sessions service as
`gno sessions`, MCP `gno_sessions_*`, and the SDK. They only work on a server
started on a dedicated session-archive pair:

```bash
gno --config ~/gno-sessions/archive.yml --index sessions serve --port 3001
```

The instance is archive-bound when its config carries a `sessions` block;
there is no cross-index routing, and a curated server never attaches an
archive (its status and import calls answer `400` with
`SESSIONS_NOT_CONFIGURED`). See [Agent Sessions](SESSIONS.md) for the archive model, receipts,
redaction, and recovery.

| Endpoint                               | Method | Who may call                 | Purpose                                                               |
| :------------------------------------- | :----- | :--------------------------- | :-------------------------------------------------------------------- |
| `/api/sessions/status`                 | GET    | any allowed client           | Archive collections and per-source status                             |
| `/api/sessions/import`                 | POST   | any allowed client (CSRF)    | Manual import of one registered source by ID                          |
| `/api/sessions/discover`               | GET    | same-host client only (CSRF) | Preview supported local session stores (host paths)                   |
| `/api/sessions/sources`                | POST   | same-host client only (CSRF) | Register a source                                                     |
| `/api/sessions/sources/:id`            | DELETE | same-host client only (CSRF) | Unregister a source; its archive is retained                          |
| `/api/sessions/init`                   | POST   | same-host client only (CSRF) | Create or extend the archive for this instance                        |
| `/api/sessions/automation/run`         | POST   | any allowed client (CSRF)    | Run a configured automation profile now                               |
| `/api/sessions/automation/:id`         | PUT    | same-host client only (CSRF) | Create or reconfigure a profile (enables nothing)                     |
| `/api/sessions/automation/:id`         | DELETE | same-host client only (CSRF) | Uninstall owned integrations, delete the profile                      |
| `/api/sessions/automation/:id/preview` | GET    | same-host client only (CSRF) | Sources, destinations, hook command, daemon prerequisite (host paths) |
| `/api/sessions/automation/:id/enable`  | POST   | same-host client only (CSRF) | Switch on the Claude Code hook and/or the schedule                    |
| `/api/sessions/automation/:id/disable` | POST   | same-host client only (CSRF) | Pause triggers, remove the owned hook entry, clear pending work       |

"Same-host" means the socket peer is loopback, the `Host` header names a
loopback host, and no forwarding header is present. Other callers get
`403 FORBIDDEN`. Mutating requests also need the [CSRF](#csrf-protection)
conditions (`403 CSRF_VIOLATION` otherwise): a browser page on another
origin is refused, while a local process on the same machine (the Web UI,
`curl`, a script) is treated as the owner, as for every other owner-only
route of `gno serve`.

#### Session status

```http
GET /api/sessions/status
```

Returns the shared `sessions-status` object
(`spec/output-schemas/sessions-status.schema.json`), including the
`automation` block. It contains no host paths.

```json
{
  "schemaVersion": "1",
  "configured": true,
  "index": "sessions",
  "collections": [{ "name": "sessions-work", "threads": 4 }],
  "sources": [
    {
      "id": "codex",
      "harness": "codex",
      "collection": "sessions-work",
      "available": true,
      "units": {
        "total": 3,
        "complete": 3,
        "incomplete": 1,
        "failed": 0,
        "pending": 1
      },
      "archivedThreads": 4,
      "staleParser": 0,
      "sourceUnavailable": 1,
      "lastImportAt": "2026-09-20T10:05:00.000Z"
    }
  ],
  "automation": {
    "daemon": { "state": "not_running", "heartbeatAt": null },
    "timezone": "Europe/Zurich",
    "profiles": []
  },
  "warnings": []
}
```

#### Import a registered source

```http
POST /api/sessions/import
```

**Request Body**:

```json
{ "sourceId": "codex", "dryRun": true, "limit": 50 }
```

- `sourceId` (required): an owner-registered source ID.
- `dryRun` (optional boolean): parse and report without writing archive
  files, checkpoint state, or index rows.
- `limit` (optional integer): maximum changed units processed; the rest are
  reported in `deferredUnits`.

Host paths cannot be named over REST: a body with `paths` returns
`SESSIONS_UNSAFE_PATH`; `collection` or `format` (path-import options) and any
other unknown field return `SESSIONS_INVALID_INPUT`; a missing `sourceId`
returns `SESSIONS_SELECTION_REQUIRED`.

**Response** (200 OK): the shared `sessions-import-receipt` object
(`spec/output-schemas/sessions-import-receipt.schema.json`), including
`partial` imports:

```json
{
  "schemaVersion": "1",
  "dryRun": false,
  "index": "sessions",
  "sourceIds": ["codex"],
  "status": "partial",
  "counts": {
    "imported": 4,
    "updated": 0,
    "unchanged": 0,
    "skippedPolicy": 0,
    "unsupported": 0,
    "incomplete": 1,
    "failed": 0
  },
  "turns": {
    "human": 3,
    "assistant": 4,
    "redactions": 2,
    "injectedSkipped": 2,
    "copiedHistorySkipped": 0,
    "overLimit": 0
  },
  "units": [
    {
      "sourceId": "codex",
      "harness": "codex",
      "locator": "rollout-2026-09-22T12-00-00-example.jsonl",
      "outcome": "incomplete",
      "reason": "truncated_tail",
      "threads": 1,
      "turns": 1,
      "collections": ["sessions-work"]
    }
  ],
  "unitsTruncated": false,
  "deferredUnits": 0,
  "lexical": { "status": "ready", "collections": ["sessions-work"] },
  "embedding": { "backlog": 7 },
  "warnings": []
}
```

A successful non-dry-run import that synced collections also schedules the
server's debounced embedding pass for those collections, when the server runs
one.

#### Discover, register, and init (same host only)

```http
GET /api/sessions/discover
POST /api/sessions/sources
DELETE /api/sessions/sources/:id
POST /api/sessions/init
```

- `discover` returns the shared `sessions-discovery` object: candidate roots
  with harness, absolute path, unit count, bytes, sampled format versions,
  and `registeredAs`. It never imports.
- `sources` takes `{ "id", "harness", "path", "collection", "projects"? }`
  where `projects` is `[{ "prefix": "/abs/dir", "collection": "name" }]`, and
  answers `{ "id": "codex", "registered": true }`. Registration never imports.
- `DELETE /api/sessions/sources/:id` answers
  `{ "id": "codex", "removed": true, "archiveRetained": true }`, also when
  the source is no longer registered (for example removed with the CLI).
- `init` takes `{ "archive": "/abs/archive/root", "collection": "sessions-work" }`
  and binds this instance's own config/index pair. It answers
  `{ "schemaVersion": "1", "index", "collection", "archiveRoot", "created" }`.
  The default config file and the `default` index are refused.

Registration and init persist the archive config and apply it to the running
server (collections, watcher, egress policy) without a restart. `status` also
applies changes the CLI made to the config file (`gno sessions source
add/remove`); a config file the server cannot read answers `500` with
`SESSIONS_RUNTIME_FAILURE` rather than stale sources.

#### Automation

```http
POST   /api/sessions/automation/run            { "profileId": "claude" }
PUT    /api/sessions/automation/:id            { "sources": ["claude-code"], "cadence"?: "30m", "limit"?: 200, "retries"?: 3 }
GET    /api/sessions/automation/:id/preview
POST   /api/sessions/automation/:id/enable     { "hook"?: { "harness": "claude-code", "settings"?: "/abs/settings.json" }, "schedule"?: { "cadence"?: "30m" } }
POST   /api/sessions/automation/:id/disable    { "hook"?: true, "schedule"?: true }
DELETE /api/sessions/automation/:id
```

- `run` is open to any allowed client. It runs a configured profile through
  the importer and returns the shared `sessions-automation-run` object
  (`spec/output-schemas/sessions-automation-run.schema.json`); unknown keys
  are rejected. It cannot enable triggers or widen sources.
- Every other automation route answers only a same-host client: remote
  requests cannot create profiles or enable machine integrations. `enable`
  installs the hook only into the profile's recorded settings file or the
  default `$CLAUDE_CONFIG_DIR/settings.json` (else `~/.claude/settings.json`);
  a `hook.settings` field is rejected, so another settings file can only be
  chosen with the CLI. `preview` returns host paths, so it also applies the
  CSRF Origin check although it is a GET: a cross-origin page gets
  `403 CSRF_VIOLATION`. `PUT`,
  `enable`, and `preview` return the preview object (sources with host
  paths, destination collections, the hook command and settings file, the
  schedule, and the daemon prerequisite); `disable` and `DELETE` return
  `{ profileId, hook, schedule, pendingCleared, running, removed, warnings }`.
- Changes are written to the archive config and applied to the running
  server. `gno serve` itself never drains hooks' pending work or runs
  schedules; that happens in `gno daemon` on the archive (see
  [Automation](SESSIONS.md#automation-opt-in)).

**Session errors** use the standard envelope with a generic `code` per HTTP
status and the stable service code in `details.sessionsCode`:

```json
{
  "error": {
    "code": "BUSY",
    "message": "…",
    "details": { "sessionsCode": "SESSIONS_BUSY" }
  }
}
```

The code-to-status mapping is in
[Agent Sessions error codes](SESSIONS.md#error-codes). A same-host refusal is
`403` with `code: "FORBIDDEN"` and no `details.sessionsCode`. Routes marked
CSRF also refuse a cross-origin browser `Origin` with `403`
`CSRF_VIOLATION`, including `GET /api/sessions/discover`, because it returns
host paths.

---

### Create Document

```http
POST /api/docs
```

Create a new document file in a collection. Triggers background sync to index it.

The response's host `path` reaches same-host callers only, as for the other
document mutations (see [Host Paths and Remote Callers](#host-paths-and-remote-callers)).

**Request Body**:

```json
{
  "collection": "notes",
  "relPath": "ideas/new-feature.md",
  "content": "# New Feature\n\nDescription of the feature...",
  "overwrite": false
}
```

| Field             | Type     | Required | Description                                                                |
| :---------------- | :------- | :------- | :------------------------------------------------------------------------- |
| `collection`      | string   | Yes      | Target collection name (case-insensitive)                                  |
| `relPath`         | string   | No       | Relative path within the collection                                        |
| `title`           | string   | No       | Note title; names the file when `relPath` is omitted                       |
| `folderPath`      | string   | No       | Folder within the collection to create the note in                         |
| `content`         | string   | No       | File content; an empty string creates an empty file                        |
| `presetId`        | string   | No       | Note preset that scaffolds the content                                     |
| `tags`            | string[] | No       | Tags written to the frontmatter of Markdown files                          |
| `collisionPolicy` | string   | No       | What to do when the path is already indexed (default: `error`)             |
| `overwrite`       | boolean  | No       | Replace a file that exists on disk but is not indexed yet (default: false) |

Without `relPath`, GNO derives a Markdown filename from `title` (or
`untitled`) inside `folderPath`. Without `content` or a preset, the file
starts with a `# <title>` heading. `presetId` and `collisionPolicy` accept the
same values as [Capture Note](#capture-note): `collisionPolicy` is `error`,
`open_existing` (return the existing note), or `create_with_suffix` (pick the
next free filename).

**Response** (202 Accepted):

```json
{
  "uri": "gno://notes/ideas/new-feature.md",
  "path": "/Users/you/notes/ideas/new-feature.md",
  "jobId": "550e8400-e29b-41d4-a716-446655440000",
  "relPath": "ideas/new-feature.md",
  "created": true,
  "openedExisting": false,
  "createdWithSuffix": false,
  "note": "File created. Sync job started - poll /api/jobs/:id for status."
}
```

`jobId` is `null` when the sync was skipped because another job was running.
With `collisionPolicy: "open_existing"` and an existing note, the response is
`200` with `created: false`, `openedExisting: true`, and no `jobId`.

**Errors**:

| Code         | Status | Description                                                                                                             |
| :----------- | :----- | :---------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION` | 400    | Invalid JSON, missing collection, a field of the wrong type, unknown `presetId`, or invalid `tags` or `collisionPolicy` |
| `VALIDATION` | 409    | Invalid path, or the path is already indexed and `collisionPolicy` is `error`                                           |
| `NOT_FOUND`  | 404    | Collection does not exist                                                                                               |
| `CONFLICT`   | 409    | File exists on disk and `overwrite` is false                                                                            |

**Path Validation**:

- `relPath` must be relative (no leading `/`)
- Path traversal (`..`) is rejected
- Null bytes are rejected

**Example**:

```bash
curl -X POST http://localhost:3000/api/docs \
  -H "Content-Type: application/json" \
  -d '{
    "collection": "notes",
    "relPath": "journal/2025-01-01.md",
    "content": "# January 1st\n\nNew year, new notes!"
  }'
```

---

### Update Document

```http
PUT /api/docs/:id
```

Update an existing document's content or tags. The Web UI editor and tag
editor use this endpoint. Triggers background sync to re-index.

The response's host `path` and `file://` `uri` reach same-host callers only; a
remote caller's response omits both (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)).

The revision check and the file write run under the shared write lease
(`.mcp-write.lock`), so two saves from the same revision cannot both win: one
gets `409 CONFLICT`. If the lease stays busy past the wait window, the save
returns `409 LOCKED` and nothing is written.

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Request Body**:

```json
{
  "content": "# Updated Content\n\nNew document content...",
  "tags": ["work", "project/alpha", "urgent"]
}
```

| Field                | Type     | Required | Description                                                    |
| :------------------- | :------- | :------- | :------------------------------------------------------------- |
| `content`            | string   | No\*     | New file content                                               |
| `tags`               | string[] | No\*     | Tags to set (replaces frontmatter tags on write)               |
| `expectedSourceHash` | string   | No       | Reject with `409 CONFLICT` unless the file still has this hash |
| `expectedModifiedAt` | string   | No       | Reject with `409 CONFLICT` unless the file mtime still matches |
| `uri`                | string   | No       | Exact document URI when the docid is not unique                |
| `requestId`          | string   | No       | Retry identity ([Request IDs](#request-ids))                   |

\*At least one of `content` or `tags` must be provided.

When `tags` is provided, the tags are written to the document's YAML frontmatter. If the document has no frontmatter, one is added. If it already has a `tags:` field, it is replaced.

**Response**:

```json
{
  "success": true,
  "docId": "#abc123",
  "uri": "file:///Users/you/notes/projects/readme.md",
  "path": "/Users/you/notes/projects/readme.md",
  "jobId": "550e8400-e29b-41d4-a716-446655440000"
}
```

With a `requestId`, the response also carries `request`, and a replayed save
returns the original result with `jobId: null` (the original save already
started the sync). See [Request IDs](#request-ids).

**Errors**:

| Code             | Status  | Description                                                                                                 |
| :--------------- | :------ | :---------------------------------------------------------------------------------------------------------- |
| `VALIDATION`     | 400     | Missing or invalid content                                                                                  |
| `READ_ONLY`      | 409     | Source format cannot be edited in place                                                                     |
| `NOT_FOUND`      | 404     | Document not found in index                                                                                 |
| `FILE_NOT_FOUND` | 404     | Source file no longer exists                                                                                |
| `CONFLICT`       | 409     | File changed since `expectedSourceHash` / `expectedModifiedAt`; the body carries `currentVersion` to reload |
| `LOCKED`         | 409     | Shared write lease busy past the wait window; nothing written                                               |
| `REQUEST_*`      | 4xx/5xx | Request ID errors ([Request IDs](#request-ids))                                                             |
| `RUNTIME`        | 500     | Failed to write file                                                                                        |

**Example**:

```bash
# Note: # must be URL-encoded as %23
curl -X PUT "http://localhost:3000/api/docs/%23abc123" \
  -H "Content-Type: application/json" \
  -d '{"content": "# Updated\n\nNew content here."}'
```

For read-only converted documents, create a markdown note instead:

```http
POST /api/docs/:id/editable-copy
```

This creates a new markdown document using the converted content plus source provenance frontmatter. The original PDF/DOCX/etc. is left untouched.

---

### Reference-Safe Rename and Move

Rename and same-collection move use a two-step preview/apply protocol. Never
construct or reuse an old digest: preview the exact destination, inspect
`canApply` and the reference inventory, then submit that plan's digest.

```http
POST /api/docs/:id/refactor-plan
Content-Type: application/json

{ "operation": "rename", "name": "new-note.md" }
```

For a move, use:

```json
{ "operation": "move", "folderPath": "archive", "name": "new-note.md" }
```

The response is the canonical
[`file-refactor-preview@1.0`](../spec/output-schemas/file-refactor-preview.schema.json)
plan plus compatibility fields `nextRelPath`, `nextUri`, and
`refactorWarnings`. It inventories each examined wiki/Markdown reference,
classifies it as `rewriteable`, `unchanged`, `ambiguous`, `malformed`, or
`unsupported`, includes destination-only edits and source fingerprints, and
returns a deterministic lowercase SHA-256 `planDigest`. `canApply: false`
means no mutation is allowed.

Apply the exact preview through the operation-specific endpoint:

```http
POST /api/docs/:id/rename
Content-Type: application/json

{
  "name": "new-note.md",
  "schemaVersion": "1.0",
  "planDigest": "<64 lowercase hex characters>",
  "confirmation": "apply"
}
```

```http
POST /api/docs/:id/move
Content-Type: application/json

{
  "folderPath": "archive",
  "name": "new-note.md",
  "schemaVersion": "1.0",
  "planDigest": "<64 lowercase hex characters>",
  "confirmation": "apply"
}
```

Apply rebuilds the plan from the current workspace. A changed source,
reference, target, or safety classification returns `409 STALE_PLAN` or
`409 CONFLICT` without mutation. Supported reference edits and the source file
move share one all-or-rollback filesystem transaction. The canonical
[`file-refactor-apply-result@1.0`](../spec/output-schemas/file-refactor-apply-result.schema.json)
receipt distinguishes:

| Status                      | Meaning                                                                       |
| :-------------------------- | :---------------------------------------------------------------------------- |
| `applied`                   | Filesystem committed and index/link state converged                           |
| `applied_with_sync_pending` | Filesystem committed; run Update All because post-commit sync did not         |
| `stale_plan`                | Preview no longer matches; preview again; filesystem unchanged                |
| `conflict`                  | Collection lock or destination conflict; filesystem unchanged                 |
| `unsupported`               | Read-only, ambiguous, malformed, unsupported, or unsafe plan; no mutation     |
| `failed_rolled_back`        | Commit failed and rolled back, or receipt names a recovery journal to inspect |

REST maps non-success terminal results into the standard error envelope and
includes the typed filesystem/index state in `error.details`. A successful
response includes the canonical receipt under `apply`; a sync-pending response
is still an applied filesystem change, never a failed rename/move. Duplicate
and create-folder keep their existing semantics and do not retarget inbound
references. Cross-collection moves are unsupported.

---

### Deactivate Document

```http
POST /api/docs/:id/deactivate
```

Remove a document from the index. The file remains on disk.

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Response**:

```json
{
  "success": true,
  "docId": "#abc123",
  "path": "gno://notes/old-file.md",
  "warning": "File still exists on disk. Will be re-indexed unless excluded."
}
```

**Errors**:

| Code        | Status | Description        |
| :---------- | :----- | :----------------- |
| `NOT_FOUND` | 404    | Document not found |

**Example**:

```bash
# Note: # must be URL-encoded as %23
curl -X POST "http://localhost:3000/api/docs/%23abc123/deactivate"
```

> **Note**: The document will be re-indexed on next sync unless you add it to the collection's exclude pattern.

---

### Reveal Document

```http
POST /api/docs/:id/reveal
```

Open the document's source file in the host's file manager. Because this
opens a window on the server host, it is only available to a local client:
the request must satisfy the [`localClient`](#capabilities) rule. A request
judged remote is refused before the document is resolved.

**URL Parameters**:

| Param | Description                                                          |
| :---- | :------------------------------------------------------------------- |
| `:id` | Document ID (the `#hexhash` from docid, URL-encoded as `%23hexhash`) |

**Query Parameters**:

| Param | Description                                            |
| :---- | :----------------------------------------------------- |
| `uri` | Optional exact document URI to disambiguate duplicates |

**Response**:

```json
{
  "success": true,
  "path": "/path/to/notes/doc.md"
}
```

**Errors**:

| Code        | Status | Description                                   |
| :---------- | :----- | :-------------------------------------------- |
| `FORBIDDEN` | 403    | Request is not from a local client            |
| `NOT_FOUND` | 404    | Document or its collection not found          |
| `RUNTIME`   | 500    | The host's file manager could not be launched |

---

### BM25 Search

```http
POST /api/search
```

Keyword search using BM25 algorithm.

**Request Body**:

```json
{
  "query": "authentication",
  "limit": 10,
  "minScore": 0.1,
  "collection": "notes",
  "intent": "web authentication and session security",
  "exclude": "hiring,reviews",
  "since": "last month",
  "until": "today",
  "category": "meeting,notes",
  "author": "gordon",
  "tagsAll": "work,project",
  "tagsAny": "urgent,high"
}
```

| Field         | Type     | Default | Description                                                                                                              |
| :------------ | :------- | :------ | :----------------------------------------------------------------------------------------------------------------------- |
| `query`       | string   | —       | Search query (required)                                                                                                  |
| `limit`       | number   | 10      | Max results (max 50)                                                                                                     |
| `minScore`    | number   | —       | Minimum score threshold (0-1)                                                                                            |
| `collection`  | string   | —       | Filter by collection                                                                                                     |
| `collections` | string[] | —       | Filter to any of these collections (1-256), before the result limit; not with `collection`. Echoed as `meta.collections` |
| `intent`      | string   | —       | Disambiguating context for ambiguous queries; steers snippet choice without being searched directly                      |
| `exclude`     | string   | —       | Comma-separated exclusion terms; matching docs are hard-pruned by title/path/body                                        |
| `since`       | string   | —       | Modified-at lower bound (ISO date/time or token)                                                                         |
| `until`       | string   | —       | Modified-at upper bound (ISO date/time or token)                                                                         |
| `category`    | string   | —       | Comma-separated category/content-type filters (ANY match)                                                                |
| `author`      | string   | —       | Author contains value (case-insensitive)                                                                                 |
| `tagsAll`     | string   | —       | Comma-separated tags (must have ALL)                                                                                     |
| `tagsAny`     | string   | —       | Comma-separated tags (must have ANY)                                                                                     |

`collection` and `collections` together, an empty or non-string list, or more
than 256 names returns `400 VALIDATION`; names that are not configured return
`404 NOT_FOUND` listing each one. `POST /api/query` accepts the same
`collections` field.

If query text includes recency intent (`latest`, `newest`, `recent`), results are ordered newest-first by canonical frontmatter date when present, otherwise by source modified time.

Structured search results may include `context`, resolved from matching global,
collection, and path-prefix configuration. It is trusted user guidance for the
same `uri`/`docid`, not retrieved evidence or a ranking signal. The optional
field is omitted when no configured scope matches.

Results derived from JSONL, mail, calendar, transcript, or browser exports also
include a bounded `record` object. It carries the exact export locator, anchors,
people/dates, available thread/event/session or attachment metadata, and exact
adapter ID/version/configuration fingerprint. `source.relPath` points to the
real export file; the result `uri` addresses the individual logical record and
is the correct value for subsequent get calls.

**Response**:

````json
{
  "results": [
    {
      "docid": "#aecb080b",
      "score": 1,
      "uri": "gno://corpus/fr/securite-applications.md",
      "title": "Sécurité des Applications Web",
      "contentType": "prose",
      "categories": ["prose"],
      "line": 1,
      "snippet": "# Sécurité des Applications Web\n\nGuide complet sur la sécurisation des applications web modernes.\n\n## <mark>Authentification</mark>\n\n### Tokens JWT\n\nLes JSON Web Tokens offrent une <mark>authentification</mark> sans état:\n\n```typescript\nimport jwt from \"jsonwebtoken\";\n\nfunction genererToken...",
      "snippetLanguage": "fr",
      "snippetRange": {
        "startLine": 1,
        "endLine": 170
      },
      "source": {
        "relPath": "fr/securite-applications.md",
        "absPath": "/home/you/docs/corpus/fr/securite-applications.md",
        "mime": "text/markdown",
        "ext": ".md",
        "modifiedAt": "2026-08-15T13:19:21.428Z",
        "sizeBytes": 3922,
        "sourceHash": "aecb080b1fb1bd05b23f82a9d07e02b39a9209da48e47c08a24f5dba8e19510b"
      },
      "conversion": {
        "mirrorHash": "aecb080b1fb1bd05b23f82a9d07e02b39a9209da48e47c08a24f5dba8e19510b"
      },
      "egressLineage": {
        "effectivePolicy": "local_only",
        "digest": "f09d4d8168e4a0d551ad7b695f8a0e001b48b436e1cc4fb34596393281bced58",
        "sources": [
          {
            "collection": "corpus",
            "policy": "local_only",
            "source": "config_default"
          }
        ]
      }
    },
    {
      "docid": "#9a856271",
      "score": 0,
      "uri": "gno://corpus/en/api-reference.md",
      "title": "REST API Reference",
      "contentType": "prose",
      "categories": ["prose"],
      "line": 1,
      "snippet": "# REST API Reference\n\nComplete API documentation for the data processing service.\n\n## <mark>Authentication</mark>\n\nAll API requests require Bearer token <mark>authentication</mark>:\n\n```bash\ncurl -H \"Authorization: Bearer $TOKEN\" https://api.example.com/v1/data\n```\n\n### Token...",
      "snippetLanguage": "en",
      "snippetRange": {
        "startLine": 1,
        "endLine": 108
      },
      "source": {
        "relPath": "en/api-reference.md",
        "absPath": "/home/you/docs/corpus/en/api-reference.md",
        "mime": "text/markdown",
        "ext": ".md",
        "modifiedAt": "2026-08-15T13:19:21.428Z",
        "sizeBytes": 2299,
        "sourceHash": "9a8562714b7bba0f1172dc0c44721cb4800cc8759dc8b6166c74ec2fb9dee11e"
      },
      "conversion": {
        "mirrorHash": "9a8562714b7bba0f1172dc0c44721cb4800cc8759dc8b6166c74ec2fb9dee11e"
      },
      "egressLineage": {
        "effectivePolicy": "local_only",
        "digest": "f09d4d8168e4a0d551ad7b695f8a0e001b48b436e1cc4fb34596393281bced58",
        "sources": [
          {
            "collection": "corpus",
            "policy": "local_only",
            "source": "config_default"
          }
        ]
      }
    }
  ],
  "meta": {
    "query": "authentication",
    "mode": "bm25",
    "totalResults": 2,
    "queryLanguage": "und"
  }
}
````

Default snippets skip leading YAML frontmatter and prefer document prose. Each
`/api/search` snippet comes from the chunk that best covers the query terms,
with the terms in `<mark>` tags, and `snippetRange` is that chunk's line span.
When the snippet window is frontmatter-dominated, GNO falls back to stripped
chunk prose. `line` follows that trimmed display range. File-backed hits include
`results[].source.absPath` (collection root + relative path) for same-host
callers only; [remote callers](#host-paths-and-remote-callers) never receive
it. If `absPath` is absent, show the URI tail and do not offer file-open for
that row.

**Example**:

```bash
curl -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -d '{"query": "handleAuth", "limit": 5}'
```

---

### Context Capsule

```http
POST /api/context
```

Compiles exact indexed evidence for one goal into a deterministic Context
Capsule. The server supplies its active canonical index; the request cannot
switch indexes. The budget covers the complete canonical payload, including
evidence, retrieval plan, provenance, gaps, fallbacks, and bounded omission
details. The endpoint does not persist the Capsule.

```json
{
  "goal": "Compare the launch proposals",
  "query": "launch proposal owner risks",
  "collections": ["work"],
  "queryModes": [{ "mode": "term", "text": "launch owner" }],
  "author": "Mina",
  "lang": "en",
  "graph": true,
  "limit": 8,
  "candidateLimit": 32,
  "budgetTokens": 12000,
  "budgetBytes": 48000,
  "depthPolicy": "balanced",
  "format": "json"
}
```

Additional filters are `uriPrefix`, `tagsAll`, `tagsAny`, `categories`,
`since`, and `until`; optional safety margins are `safetyMarginTokens` and
`safetyMarginBytes`. `depthPolicy: "fast"` avoids model setup. Closed input
validation rejects unknown fields. Unknown collections fail before retrieval or
model setup. Tag filters are NFC-normalized, lowercased, deduplicated, and
validated. `limit` caps the merged result pool across all collections;
`candidateLimit` is distributed across collection retrievals so rerank and
graph work remains one global budget.
Balanced and thorough Context requests enable bounded graph expansion when
`graph` is omitted. Set `graph: false`, or select `depthPolicy: "fast"`, to
skip it.

JSON responses are the canonical Capsule bytes. `format: "md"` returns the
shared readable Markdown projection (`text/markdown`) with exact passage bytes
inside collision-resistant Markdown fences and the complete canonical
manifest. Fence width and character are derived from each untrusted block, so
source text cannot forge a closing boundary. Indexed title, heading, and
configured-context values remain escaped untrusted data in separate fenced
blocks.

Errors use `{ "error": { "code": "...", "message": "..." } }` and preserve
the public Context runtime, Capsule, evidence, and verifier code taxonomy.
Messages come from a fixed public catalog; internal error text, paths, causes,
and stack traces are never returned.
Input/filter/budget/identity errors return `400`; no evidence returns `404`;
source, index, context, mutation, or stored-provenance conflicts return `409`;
an unavailable tokenizer returns `503`; retrieval, load, snapshot, and unknown
runtime failures return `500`.

### Verify Context Capsule

```http
POST /api/context/verify
```

```json
{
  "capsule": { "schemaVersion": "1.0", "...": "complete capsule" },
  "format": "json"
}
```

Verification is read-only and does not rebuild the Capsule. It reports each
evidence item as unchanged, stale, or missing, retains current hashes when
available, separates fingerprint drift from ranking state, and reports ranking
as unchanged, reranked, or unavailable. Index mismatch and malformed or
non-canonical Capsules fail before evidence-store reads. Markdown uses the same
trust boundaries and includes the complete canonical receipt.

---

### Hybrid Search

```http
POST /api/query
```

Combined BM25 + vector search with optional reranking. **Recommended for best results.**

**Request Body**:

```json
{
  "query": "how to handle authentication errors",
  "limit": 20,
  "minScore": 0.1,
  "collection": "notes",
  "lang": "en",
  "intent": "web authentication and request latency",
  "candidateLimit": 12,
  "exclude": "hiring,reviews",
  "since": "2025-01-01",
  "until": "today",
  "category": "backend,meeting",
  "author": "gordon",
  "queryModes": [
    { "mode": "term", "text": "\"refresh token\" -oauth1" },
    { "mode": "intent", "text": "how token rotation is implemented" },
    {
      "mode": "hyde",
      "text": "Refresh tokens are rotated on every use and prior tokens are invalidated."
    }
  ],
  "noExpand": false,
  "noRerank": false,
  "explain": true,
  "graph": false,
  "tagsAll": "backend",
  "tagsAny": "auth,security"
}
```

| Field            | Type     | Default | Description                                                                                                                      |
| :--------------- | :------- | :------ | :------------------------------------------------------------------------------------------------------------------------------- |
| `query`          | string   | —       | Search query (required)                                                                                                          |
| `limit`          | number   | 20      | Max results (max 50)                                                                                                             |
| `minScore`       | number   | —       | Minimum score threshold (0-1)                                                                                                    |
| `collection`     | string   | —       | Filter by collection                                                                                                             |
| `collections`    | string[] | —       | Filter to any of these collections (1-256), before the result limit; not with `collection`. Echoed as `meta.collections`         |
| `lang`           | string   | auto    | Query language hint                                                                                                              |
| `intent`         | string   | —       | Disambiguating context for ambiguous queries; steers expansion, reranking, and snippet selection without being searched directly |
| `candidateLimit` | number   | 20      | Max candidates sent to reranking (max 100)                                                                                       |
| `exclude`        | string   | —       | Comma-separated exclusion terms; matching docs are hard-pruned by title/path/body                                                |
| `since`          | string   | —       | Modified-at lower bound (ISO date/time or token)                                                                                 |
| `until`          | string   | —       | Modified-at upper bound (ISO date/time or token)                                                                                 |
| `category`       | string   | —       | Comma-separated category/content-type filters (ANY match)                                                                        |
| `author`         | string   | —       | Author contains value (case-insensitive)                                                                                         |
| `queryModes`     | array    | —       | Optional structured mode entries (`term`, `intent`, `hyde`)                                                                      |
| `noExpand`       | boolean  | false   | Disable query expansion                                                                                                          |
| `noRerank`       | boolean  | false   | Disable cross-encoder reranking                                                                                                  |
| `explain`        | boolean  | false   | Include per-result retrieval scoring details                                                                                     |
| `graph`          | boolean  | true    | Enable bounded one-hop graph neighbor expansion                                                                                  |
| `noGraph`        | boolean  | false   | Disable graph neighbor expansion                                                                                                 |
| `tagsAll`        | string   | —       | Comma-separated tags (must have ALL)                                                                                             |
| `tagsAny`        | string   | —       | Comma-separated tags (must have ANY)                                                                                             |

**Compatibility notes:**

- Existing `/api/query` payloads remain valid.
- `intent` is orthogonal to `queryModes`: intent steers scoring/prompting, while query modes inject caller-provided retrieval expansions.
- `queryModes` is optional and only needed for explicit retrieval intent control.
- If `queryModes` is provided, generated expansion is skipped and provided entries are used directly.
- By default, `/api/query` adds capped one-hop wiki/markdown neighbors after initial retrieval. Set `graph` to `false` or `noGraph` to `true` to disable it. Query-time expansion resolves only links touching the top seeds; semantic similarity remains in vector retrieval. Explicit links are weighted above inferred or ambiguous matches.
- `query` can also be a multi-line structured query document using `term:`, `intent:`, and `hyde:` lines. See [Structured Query Syntax](./SYNTAX.md).

**Response**:

````json
{
  "results": [
    {
      "docid": "#aecb080b",
      "score": 1,
      "uri": "gno://corpus/fr/securite-applications.md",
      "title": "Sécurité des Applications Web",
      "contentType": "prose",
      "categories": ["prose"],
      "line": 1,
      "snippet": "# Sécurité des Applications Web\n\nGuide complet sur la sécurisation des applications web modernes.\n\n## Authentification\n\n### Tokens JWT\n\nLes JSON Web Tokens offrent une authentification sans état:\n\n```typescript\nimport jwt from \"jsonwebtoken\";\n\nfunction genererToken...",
      "snippetLanguage": "fr",
      "snippetRange": {
        "startLine": 1,
        "endLine": 170
      },
      "source": {
        "relPath": "fr/securite-applications.md",
        "absPath": "/home/you/docs/corpus/fr/securite-applications.md",
        "mime": "text/markdown",
        "ext": ".md",
        "modifiedAt": "2026-08-15T13:19:21.428Z",
        "sizeBytes": 3922,
        "sourceHash": "aecb080b1fb1bd05b23f82a9d07e02b39a9209da48e47c08a24f5dba8e19510b"
      },
      "conversion": {
        "mirrorHash": "aecb080b1fb1bd05b23f82a9d07e02b39a9209da48e47c08a24f5dba8e19510b",
        "converterId": "native/markdown",
        "converterVersion": "1.0.0"
      },
      "egressLineage": {
        "effectivePolicy": "local_only",
        "digest": "f09d4d8168e4a0d551ad7b695f8a0e001b48b436e1cc4fb34596393281bced58",
        "sources": [
          {
            "collection": "corpus",
            "policy": "local_only",
            "source": "config_default"
          }
        ]
      }
    },
    {
      "docid": "#9a856271",
      "score": 0.347,
      "uri": "gno://corpus/en/api-reference.md",
      "title": "REST API Reference",
      "contentType": "prose",
      "categories": ["prose"],
      "line": 1,
      "snippet": "# REST API Reference\n\nComplete API documentation for the data processing service.\n\n## Authentication\n\nAll API requests require Bearer token authentication:\n\n```bash\ncurl -H \"Authorization: Bearer $TOKEN\" https://api.example.com/v1/data\n```\n\n### Token Endpoints...",
      "snippetLanguage": "en",
      "snippetRange": {
        "startLine": 1,
        "endLine": 108
      },
      "source": {
        "relPath": "en/api-reference.md",
        "absPath": "/home/you/docs/corpus/en/api-reference.md",
        "mime": "text/markdown",
        "ext": ".md",
        "modifiedAt": "2026-08-15T13:19:21.428Z",
        "sizeBytes": 2299,
        "sourceHash": "9a8562714b7bba0f1172dc0c44721cb4800cc8759dc8b6166c74ec2fb9dee11e"
      },
      "conversion": {
        "mirrorHash": "9a8562714b7bba0f1172dc0c44721cb4800cc8759dc8b6166c74ec2fb9dee11e",
        "converterId": "native/markdown",
        "converterVersion": "1.0.0"
      },
      "egressLineage": {
        "effectivePolicy": "local_only",
        "digest": "f09d4d8168e4a0d551ad7b695f8a0e001b48b436e1cc4fb34596393281bced58",
        "sources": [
          {
            "collection": "corpus",
            "policy": "local_only",
            "source": "config_default"
          }
        ]
      }
    }
  ],
  "meta": {
    "query": "authentication",
    "mode": "hybrid",
    "expanded": false,
    "reranked": false,
    "vectorsUsed": true,
    "totalResults": 2,
    "candidateLimit": 20,
    "graphExpansion": {
      "enabled": false,
      "seedCount": 0,
      "candidateCount": 0,
      "maxCandidates": 20,
      "edgeConfidence": {
        "explicit": 0,
        "inferred": 0,
        "ambiguous": 0,
        "similarity": 0
      },
      "fallbackReasons": ["graph_disabled"]
    },
    "queryLanguage": "und"
  }
}
````

JSON search/query results include `contentType` when a configured content type
or built-in heuristic is available, plus the full `categories` array used by
category filters. Default snippets skip leading YAML frontmatter and prefer
document prose. A frontmatter-dominated FTS window falls back to stripped chunk
prose. `line` follows that trimmed display range. File-backed hits include
`results[].source.absPath` for same-host callers only (see
[Host Paths and Remote Callers](#host-paths-and-remote-callers)). Plain text,
CSV, Markdown, and XML formatters keep
their existing shapes. They also preserve optional configured `context` guidance
and the exact source `uri`/`docid`; grounded Ask delimits that trusted guidance
from untrusted retrieved document content.

With `explain: true`, `meta.explain.results[].contentTypeBoost` is present for
non-neutral configured types. It records the raw/base score, configured factor,
bounded contribution, shared auxiliary cap, final score, rule source, and full
ranking-rules fingerprint. Normal responses retain their previous shape.

**Example**:

```bash
curl -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d '{"query": "error handling best practices", "limit": 10}'

curl -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d '{"query": "auth flow\nterm: \"refresh token\"\nintent: token rotation"}'
```

---

### Diagnose Query Target

```http
POST /api/query/diagnose
```

Explains why a named target document does or does not appear in a query result. Uses the same filters and retrieval controls as `/api/query`, plus a required `target` document ref.

**Request Body**:

```json
{
  "query": "Alice Acme",
  "target": "gno://notes/people/alice.md",
  "limit": 20,
  "collection": "notes",
  "category": "person",
  "tagsAll": "crm",
  "noExpand": true,
  "noRerank": true,
  "graph": false
}
```

**Response**: `query-diagnose.schema.json`.

REST project hints are opaque and untrusted. Without active content-type boost
metadata, responses preserve the exact closed `schemaVersion: "1.0"` shape and
omit `affinity`, whether `projectHints` are absent or supplied. The current
schema also defines a closed v1.1 affinity branch for trusted local CLI output
and v1.2 when `contentTypeBoost` is active. The unchanged legacy contract
remains in `query-diagnose-v1.schema.json`.

Top-level fields:

- `schemaVersion` - Query diagnose schema version
- `query` - Normalized query text
- `target` - Resolved target metadata, status, filters, and graph hints
- `stages` - BM25/vector/fusion/graph/rerank survival, rank, score, and drop reason
- `affinity` - v1.1 only; required closed/redacted trusted-local match metadata
- `contentTypeBoost` - v1.2 only; complete bounded boost score receipt
- `chunk` - Target chunk and line range when diagnosed
- `meta` - Retrieval mode, vector/rerank usage, and result count

The response includes `target.status` (`not_found`, `inactive`, `no_indexed_content`, `filtered_out`, or `diagnosed`) plus per-stage retrieval status for BM25, vector, fusion, graph expansion, and rerank.

**Example**:

```bash
curl -X POST http://localhost:3000/api/query/diagnose \
  -H "Content-Type: application/json" \
  -d '{"query":"Alice Acme","target":"gno://notes/people/alice.md","noExpand":true,"noRerank":true}' | jq
```

---

### AI Answer

```http
POST /api/ask
```

Get an AI-generated answer with citations from your documents.

**Request Body**:

```json
{
  "query": "What is our authentication strategy?",
  "limit": 5,
  "collection": "notes",
  "lang": "en",
  "intent": "web authentication and request latency",
  "candidateLimit": 12,
  "exclude": "hiring,reviews",
  "queryModes": [
    { "mode": "term", "text": "\"refresh token\" -oauth1" },
    { "mode": "intent", "text": "how token rotation is implemented" }
  ],
  "since": "last month",
  "until": "today",
  "category": "backend,notes",
  "author": "gordon",
  "maxAnswerTokens": 512,
  "verify": true,
  "contextBudgetTokens": 12000,
  "contextBudgetBytes": 48000,
  "noExpand": false,
  "noRerank": false,
  "explain": true,
  "tagsAll": "backend",
  "tagsAny": "auth,security"
}
```

| Field                 | Type    | Default | Description                                                                       |
| :-------------------- | :------ | :------ | :-------------------------------------------------------------------------------- |
| `query`               | string  | —       | Question (required)                                                               |
| `limit`               | number  | 5       | Number of sources to consider (max 20)                                            |
| `collection`          | string  | —       | Filter by collection                                                              |
| `lang`                | string  | auto    | Query language hint                                                               |
| `intent`              | string  | —       | Disambiguating context for ambiguous questions without searching on that text     |
| `candidateLimit`      | number  | 20      | Max candidates sent to reranking (max 100)                                        |
| `exclude`             | string  | —       | Comma-separated exclusion terms; matching docs are hard-pruned by title/path/body |
| `queryModes`          | array   | —       | Optional structured mode entries (`term`, `intent`, `hyde`)                       |
| `since`               | string  | —       | Modified-at lower bound (ISO date/time or token)                                  |
| `until`               | string  | —       | Modified-at upper bound (ISO date/time or token)                                  |
| `category`            | string  | —       | Comma-separated category/content-type filters (ANY match)                         |
| `author`              | string  | —       | Author contains value (case-insensitive)                                          |
| `maxAnswerTokens`     | number  | 512     | Max tokens in answer                                                              |
| `verify`              | boolean | false   | Build a closed Capsule and abstain unless every substantive claim is supported    |
| `contextBudgetTokens` | number  | preset  | Verified Capsule token budget                                                     |
| `contextBudgetBytes`  | number  | preset  | Verified Capsule byte budget                                                      |
| `noExpand`            | boolean | false   | Disable query expansion                                                           |
| `noRerank`            | boolean | false   | Disable cross-encoder reranking                                                   |
| `explain`             | boolean | false   | Include per-result retrieval scoring details under `meta.explain`                 |
| `tagsAll`             | string  | —       | Comma-separated tags (must have ALL)                                              |
| `tagsAny`             | string  | —       | Comma-separated tags (must have ANY)                                              |

**Compatibility notes:**

- Existing `/api/ask` payloads remain valid.
- `explain: true` uses the same search explain contract. Verified Ask attaches
  it beside the verification result; canonical Capsule bytes and identity stay
  unchanged.
- `verify: true` is explicit opt-in. It generates only from a closed Context
  Capsule and returns a verified answer only at 100% substantive-claim support;
  otherwise `answer` is withheld and `verification.claims.abstained` is true.
- Verified responses include the canonical Capsule, freshness receipt,
  four-state claim verdicts, exact evidence IDs and line spans, coverage, gaps,
  semantic verifier state, and explicit abstention under `verification`.
- An unavailable, incapable, failed, or malformed semantic verifier fails
  closed: unresolved claims remain uncertain and the answer abstains.
- Verification classifies support against the retained Capsule. It does not
  guarantee corpus completeness or source truth.
- `queryModes` is optional and only needed for explicit retrieval steering during Q&A.
- If `queryModes` is provided, generated expansion is skipped and provided entries are used directly.
- `query` can also be a multi-line structured query document using `term:`, `intent:`, and `hyde:` lines. See [Structured Query Syntax](./SYNTAX.md).

**Response**:

```json
{
  "query": "What is our authentication strategy?",
  "mode": "hybrid",
  "queryLanguage": "en",
  "answer": "Based on your documents, the authentication strategy uses JWT tokens with refresh rotation. Key points:\n\n1. Access tokens expire in 15 minutes [1]\n2. Refresh tokens are rotated on each use [2]\n3. Sessions are stored in Redis [1]",
  "citations": [
    { "docid": "#abc123", "uri": "gno://notes/auth.md" },
    { "docid": "#def456", "uri": "gno://notes/security.md" }
  ],
  "results": [...],
  "meta": {
    "expanded": true,
    "reranked": true,
    "vectorsUsed": true,
    "answerGenerated": true,
    "totalResults": 5,
    "answerContext": {
      "strategy": "adaptive_coverage_v1",
      "targetSources": 4,
      "facets": ["authentication strategy", "session storage"],
      "selected": [
        {
          "docid": "#abc123",
          "uri": "gno://notes/auth.md",
          "score": 0.94,
          "queryTokenHits": 4,
          "facetHits": 2,
          "reason": "new_facet_coverage"
        }
      ],
      "dropped": []
    }
  }
}
```

**Example**:

```bash
curl -X POST http://localhost:3000/api/ask \
  -H "Content-Type: application/json" \
  -d '{"query": "What did we decide about caching?"}'
```

> **Note**: Returns `503` if generation model not loaded. Run `gno models pull` to download.

---

### List Presets

```http
GET /api/presets
```

**Response**:

```json
{
  "presets": [
    {
      "id": "slim-tuned",
      "name": "GNO Slim Tuned (Default, ~1GB)",
      "embed": "hf:...Qwen3-Embedding-0.6B-Q8_0...",
      "rerank": "hf:...reranker-Q4...",
      "expand": "hf:...gno-expansion-auto-entity-lock-default-mix...",
      "gen": "hf:...qwen3-4b-Q4...",
      "active": true
    },
    {
      "id": "slim",
      "name": "Slim (~1GB)",
      "active": false
    },
    {
      "id": "balanced",
      "name": "Balanced (~2GB)",
      "active": false
    }
  ],
  "activePreset": "slim-tuned"
}
```

---

### Switch Preset

```http
POST /api/presets
```

Switch to a different model preset. Reloads models automatically.

The `name` strings shown above contain legacy approximate size labels. Treat
them as display labels, not authoritative download or cache measurements.

**Request Body**:

```json
{
  "presetId": "quality"
}
```

**Response**:

```json
{
  "success": true,
  "activePreset": "quality",
  "embedModelChanged": true,
  "note": "Embedding model changed. Existing collections may need gno embed so vector results catch up.",
  "capabilities": {
    "bm25": true,
    "vector": true,
    "hybrid": true,
    "answer": true
  }
}
```

If `embedModelChanged` is `true`, old vectors are kept but no longer count toward
the active embedding model's backlog/readiness. Run `gno embed` (or re-index in
the Web UI) so vector and hybrid search catch up.

**Example**:

```bash
curl -X POST http://localhost:3000/api/presets \
  -H "Content-Type: application/json" \
  -d '{"presetId": "quality"}'
```

---

### Model Download Status

```http
GET /api/models/status
```

Check the status of model downloads.

**Response**:

```json
{
  "active": true,
  "currentType": "embed",
  "progress": {
    "downloadedBytes": 104857600,
    "totalBytes": 524288000,
    "percent": 20
  },
  "completed": [],
  "failed": [],
  "startedAt": 1706000000000
}
```

| Field         | Description                                |
| :------------ | :----------------------------------------- |
| `active`      | Whether download is in progress            |
| `currentType` | Current model: `embed`, `gen`, or `rerank` |
| `progress`    | Download progress for current model        |
| `completed`   | Successfully downloaded model types        |
| `failed`      | Failed downloads with error messages       |

---

### Start Model Download

```http
POST /api/models/pull
```

Start downloading models for the active preset. Returns immediately and downloads in background. Poll `/api/models/status` for progress.

**Response**:

```json
{
  "started": true,
  "message": "Download started. Poll /api/models/status for progress."
}
```

**Error** (download already in progress):

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Download already in progress"
  }
}
```

**Example**:

```bash
# Start download
curl -X POST http://localhost:3000/api/models/pull

# Poll status until complete
while true; do
  curl -s http://localhost:3000/api/models/status | jq
  sleep 2
done
```

---

### Export gno.sh Publish Artifact

```http
POST /api/publish/export
```

Build a reader-safe artifact from one active collection name or document ref.
The endpoint runs on the local `gno serve` boundary and does not upload the
artifact.

```json
{
  "target": "work-docs",
  "visibility": "public",
  "slug": "work-docs",
  "title": "Work docs",
  "summary": "Published operating notes"
}
```

Optional `visibility` values are `public` (the backward-compatible default),
`secret-link`, `invite-only`, and `encrypted`. Encrypted export also requires
`encryptionPassphrase`, used only by the local GNO server before upload;
missing required encryption input or an invalid visibility returns validation
failure without an artifact. Local Web UI callers require explicit visibility.
The response reports the selected mode in `artifact.spaces[].visibility` and
contains `artifact`, `fileName`, `uploadUrl`, sanitizer `warnings`,
and deterministic `assetSummary` egress accounting. `assetSummary` reports
asset/reference counts, raw and encoded bytes, deduplication savings, external
image count, diagnostics, and exact final upload bytes; asset-free exports
return the same shape with zero counts.

This endpoint creates a local export only. It does not choose a hosted
subscription, override hosted entitlement or audience checks, update a live
publication, or perform hosted deletion. Upload/review/Publish is a separate
Studio operation. Unpublish retains hosted source/history; Delete permanently
denies access before durable cleanup and leaves local files untouched. See
[Publishing](PUBLISHING.md) for hosted lifecycle and retention limits.

Public artifact spaces carry a manifest conforming to
`gno://schemas/publish-artifact@1.0`: a stable projection revision, sorted
documents, relative Markdown paths, exact line locators, content/evidence
hashes, and closed public capabilities. The manifest and its revision derive
from sanitized published notes plus deterministic `egressLineage`: sorted
source-collection membership and the most restrictive effective policy.
Current artifact wrappers always include that lineage; public manifests repeat
it, and `projectionRevision` binds it. `publish: false` notes, local collection
paths, local source URIs, and metadata values containing embedded local path or
GNO/file URI tokens are excluded. Canonical and image metadata fields accept
only uncredentialed public HTTP(S) targets.

Secret-link and invite-only artifacts have no agent manifest or capability
activation flags. Encrypted artifacts expose no plaintext manifest or evidence;
their wrappers retain only the redacted lineage alongside the existing
ciphertext metadata and opaque token. No server-side decryption path is added.
V2 artifact fields are closed and validated before export, including bounded
base64 payloads, positive safe-integer KDF iterations, route/source identity,
and the bounded opaque token.

---

## Error Responses

All errors follow a consistent format:

```json
{
  "error": {
    "code": "VALIDATION",
    "message": "Missing or invalid query"
  }
}
```

| Code                  | HTTP Status | Description                                                                                                       |
| :-------------------- | :---------- | :---------------------------------------------------------------------------------------------------------------- |
| `VALIDATION`          | 400         | Invalid request parameters                                                                                        |
| `PATH_NOT_FOUND`      | 400         | Specified path does not exist                                                                                     |
| `HAS_REFERENCES`      | 400         | Resource has dependencies (e.g., collection in contexts)                                                          |
| `CSRF_VIOLATION`      | 403         | Cross-origin request rejected                                                                                     |
| `NOT_FOUND`           | 404         | Resource not found                                                                                                |
| `DUPLICATE`           | 409         | Resource already exists                                                                                           |
| `CONFLICT`            | 409         | Operation already in progress                                                                                     |
| `UNAVAILABLE`         | 503         | Feature not available (model not loaded)                                                                          |
| `LOCKED`              | 409         | Shared write lease busy past the wait window ([Capture Note](#capture-note), [Update Document](#update-document)) |
| `RUNTIME`             | 500         | Internal error                                                                                                    |
| `CAPTURE_SYNC_FAILED` | 500         | Capture written but not lexically synced ([Capture Note](#capture-note))                                          |
| `MEMORY_*`            | 400-500     | Memory contract codes, see [Remember a Fact](#remember-a-fact)                                                    |
| `REQUEST_*`           | 400-507     | Request ID codes, see [Request IDs](#request-ids)                                                                 |

---

## Usage Examples

### Search from a Script

```bash
#!/bin/bash
# search.sh - Search GNO from command line

QUERY="$1"
curl -s -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d "{\"query\": \"$QUERY\", \"limit\": 5}" \
  | jq -r '.results[] | "\(.score | tostring | .[0:4]) \(.title)"'
```

### Python Integration

```python
import requests

def search_gno(query: str, limit: int = 10) -> list:
    """Search GNO index."""
    resp = requests.post(
        "http://localhost:3000/api/query",
        json={"query": query, "limit": limit}
    )
    resp.raise_for_status()
    return resp.json()["results"]

def ask_gno(question: str) -> str:
    """Get AI answer from GNO."""
    resp = requests.post(
        "http://localhost:3000/api/ask",
        json={"query": question}
    )
    resp.raise_for_status()
    return resp.json().get("answer", "No answer generated")

# Usage
results = search_gno("authentication patterns")
answer = ask_gno("What is our deployment process?")
```

### JavaScript/TypeScript

```typescript
async function searchGno(query: string): Promise<SearchResult[]> {
  const resp = await fetch("http://localhost:3000/api/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit: 10 }),
  });
  const data = await resp.json();
  return data.results;
}

async function askGno(question: string): Promise<string> {
  const resp = await fetch("http://localhost:3000/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: question }),
  });
  const data = await resp.json();
  return data.answer ?? "No answer generated";
}
```

### Raycast Script Command

```bash
#!/bin/bash
# Required parameters:
# @raycast.schemaVersion 1
# @raycast.title Search Notes
# @raycast.mode fullOutput
# @raycast.argument1 { "type": "text", "placeholder": "Query" }

curl -s -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d "{\"query\": \"$1\", \"limit\": 5}" \
  | jq -r '.results[] | "• \(.title)\n  \(.snippet | .[0:100])...\n"'
```

---

## Rate Limits

None. The API runs locally with no rate limiting. Performance depends on your hardware and model configuration.

---

## See Also

- [Web UI Guide](./WEB-UI.md): Visual interface documentation
- [CLI Reference](./CLI.md): Command-line interface
- [MCP Integration](./MCP.md): AI assistant integration

### Native inference lifetime and idle recovery

The resident service owns native inference in a child process. Model-file resolution, downloads and native loading wait until the first
inference operation. An empty/offline cache does not block the service from
binding or serving lexical and metadata requests. Validated stored vector
dimensions let an existing index start without loading the embedding model. A new index discovers dimensions on
its first vector operation. First-use resolution retains the configured download
and offline policy. Capability flags describe configured functionality,
not whether a model is currently loaded.

The child retires after five minutes of inference inactivity by default. Pending
native operations prevent retirement; status, document and other metadata reads
do not extend that deadline. The next model operation reloads lazily. Resident
model counters are the latest child-reported lifecycle snapshot for its generation,
not a live GPU-memory measurement; after child exit, loaded-model and active counts
are zero. Polling the snapshot does not contact the child.

Hybrid query fallback remains available when embedding or vector search fails.
In that case `meta.vectorsUsed` is false unless at least one vector search actually
succeeded, and a wholly lexical fallback reports `meta.mode: "bm25_only"`.
A successful vector search with no matches can legitimately report
`vectorsUsed: true`. Native reload failure is not evidence of a semantic no-match.

## Typed metadata predicates

Retrieval requests to `/api/search`, `/api/query`, `/api/query/diagnose`,
`/api/ask`, and `/api/context` accept `filter` as a JSON object:

```bash
curl -sS http://localhost:3000/api/search -H 'Content-Type: application/json' \
  -d '{"query":"rollout","filter":{"op":"eq","key":"status","value":"approved"}}'
```

Malformed predicates return a client error with a field path. Filtering applies
before candidate limits and intersects server authority. Document detail exposes
stored `typedMetadata` and `metadataError`; clients should not reparse YAML to
infer types. See [Typed metadata filters](TYPED-METADATA.md) for the shared
contract, coverage warnings, limits, and privacy behavior.

## Compiled project context

`POST /api/context/compiled/preview` accepts
`{capsule, budgetTokens, budgetBytes?}` and returns the server-produced Markdown,
whole-output budget costs, coverage, evidence IDs, omissions, and digests.
`POST /api/context/compiled/check` accepts `{capsule, markdown}` and returns
`{schemaVersion, status, reasons, digest, capsuleId}` with status `current`,
`stale`, `conflict`, or `unverifiable`. Both are read-only and inline-only; no
server filesystem paths are accepted. Capsule/artifact inputs and output are
bounded to 4 MiB, token budget to 1,000,000. Current collection/egress authority
is enforced even for inline requests. Drift checks do not return evidence bytes.

Local SDK methods are `compiledContextPreview(input)`,
`compiledContextCheck(input)`, `compileContextFile({capsulePath, outputPath,
budgetTokens, budgetBytes?})`, `checkContextFile({outputPath, capsulePath?})`, and
`refreshContextFile({outputPath, capsuleOutputPath})`. Only file helpers write.
Refresh requires a fresh explicit `.gno-context.capsule.json` destination when
stale. See [compiled context](COMPILED-CONTEXT.md) and its
[output contract](../spec/compiled-context.md).
