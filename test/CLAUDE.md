# Testing

GNO test suite using Bun's built-in test runner.

## Structure

```
test/
├── cli/           # CLI command tests
├── mcp/           # MCP server tests
├── serve/         # Web UI/API tests
├── pipeline/      # Search pipeline tests
├── llm/           # LLM adapter tests
├── store/         # SQLite store tests
├── config/        # Configuration tests
├── converters/    # File converter tests
├── ingestion/     # Document ingestion tests
├── spec/          # Contract tests (schema validation)
│   └── schemas/   # JSON schema validators
├── eval/          # Evaluation framework tests
├── fixtures/      # Test data
│   ├── docs/      # Sample documents
│   ├── docs-corpus/ # Larger test corpus
│   ├── config/    # Config file examples
│   ├── conversion/ # Converter test files
│   └── outputs/   # Expected outputs
└── helpers/       # Test utilities
    ├── cleanup.ts # DB cleanup helpers
    └── dom.tsx    # DOM render/location helpers
```

## Running Tests

```bash
# All tests
bun test

# Web UI DOM suite
bun run test:web

# Browser smoke path (requires Chromium once)
bun run test:e2e:install
bun run test:e2e

# Specific directory
bun test test/cli/
bun test test/pipeline/

# Single file
bun test test/cli/search.test.ts

# Watch mode
bun test --watch
```

## Temporary Files

`test/preload/temp-dir.ts` gives every `bun test` run its own directory and
points TMPDIR (TEMP/TMP on Windows) at it; the directory is removed when the
run ends. Create test files under `tmpdir()`, never a literal `/tmp`, so they
go with the run, and still remove large trees (copied packages, imports) in a
`finally` so one long run does not pile them up. Set `GNO_TEST_KEEP_TMP=1` to
keep the run directory for inspection. `bun run test:tmp-check` runs the suite
and fails when anything escapes the sweep.

## Test Patterns

### DOM React Tests

Import React Testing Library functions from `test/helpers/dom.tsx`. It sets up
`happy-dom` before `screen` and `userEvent` bind to the document. A test that
only needs browser globals can use a side-effect import of the same helper.
When a test imports both helper functions and UI components statically,
put a side-effect import of `test/helpers/happy-dom.ts` first. Radix chooses
its layout hook when the component module loads.

```typescript
import { renderWithUser, screen } from "../../helpers/dom";

const { user } = renderWithUser(<MyComponent />);
await user.click(screen.getByRole("button", { name: "Open" }));
```

### Module Mocking For UI Tests

For modules like `apiFetch`, install the mock before importing the component,
then use dynamic import:

```typescript
import { mock, test } from "bun:test";

const apiFetch = mock(async () => ({ data: null, error: null }));

void mock.module("../../../src/serve/public/hooks/use-api", () => ({
  apiFetch,
}));

test("component", async () => {
  const { MyComponent } = await import("../../../src/serve/public/MyComponent");
  // render and assert
});
```

This keeps Bun's existing `mock.module()` pattern working for DOM tests.

### Basic Test

```typescript
import { test, expect } from "bun:test";

test("description", () => {
  expect(result).toBe(expected);
});
```

### Async Test

```typescript
test("async operation", async () => {
  const result = await someAsyncFn();
  expect(result).toMatchObject({ key: "value" });
});
```

### Using Fixtures

```typescript
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = readFileSync(
  join(__dirname, "../fixtures/docs/sample.md"),
  "utf-8"
);
```

## Contract Tests

Tests in `test/spec/schemas/` validate JSON outputs against schemas:

```typescript
import schema from "../../../spec/output-schemas/search-results.schema.json";

test("output matches schema", () => {
  // Run command with --json
  // Validate against schema
});
```

## Test Database

Tests use isolated SQLite databases via helpers:

```typescript
import { createTestDb, cleanup } from "../helpers/cleanup";

let db: Database;

beforeEach(() => {
  db = createTestDb();
});

afterEach(() => {
  cleanup(db);
});
```

## Guidelines

- Use `bun:test` imports, not jest/vitest
- Prefer `bun run test:web` for interactive React coverage
- Prefer async/await over done callbacks
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat
- Use fixtures for test data, don't inline large strings

## Tag Contract Tests

Tag system schema validation in `test/spec/schemas/`:

- `tags.schema.test.ts` - Validates list_tags, tag add/remove responses
- Tests tag normalization (lowercase, trim) and validation rules
- Covers both frontmatter and user-added tag sources
