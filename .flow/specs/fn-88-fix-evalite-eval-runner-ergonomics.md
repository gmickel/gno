---
id: fn-88-fix-evalite-eval-runner-ergonomics
title: Fix Evalite eval runner ergonomics
tracker:
  id: "d66808ba-530f-4487-9ddc-1381e9b3a06c"
  identifier: "GNO-5"
  url: "https://linear.app/gmickel/issue/GNO-5"
---

# Fix Evalite eval runner ergonomics

## Problem

The Evalite suites are useful for retrieval-quality work, but they are no longer safe as a standard release gate on Gordon's machine. During the v1.9.0 release attempt, `bun run eval` picked up duplicate eval files under `.claude/worktrees/awesome-wright/evals`, then ask-mode generation failed with a node-llama-cpp VRAM/context error. A focused canonical `ask.eval.ts` rerun also failed because generated answers had zero citations.

## Goals

- Make Evalite invocations deterministic so they only run canonical `evals/*.eval.ts` files from the repo root.
- Make ask-mode evals resource-aware and able to run without killing the local machine.
- Restore citation-bearing answers in ask eval fixtures or update the expectations if behavior changed intentionally.
- Keep Evalite local-only and opt-in unless Gordon explicitly asks for it.

## Non-Goals

- Do not re-add Evalite to CI or the standard release workflow.
- Do not weaken retrieval-quality thresholds just to get a pass.

## Proposed Approach

- Audit Evalite discovery/config so ignored worktrees and `.claude/worktrees/**` are excluded.
- Add a low-resource ask eval profile or skip path for native local generation when hardware cannot satisfy context requirements.
- Reproduce the zero-citation ask outputs with a minimal fixture and fix the root cause.
- Document the opt-in command and expected machine requirements.

## Acceptance Criteria

- `bun run eval:hybrid` runs only canonical repo evals.
- A focused ask eval command either passes on supported hardware or skips with a clear reason on unsupported hardware.
- No standard release checklist requires `bun run eval`.
- The failure mode from the v1.9.0 release attempt is documented in this spec/task context.

## Risks

- Evalite CLI discovery behavior may require a wrapper script rather than config-only changes.
- Ask-mode failures may expose a real citation regression beyond runner ergonomics.

## Closed on 2026-12-08

Closed without further building. Evalite is opt-in and no release gate runs it, which removed the pain from the v1.9.0 release. Nested-worktree discovery has not recurred: no worktrees exist under `.claude/worktrees/`, and MergeFoundry worktrees live outside the repository. Add an Evalite exclude if it comes back. The ask-eval memory and citation problems were not reproduced. Linear issue GNO-5 needs closing by hand.

## Status on 2026-12-08

Checked against `main` at v2.19.0 (d73aa741) during the move to Flow; read from code, docs and history, not re-run.

- Met: no release gate runs Evalite. `prerelease` excludes it, and `.github/CONTRIBUTING.md` marks it opt-in.
- Not met: nothing stops Evalite from finding eval files outside the repository's own `evals/` (for example copies under `.claude/worktrees`). That was inferred from Evalite's `**/*.eval.?(m)ts` discovery and not run. The ask eval skips only when `OPENAI_API_KEY` is missing and has no hardware or memory check.

## Remaining tasks

Carried over from the Flow-Next Classic task files when this repository moved to Flow. The task text is unchanged apart from heading levels.

### Task 1: Make Evalite opt-in and deterministic

_Classic status: todo (task file)._

#### Description

Make the Evalite runner safe to use on demand without making releases depend on it. The current known failures are: Evalite discovers duplicate suites under `.claude/worktrees/**`; ask-mode generation can fail local hardware with node-llama-cpp VRAM/context errors; and a focused ask eval produced zero-citation answers.

#### Acceptance

- [ ] Standard release docs/checklists do not require `bun run eval`.
- [ ] Evalite commands run only canonical repo eval files, not `.claude/worktrees/**` duplicates.
- [ ] Ask eval either passes with citation-bearing answers on supported hardware or skips with clear resource diagnostics.
- [ ] Runner behavior and hardware expectations are documented for explicit opt-in use.
