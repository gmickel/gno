---
id: fn-113-deferred-dependency-compatibility
title: Deferred dependency compatibility migrations
---

# fn-113-deferred-dependency-compatibility Deferred dependency compatibility migrations

## Overview

Keep automated dependency maintenance green while two non-routine upgrades are handled deliberately. Ultracite 7.9.4 changes the repository lint policy and configuration format, producing repository-wide findings; Ajv 8.20.0 is installed alongside Ajv 8.17.1 under `ajv-formats` by Bun 1.3.14, producing nominally incompatible TypeScript types.

## Scope

- Migrate Ultracite, Oxlint, oxlint-tsgolint, and Oxfmt as one tested toolchain.
- Decide and document the intended new lint policy; fix real findings without bulk unsafe rewrites.
- Upgrade Ajv after Bun can deduplicate the compatible `ajv-formats` dependency, or add a verified package-resolution constraint.
- Remove the corresponding Dependabot ignores once both migrations pass the full release gate.

## Approach

1. Reproduce each upgrade independently from a clean lockfile.
2. For the lint toolchain, migrate `.oxlintrc.json` to the supported module configuration and review newly enabled rules by category.
3. For Ajv, verify one runtime/type identity is used by both direct imports and `ajv-formats`.
4. Run lint, typecheck, full tests, documentation verification, package smoke, and CI before removing the ignores.

## Quick commands
- `bun install --frozen-lockfile`
- `bun run lint:check`
- `bun run typecheck`
- `bun test`
- `bun run prerelease`

## Acceptance
- [ ] Ultracite/Oxlint/Oxfmt use supported configuration and the repository has an explicitly reviewed green lint baseline.
- [ ] `oxlint --type-aware --type-check` runs with a compatible `oxlint-tsgolint` and does not panic.
- [ ] Ajv and `ajv-formats` share compatible runtime and TypeScript identities with schema tests passing.
- [ ] Dependabot ignores for the five packages are removed.
- [ ] Full local and GitHub CI gates pass.

## References
- Dependabot grouped update PR #162 (August 2026)
- Ultracite 7.9.4 requires module-based Oxlint configuration and enables substantially broader rules than 7.1.5.
- Oxlint 1.76.0 declares `oxlint-tsgolint >=7.0.2001`; the old 0.11.5 pin panics on `typescript/consistent-return`.
- Ajv 8.20.0 plus `ajv-formats` 3.0.1 currently resolves as two Ajv installations under Bun 1.3.14.

## Closed on 2026-12-08

Closed as written. The Ajv half shipped in #217, and the stale Ajv Dependabot ignore was removed on 2026-12-08. The lint toolchain (Ultracite, Oxlint, oxlint-tsgolint, Oxfmt) stays deliberately frozen through its four Dependabot ignores; migrating to Ultracite 8 would be a new decision. Security advisories go through Dependabot (PR #375) and `bun audit`, not this spec.

## Status on 2026-12-08

Checked against `main` at v2.19.0 (d73aa741) during the move to Flow; read from code, docs and history, not re-run.

- Met (part of task 2): Ajv 8.20.0 is pinned and `bun.lock` holds a single Ajv copy (98fd4eb1, #217, v2.0.0).
- Not met:
  - The Ajv Dependabot ignore is still in `.github/dependabot.yml`.
  - Task 1 (lint toolchain): Ultracite 7.1.5, Oxlint 1.43.0 and Oxfmt 0.28.0 are unchanged, and the four lint-toolchain ignores remain.
  - Task 3: advisories are not mapped to owners. `package.json` has two overrides from #217, with no rationale recorded.

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Migrate the lint toolchain and policy

_Classic status: todo (task file)._

#### Description
Upgrade Ultracite, Oxlint, oxlint-tsgolint, and Oxfmt together. Migrate configuration, triage the new rule set, and preserve type-aware linting without suppressing real defects.

#### Acceptance
- Supported module configuration replaces obsolete named-config strings.
- Oxlint type-aware and type-check modes complete without a tsgolint panic.
- Newly enabled rules are explicitly adopted, scoped, or rejected with rationale.
- Full prerelease and CI gates pass.
- Four lint-toolchain Dependabot ignores are removed.

### Task 2: Resolve Ajv and ajv-formats type identity

_Classic status: todo (task file)._

#### Description
Upgrade the direct Ajv dependency without creating a second nominal Ajv type under ajv-formats. Prefer a fixed Bun resolver; otherwise use a narrowly documented package resolution constraint.

#### Acceptance
- Root Ajv and ajv-formats use compatible runtime and TypeScript identities.
- Schema contract tests and full prerelease gates pass.
- The Ajv Dependabot ignore is removed.

### Task 3: Resolve transitive dependency security advisories

_Classic status: todo (task file)._

#### Description
Audit and resolve the transitive dependency advisories that remain after all safe direct dependency upgrades. Prefer upstream releases or dependency removal over package-manager overrides. Treat compatibility, runtime behavior, package contents, and native install scripts as release gates.

#### Acceptance
- `bun audit` findings are mapped to their direct dependency owners and reachable GNO surfaces.
- Every actionable advisory is fixed through an upstream-compatible upgrade, dependency replacement, or removal; any genuinely upstream-blocked item has a documented owner, upstream reference, and review date.
- No forced transitive override is accepted without full `bun run prerelease`, Web UI E2E, PDF E2E, and package smoke evidence.
- Direct dependencies remain pinned and required lifecycle scripts are reviewed before trust changes.
