import { expect, test } from "bun:test";

import { createVariantStatusFixture } from "./helpers/variant-status";

const edit = {
  collection: "notes",
  relPath: "alpha.md",
  sourceHash: "edited",
  sourceMime: "text/markdown",
  sourceExt: ".md",
  sourceSize: 20,
  sourceMtime: "2026-09-06T00:00:00Z",
  mirrorHash: "shared",
  title: "Changed",
};

const insertLegacy = `INSERT INTO content_vectors
  (mirror_hash, seq, model, embed_fingerprint, embedding)
  VALUES ('shared', 0, 'other-model', 'fp', zeroblob(8))`;

test("legacy coverage can change between writes in one transaction", async () => {
  const { store } = await createVariantStatusFixture(":memory:");
  const db = store.getRawDb();
  const legacy = () => db.query("SELECT model FROM content_vectors").all();
  db.run("BEGIN IMMEDIATE");
  try {
    expect((await store.upsertDocument(edit)).ok).toBe(true);
    expect(db.query("SELECT * FROM vector_owners").all()).toHaveLength(4);
    expect(db.query("SELECT * FROM vector_gc_candidates").all()).toHaveLength(
      2
    );

    db.run(insertLegacy);
    expect(
      (await store.upsertDocument({ ...edit, title: " Changed " })).ok
    ).toBe(true);
    expect(legacy()).toEqual([{ model: "other-model" }]);
    // Beta takes over the shared mirror, changing the actual embedding input.
    expect(await store.markInactive("notes", ["alpha.md"])).toMatchObject({
      ok: true,
      value: 1,
    });
    expect(legacy()).toEqual([]);

    expect((await store.markInactive("notes", ["beta.md"])).ok).toBe(true);
    expect((await store.markInactive("archive", ["alpha.md"])).ok).toBe(true);
    // With conflicting inactive titles even a matching restore needs a new vector.
    db.run(insertLegacy);
    expect((await store.upsertDocument(edit)).ok).toBe(true);
    expect(legacy()).toEqual([]);
    expect(
      db
        .query(
          "SELECT change_kind FROM document_changes ORDER BY sequence DESC LIMIT 1"
        )
        .get()
    ).toEqual({ change_kind: "reactivate" });
  } finally {
    db.run("ROLLBACK");
    await store.close();
  }
});

test.each([
  [
    "DROP INDEX idx_documents_mirror_hash",
    "no such index: idx_documents_mirror_hash",
  ],
  [
    `CREATE TEMP TRIGGER late AFTER UPDATE ON documents BEGIN ${insertLegacy}; END`,
    "Legacy vectors appeared during document mutation",
  ],
  [
    "CREATE TRIGGER reject BEFORE INSERT ON document_changes BEGIN SELECT RAISE(ABORT, 'no journal'); END",
    "no journal",
  ],
])(
  "empty legacy store rolls back failed edits with %s",
  async (sql, message) => {
    const { store } = await createVariantStatusFixture(":memory:");
    const db = store.getRawDb();
    try {
      db.exec(sql);
      expect(await store.upsertDocument(edit)).toMatchObject({
        ok: false,
        error: { code: "QUERY_FAILED", message },
      });
      expect(
        db
          .query(
            "SELECT title FROM documents WHERE collection = 'notes' AND rel_path = 'alpha.md'"
          )
          .get()
      ).toEqual({ title: "Alpha" });
      expect(db.query("SELECT * FROM content_vectors").all()).toEqual([]);
      expect(db.query("SELECT * FROM vector_owners").all()).toHaveLength(6);
      expect(db.query("SELECT * FROM vector_gc_candidates").all()).toEqual([]);
      expect(db.query("SELECT * FROM document_changes").all()).toHaveLength(4);
    } finally {
      await store.close();
    }
  }
);
