/**
 * Integration tests for SQLite adapter.
 */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  spyOn,
  test,
} from "bun:test";

// Windows SQLite file handles may not release immediately after close()
// Increase timeout to allow safeRm retries in afterEach hooks
if (process.platform === "win32") {
  setDefaultTimeout(15_000);
}

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ChunkInput, DocumentInput } from "../../src/store/types";

import {
  type Collection,
  type Context,
  DEFAULT_BUSY_TIMEOUT_MS,
} from "../../src/config/types";
import { getEmbeddingFingerprint } from "../../src/embed/fingerprint";
import { SqliteAdapter } from "../../src/store";
import { migrations } from "../../src/store/migrations";
import { safeRm } from "../helpers/cleanup";

const LATEST_MIGRATION_VERSION = migrations.at(-1)!.version;

describe("SqliteAdapter", () => {
  let adapter: SqliteAdapter;
  let testDir: string;
  let dbPath: string;

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "gno-store-test-"));
    dbPath = join(testDir, "test.sqlite");
    adapter = new SqliteAdapter();
  });

  afterEach(async () => {
    await adapter.close();
    await safeRm(testDir);
  });

  describe("lifecycle", () => {
    test("close releases separately prepared statements immediately", async () => {
      expect((await adapter.open(dbPath, "unicode61")).ok).toBe(true);
      const statement = adapter.getRawDb().prepare("SELECT 1 AS value");
      expect(statement.get()).toEqual({ value: 1 });
      await adapter.close();
      expect(() => statement.get()).toThrow("Database has closed");
      await adapter.close();
    });

    test("falls back to deferred close only for native statement contention", async () => {
      expect((await adapter.open(dbPath, "unicode61")).ok).toBe(true);
      const db = adapter.getRawDb();
      const statement = db.prepare("SELECT 1 AS value");
      const nativeClose = db.close.bind(db);
      const closeSpy = spyOn(db, "close").mockImplementation((strict) => {
        // Older Bun leaves noncached statements outstanding after strict close.
        if (strict) throw new Error("database is locked");
        nativeClose(strict);
      });
      try {
        await adapter.close();
        expect(closeSpy.mock.calls).toEqual([[true], [false]]);
        expect(adapter.isOpen()).toBe(false);
        expect(statement.get()).toEqual({ value: 1 });
      } finally {
        closeSpy.mockRestore();
        statement.finalize();
      }
    });

    test("does not hide unrelated native close errors", async () => {
      expect((await adapter.open(dbPath, "unicode61")).ok).toBe(true);
      const db = adapter.getRawDb();
      const failure = new Error("disk I/O error");
      const closeSpy = spyOn(db, "close").mockImplementation(() => {
        throw failure;
      });
      try {
        const result = await adapter.close().catch((cause: unknown) => cause);
        expect(result).toBe(failure);
        expect(closeSpy.mock.calls).toEqual([[true]]);
      } finally {
        closeSpy.mockRestore();
      }
    });

    test("opens and closes database", async () => {
      expect(adapter.isOpen()).toBe(false);

      const result = await adapter.open(dbPath, "unicode61");
      expect(result.ok).toBe(true);
      expect(adapter.isOpen()).toBe(true);

      await adapter.close();
      expect(adapter.isOpen()).toBe(false);
    });

    test("runs initial migrations on fresh database", async () => {
      const result = await adapter.open(dbPath, "unicode61");

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.applied).toContain(1);
      expect(result.value.applied).toContain(2);
      expect(result.value.applied).toContain(3);
      expect(result.value.applied).toContain(4);
      expect(result.value.currentVersion).toBe(LATEST_MIGRATION_VERSION);
      expect(result.value.ftsTokenizer).toBe("unicode61");
    });

    test("applies default busy_timeout of 60000ms", async () => {
      const result = await adapter.open(dbPath, "unicode61");
      expect(result.ok).toBe(true);

      const timeout = adapter
        .getRawDb()
        .query<{ timeout: number }, []>("PRAGMA busy_timeout")
        .get()?.timeout;
      expect(timeout).toBe(DEFAULT_BUSY_TIMEOUT_MS);
    });

    test("applies configured busy_timeout", async () => {
      const result = await adapter.open(dbPath, "unicode61", 12_000);
      expect(result.ok).toBe(true);

      const timeout = adapter
        .getRawDb()
        .query<{ timeout: number }, []>("PRAGMA busy_timeout")
        .get()?.timeout;
      expect(timeout).toBe(12_000);
    });

    test("openReadOnly applies configured busy_timeout", async () => {
      const created = await adapter.open(dbPath, "unicode61", 45_000);
      expect(created.ok).toBe(true);
      await adapter.close();

      const readonly = adapter.openReadOnly(dbPath, 45_000);
      expect(readonly.ok).toBe(true);

      const timeout = adapter
        .getRawDb()
        .query<{ timeout: number }, []>("PRAGMA busy_timeout")
        .get()?.timeout;
      expect(timeout).toBe(45_000);
    });

    test("skips migrations on reopened database", async () => {
      // First open
      let result = await adapter.open(dbPath, "unicode61");
      expect(result.ok).toBe(true);
      await adapter.close();

      // Second open
      result = await adapter.open(dbPath, "unicode61");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.applied).toHaveLength(0);
      expect(result.value.currentVersion).toBe(LATEST_MIGRATION_VERSION);
    });

    test("rejects tokenizer mismatch", async () => {
      // First open with unicode61
      let result = await adapter.open(dbPath, "unicode61");
      expect(result.ok).toBe(true);
      await adapter.close();

      // Second open with porter - should fail
      adapter = new SqliteAdapter();
      result = await adapter.open(dbPath, "porter");
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }

      expect(result.error.code).toBe("MIGRATION_FAILED");
      expect(result.error.message).toContain("tokenizer mismatch");
    });

    test("reopens during an active writer transaction without lock failure", async () => {
      const first = new SqliteAdapter();
      const second = new SqliteAdapter();
      try {
        const firstOpen = await first.open(dbPath, "unicode61");
        expect(firstOpen.ok).toBe(true);

        const holdTransaction = first.withTransaction(async () => {
          await Bun.sleep(150);
          return undefined;
        });

        await Bun.sleep(25);

        const secondOpen = await second.open(dbPath, "unicode61");
        expect(secondOpen.ok).toBe(true);

        await holdTransaction;
      } finally {
        await second.close();
        await first.close();
      }
    });

    test("serializes concurrent outer transactions without treating them as nested", async () => {
      expect((await adapter.open(dbPath, "unicode61")).ok).toBe(true);
      adapter
        .getRawDb()
        .exec("CREATE TABLE transaction_probe (value TEXT NOT NULL)");
      const events: string[] = [];
      let releaseFirst!: () => void;
      const firstHeld = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });

      const first = adapter.withTransaction(async () => {
        events.push("first:start");
        adapter
          .getRawDb()
          .run("INSERT INTO transaction_probe (value) VALUES (?)", ["first"]);
        await firstHeld;
        events.push("first:end");
      });
      await Bun.sleep(10);
      const second = adapter.withTransaction(async () => {
        events.push("second:start");
        adapter
          .getRawDb()
          .run("INSERT INTO transaction_probe (value) VALUES (?)", ["second"]);
        events.push("second:end");
      });

      await Bun.sleep(10);
      expect(events).toEqual(["first:start"]);
      releaseFirst();
      const [firstResult, secondResult] = await Promise.all([first, second]);
      expect(firstResult.ok).toBe(true);
      expect(secondResult.ok).toBe(true);
      expect(events).toEqual([
        "first:start",
        "first:end",
        "second:start",
        "second:end",
      ]);
      expect(
        adapter
          .getRawDb()
          .query<{ value: string }, []>(
            "SELECT value FROM transaction_probe ORDER BY rowid"
          )
          .all()
          .map((row) => row.value)
      ).toEqual(["first", "second"]);
    });

    test("uses a savepoint only for nested work in the same async context", async () => {
      expect((await adapter.open(dbPath, "unicode61")).ok).toBe(true);
      adapter
        .getRawDb()
        .exec("CREATE TABLE nested_transaction_probe (value TEXT NOT NULL)");

      const result = await adapter.withTransaction(async () => {
        adapter
          .getRawDb()
          .run("INSERT INTO nested_transaction_probe (value) VALUES (?)", [
            "outer",
          ]);
        const nested = await adapter.withTransaction(async () => {
          adapter
            .getRawDb()
            .run("INSERT INTO nested_transaction_probe (value) VALUES (?)", [
              "inner",
            ]);
        });
        expect(nested.ok).toBe(true);
      });

      expect(result.ok).toBe(true);
      expect(
        adapter
          .getRawDb()
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM nested_transaction_probe"
          )
          .get()?.count
      ).toBe(2);
    });

    test("keeps WAL journal mode in CI for cross-process reads", async () => {
      const previousCi = process.env.CI;
      process.env.CI = "true";

      try {
        const result = await adapter.open(dbPath, "unicode61");
        expect(result.ok).toBe(true);

        const journalMode = adapter
          .getRawDb()
          .query<{ journal_mode: string }, []>("PRAGMA journal_mode")
          .get()?.journal_mode;

        expect(journalMode?.toLowerCase()).toBe("wal");
      } finally {
        if (previousCi === undefined) {
          delete process.env.CI;
        } else {
          process.env.CI = previousCi;
        }
      }
    });
  });

  describe("collections sync", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("syncs collections from config", async () => {
      const collections: Collection[] = [
        {
          name: "notes",
          path: "/home/user/notes",
          pattern: "**/*.md",
          include: [".md"],
          exclude: [".git"],
        },
        {
          name: "docs",
          path: "/home/user/docs",
          pattern: "**/*",
          include: [],
          exclude: [],
          egressPolicy: "lan",
        },
      ];

      const syncResult = await adapter.syncCollections(collections);
      expect(syncResult.ok).toBe(true);

      const getResult = await adapter.getCollections();
      expect(getResult.ok).toBe(true);
      if (!getResult.ok) {
        return;
      }

      expect(getResult.value).toHaveLength(2);

      const notes = getResult.value.find((c) => c.name === "notes");
      expect(notes).toBeDefined();
      expect(notes?.path).toBe("/home/user/notes");
      expect(notes?.pattern).toBe("**/*.md");
      expect(notes?.include).toEqual([".md"]);
      expect(notes?.exclude).toEqual([".git"]);
      expect(notes?.egressPolicy).toBe("local_only");
      expect(notes?.egressPolicySource).toBe("config_default");
      const docs = getResult.value.find((c) => c.name === "docs");
      expect(docs?.egressPolicy).toBe("lan");
      expect(docs?.egressPolicySource).toBe("explicit");
    });

    test("preserves legacy provenance until explicit choice and tightens omission", async () => {
      const db = adapter.getRawDb();
      db.run(
        `INSERT INTO collections (name, path, pattern)
         VALUES ('notes', '/notes', '**/*')`
      );
      const base: Collection = {
        name: "notes",
        path: "/notes",
        pattern: "**/*",
        include: [],
        exclude: [],
      };

      expect((await adapter.syncCollections([base])).ok).toBe(true);
      let stored = await adapter.getCollections();
      expect(stored.ok).toBe(true);
      if (!stored.ok) return;
      expect(stored.value[0]).toMatchObject({
        egressPolicy: "local_only",
        egressPolicySource: "legacy_default",
      });

      expect(
        (await adapter.syncCollections([{ ...base, egressPolicy: "remote" }]))
          .ok
      ).toBe(true);
      stored = await adapter.getCollections();
      expect(stored.ok).toBe(true);
      if (!stored.ok) return;
      expect(stored.value[0]).toMatchObject({
        egressPolicy: "remote",
        egressPolicySource: "explicit",
      });

      expect((await adapter.syncCollections([base])).ok).toBe(true);
      stored = await adapter.getCollections();
      expect(stored.ok).toBe(true);
      if (!stored.ok) return;
      expect(stored.value[0]).toMatchObject({
        egressPolicy: "local_only",
        egressPolicySource: "config_default",
      });
    });

    test("keeps unlisted collections; removes only named ones", async () => {
      const initialCollections: Collection[] = [
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
        {
          name: "docs",
          path: "/docs",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ];

      await adapter.syncCollections(initialCollections);

      // Remove 'docs' from config
      const updatedCollections: Collection[] = [
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ];

      await adapter.syncCollections(updatedCollections);
      const kept = await adapter.getCollections();
      expect(
        kept.ok &&
          kept.value.map(({ name }) => name).sort((a, b) => a.localeCompare(b))
      ).toEqual(["docs", "notes"]);

      await adapter.syncCollections(updatedCollections, { remove: ["docs"] });

      const result = await adapter.getCollections();
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.name).toBe("notes");
    });
  });

  describe("contexts sync", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("syncs contexts from config", async () => {
      const contexts: Context[] = [
        { scopeType: "global", scopeKey: "/", text: "Global context" },
        {
          scopeType: "collection",
          scopeKey: "notes:",
          text: "Notes collection context",
        },
      ];

      const syncResult = await adapter.syncContexts(contexts);
      expect(syncResult.ok).toBe(true);

      const getResult = await adapter.getContexts();
      expect(getResult.ok).toBe(true);
      if (!getResult.ok) {
        return;
      }

      expect(getResult.value).toHaveLength(2);

      const global = getResult.value.find((c) => c.scopeType === "global");
      expect(global?.text).toBe("Global context");
    });

    test("preserves multiple texts at one scope and dedupes exact tuples", async () => {
      const contexts: Context[] = [
        {
          scopeType: "collection",
          scopeKey: "notes:",
          text: "First context",
        },
        {
          scopeType: "collection",
          scopeKey: "notes:",
          text: "Second context",
        },
        {
          scopeType: "collection",
          scopeKey: "notes:",
          text: "First context",
        },
      ];

      expect((await adapter.syncContexts(contexts)).ok).toBe(true);
      const result = await adapter.getContexts();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.map((context) => context.text).sort()).toEqual([
        "First context",
        "Second context",
      ]);
    });
  });

  describe("additive config projection", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("is idempotent, repairs desired rows, and preserves unrelated state", async () => {
      const desiredCollection: Collection = {
        name: "project",
        path: "/workspace/project",
        pattern: "**/*.md",
        include: [".md"],
        exclude: [".git"],
        updateCmd: "git pull --ff-only",
        languageHint: "en",
      };
      const unrelatedCollection: Collection = {
        name: "recovery",
        path: "/recovery",
        pattern: "**/*",
        include: [],
        exclude: [],
      };
      const desiredContext: Context = {
        scopeType: "collection",
        scopeKey: "project:",
        text: "Project guidance",
      };
      const unrelatedContext: Context = {
        scopeType: "global",
        scopeKey: "/",
        text: "Recovery guidance",
      };

      expect(
        (
          await adapter.upsertCollections([
            desiredCollection,
            unrelatedCollection,
          ])
        ).ok
      ).toBe(true);
      expect(
        (await adapter.upsertContexts([desiredContext, unrelatedContext])).ok
      ).toBe(true);

      const sentinelTimestamp = "2000-01-01 00:00:00";
      const db = adapter.getRawDb();
      db.run("UPDATE collections SET synced_at = ?", [sentinelTimestamp]);
      db.run("UPDATE contexts SET synced_at = ?", [sentinelTimestamp]);
      const generationBeforeNoOp = adapter.getContextGeneration();

      expect((await adapter.upsertCollections([desiredCollection])).ok).toBe(
        true
      );
      expect(
        (await adapter.upsertContexts([desiredContext, desiredContext])).ok
      ).toBe(true);

      const unchangedCollections = await adapter.getCollections();
      const unchangedContexts = await adapter.getContexts();
      expect(unchangedCollections.ok).toBe(true);
      expect(unchangedContexts.ok).toBe(true);
      if (!(unchangedCollections.ok && unchangedContexts.ok)) return;
      expect(
        unchangedCollections.value.find(
          (collection) => collection.name === desiredCollection.name
        )?.syncedAt
      ).toBe(sentinelTimestamp);
      expect(
        unchangedContexts.value.find(
          (context) =>
            context.scopeType === desiredContext.scopeType &&
            context.scopeKey === desiredContext.scopeKey &&
            context.text === desiredContext.text
        )?.syncedAt
      ).toBe(sentinelTimestamp);
      expect(adapter.getContextGeneration()).toBe(generationBeforeNoOp);

      db.run(
        "UPDATE collections SET path = ?, pattern = ?, include = ?, exclude = ?, update_cmd = NULL, language_hint = NULL WHERE name = ?",
        [
          "/corrupt",
          "*.txt",
          JSON.stringify([".txt"]),
          JSON.stringify(["tmp"]),
          desiredCollection.name,
        ]
      );
      db.run(
        "DELETE FROM contexts WHERE scope_type = ? AND scope_key = ? AND text = ?",
        [desiredContext.scopeType, desiredContext.scopeKey, desiredContext.text]
      );

      expect((await adapter.upsertCollections([desiredCollection])).ok).toBe(
        true
      );
      expect((await adapter.upsertContexts([desiredContext])).ok).toBe(true);

      const repairedCollections = await adapter.getCollections();
      const repairedContexts = await adapter.getContexts();
      expect(repairedCollections.ok).toBe(true);
      expect(repairedContexts.ok).toBe(true);
      if (!(repairedCollections.ok && repairedContexts.ok)) return;

      const repairedCollection = repairedCollections.value.find(
        (collection) => collection.name === desiredCollection.name
      );
      expect(repairedCollection).toMatchObject({
        path: desiredCollection.path,
        pattern: desiredCollection.pattern,
        include: desiredCollection.include,
        exclude: desiredCollection.exclude,
        updateCmd: desiredCollection.updateCmd,
        languageHint: desiredCollection.languageHint,
        egressPolicy: "local_only",
        egressPolicySource: "config_default",
      });
      expect(repairedCollection?.syncedAt).not.toBe(sentinelTimestamp);
      expect(
        repairedCollections.value.some(
          (collection) => collection.name === unrelatedCollection.name
        )
      ).toBe(true);
      expect(
        repairedContexts.value.some(
          (context) =>
            context.scopeType === desiredContext.scopeType &&
            context.scopeKey === desiredContext.scopeKey &&
            context.text === desiredContext.text
        )
      ).toBe(true);
      expect(
        repairedContexts.value.find(
          (context) =>
            context.scopeType === unrelatedContext.scopeType &&
            context.scopeKey === unrelatedContext.scopeKey &&
            context.text === unrelatedContext.text
        )?.syncedAt
      ).toBe(sentinelTimestamp);
      expect(adapter.getContextGeneration()).toBe(generationBeforeNoOp + 1);
    });
  });

  describe("documents", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);
    });

    test("upserts and retrieves document", async () => {
      const doc: DocumentInput = {
        collection: "notes",
        relPath: "readme.md",
        sourceHash: "abc123def456",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 1024,
        sourceMtime: "2024-01-01T00:00:00Z",
        title: "README",
        mirrorHash: "mirror123",
        converterId: "native/markdown",
        converterVersion: "1.0.0",
        contentTypeSource: "frontmatter",
      };

      const upsertResult = await adapter.upsertDocument(doc);
      expect(upsertResult.ok).toBe(true);
      if (!upsertResult.ok) {
        return;
      }

      // docid is derived from sourceHash (8 hex chars)
      expect(upsertResult.value.docid).toBe("#abc123de");
      expect(typeof upsertResult.value.id).toBe("number");

      const getResult = await adapter.getDocument("notes", "readme.md");
      expect(getResult.ok).toBe(true);
      if (!getResult.ok) {
        return;
      }

      expect(getResult.value).not.toBeNull();
      expect(getResult.value?.docid).toBe("#abc123de");
      expect(getResult.value?.uri).toBe("gno://notes/readme.md");
      expect(getResult.value?.title).toBe("README");
      expect(getResult.value?.contentTypeSource).toBe("frontmatter");
      expect(getResult.value?.active).toBe(true);
    });

    test("retrieves document by docid", async () => {
      const doc: DocumentInput = {
        collection: "notes",
        relPath: "test.md",
        sourceHash: "xyz789",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 512,
        sourceMtime: "2024-01-01T00:00:00Z",
      };

      await adapter.upsertDocument(doc);

      const result = await adapter.getDocumentByDocid("#xyz789");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).not.toBeNull();
      expect(result.value?.relPath).toBe("test.md");
    });

    test("retrieves document by URI", async () => {
      const doc: DocumentInput = {
        collection: "notes",
        relPath: "subdir/file.md",
        sourceHash: "uri123",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 256,
        sourceMtime: "2024-01-01T00:00:00Z",
      };

      await adapter.upsertDocument(doc);

      const result = await adapter.getDocumentByUri(
        "gno://notes/subdir/file.md"
      );
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).not.toBeNull();
      expect(result.value?.relPath).toBe("subdir/file.md");
    });

    test("marks documents inactive", async () => {
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "a.md",
        sourceHash: "hash_a",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
      });

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "b.md",
        sourceHash: "hash_b",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
      });

      const markResult = await adapter.markInactive("notes", ["a.md"]);
      expect(markResult.ok).toBe(true);
      if (!markResult.ok) {
        return;
      }
      expect(markResult.value).toBe(1);

      const docA = await adapter.getDocument("notes", "a.md");
      expect(docA.ok).toBe(true);
      if (!docA.ok) {
        return;
      }
      expect(docA.value?.active).toBe(false);

      const docB = await adapter.getDocument("notes", "b.md");
      expect(docB.ok).toBe(true);
      if (!docB.ok) {
        return;
      }
      expect(docB.value?.active).toBe(true);
    });

    test("lists documents with optional collection filter", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
        {
          name: "docs",
          path: "/docs",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "note.md",
        sourceHash: "note_hash",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
      });

      await adapter.upsertDocument({
        collection: "docs",
        relPath: "doc.md",
        sourceHash: "doc_hash",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
      });

      // All documents
      let result = await adapter.listDocuments();
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value).toHaveLength(2);

      // Filtered by collection
      result = await adapter.listDocuments("notes");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.collection).toBe("notes");
    });

    test("lists logical records by source container", async () => {
      await adapter.upsertDocument({
        collection: "notes",
        relPath: ".gno/records/export.jsonl/one.md",
        sourceHash: "record_one_hash",
        sourceMime: "application/jsonl",
        sourceExt: ".jsonl",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        recordKey: "one",
        recordSourcePath: "export.jsonl",
      });
      await adapter.upsertDocument({
        collection: "notes",
        relPath: ".gno/records/other.jsonl/two.md",
        sourceHash: "record_two_hash",
        sourceMime: "application/jsonl",
        sourceExt: ".jsonl",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        recordKey: "two",
        recordSourcePath: "other.jsonl",
      });

      const result = await adapter.listRecordDocuments("notes", "export.jsonl");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value.map((document) => document.recordKey)).toEqual([
        "one",
      ]);

      const auditResult = await adapter.listDocumentsForAudit({
        collections: [],
        pathPrefixes: ["export.jsonl"],
        tags: [],
        limit: 100,
      });
      expect(auditResult.ok).toBe(true);
      if (!auditResult.ok) return;
      expect(auditResult.value.total).toBe(1);
      expect(
        auditResult.value.documents.map((document) => document.recordKey)
      ).toEqual(["one"]);
    });

    test("audit path probes respect source boundaries, filters and the ordered limit", async () => {
      await adapter.syncCollections(
        ["notes", "other"].map((name) => ({
          name,
          path: `/${name}`,
          pattern: "**/*",
          include: [],
          exclude: [],
        }))
      );
      const add = async (
        relPath: string,
        recordSourcePath?: string,
        collection = "notes",
        tags = ["alpha", "beta"]
      ) => {
        const result = await adapter.upsertDocument({
          collection,
          relPath,
          recordSourcePath,
          sourceHash: `hash_${relPath}`,
          sourceMime: "text/markdown",
          sourceExt: ".md",
          sourceSize: 1,
          sourceMtime: "2024-01-01T00:00:00Z",
        });
        if (!result.ok) throw new Error(result.error.message);
        await adapter.setDocTags(result.value.id, tags, "user");
      };
      const root = "É📁%_[x]";
      await add("record.md", `${root}/export`);
      await add(`${root}/child/note.md`, "");
      await add(root);
      await add("another.md", "exact.jsonl");
      await add(`${root}/masked.md`, "elsewhere");
      await add(`${root}-other/note.md`);
      await add("near.md", `${root}0`);
      await add("é📁%_[x]/note.md");
      await add("É📁otherx/note.md");
      await add(`${root}/missing-tag.md`, undefined, "notes", ["alpha"]);
      await add(`${root}/inactive.md`);
      await adapter.markInactive("notes", [`${root}/inactive.md`]);
      await add(root, undefined, "other");

      const options = {
        collections: ["notes", "notes"],
        pathPrefixes: [`${root}/child`, "exact.jsonl", root, root],
        tags: ["alpha", "beta"],
        limit: 2,
      };
      const bounded = await adapter.listDocumentsForAudit(options);
      expect(bounded).toMatchObject({
        ok: true,
        value: {
          total: 4,
          documents: [
            { relPath: "record.md" },
            { relPath: `${root}/child/note.md` },
          ],
        },
      });
      const all = await adapter.listDocumentsForAudit({
        ...options,
        collections: [],
        limit: 10,
      });
      expect(all).toMatchObject({
        ok: true,
        value: {
          total: 5,
          documents: [
            { relPath: "record.md" },
            { relPath: `${root}/child/note.md` },
            { relPath: root },
            { relPath: "another.md" },
            { relPath: root, collection: "other" },
          ],
        },
      });
    });

    test("audit paths containing NUL retain SQLite substring semantics", async () => {
      for (const relPath of ["t\0", "t\0/q", "normal/q"]) {
        await adapter.upsertDocument({
          collection: "notes",
          relPath,
          sourceHash: "hash_nul",
          sourceMime: "text/markdown",
          sourceExt: ".md",
          sourceSize: 1,
          sourceMtime: "2024-01-01T00:00:00Z",
        });
      }
      const result = await adapter.listDocumentsForAudit({
        collections: ["notes"],
        pathPrefixes: ["t\0", "normal"],
        tags: [],
        limit: 10,
      });
      expect(result).toMatchObject({
        ok: true,
        value: {
          total: 2,
          documents: [{ relPath: "t\0" }, { relPath: "normal/q" }],
        },
      });
    });

    test("gets documents by mirror hashes with active-only default", async () => {
      const makeDoc = (
        relPath: string,
        mirrorHash: string,
        collection = "notes"
      ): DocumentInput => ({
        collection,
        relPath,
        sourceHash: `source_${relPath}`,
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash,
      });

      await adapter.upsertDocument(makeDoc("a.md", "hash_a"));
      await adapter.upsertDocument(makeDoc("b.md", "hash_b"));
      await adapter.upsertDocument(makeDoc("c.md", "hash_c"));
      await adapter.markInactive("notes", ["b.md"]);

      const result = await adapter.getDocumentsByMirrorHashes([
        "hash_a",
        "hash_b",
        "hash_a",
        "",
      ]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.map((d) => d.relPath)).toEqual(["a.md"]);
    });

    test("gets documents by mirror hashes with collection and active override", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
        {
          name: "docs",
          path: "/docs",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      const makeDoc = (
        relPath: string,
        mirrorHash: string,
        collection = "notes"
      ): DocumentInput => ({
        collection,
        relPath,
        sourceHash: `source_${collection}_${relPath}`,
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash,
      });

      await adapter.upsertDocument(makeDoc("same-notes.md", "shared_hash"));
      await adapter.upsertDocument(
        makeDoc("same-docs.md", "shared_hash", "docs")
      );
      await adapter.upsertDocument(makeDoc("inactive.md", "inactive_hash"));
      await adapter.markInactive("notes", ["inactive.md"]);

      const notesOnly = await adapter.getDocumentsByMirrorHashes(
        ["shared_hash", "inactive_hash"],
        {
          collection: "notes",
          activeOnly: false,
        }
      );
      expect(notesOnly.ok).toBe(true);
      if (!notesOnly.ok) {
        return;
      }
      expect(notesOnly.value.map((d) => d.relPath).sort()).toEqual([
        "inactive.md",
        "same-notes.md",
      ]);

      const allCollections = await adapter.getDocumentsByMirrorHashes(
        ["shared_hash"],
        {
          activeOnly: false,
        }
      );
      expect(allCollections.ok).toBe(true);
      if (!allCollections.ok) {
        return;
      }
      expect(allCollections.value).toHaveLength(2);
      expect(allCollections.value.map((d) => d.collection).sort()).toEqual([
        "docs",
        "notes",
      ]);
    });

    test("handles more mirror hashes than SQLite parameter limit", async () => {
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "big-query.md",
        sourceHash: "source_big_query",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "target_hash",
      });

      const manyHashes = Array.from({ length: 1005 }, (_, i) => `hash_${i}`);
      manyHashes.push("target_hash");

      const result = await adapter.getDocumentsByMirrorHashes(manyHashes);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.relPath).toBe("big-query.md");
    });

    test("lists collection date fields from date_fields metadata", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
        {
          name: "docs",
          path: "/docs",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "a.md",
        sourceHash: "date_fields_a",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-01-01T00:00:00.000Z",
        dateFields: {
          published_at: "2025-01-05T00:00:00.000Z",
          deadline: "2025-02-01T00:00:00.000Z",
        },
      });
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "b.md",
        sourceHash: "date_fields_b",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-01-02T00:00:00.000Z",
        dateFields: {
          event_date: "2025-01-06T00:00:00.000Z",
        },
      });
      await adapter.upsertDocument({
        collection: "docs",
        relPath: "c.md",
        sourceHash: "date_fields_c",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-01-03T00:00:00.000Z",
        dateFields: {
          release_date: "2025-01-07T00:00:00.000Z",
        },
      });

      const notesFields = await adapter.getCollectionDateFields("notes");
      expect(notesFields.ok).toBe(true);
      if (!notesFields.ok) {
        return;
      }
      expect(notesFields.value).toEqual([
        "deadline",
        "event_date",
        "published_at",
      ]);

      const allFields = await adapter.getCollectionDateFields();
      expect(allFields.ok).toBe(true);
      if (!allFields.ok) {
        return;
      }
      expect(allFields.value).toEqual([
        "deadline",
        "event_date",
        "published_at",
        "release_date",
      ]);
    });

    test("sorts paginated docs by frontmatter date field with modified fallback", async () => {
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "doc-a.md",
        sourceHash: "sort_a",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-01-01T00:00:00.000Z",
        dateFields: {
          published_at: "2025-02-01T00:00:00.000Z",
        },
      });
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "doc-b.md",
        sourceHash: "sort_b",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-03-01T00:00:00.000Z",
      });
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "doc-c.md",
        sourceHash: "sort_c",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2025-01-15T00:00:00.000Z",
        dateFields: {
          published_at: "2025-01-20T00:00:00.000Z",
        },
      });

      const desc = await adapter.listDocumentsPaginated({
        collection: "notes",
        limit: 10,
        offset: 0,
        sortField: "published_at",
        sortOrder: "desc",
      });
      expect(desc.ok).toBe(true);
      if (!desc.ok) {
        return;
      }
      expect(desc.value.documents.map((doc) => doc.relPath)).toEqual([
        "doc-b.md",
        "doc-a.md",
        "doc-c.md",
      ]);

      const asc = await adapter.listDocumentsPaginated({
        collection: "notes",
        limit: 10,
        offset: 0,
        sortField: "published_at",
        sortOrder: "asc",
      });
      expect(asc.ok).toBe(true);
      if (!asc.ok) {
        return;
      }
      expect(asc.value.documents.map((doc) => doc.relPath)).toEqual([
        "doc-c.md",
        "doc-a.md",
        "doc-b.md",
      ]);
    });
  });

  describe("content", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("upserts and retrieves content by mirror hash", async () => {
      const markdown = "# Hello World\n\nThis is content.";
      const mirrorHash = "content_hash_123";

      const upsertResult = await adapter.upsertContent(mirrorHash, markdown);
      expect(upsertResult.ok).toBe(true);

      const getResult = await adapter.getContent(mirrorHash);
      expect(getResult.ok).toBe(true);
      if (!getResult.ok) {
        return;
      }

      expect(getResult.value).toBe(markdown);
    });

    test("returns null for missing content", async () => {
      const result = await adapter.getContent("nonexistent");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value).toBeNull();
    });

    test("retrieves content in batch", async () => {
      await adapter.upsertContent("hash-1", "alpha");
      await adapter.upsertContent("hash-2", "beta");

      const result = await adapter.getContentBatch(["hash-1", "hash-2"]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.get("hash-1")).toBe("alpha");
      expect(result.value.get("hash-2")).toBe("beta");
    });

    test("retrieves more than 900 unique mirrors without exceeding SQLite variables", async () => {
      const mirrorHashes = Array.from(
        { length: 901 },
        (_, index) => `large-content-${index}`
      );
      for (const [index, mirrorHash] of mirrorHashes.entries()) {
        const upsert = await adapter.upsertContent(
          mirrorHash,
          `content-${index}`
        );
        expect(upsert.ok).toBe(true);
      }

      const result = await adapter.getContentBatch([
        ...mirrorHashes,
        mirrorHashes[0]!,
        "",
      ]);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.size).toBe(901);
      expect(result.value.get(mirrorHashes[0]!)).toBe("content-0");
      expect(result.value.get(mirrorHashes[900]!)).toBe("content-900");
    });

    test("upsert is idempotent", async () => {
      const mirrorHash = "idem_hash";
      const markdown = "content";

      await adapter.upsertContent(mirrorHash, markdown);
      await adapter.upsertContent(mirrorHash, "different content");

      const result = await adapter.getContent(mirrorHash);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      // Original content is preserved (ON CONFLICT DO NOTHING)
      expect(result.value).toBe(markdown);
    });
  });

  describe("chunks", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
      await adapter.upsertContent("chunk_mirror", "# Content\n\nParagraph.");
    });

    test("upserts and retrieves chunks", async () => {
      const chunks: ChunkInput[] = [
        {
          seq: 0,
          pos: 0,
          text: "# Content",
          startLine: 1,
          endLine: 1,
          language: "en",
        },
        {
          seq: 1,
          pos: 10,
          text: "Paragraph.",
          startLine: 3,
          endLine: 3,
          language: "en",
        },
      ];

      const upsertResult = await adapter.upsertChunks("chunk_mirror", chunks);
      expect(upsertResult.ok).toBe(true);

      const getResult = await adapter.getChunks("chunk_mirror");
      expect(getResult.ok).toBe(true);
      if (!getResult.ok) {
        return;
      }

      expect(getResult.value).toHaveLength(2);
      expect(getResult.value[0]?.seq).toBe(0);
      expect(getResult.value[0]?.text).toBe("# Content");
      expect(getResult.value[1]?.seq).toBe(1);
    });

    test("replaces existing chunks on upsert", async () => {
      const initialChunks: ChunkInput[] = [
        { seq: 0, pos: 0, text: "old", startLine: 1, endLine: 1 },
      ];

      await adapter.upsertChunks("chunk_mirror", initialChunks);

      const newChunks: ChunkInput[] = [
        { seq: 0, pos: 0, text: "new1", startLine: 1, endLine: 1 },
        { seq: 1, pos: 5, text: "new2", startLine: 2, endLine: 2 },
      ];

      await adapter.upsertChunks("chunk_mirror", newChunks);

      const result = await adapter.getChunks("chunk_mirror");
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).toHaveLength(2);
      expect(result.value[0]?.text).toBe("new1");
    });
  });

  describe("getChunksBatch", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("returns empty Map for empty input", async () => {
      const result = await adapter.getChunksBatch([]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value.size).toBe(0);
    });

    test("returns empty Map for only empty/whitespace strings", async () => {
      const result = await adapter.getChunksBatch(["", "  ", "\t"]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value.size).toBe(0);
    });

    test("single hash equivalence to getChunks", async () => {
      await adapter.upsertContent("batch_test", "content");
      const chunks: ChunkInput[] = [
        { seq: 0, pos: 0, text: "chunk0", startLine: 1, endLine: 1 },
        { seq: 1, pos: 7, text: "chunk1", startLine: 2, endLine: 2 },
      ];
      await adapter.upsertChunks("batch_test", chunks);

      // Compare single getChunks vs getChunksBatch
      const single = await adapter.getChunks("batch_test");
      const batch = await adapter.getChunksBatch(["batch_test"]);

      expect(single.ok).toBe(true);
      expect(batch.ok).toBe(true);
      if (!(single.ok && batch.ok)) {
        return;
      }

      const batchChunks = batch.value.get("batch_test") ?? [];
      expect(batchChunks).toEqual(single.value);
    });

    test("multiple unique hashes with ordering preserved", async () => {
      // Create content for two hashes
      await adapter.upsertContent("hash_a", "a");
      await adapter.upsertContent("hash_b", "b");

      await adapter.upsertChunks("hash_a", [
        { seq: 0, pos: 0, text: "a0", startLine: 1, endLine: 1 },
        { seq: 1, pos: 2, text: "a1", startLine: 2, endLine: 2 },
      ]);
      await adapter.upsertChunks("hash_b", [
        { seq: 0, pos: 0, text: "b0", startLine: 1, endLine: 1 },
        { seq: 1, pos: 2, text: "b1", startLine: 2, endLine: 2 },
        { seq: 2, pos: 4, text: "b2", startLine: 3, endLine: 3 },
      ]);

      const result = await adapter.getChunksBatch(["hash_b", "hash_a"]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.size).toBe(2);

      const aChunks = result.value.get("hash_a") ?? [];
      expect(aChunks).toHaveLength(2);
      expect(aChunks[0]?.seq).toBe(0);
      expect(aChunks[1]?.seq).toBe(1);

      const bChunks = result.value.get("hash_b") ?? [];
      expect(bChunks).toHaveLength(3);
      expect(bChunks[0]?.seq).toBe(0);
      expect(bChunks[1]?.seq).toBe(1);
      expect(bChunks[2]?.seq).toBe(2);
    });

    test("dedups duplicate hashes in input", async () => {
      await adapter.upsertContent("dedup_hash", "content");
      await adapter.upsertChunks("dedup_hash", [
        { seq: 0, pos: 0, text: "only", startLine: 1, endLine: 1 },
      ]);

      const result = await adapter.getChunksBatch([
        "dedup_hash",
        "dedup_hash",
        "dedup_hash",
      ]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.size).toBe(1);
      expect(result.value.get("dedup_hash")?.length).toBe(1);
    });

    test("mix of existing and non-existing hashes", async () => {
      await adapter.upsertContent("exists", "x");
      await adapter.upsertChunks("exists", [
        { seq: 0, pos: 0, text: "data", startLine: 1, endLine: 1 },
      ]);

      const result = await adapter.getChunksBatch([
        "exists",
        "not_here",
        "also_missing",
      ]);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      // Only 'exists' should be in the map
      expect(result.value.size).toBe(1);
      expect(result.value.has("exists")).toBe(true);
      expect(result.value.has("not_here")).toBe(false);
    });

    // Windows SQLite is ~4x slower due to NTFS + journaling + Defender scanning
    test(
      "large batch (>900 hashes) is correctly batched",
      async () => {
        // Create 950 hashes (should split into 2 batches with SQLITE_MAX_PARAMS=900)
        const hashes: string[] = [];
        for (let i = 0; i < 950; i++) {
          const hash = `large_batch_${i}`;
          hashes.push(hash);
          await adapter.upsertContent(hash, `content ${i}`);
          await adapter.upsertChunks(hash, [
            { seq: 0, pos: 0, text: `chunk ${i}`, startLine: 1, endLine: 1 },
          ]);
        }

        const result = await adapter.getChunksBatch(hashes);
        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }

        expect(result.value.size).toBe(950);

        // Verify first and last entries
        expect(result.value.get("large_batch_0")?.[0]?.text).toBe("chunk 0");
        expect(result.value.get("large_batch_949")?.[0]?.text).toBe(
          "chunk 949"
        );
      },
      { timeout: 60_000 }
    ); // 60s for Windows
  });

  describe("status", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("returns index status", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "test.md",
        sourceHash: "status_hash",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "status_mirror",
      });

      await adapter.upsertContent("status_mirror", "# Test");
      await adapter.upsertChunks("status_mirror", [
        { seq: 0, pos: 0, text: "# Test", startLine: 1, endLine: 1 },
      ]);

      const result = await adapter.getStatus();
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.version).toBe(String(LATEST_MIGRATION_VERSION));
      expect(result.value.ftsTokenizer).toBe("unicode61");
      expect(result.value.dbPath).toBe(dbPath);
      expect(result.value.totalDocuments).toBe(1);
      expect(result.value.activeDocuments).toBe(1);
      expect(result.value.totalChunks).toBe(1);
      expect(result.value.lastUpdatedAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
      );
      expect(Number.isNaN(Date.parse(result.value.lastUpdatedAt ?? ""))).toBe(
        false
      );
      // All chunks are in embedding backlog (no vectors yet)
      expect(result.value.embeddingBacklog).toBe(1);
      expect(result.value.collections).toHaveLength(1);
      expect(result.value.collections[0]?.name).toBe("notes");
      expect(result.value.collections[0]?.egressPolicy).toBe("local_only");
      expect(result.value.collections[0]?.egressPolicySource).toBe(
        "config_default"
      );
    });

    test.each([
      ["active", false],
      ["inactive", true],
    ])(
      "status omits a collection removed from config while its rows are %s (fn-139)",
      async (_label, deactivateRemoved) => {
        // DB still carries "gone" in its collections table: config removal
        // does not sync the table until the next update.
        await adapter.syncCollections(
          ["keep", "gone"].map((name) => ({
            name,
            path: `/${name}`,
            pattern: "**/*",
            include: [],
            exclude: [],
          }))
        );
        const addDoc = async (
          collection: string,
          relPath: string,
          chunks: number
        ): Promise<void> => {
          const mirrorHash = `${collection}_${relPath}_mirror`;
          await adapter.upsertDocument({
            collection,
            relPath,
            sourceHash: `${collection}_${relPath}_hash`,
            sourceMime: "text/markdown",
            sourceExt: ".md",
            sourceSize: 10,
            sourceMtime: "2024-01-01T00:00:00Z",
            mirrorHash,
          });
          await adapter.upsertContent(mirrorHash, relPath);
          await adapter.upsertChunks(
            mirrorHash,
            Array.from({ length: chunks }, (_, seq) => ({
              seq,
              pos: seq,
              text: `${relPath} ${seq}`,
              startLine: seq + 1,
              endLine: seq + 1,
            }))
          );
        };
        await addDoc("keep", "live.md", 1);
        await addDoc("keep", "deleted.md", 2);
        await addDoc("gone", "orphan.md", 1);
        await adapter.markInactive("keep", ["deleted.md"]);
        if (deactivateRemoved) {
          await adapter.markInactive("gone", ["orphan.md"]);
        }

        const result = await adapter.getStatus({
          configuredCollections: ["keep"],
        });
        if (!result.ok) throw new Error(result.error.message);
        expect(result.value.collections.map((c) => c.name)).toEqual(["keep"]);
        expect(result.value.activeDocuments).toBe(1);
        // Chunks of the deleted document and of the removed collection do not count.
        expect(result.value.totalChunks).toBe(1);
      }
    );

    test("status can scope embedded counts and backlog to one embed model", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "model-test.md",
        sourceHash: "status_hash_model",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "status_mirror_model",
      });

      await adapter.upsertContent("status_mirror_model", "# Test");
      await adapter.upsertChunks("status_mirror_model", [
        { seq: 0, pos: 0, text: "# Test", startLine: 1, endLine: 1 },
      ]);

      const vectorDb = adapter.getRawDb();
      const oldModelFingerprint = getEmbeddingFingerprint({
        modelUri: "old-embed-model",
        dimensions: 1,
      });
      vectorDb
        .prepare(
          `INSERT INTO content_vectors (
             mirror_hash, seq, model, embed_fingerprint, embedding, embedded_at
           )
           VALUES (?, ?, ?, ?, ?, datetime('now'))`
        )
        .run(
          "status_mirror_model",
          0,
          "old-embed-model",
          oldModelFingerprint,
          new Uint8Array([0, 0, 0, 0])
        );

      const staleStatus = await adapter.getStatus({
        embedModel: "new-embed-model",
      });
      expect(staleStatus.ok).toBe(true);
      if (!staleStatus.ok) {
        return;
      }
      expect(staleStatus.value.embeddingBacklog).toBe(1);
      expect(staleStatus.value.collections[0]?.embeddedChunks).toBe(0);

      const freshStatus = await adapter.getStatus({
        embedModel: "old-embed-model",
      });
      expect(freshStatus.ok).toBe(true);
      if (!freshStatus.ok) {
        return;
      }
      expect(freshStatus.value.embeddingBacklog).toBe(0);
      expect(freshStatus.value.collections[0]?.embeddedChunks).toBe(1);

      const fingerprintStatus = await adapter.getStatus({
        embedModel: "old-embed-model",
        embedFingerprint: "different-fingerprint",
      });
      expect(fingerprintStatus.ok).toBe(true);
      if (!fingerprintStatus.ok) {
        return;
      }
      expect(fingerprintStatus.value.embeddingBacklog).toBe(1);
      expect(fingerprintStatus.value.collections[0]?.embeddedChunks).toBe(0);
    });
  });

  describe("errors", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
    });

    test("records and retrieves ingest errors", async () => {
      await adapter.recordError({
        collection: "notes",
        relPath: "broken.pdf",
        code: "CORRUPT",
        message: "Invalid PDF structure",
        details: { page: 5 },
      });

      const result = await adapter.getRecentErrors(10);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.code).toBe("CORRUPT");
      expect(result.value[0]?.message).toBe("Invalid PDF structure");
      expect(result.value[0]?.detailsJson).toContain('"page":5');
    });
  });

  describe("cleanup", () => {
    beforeEach(async () => {
      await adapter.open(dbPath, "unicode61");
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);
    });

    test("removes orphaned content", async () => {
      // Create document with content
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "test.md",
        sourceHash: "cleanup_doc",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "cleanup_mirror",
      });

      await adapter.upsertContent("cleanup_mirror", "# Test");
      await adapter.upsertContent("orphan_content", "# Orphan");

      // Mark document inactive
      await adapter.markInactive("notes", ["test.md"]);

      const result = await adapter.cleanupOrphans();
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      // Both contents should be cleaned (doc is inactive)
      expect(result.value.orphanedContent).toBe(2);

      // Verify content is gone
      const content = await adapter.getContent("orphan_content");
      expect(content.ok).toBe(true);
      if (!content.ok) {
        return;
      }
      expect(content.value).toBeNull();
    });

    test("clears stale embeddings for one collection and protects shared vectors", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
        {
          name: "other",
          path: "/other",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "owned.md",
        sourceHash: "owned_doc",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "owned_mirror",
      });
      await adapter.upsertDocument({
        collection: "notes",
        relPath: "shared.md",
        sourceHash: "shared_doc_notes",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "shared_mirror",
      });
      await adapter.upsertDocument({
        collection: "other",
        relPath: "shared.md",
        sourceHash: "shared_doc_other",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "shared_mirror",
      });

      await adapter.upsertContent("owned_mirror", "# Owned");
      await adapter.upsertContent("shared_mirror", "# Shared");
      await adapter.upsertChunks("owned_mirror", [
        { seq: 0, pos: 0, text: "# Owned", startLine: 1, endLine: 1 },
      ]);
      await adapter.upsertChunks("shared_mirror", [
        { seq: 0, pos: 0, text: "# Shared", startLine: 1, endLine: 1 },
      ]);

      const db = adapter.getRawDb();
      db.prepare(
        `INSERT INTO content_vectors (mirror_hash, seq, model, embedding, embedded_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).run("owned_mirror", 0, "old-model", new Uint8Array([0, 0, 0, 0]));
      db.prepare(
        `INSERT INTO content_vectors (mirror_hash, seq, model, embedding, embedded_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).run("owned_mirror", 0, "active-model", new Uint8Array([0, 0, 0, 0]));
      db.prepare(
        `INSERT INTO content_vectors (mirror_hash, seq, model, embedding, embedded_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).run("shared_mirror", 0, "old-model", new Uint8Array([0, 0, 0, 0]));

      const result = await adapter.clearEmbeddingsForCollection("notes", {
        mode: "stale",
        activeModel: "active-model",
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.deletedVectors).toBe(1);
      expect(result.value.deletedModels).toEqual(["old-model"]);
      expect(result.value.protectedSharedVectors).toBe(1);

      const rows = db
        .query<{ mirror_hash: string; model: string }, []>(
          "SELECT mirror_hash, model FROM content_vectors ORDER BY mirror_hash, model"
        )
        .all();
      expect(rows).toEqual([
        { mirror_hash: "owned_mirror", model: "active-model" },
        { mirror_hash: "shared_mirror", model: "old-model" },
      ]);
    });

    test("clears all embeddings for one collection", async () => {
      await adapter.syncCollections([
        {
          name: "notes",
          path: "/notes",
          pattern: "**/*",
          include: [],
          exclude: [],
        },
      ]);

      await adapter.upsertDocument({
        collection: "notes",
        relPath: "owned.md",
        sourceHash: "owned_all_doc",
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 100,
        sourceMtime: "2024-01-01T00:00:00Z",
        mirrorHash: "owned_all_mirror",
      });
      await adapter.upsertContent("owned_all_mirror", "# Owned");
      await adapter.upsertChunks("owned_all_mirror", [
        { seq: 0, pos: 0, text: "# Owned", startLine: 1, endLine: 1 },
      ]);

      const db = adapter.getRawDb();
      for (const model of ["old-model", "active-model"]) {
        db.prepare(
          `INSERT INTO content_vectors (mirror_hash, seq, model, embedding, embedded_at)
           VALUES (?, ?, ?, ?, datetime('now'))`
        ).run("owned_all_mirror", 0, model, new Uint8Array([0, 0, 0, 0]));
      }

      const result = await adapter.clearEmbeddingsForCollection("notes", {
        mode: "all",
        activeModel: "active-model",
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.value.deletedVectors).toBe(2);
      expect(result.value.deletedModels.sort()).toEqual([
        "active-model",
        "old-model",
      ]);
      expect(result.value.protectedSharedVectors).toBe(0);
    });
  });
});
