/**
 * The bulk link resolver may stop its document pass early (past its cap). It
 * must not leave a half-read cursor holding the connection's read snapshot:
 * on a WAL database that hides other connections' commits and turns the next
 * write into SQLITE_BUSY_SNAPSHOT.
 */
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
// node:fs/promises (directory operations only), node:os and node:path build the temp database.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveGraphLinkTargetsBulk } from "../../src/store/sqlite/graph-link-bulk-resolver";
import { safeRm } from "../helpers/cleanup";

let root = "";
const open: Database[] = [];

afterEach(async () => {
  for (const db of open.splice(0)) db.close();
  if (root) await safeRm(root);
  root = "";
});

test("declining past the cap releases the read snapshot", async () => {
  root = await mkdtemp(join(tmpdir(), "gno-bulk-cursor-"));
  const path = join(root, "index.sqlite");
  const reader = new Database(path);
  open.push(reader);
  reader.run("PRAGMA journal_mode = WAL");
  reader.run(`CREATE TABLE documents (id INTEGER PRIMARY KEY, docid TEXT,
    collection TEXT, title TEXT, rel_path TEXT, active INTEGER)`);
  for (const [id, name] of ["a", "b", "c"].entries())
    reader.run("INSERT INTO documents VALUES (?, ?, 'notes', 'Note', ?, 1)", [
      id + 1,
      `#${name}`,
      `${name}/note.md`,
    ]);
  const writer = new Database(path);
  open.push(writer);

  // Three documents titled "Note" are candidates; a cap of one declines.
  expect(
    resolveGraphLinkTargetsBulk(
      reader,
      [{ targetRefNorm: "note", targetCollection: "notes", linkType: "wiki" }],
      1
    )
  ).toBeNull();

  writer.run("UPDATE documents SET title = 'Changed' WHERE id = 1");
  // No reader still holds a snapshot, so a full checkpoint is not busy.
  expect(
    writer.query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)").get()
      ?.busy
  ).toBe(0);
  expect(
    reader
      .query<{ title: string }, []>("SELECT title FROM documents WHERE id = 1")
      .get()?.title
  ).toBe("Changed");
  reader.run("UPDATE documents SET title = 'Again' WHERE id = 2");
  expect(
    writer
      .query<{ title: string }, []>("SELECT title FROM documents WHERE id = 2")
      .get()?.title
  ).toBe("Again");
});
