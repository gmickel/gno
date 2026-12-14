/**
 * Tests for batched `syncPaths` SQLite transactions, memory-bounded batch
 * flushing (`TX_BATCH_MAX_BYTES`), content-hash fidelity on full scans, and
 * abort-before-deletion safety when an outer batch commit fails.
 */

import { afterEach, describe, expect, test } from "bun:test";
// node:fs/promises, node:os, and node:path manage isolated temp directories and file timestamps.
import { mkdir, mkdtemp, stat, unlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Collection } from "../../src/config/types";
import type { ConversionPipeline } from "../../src/converters/pipeline";

import {
  SyncService,
  TX_BATCH_MAX_BYTES,
  TX_BATCH_SIZE,
} from "../../src/ingestion/sync";
import { runGenerationReconcile } from "../../src/serve/watch-service-flush-generation";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { err } from "../../src/store/types";
import { safeRm } from "../helpers/cleanup";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await safeRm(dir);
    }
  }
});

async function setupStore(prefix: string): Promise<{
  dir: string;
  colDir: string;
  dbPath: string;
  store: SqliteAdapter;
  collection: Collection;
}> {
  const dir = await makeTempDir(prefix);
  const colDir = join(dir, "docs");
  const dbPath = join(dir, "index.sqlite");
  await mkdir(colDir, { recursive: true });
  const store = new SqliteAdapter();
  const opened = await store.open(dbPath, "porter");
  expect(opened.ok).toBe(true);
  const collection: Collection = {
    name: "docs",
    path: colDir,
    pattern: "**/*",
    include: [],
    exclude: [],
  };
  const synced = await store.syncCollections([collection]);
  expect(synced.ok).toBe(true);
  return { dir, colDir, dbPath, store, collection };
}

function instrumentTopLevelTx(store: SqliteAdapter): {
  count: () => number;
  reset: () => void;
} {
  let topLevelTxCalls = 0;
  let depth = 0;
  const origTx = store.withTransaction.bind(store);
  store.withTransaction = async <T>(fn: () => Promise<T>) => {
    if (depth === 0) topLevelTxCalls += 1;
    depth += 1;
    try {
      return await origTx(fn);
    } finally {
      depth -= 1;
    }
  };
  return {
    count: () => topLevelTxCalls,
    reset: () => {
      topLevelTxCalls = 0;
    },
  };
}

