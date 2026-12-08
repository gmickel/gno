---
id: fn-68-collection-special-docs-and-canonical
title: Collection special docs and canonical paths
---

# fn-68-collection-special-docs-and-canonical Collection special docs and canonical paths

## Overview

Some collection-oriented workflows have a few canonical documents:

- a home/MOC/index note
- a log/timeline note
- maybe an inbox, outputs page, or source index

Today GNO treats these as ordinary files. This epic adds a generic collection
metadata layer for "special docs" so the product can surface them in UI, CLI,
API, MCP, and agent workflows without forcing one specific wiki pattern.

## Scope

Included:

- config shape for per-collection special docs / canonical paths
- optional auto-detection defaults for common names such as `_index.md` and `log.md`
- collection metadata surfaces that expose these docs
- Web UI affordances for opening/highlighting them from collection views
- agent/API/CLI access patterns for the same metadata

Excluded:

- opinionated `raw/`, `wiki/`, `outputs/` folder semantics
- hardcoded Karpathy wiki workflow
- automatic wiki compilation or linting
- forcing `_index.md` / `log.md` as required names
- moving/renaming docs automatically

## Approach

### Product stance

- this should be a flexible metadata layer, not a rigid wiki-mode product
- users may choose `_index.md`, `MOC.md`, `overview.md`, `log.md`, or nothing
- defaults can help discovery, but explicit config must win
- UI should surface special docs as shortcuts, not as a second navigation system

### Proposed config shape

Likely under each collection:

```yaml
collections:
  - name: ai
    path: /Users/you/Vault/Spaces/AI
    specialDocs:
      home: "_index.md"
      log: "log.md"
      inbox: "inbox.md"
```

### Detection model

Support:

- explicit config
- lightweight suggested autodetect for common names when config is absent

Examples of suggested defaults:

- `home`: `_index.md`, `index.md`, `MOC.md`
- `log`: `log.md`

Autodetection should be advisory. Do not silently mutate config just because a
matching filename exists.

### Surfaces

- Web UI collections page:
  - show quick-open links/buttons for configured special docs
  - if autodetected but not configured, maybe a subtle suggestion
- API / SDK / MCP:
  - return special-doc metadata with collection info
  - allow agents to ask "what is the home note / log note for this collection?"
- CLI:
  - likely read-only discovery first, not full mutation

### Design guidance

Any UI work should follow:

- `docs/adr/001-scholarly-dusk-design-system.md`

The feature should feel like a natural extension of collection management, not a
generic settings dump or a second MOC browser.

## Quick commands

- `bun run lint:check`
- `bun test`
- `bun run docs:verify`

## Acceptance

- [ ] Collections can declare special/canonical docs without forcing one workflow.
- [ ] Explicit config and auto-detected suggestions have clear precedence.
- [ ] Web UI can surface configured special docs from the collections view.
- [ ] API/agent surfaces can discover the same metadata.
- [ ] The design remains generic enough for varied user workflows, not just one wiki pattern.

## References

- `/Users/gordon/Documents/GordonsVault/AGENTS.md`
- `/Users/gordon/Documents/GordonsVault/Spaces/*/_index.md`
- `docs/adr/001-scholarly-dusk-design-system.md`
- `src/config/types.ts`
- `src/serve/public/pages/Collections.tsx`
- `src/serve/routes/api.ts`

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Design special-doc config and detection rules

_Classic status: todo (task file)._

#### Description

Design the config and autodetection model for collection special docs.

Requirements:

- explicit per-collection config shape
- optional autodetect suggestions for common names
- explicit precedence rules:
  - config wins
  - autodetect suggests only
- names must stay generic enough for different workflows

Cover:

- candidate role names:
  - `home`
  - `log`
  - maybe `inbox`
  - maybe `outputs`
- how relative paths are resolved within collection roots
- whether nested paths are allowed
- how invalid/missing files are surfaced

Do not:

- hardcode `_index.md` and `log.md` as the only valid choices
- require all roles
- add write/mutation commands in this task

#### Acceptance

- [ ] Config shape is concrete.
- [ ] Autodetect suggestions are concrete.
- [ ] Precedence is explicit.
- [ ] The proposal is generic, not overfit to one personal vault.

### Task 2: Surface special docs in collection metadata and UI

_Classic status: todo (task file); after task 1._

#### Description

Expose configured special docs in collection metadata and the Web UI.

Requirements:

- collection metadata includes special-doc info
- collections page can surface quick-open affordances for configured docs
- if autodetect exists, UI can suggest rather than silently assume
- UI follows `Scholarly Dusk` conventions

Likely surfaces:

- collection card or detail affordances:
  - `Open home`
  - `Open log`
- maybe subtle badges/labels for configured roles

Do not:

- create a giant dashboard of all special docs
- make this a mandatory workflow
- introduce heavy new navigation chrome

#### Acceptance

- [ ] Special docs are visible in collection metadata.
- [ ] Collections UI exposes usable quick-open affordances.
- [ ] UI handles missing/unconfigured docs gracefully.
- [ ] Visual treatment matches existing collection page patterns.

### Task 3: Add agent/API/CLI access patterns for special docs

_Classic status: todo (task file); after tasks 1, 2._

#### Description

Add read-oriented access patterns for collection special docs outside the Web UI.

Requirements:

- API returns special-doc metadata
- MCP / skill / CLI can discover the configured home/log docs for a collection
- first pass should focus on discovery, not mutation

Possible surfaces:

- API collection metadata
- MCP collection metadata or dedicated "collection info" style tool
- CLI read-only command or extension to `collection list`
- skill guidance so agents know to check these canonical docs first

This is the agent/tooling complement to task `.2`.

#### Acceptance

- [ ] Non-UI surfaces can discover configured special docs for a collection.
- [ ] The first pass is discovery-oriented, not an overbuilt command set.
- [ ] Skill/docs explain how agents should use the metadata.
