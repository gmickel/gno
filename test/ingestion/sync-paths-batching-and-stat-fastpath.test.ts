/**
 * Tests for batched `syncPaths` SQLite transactions and the safe `(mtime, size)`
 * stat fast-path in `prepareFileForSync`.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
// node:fs/promises, node:os, and node:path manage isolated temp directories and file timestamps.
import {
  mkdir,
  mkdtemp,
  stat,
  symlink,
  unlink,
  utimes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { NormalizedContentTypeRule } from "../../src/config";
import type { Collection } from "../../src/config/types";
import type { ConversionPipeline } from "../../src/converters/pipeline";
import type {
  SourceAvailabilityMode,
  SourceContentReaderPort,
  SourceReadResult,
} from "../../src/ingestion/source-availability";

import {
  canSkipByStatFastPath,
  INGEST_VERSION,
  parseTimestampMs,
  STAT_FASTPATH_RACY_MARGIN_MS,
  SyncService,
  TX_BATCH_MAX_BYTES,
  TX_BATCH_SIZE,
} from "../../src/ingestion/sync";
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

function fixedReader(
  mode: SourceAvailabilityMode,
  result: SourceReadResult
): SourceContentReaderPort {
  return { mode, readAll: async () => result };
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
      const past = new Date(Date.now() - 60_000);
      for (let i = 0; i < total; i += 1) {
        const rel = `doc-${String(i).padStart(4, "0")}.md`;
        const abs = join(colDir, rel);
        relPaths.push(rel);
        await Bun.write(abs, `# Doc ${i}\n\nParagraph ${i}.\n`);
        await utimes(abs, past, past);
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

describe("safe (mtime, size) stat fast-path", () => {
  test("parseTimestampMs parses SQLite UTC datetimes as UTC regardless of timezone", () => {
    expect(parseTimestampMs("2026-12-14 13:45:01")).toBe(
      Date.parse("2026-12-14T13:45:01Z")
    );
    expect(parseTimestampMs("2026-12-14T13:45:01.250Z")).toBe(
      Date.parse("2026-12-14T13:45:01.250Z")
    );
    expect(parseTimestampMs(null)).toBeNull();
    expect(parseTimestampMs("")).toBeNull();
    expect(parseTimestampMs("not-a-timestamp")).toBeNull();
  });

  test("canSkipByStatFastPath enforces racily-clean margin against both indexedAt and now", () => {
    const baseMs = Date.parse("2026-12-14T12:00:00.000Z");
    const mtimeIso = new Date(baseMs).toISOString();
    const doc = {
      id: 1,
      collection: "docs",
      relPath: "a.md",
      sourceHash: "abc",
      sourceMime: "text/markdown",
      sourceExt: ".md",
      sourceSize: 42,
      sourceMtime: mtimeIso,
      docid: "#abc12345",
      uri: "gno://docs/a.md",
      title: "A",
      mirrorHash: "def",
      converterId: "native/markdown",
      converterVersion: "1.0.0",
      languageHint: null,
      active: true,
      ingestVersion: INGEST_VERSION,
      contentTypeRulesFingerprint: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorAt: null,
      createdAt: "2026-12-14 12:00:05",
      updatedAt: "2026-12-14 12:00:05",
      indexedAt: "2026-12-14 12:00:05",
    };

    const emptyFp = canSkipByStatFastPath({
      existing: { ...doc, contentTypeRulesFingerprint: "fp-1" },
      sourceSize: 42,
      sourceMtime: mtimeIso,
      contentTypeRulesFingerprint: "fp-1",
      hasActivePriorRecords: false,
      availabilityMode: "any",
      nowMs: baseMs + 10_000,
    });
    expect(emptyFp).toBe(true);

    // Indexed within racy margin (< 2s after mtime) -> must NOT skip even if now is far later.
    expect(
      canSkipByStatFastPath({
        existing: {
          ...doc,
          contentTypeRulesFingerprint: "fp-1",
          indexedAt: new Date(
            baseMs + STAT_FASTPATH_RACY_MARGIN_MS - 1
          ).toISOString(),
        },
        sourceSize: 42,
        sourceMtime: mtimeIso,
        contentTypeRulesFingerprint: "fp-1",
        hasActivePriorRecords: false,
        availabilityMode: "any",
        nowMs: baseMs + 60_000,
      })
    ).toBe(false);

    // Future/clock-skew mtime (now within racy margin) -> must NOT skip.
    expect(
      canSkipByStatFastPath({
        existing: { ...doc, contentTypeRulesFingerprint: "fp-1" },
        sourceSize: 42,
        sourceMtime: mtimeIso,
        contentTypeRulesFingerprint: "fp-1",
        hasActivePriorRecords: false,
        availabilityMode: "any",
        nowMs: baseMs + STAT_FASTPATH_RACY_MARGIN_MS - 1,
      })
    ).toBe(false);

    // Mismatched sourceCtime (e.g. atomic rename replacement with preserved mtime) -> must NOT skip.
    expect(
      canSkipByStatFastPath({
        existing: {
          ...doc,
          sourceCtime: "2026-12-14T11:00:00.000Z",
          contentTypeRulesFingerprint: "fp-1",
        },
        sourceSize: 42,
        sourceMtime: mtimeIso,
        sourceCtime: "2026-12-14T11:05:00.000Z",
        contentTypeRulesFingerprint: "fp-1",
        hasActivePriorRecords: false,
        availabilityMode: "any",
        nowMs: baseMs + 60_000,
      })
    ).toBe(false);
  });

  test("unchanged file with safely older mtime skips reading bytes in syncCollection, while targeted syncPaths stays content-hash authoritative", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-skip-"
    );
    const abs = join(colDir, "stable.md");
    await Bun.write(abs, "# Stable A\n\nBody 1111.\n");
    const past = new Date(Date.now() - 60_000);
    await utimes(abs, past, past);

    const sync = new SyncService();
    try {
      const first = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(first.filesAdded).toBe(1);

      const fileSpy = spyOn(Bun, "file");
      try {
        const second = await sync.syncCollection(collection, store, {
          projectTypedEdges: false,
        });
        expect(second.filesUnchanged).toBe(1);
        expect(fileSpy).not.toHaveBeenCalled();

        // Targeted syncPaths always hashes bytes even when mtime + size match.
        const targeted = await sync.syncPaths(
          collection,
          store,
          ["stable.md"],
          { projectTypedEdges: false }
        );
        expect(targeted.filesUnchanged).toBe(1);
        expect(fileSpy).toHaveBeenCalled();
      } finally {
        fileSpy.mockRestore();
      }

      // Same-size replacement with preserved older mtime is caught by targeted syncPaths.
      const beforeDoc = await store.getDocument("docs", "stable.md");
      expect(beforeDoc.ok && beforeDoc.value).toBeTruthy();
      await Bun.write(abs, "# Stable B\n\nBody 2222.\n");
      await utimes(abs, past, past);
      const afterStat = await stat(abs);
      if (beforeDoc.ok && beforeDoc.value) {
        expect(afterStat.size).toBe(beforeDoc.value.sourceSize);
        expect(afterStat.mtime.toISOString()).toBe(beforeDoc.value.sourceMtime);
      }

      const reindexed = await sync.syncPaths(collection, store, ["stable.md"], {
        projectTypedEdges: false,
      });
      expect(reindexed.filesUpdated).toBe(1);
      const updatedDoc = await store.getDocument("docs", "stable.md");
      expect(updatedDoc.ok && updatedDoc.value?.title).toBe("Stable B");

      // Full syncCollection with skipStatFastPath: true (used by watcher generation
      // reconciliation) also catches same-size in-place edits with restored old mtime.
      await Bun.write(abs, "# Stable C\n\nBody 3333.\n");
      await utimes(abs, past, past);
      const watcherRecovery = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
        skipStatFastPath: true,
      });
      expect(watcherRecovery.filesUpdated).toBe(1);
      const recoveredDoc = await store.getDocument("docs", "stable.md");
      expect(recoveredDoc.ok && recoveredDoc.value?.title).toBe("Stable C");

      // On POSIX, targeted syncPaths also catches a symlink retargeted to a same-size older file.
      if (process.platform !== "win32") {
        const targetA = join(colDir, "target-a.md");
        const targetB = join(colDir, "target-b.md");
        const linkPath = join(colDir, "alias.md");
        await Bun.write(targetA, "# Target 1\n\nSame len.\n");
        await Bun.write(targetB, "# Target 2\n\nSame len.\n");
        await utimes(targetA, past, past);
        await utimes(targetB, past, past);
        await symlink(targetA, linkPath);

        expect(
          (
            await sync.syncPaths(collection, store, ["alias.md"], {
              projectTypedEdges: false,
            })
          ).filesAdded
        ).toBe(1);

        await unlink(linkPath);
        await symlink(targetB, linkPath);
        const retargeted = await sync.syncPaths(
          collection,
          store,
          ["alias.md"],
          { projectTypedEdges: false }
        );
        expect(retargeted.filesUpdated).toBe(1);
        const aliasDoc = await store.getDocument("docs", "alias.md");
        expect(aliasDoc.ok && aliasDoc.value?.title).toBe("Target 2");
      }
    } finally {
      await store.close();
    }
  });

  test("changed size or changed mtime bypasses fast-path and re-indexes", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-change-"
    );
    const abs = join(colDir, "doc.md");
    await Bun.write(abs, "# V1\n\nAAAA\n");
    const past1 = new Date(Date.now() - 120_000);
    await utimes(abs, past1, past1);

    const sync = new SyncService();
    try {
      expect(
        (
          await sync.syncCollection(collection, store, {
            projectTypedEdges: false,
          })
        ).filesAdded
      ).toBe(1);

      // 1. Same mtime, different size -> must re-index.
      await Bun.write(abs, "# V2\n\nLonger body content.\n");
      await utimes(abs, past1, past1);
      const resSize = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(resSize.filesUpdated).toBe(1);
      const docSize = await store.getDocument("docs", "doc.md");
      expect(docSize.ok && docSize.value?.title).toBe("V2");

      // 2. Same size, different mtime -> must re-index.
      const past2 = new Date(Date.now() - 60_000);
      await Bun.write(abs, "# V3\n\nLonger body updated.\n");
      await utimes(abs, past2, past2);
      const resMtime = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(resMtime.filesUpdated).toBe(1);
      const docMtime = await store.getDocument("docs", "doc.md");
      expect(docMtime.ok && docMtime.value?.title).toBe("V3");
    } finally {
      await store.close();
    }
  });

  test("racily-clean same-tick overwrite (same size and exact same mtime) still hashes and detects change", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-racy-"
    );
    const abs = join(colDir, "racy.md");
    await Bun.write(abs, "# Title A\n\nBody 1111.\n");
    const origMtime = new Date((await stat(abs)).mtimeMs);

    const sync = new SyncService();
    try {
      expect(
        (
          await sync.syncCollection(collection, store, {
            projectTypedEdges: false,
          })
        ).filesAdded
      ).toBe(1);
      const before = await store.getDocument("docs", "racy.md");
      expect(before.ok && before.value).toBeTruthy();

      // Overwrite with exact same byte length and restore exact same mtime (simulating same-tick write).
      await Bun.write(abs, "# Title B\n\nBody 2222.\n");
      await utimes(abs, origMtime, origMtime);
      const afterStat = await stat(abs);
      if (before.ok && before.value) {
        expect(afterStat.size).toBe(before.value.sourceSize);
        expect(afterStat.mtime.toISOString()).toBe(before.value.sourceMtime);
      }

      const res = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(res.filesUpdated).toBe(1);
      const doc = await store.getDocument("docs", "racy.md");
      expect(doc.ok && doc.value?.title).toBe("Title B");
    } finally {
      await store.close();
    }
  });

  test("batch commit delay does not inflate indexed_at past the racily-clean margin", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-batch-delay-"
    );
    const abs = join(colDir, "delayed.md");
    await Bun.write(abs, "# Delayed A\n\nBody 1111.\n");
    const origMtime = new Date((await stat(abs)).mtimeMs);

    // Delay SQLite upsertDocument beyond STAT_FASTPATH_RACY_MARGIN_MS to simulate
    // a large batch taking >2s to prepare before committing to SQLite.
    const origUpsert = store.upsertDocument.bind(store);
    let delayedOnce = false;
    store.upsertDocument = async (input) => {
      if (!delayedOnce && input.relPath === "delayed.md") {
        delayedOnce = true;
        await Bun.sleep(STAT_FASTPATH_RACY_MARGIN_MS + 150);
      }
      return origUpsert(input);
    };

    const sync = new SyncService();
    try {
      expect(
        (
          await sync.syncCollection(collection, store, {
            projectTypedEdges: false,
          })
        ).filesAdded
      ).toBe(1);

      const stored = await store.getDocument("docs", "delayed.md");
      expect(stored.ok && stored.value).toBeTruthy();
      if (stored.ok && stored.value) {
        // indexed_at must reflect pre-read time (<2s after source_mtime), NOT the delayed commit time.
        const mtimeMs = parseTimestampMs(stored.value.sourceMtime);
        const indexedMs = parseTimestampMs(stored.value.indexedAt);
        expect(mtimeMs).not.toBeNull();
        expect(indexedMs).not.toBeNull();
        if (mtimeMs !== null && indexedMs !== null) {
          expect(indexedMs - mtimeMs).toBeLessThan(
            STAT_FASTPATH_RACY_MARGIN_MS
          );
        }
      }

      // Same-tick overwrite with identical size & mtime must still be detected even
      // though now is already >2s after origMtime.
      await Bun.write(abs, "# Delayed B\n\nBody 2222.\n");
      await utimes(abs, origMtime, origMtime);
      const afterStat = await stat(abs);
      if (stored.ok && stored.value) {
        expect(afterStat.size).toBe(stored.value.sourceSize);
        expect(afterStat.mtime.toISOString()).toBe(stored.value.sourceMtime);
      }

      const second = await sync.syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(second.filesUpdated).toBe(1);
      const updated = await store.getDocument("docs", "delayed.md");
      expect(updated.ok && updated.value?.title).toBe("Delayed B");
    } finally {
      await store.close();
    }
  });

  test("content-type rule change, outdated ingestVersion, inactive doc, and errored doc still re-index", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-repair-"
    );
    await mkdir(join(colDir, "people"), { recursive: true });
    const abs = join(colDir, "people", "jane.md");
    await Bun.write(abs, "# Jane\n\nBio.\n");
    const past = new Date(Date.now() - 120_000);
    await utimes(abs, past, past);

    const sync = new SyncService();
    try {
      expect(
        (
          await sync.syncCollection(collection, store, {
            projectTypedEdges: false,
          })
        ).filesAdded
      ).toBe(1);

      // 1. Metadata-affecting content-type rule change forces re-index despite matching mtime+size.
      const rule: NormalizedContentTypeRule = {
        id: "person",
        prefixes: ["people/"],
        preset: "person",
        searchBoost: 1,
      };
      const ruleRes = await sync.syncCollection(collection, store, {
        contentTypeRules: [rule],
        projectTypedEdges: false,
      });
      expect(ruleRes.filesUpdated).toBe(1);
      const afterRule = await store.getDocument("docs", "people/jane.md");
      expect(afterRule.ok && afterRule.value?.contentType).toBe("person");

      // 2. Outdated ingestVersion forces re-index despite matching mtime+size.
      const db = store.getRawDb();
      db.run(
        "UPDATE documents SET ingest_version = ? WHERE collection = 'docs' AND rel_path = 'people/jane.md'",
        [INGEST_VERSION - 1]
      );
      const verRes = await sync.syncCollection(collection, store, {
        contentTypeRules: [rule],
        projectTypedEdges: false,
      });
      expect(verRes.filesUpdated).toBe(1);

      // 3. Recorded retryable error forces re-index despite matching mtime+size.
      db.run(
        "UPDATE documents SET last_error_code = 'TIMEOUT', last_error_message = 'retry me' WHERE collection = 'docs' AND rel_path = 'people/jane.md'"
      );
      const errRes = await sync.syncCollection(collection, store, {
        contentTypeRules: [rule],
        projectTypedEdges: false,
      });
      expect(errRes.filesUpdated).toBe(1);
      const afterErr = await store.getDocument("docs", "people/jane.md");
      expect(afterErr.ok && afterErr.value?.lastErrorCode).toBeNull();

      // 4. Inactive document forces restore/re-index despite matching mtime+size.
      await store.markInactive("docs", ["people/jane.md"]);
      const restoreRes = await sync.syncCollection(collection, store, {
        contentTypeRules: [rule],
        projectTypedEdges: false,
      });
      expect(restoreRes.filesUpdated).toBe(1);
      const restored = await store.getDocument("docs", "people/jane.md");
      expect(restored.ok && restored.value?.active).toBe(true);
    } finally {
      await store.close();
    }
  });

  test("local sourceAvailability mode never takes the stat fast-path and still checks cloud placeholders", async () => {
    const { colDir, store, collection } = await setupStore(
      "gno-stat-fastpath-local-"
    );
    const abs = join(colDir, "cloud.md");
    await Bun.write(abs, "# Cloud\n\nInitially local.\n");
    const past = new Date(Date.now() - 120_000);
    await utimes(abs, past, past);

    try {
      // Seed while available in `any` mode.
      const seed = await new SyncService().syncCollection(collection, store, {
        projectTypedEdges: false,
      });
      expect(seed.filesAdded).toBe(1);

      // Now simulate file evicted to a cloud placeholder keeping exact logical size & old mtime.
      const localSync = new SyncService(
        undefined,
        undefined,
        undefined,
        undefined,
        () =>
          fixedReader("local", {
            ok: false,
            code: "CLOUD_PLACEHOLDER",
            message: "evicted placeholder",
            errno: 11,
          }),
        () => ({
          mode: "local",
          classify: async () => ({ kind: "available" }),
          readDirectory: (_absPath, read) => ({
            kind: "available",
            value: read(),
          }),
        })
      );
      const localCol: Collection = {
        ...collection,
        sourceAvailability: "local",
      };
      const res = await localSync.syncPaths(localCol, store, ["cloud.md"], {
        sourceAvailability: "local",
        projectTypedEdges: false,
      });
      expect(res.files?.[0]?.status).toBe("skipped");
      expect(res.files?.[0]?.errorCode).toBe("CLOUD_PLACEHOLDER");
    } finally {
      await store.close();
    }
  });
});