describe("batched syncPaths SQLite transactions", () => {
  test("batches writes into ceil(N / TX_BATCH_SIZE) top-level transactions and skips writes when unchanged", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-syncpaths-batch-"
    );
    const tx = instrumentTopLevelTx(store);
    const sync = new SyncService();

    try {
      // Create more files than a single batch (TX_BATCH_SIZE + 10) to verify multi-batch splitting.
      const total = TX_BATCH_SIZE + 10;
      const relPaths: string[] = [];
      for (let i = 0; i < total; i += 1) {
        const rel = `doc-${String(i).padStart(4, "0")}.md`;
        relPaths.push(rel);
        await Bun.write(join(colDir, rel), `# Doc ${i}\n\nParagraph ${i}.\n`);
      }

      tx.reset();
      const added = await sync.syncPaths(collection, store, relPaths, {
        projectTypedEdges: false,
      });
      expect(added.filesAdded).toBe(total);
      expect(added.filesErrored).toBe(0);
      expect(added.files?.map((f) => f.relPath)).toEqual(relPaths);
      // 1 prepareChunking tx + 2 batch commit txs (250 + 10), NOT 260 separate txs.
      expect(tx.count()).toBe(3);

      // Re-running on unchanged paths performs zero batch write transactions.
      tx.reset();
      const unchanged = await sync.syncPaths(collection, store, relPaths, {
        projectTypedEdges: false,
      });
      expect(unchanged.filesUnchanged).toBe(total);
      expect(unchanged.filesAdded).toBe(0);
      // Only prepareChunking tx runs.
      expect(tx.count()).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("flushes syncPaths batches early when pending prepared bytes reach TX_BATCH_MAX_BYTES", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-syncpaths-byte-cap-"
    );
    const tx = instrumentTopLevelTx(store);
    const sync = new SyncService();

    try {
      // Each file is ~1.5 MiB (~6+ MiB UTF-16 across mirror + chunks), so 6 files
      // (~36+ MiB) must flush across multiple transactions well below TX_BATCH_SIZE.
      const line = `${"a".repeat(99)}\n`;
      const bigBody = `# Big\n\n${line.repeat(15_000)}`;
      const relPaths: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const rel = `big-${i}.md`;
        relPaths.push(rel);
        await Bun.write(join(colDir, rel), `# Big ${i}\n\n${bigBody}`);
      }

      tx.reset();
      const res = await sync.syncPaths(collection, store, relPaths, {
        projectTypedEdges: false,
      });
      expect(res.filesAdded).toBe(6);
      expect(res.filesErrored).toBe(0);
      // 1 prepareChunking tx + >1 batch commit tx due to TX_BATCH_MAX_BYTES.
      expect(TX_BATCH_MAX_BYTES).toBeGreaterThan(0);
      expect(tx.count()).toBeGreaterThan(2);
    } finally {
      await store.close();
    }
  });

  test("flushes concurrent syncCollection waves early when tiny sources expand into multi-MB mirrors", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-synccollection-concurrent-byte-cap-"
    );
    const tx = instrumentTopLevelTx(store);

    // Tiny 32-byte source files that convert into ~3 MiB markdown (~12 MiB UTF-16
    // with chunks), simulating compressed PDF/Office expansion under concurrency > 1.
    const expandedBody = `${"x".repeat(99)}\n`.repeat(30_000);
    for (let i = 0; i < 6; i += 1) {
      await Bun.write(join(colDir, `tiny-${i}.md`), `# Tiny ${i}\n\nsmall\n`);
    }

    const expandingPipeline = {
      convert: async (input: { relativePath: string }) => {
        const markdown = `# Expanded ${input.relativePath}\n\n${expandedBody}`;
        const hasher = new Bun.CryptoHasher("sha256");
        hasher.update(markdown);
        return {
          ok: true as const,
          value: {
            markdown,
            title: input.relativePath,
            mirrorHash: hasher.digest("hex"),
            meta: {
              converterId: "test/expanding",
              converterVersion: "1.0.0",
              sourceMime: "text/markdown",
            },
          },
        };
      },
    } as unknown as ConversionPipeline;

    const sync = new SyncService(
      undefined,
      undefined,
      undefined,
      expandingPipeline
    );
    try {
      tx.reset();
      const res = await sync.syncCollection(collection, store, {
        concurrency: 2,
        projectTypedEdges: false,
      });
      expect(res.filesAdded).toBe(6);
      expect(res.filesErrored).toBe(0);
      // 1 prepareChunking tx + 3 wave commits (2 files per wave hit TX_BATCH_MAX_BYTES).
      expect(tx.count()).toBe(4);
    } finally {
      await store.close();
    }
  });

  test("isolates per-file write errors inside a batched syncPaths commit", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-syncpaths-isolate-"
    );
    await Bun.write(join(colDir, "a-good.md"), "# Good A\n\nValid body A.\n");
    await Bun.write(join(colDir, "b-fail.md"), "# Fail B\n\nFailing body B.\n");
    await Bun.write(join(colDir, "c-good.md"), "# Good C\n\nValid body C.\n");

    const origUpsertContent = store.upsertContent.bind(store);
    store.upsertContent = (hash: string, md: string) => {
      if (md.includes("Failing body B")) {
        return Promise.resolve(err("QUERY_FAILED", "injected write failure"));
      }
      return origUpsertContent(hash, md);
    };

    try {
      const res = await new SyncService().syncPaths(
        collection,
        store,
        ["a-good.md", "b-fail.md", "c-good.md"],
        { projectTypedEdges: false }
      );
      expect(res.files?.map((f) => [f.relPath, f.status])).toEqual([
        ["a-good.md", "added"],
        ["b-fail.md", "error"],
        ["c-good.md", "added"],
      ]);
      const docA = await store.getDocument("docs", "a-good.md");
      const docB = await store.getDocument("docs", "b-fail.md");
      const docC = await store.getDocument("docs", "c-good.md");
      expect(docA.ok && docA.value?.mirrorHash).toBeTruthy();
      expect(docB.ok && docB.value).toBeNull();
      expect(docC.ok && docC.value?.mirrorHash).toBeTruthy();
    } finally {
      await store.close();
    }
  });

  test("handles GENERATED_CONTEXT inactivation, deletions, record containers, and duplicates in one call", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-syncpaths-mixed-"
    );
    await Bun.write(join(colDir, "keep.md"), "# Keep v1\n\nOriginal.\n");
    await Bun.write(
      join(colDir, "delete-me.md"),
      "# Delete Me\n\nGone soon.\n"
    );
    await Bun.write(
      join(colDir, "compiled.md"),
      "# Real Doc\n\nWill turn generated.\n"
    );

    const sync = new SyncService();
    try {
      const seed = await sync.syncPaths(
        collection,
        store,
        ["keep.md", "delete-me.md", "compiled.md"],
        { projectTypedEdges: false }
      );
      expect(seed.filesAdded).toBe(3);

      // Mutate keep.md, delete delete-me.md, turn compiled.md into compiled context,
      // add a JSONL record container, and pass a duplicate path ("new-dup.md" twice).
      await Bun.write(join(colDir, "keep.md"), "# Keep v2\n\nUpdated body.\n");
      await unlink(join(colDir, "delete-me.md"));
      await Bun.write(
        join(colDir, "compiled.md"),
        "<!-- gno:compiled-context v1 -->\n# Compiled\n"
      );
      await Bun.write(
        join(colDir, "records.jsonl"),
        `${JSON.stringify({ id: "r1", title: "Rec 1", content: "First record body" })}\n${JSON.stringify({ id: "r2", title: "Rec 2", content: "Second record body" })}\n`
      );
      await Bun.write(join(colDir, "new-dup.md"), "# Dup\n\nDuplicate path.\n");

      const mixed = await sync.syncPaths(
        collection,
        store,
        [
          "keep.md",
          "delete-me.md",
          "compiled.md",
          "records.jsonl",
          "new-dup.md",
          "new-dup.md",
        ],
        { projectTypedEdges: false }
      );

      expect(mixed.files?.map((f) => [f.relPath, f.status])).toEqual([
        ["keep.md", "updated"],
        ["delete-me.md", "updated"],
        ["compiled.md", "skipped"],
        ["records.jsonl", "added"],
        ["new-dup.md", "added"],
        ["new-dup.md", "unchanged"],
      ]);
      expect(mixed.files?.[2]?.errorCode).toBe("GENERATED_CONTEXT");
      expect(mixed.filesMarkedInactive).toBe(2);

      const deletedDoc = await store.getDocument("docs", "delete-me.md");
      const compiledDoc = await store.getDocument("docs", "compiled.md");
      const recordDocs = await store.listRecordDocuments(
        "docs",
        "records.jsonl"
      );
      expect(deletedDoc.ok && deletedDoc.value?.active).toBe(false);
      expect(compiledDoc.ok && compiledDoc.value?.active).toBe(false);
      expect(recordDocs.ok && recordDocs.value.length).toBe(2);
    } finally {
      await store.close();
    }
  });
});

