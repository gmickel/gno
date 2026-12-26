import { afterAll, beforeAll, expect, test } from "bun:test";
import { minimatch } from "minimatch";

import { createDefaultConfig } from "../../src/config/defaults";
import { expandGlobs } from "../../src/core/multi-get-globs";
import { multiGetDocuments } from "../../src/sdk/documents";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";

const store = new SqliteAdapter();
const config = createDefaultConfig();
const paths = [
  "docs/z.md",
  "docs/a.md",
  "docs/😀.md",
  "docs//repeated.md",
  "docs\\windows.md",
  "docs/.hidden.md",
  "docs/sub/deep.md",
  "docs0/sibling.md",
  "a/c",
  "a/b/c",
  "a//b/c",
  "other/a.md",
  "café/é.md",
  "100%_done/a.md",
];

beforeAll(async () => {
  config.collections = ["notes", "other"].map((name) => ({
    name,
    path: `/${name}`,
    pattern: "**/*",
    include: [],
    exclude: [],
  }));
  for (const result of [
    await store.open(":memory:", "porter"),
    await store.syncCollections(config.collections),
    await store.upsertContent("sample", "Sample content"),
  ]) {
    if (!result.ok) throw new Error(result.error.message);
  }
  for (const relPath of [...paths, "docs/gone.md", "docs/elsewhere.md"]) {
    const result = await store.upsertDocument({
      collection: relPath === "docs/elsewhere.md" ? "other" : "notes",
      relPath,
      sourceHash: Bun.SHA256.hash(relPath, "hex"),
      sourceMime: "text/markdown",
      sourceExt: ".md",
      sourceSize: 14,
      sourceMtime: "2026-01-02T08:00:00Z",
      mirrorHash: "sample",
    });
    if (!result.ok) throw new Error(result.error.message);
  }
  await store.markInactive("notes", ["docs/gone.md"]);
});

afterAll(async () => {
  await store.close();
});

test("collection globs preserve ID order and full minimatch semantics", async () => {
  for (const pattern of [
    "docs/*.md",
    "docs/*",
    "docs/**",
    "docs/?[.]md",
    "docs/@(z|a).*",
    "docs/\\a.*",
    "a/b/*/../../c*",
    "!docs/*.md",
    "a//b/*",
    "a/b/*",
    "café/*.md",
    "100%_done/*.md",
    "**/*.md",
    "#ignored/*",
    "missing/*.md",
  ]) {
    const expected = paths
      .filter((path) => minimatch(path, pattern))
      .map((path) => `notes/${path}`);
    const actual = await multiGetDocuments(store, config, [`notes/${pattern}`]);
    expect(actual).toEqual(await multiGetDocuments(store, config, expected));
  }
});

test("overlapping globs count duplicates before deduplication and keep skips", async () => {
  const result = await multiGetDocuments(store, config, [
    "notes/docs/a.md,notes/docs/[az].md",
    "notes/docs/z.md",
    "bad*",
    "notes/docs/gone.md",
    "other/docs/*.md",
  ]);
  expect(result.documents.map((doc) => doc.uri)).toEqual([
    "gno://notes/docs/a.md",
    "gno://notes/docs/z.md",
    "gno://other/docs/elsewhere.md",
  ]);
  expect(result.meta).toMatchObject({ requested: 7, returned: 3, skipped: 2 });
  expect(result.skipped).toEqual([
    { ref: "bad*", reason: "invalid_ref" },
    { ref: "notes/docs/gone.md", reason: "not_found" },
  ]);
});

test("invalid patterns throw only when there are active paths to test", async () => {
  const pattern = `absent/*${"x".repeat(65_536)}`;
  const empty = await multiGetDocuments(store, config, [`empty/${pattern}`]);
  expect(empty.meta.requested).toBe(0);
  const failure = await multiGetDocuments(store, config, [
    `notes/${pattern}`,
  ]).catch((cause: unknown) => cause);
  expect(failure).toEqual(new TypeError("pattern is too long"));
});

test("corrupt candidate metadata fails the whole glob on both surfaces", async () => {
  const ref = "notes/docs/*.md";
  const update = store
    .getRawDb()
    .query(
      "UPDATE documents SET typed_metadata = ? WHERE collection = 'notes' AND rel_path = 'docs/a.md'"
    );
  update.run("{");
  try {
    expect(await expandGlobs([ref], store, "ignore")).toEqual({
      expanded: [],
      invalidRefs: [],
    });
    const result = await multiGetDocuments(store, config, [ref]);
    expect(result.documents).toEqual([]);
    expect(result.skipped).toEqual([{ ref, reason: "invalid_ref" }]);
  } finally {
    update.run(null);
  }
});
