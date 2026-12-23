---
id: support-bun-1-5
title: Test and support Bun 1.5 next to 1.4
---

## Goal

Make Bun 1.5 a tested runtime for GNO, so people who already run it get the same behaviour as on 1.4. `engines.bun` is `>=1.4.1`, so a fresh install picks up 1.5 today, while pull requests and releases run the full suite on 1.4.2 only.

## Acceptance Criteria

- **R1:** The full test suite passes on Bun 1.5 and on 1.4.2 from the same commit, on Linux, macOS and Windows. A test that fails on both versions is reported as unrelated and does not block.
- **R2:** Every `expect(...).rejects` and `expect(...).resolves` in the test suite is awaited or returned. Each changed test still checks what it checked before.
- **R3 [inferred]:** A pull request that changes runtime code runs the suite on Linux with a pinned Bun 1.5 as well as 1.4.2, and `CI result` fails when either fails. Weekly and manual CI run the suite on the latest Bun on all three systems.
- **R4:** GNO keeps working on Bun 1.4.1 and later. `engines.bun` stays `>=1.4.1`, the 1.4.1 watcher jobs stay, and no code needs an API that only 1.5 has.
- **R5:** An index created on 1.4.2 can be opened, updated and searched on 1.5, and then again on 1.4.2, on Linux, macOS and Windows. Nothing is migrated or embedded again, and the documents, their order and their scores stay the same.
- **R6:** The packed npm package works on 1.5 for indexing, `gno search`, `gno query` with a local model, `gno mcp`, and `gno serve` including `--detach`, `--status` and `--stop`.
- **R7:** A defect that shows up only on 1.5 gets a fix that also passes on 1.4.2, with a regression test. If the cause is in Bun and GNO cannot avoid it, `docs/TROUBLESHOOTING.md` names the symptom and what to do.
- **R8 [inferred]:** The CI table in `.github/CONTRIBUTING.md` shows where each Bun version runs, and `docs/INSTALLATION.md` names the tested versions. gno.sh follows if its install page changes.

## Boundaries

- **The default stays 1.4.2:** in `package.json`, in the release workflows and in the desktop app. `devDependencies.bun` also decides which Bun the desktop app ships, so changing it needs a desktop check. That is a later chore, after the first 1.5 patch release.
- No minimum version bump, no new dependency, no change to the index format.
- No bundling, bytecode or native build. See `native-gno-build`.
- No speed claims in the docs or the changelog.
- Changes to tests, CI and docs need no GNO release. A fix in shipped code (R7) does.

## Decision Context

**Results on Bun 1.5.0 (measured)**

| Check | Before this change | With this change |
| --- | --- | --- |
| Full suite, Linux x64 | 1 test fails | same result as on 1.4.2, 6,792 pass |
| Full suite, macOS arm64 | 1 test fails only on 1.5 | passes in CI |
| Full suite, Windows x64 | not run | passes in CI |
| Watcher tests and live watcher smoke, three systems | pass | pass |
| 87 searches (keyword, semantic, hybrid) | same documents, order and scores as on 1.4.2 | not repeated |
| Installed npm package, one index used alternately on both versions, created on either | not run | same results, no migration, nothing embedded twice on Linux, macOS and Windows |

**The failing test.** `test/eval/agentic/agent-model-lock.test.ts` did not await `.rejects`. On 1.4 the test paused at that line until the promise settled. On 1.5 it carries on, so its temporary files were removed before the check read them. The assertion itself still worked: a wrong expectation fails on both versions.

The suite had 112 such assertions, and 59 in 18 files were not awaited. Only one failed, but the others could break the same way when cleanup follows them. `jest/valid-expect` and `vitest/valid-expect` in oxlint do not report the two files tried, so the suite on 1.5 is the safeguard, and no custom lint rule is added.

**An import cycle that only CI showed.** `src/mcp/tools/index.ts` and the tool modules import each other. `ask.ts`, `memory-shared.ts` and `request-status.ts` could not be loaded first, on either version. The suite hid that on 1.4 and failed on Linux CI on 1.5, with the same file order. GNO itself always loads `index.ts` first, so users were not affected. The three schemas now live in `input-schemas.ts`, outside the cycle, and a test loads every tool module in its own process. Moving `runTool` out of `index.ts` would remove the whole cycle, but touches about 30 files for no further effect.

**Package scripts hide the runtime.** Inside `bun run`, `bun` is the pinned version from `node_modules/.bin`. A CI job that selects 1.5 and then calls a package script tests 1.4.2. The jobs call the scripts directly, and a test in `test/scripts/ci.test.ts` checks that.

**Pinned on pull requests, latest every week.** A pull request must not turn red because Bun published a release overnight. The weekly run finds that instead, as the watcher jobs do now.

**Windows.** Bun 1.5 replaced its Windows foundation, so this was the likeliest source of real defects. None turned up. Pull requests test Windows on 1.4.2 only, and the weekly run covers the latest Bun.

**No release.** No defect needed a fix in GNO's behaviour. The moved schemas ship with the next release and leave the MCP tool list identical.

**gno.sh.** Its install page says Bun 1.4.1 or newer, which stays true, so it does not change.

## Open Questions

None.
