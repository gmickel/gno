import { expect, test } from "bun:test";

import { handleBrowseTree } from "../../src/serve/routes/api";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";

test("Browse orders logical records and validates only active rows in scope", async () => {
  const store = new SqliteAdapter();
  expect((await store.open(":memory:", "unicode61")).ok).toBe(true);
  try {
    const collections = ["notes", "docs"].map((name) => ({
      name,
      path: `/synthetic/${name}`,
      pattern: "**/*.md",
      include: [],
      exclude: [],
    }));
    expect((await store.syncCollections(collections)).ok).toBe(true);
    for (const [collection, relPath, recordSourcePath] of [
      ["notes", "b.md", "exports/mail.mbox"],
      ["notes", "a.md", "exports/mail.mbox"],
      ["notes", "c.md", ""],
      ["notes", "old.md", undefined],
      ["docs", "z.md", undefined],
    ] as const) {
      const result = await store.upsertDocument({
        collection,
        relPath,
        recordSourcePath,
        sourceHash: Bun.SHA256.hash(relPath, "hex"),
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 10,
        sourceMtime: "2026-01-01T00:00:00Z",
      });
      expect(result.ok).toBe(true);
    }
    expect((await store.markInactive("notes", ["old.md"])).ok).toBe(true);
    const db = store.getRawDb();
    db.run("UPDATE documents SET typed_metadata = '[]' WHERE active = 0");

    const all = await store.listActiveDocumentsForBrowse();
    expect(all.ok && all.value).toMatchObject([
      { collection: "docs", relPath: "z.md", recordSourcePath: null },
      {
        collection: "notes",
        relPath: "a.md",
        recordSourcePath: "exports/mail.mbox",
      },
      {
        collection: "notes",
        relPath: "b.md",
        recordSourcePath: "exports/mail.mbox",
      },
      { collection: "notes", relPath: "c.md", recordSourcePath: "" },
    ]);

    db.run(
      "UPDATE documents SET typed_metadata = '[]' WHERE collection = 'docs'"
    );
    const notes = await store.listActiveDocumentsForBrowse("notes");
    expect(notes.ok && notes.value).toEqual(all.ok && all.value.slice(1));
    const response = await handleBrowseTree(store);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: "RUNTIME",
        message: "Invalid typed metadata: expected object",
      },
    });
  } finally {
    await store.close();
  }
});