describe("sync regression guards", () => {
  test("full syncCollection and syncPaths detect same-size in-place edits with restored old mtime", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-sync-restored-mtime-"
    );
    const abs = join(colDir, "note.md");
    const fixedMtime = new Date("2025-01-01T00:00:00.000Z");
    await Bun.write(abs, "# Alpha\n\nAlpha body.\n");
    await utimes(abs, fixedMtime, fixedMtime);

    const sync = new SyncService();
    try {
      const initial = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(initial.filesAdded).toBe(1);
      const beforeDoc = await store.getDocument("docs", "note.md");
      expect(beforeDoc.ok && beforeDoc.value?.title).toBe("Alpha");

      // Overwrite in place with same byte length and restore the exact 2025-01-01 mtime.
      await Bun.write(abs, "# Bravo\n\nBravo body.\n");
      await utimes(abs, fixedMtime, fixedMtime);
      const afterStat = await stat(abs);
      if (beforeDoc.ok && beforeDoc.value) {
        expect(afterStat.size).toBe(beforeDoc.value.sourceSize);
        expect(afterStat.mtime.toISOString()).toBe(beforeDoc.value.sourceMtime);
      }

      const fullRes = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(fullRes.filesUpdated).toBe(1);
      expect(fullRes.filesUnchanged).toBe(0);

      const bravoDoc = await store.getDocument("docs", "note.md");
      expect(bravoDoc.ok && bravoDoc.value?.title).toBe("Bravo");

      const bravoHits = await store.searchFts("Bravo", {
        collection: "docs",
        limit: 5,
      });
      const alphaHits = await store.searchFts("Alpha", {
        collection: "docs",
        limit: 5,
      });
      expect(bravoHits.ok && bravoHits.value.length).toBeGreaterThan(0);
      expect(alphaHits.ok && alphaHits.value.length).toBe(0);

      // Targeted syncPaths also picks up same-size edits with restored old mtime.
      await Bun.write(abs, "# Carol\n\nCarol body.\n");
      await utimes(abs, fixedMtime, fixedMtime);
      const pathRes = await sync.syncPaths(collection, store, ["note.md"], {
        projectTypedEdges: false,
      });
      expect(pathRes.filesUpdated).toBe(1);
      const carolDoc = await store.getDocument("docs", "note.md");
      expect(carolDoc.ok && carolDoc.value?.title).toBe("Carol");
    } finally {
      await store.close();
    }
  });

  test("failed outer batch commit throws before deletion pass, keeping remaining files active and requeuing watcher recovery", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-sync-tx-fail-active-"
    );
    const relPaths: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const rel = `doc-${i}.md`;
      relPaths.push(rel);
      await Bun.write(join(colDir, rel), `# Doc ${i} v1\n\nShort body ${i}.\n`);
    }

    const sync = new SyncService();
    try {
      const initial = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(initial.filesAdded).toBe(6);

      // Grow all 6 files to ~1.5 MB so TX_BATCH_MAX_BYTES splits them across
      // multiple outer transactions (leaving later files outside seenPaths if
      // the first batch commit fails).
      const bigLine = `${"m".repeat(99)}\n`;
      const bigPayload = bigLine.repeat(15_000);
      for (const rel of relPaths) {
        await Bun.write(join(colDir, rel), `# ${rel} v2\n\n${bigPayload}`);
      }

      // Install a real SQLite deferred FK violation triggered on documents
      // update so per-file savepoints pass and the outer batch COMMIT fails.
      const db = store.getRawDb();
      db.run("CREATE TABLE _test_fk_parent (id INTEGER PRIMARY KEY)");
      db.run(
        "CREATE TABLE _test_fk_child (parent_id INTEGER REFERENCES _test_fk_parent(id) DEFERRABLE INITIALLY DEFERRED)"
      );
      db.run(`
        CREATE TRIGGER _test_fail_batch_commit
        AFTER UPDATE ON documents
        WHEN NOT EXISTS (SELECT 1 FROM _test_fk_child)
        BEGIN
          INSERT INTO _test_fk_child (parent_id) VALUES (999999);
        END
      `);

      // 1. Direct syncCollection must reject before running the deletion pass.
      const syncErr = await sync
        .syncCollection(collection, store, { projectTypedEdges: false })
        .then(
          () => null,
          (error: Error) => error
        );
      expect(syncErr).not.toBeNull();
      expect(syncErr?.message).toContain("Store transaction failed");

      // Every file on disk must remain active (none falsely marked inactive).
      for (const rel of relPaths) {
        const doc = await store.getDocument("docs", rel);
        expect(doc.ok && doc.value?.active).toBe(true);
      }

      // 2. Watcher generation reconciliation catches the thrown commit failure,
      //    returns status="failed", and requeues the generation rather than
      //    reporting synced.
      let requeued = 0;
      let syncErrors = 0;
      const outcome = await runGenerationReconcile({
        collection,
        collectionName: collection.name,
        store,
        syncOptions: { projectTypedEdges: false },
        exactTaken: [],
        dirtyTaken: [],
        forceFallback: false,
        overflow: false,
        generationReconcile: true,
        previousSnapshot: null,
        ownerGeneration: 1,
        ownerRoot: collection.path,
        disposed: () => false,
        getCurrentCollection: () => collection,
        getCurrentGeneration: () => 1,
        getCurrentSyncOptions: () => ({ projectTypedEdges: false }),
        clock: () => Date.now(),
        suppressedPaths: new Map(),
        onSyncStart: () => undefined,
        onSyncComplete: () => undefined,
        onSyncError: () => {
          syncErrors += 1;
        },
        onAfterSync: () => undefined,
        commitSnapshot: () => undefined,
        invalidateSnapshot: () => undefined,
        requeue: () => undefined,
        requeueGeneration: () => {
          requeued += 1;
        },
      });
      expect(outcome?.status).toBe("failed");
      expect(requeued).toBe(1);
      expect(syncErrors).toBe(1);

      // Still zero files falsely marked inactive after the watcher attempt.
      for (const rel of relPaths) {
        const doc = await store.getDocument("docs", rel);
        expect(doc.ok && doc.value?.active).toBe(true);
      }
    } finally {
      await store.close();
    }
  });
});
