import { afterEach, beforeEach, expect, mock, test } from "bun:test";
// node:fs/promises: the real module, wrapped below to count and fail opendir
// (directory handles have no Bun equivalent)
import * as fsPromises from "node:fs/promises";
// node:os provides the temporary root
import { tmpdir } from "node:os";
// node:path has no Bun path utilities
import { join, normalize } from "node:path";

import type { Collection } from "../../src/config/types";
import type { SqliteAdapter as SqliteAdapterType } from "../../src/store/sqlite/adapter";

import { TX_BATCH_SIZE } from "../../src/ingestion/sync";
import { safeRm } from "../helpers/cleanup";

// Every path a batch finds missing is provisional: before the batch commits,
// the root is listed once and each missing file is looked for again.
const realFs = { ...fsPromises };
let listings = 0;
let listingError: NodeJS.ErrnoException | null = null;
/** Absolute paths whose file lookup reports ENOENT although they exist. */
const hidden = new Set<string>();
const eio = (): NodeJS.ErrnoException =>
  Object.assign(new Error("EIO: i/o error, opendir"), { code: "EIO" });
void mock.module("node:fs/promises", () => ({
  ...realFs,
  opendir: (...args: Parameters<typeof realFs.opendir>) => {
    listings += 1;
    if (listingError) return Promise.reject(listingError);
    return realFs.opendir(...args);
  },
  stat: (...args: Parameters<typeof realFs.stat>) =>
    hidden.has(String(args[0]))
      ? Promise.reject(
          Object.assign(new Error("ENOENT: no such file or directory, stat"), {
            code: "ENOENT",
          })
        )
      : realFs.stat(...args),
}));

const { SyncService } = await import("../../src/ingestion");
const { SqliteAdapter } = await import("../../src/store/sqlite/adapter");
const { flushCollectionOnce } =
  await import("../../src/serve/watch-service-flush");

// More paths than one transaction batch holds.
const FILES = TX_BATCH_SIZE + 50;
const name = (index: number): string => `n${String(index).padStart(3, "0")}.md`;
const allPaths = Array.from({ length: FILES }, (_, index) => name(index));

let tempDir: string;
let root: string;
let store: SqliteAdapterType;
let collection: Collection;
const service = new SyncService();

beforeEach(async () => {
  listingError = null;
  hidden.clear();
  tempDir = await realFs.mkdtemp(join(tmpdir(), "gno-root-listing-"));
  root = join(tempDir, "drive");
  await realFs.mkdir(root);
  for (const path of allPaths)
    await Bun.write(join(root, path), `# ${path}\n\nalpha bravo\n`);
  store = new SqliteAdapter();
  expect((await store.open(join(tempDir, "index.sqlite"), "porter")).ok).toBe(
    true
  );
  collection = {
    name: "drive",
    path: root,
    pattern: "**/*.md",
    include: [],
    exclude: [],
  };
  await store.syncCollections([collection]);
  await service.syncCollection(collection, store);
  listings = 0;
});

afterEach(async () => {
  listingError = null;
  hidden.clear();
  await realFs.chmod(root, 0o755).catch(() => undefined);
  await store.close();
  await safeRm(tempDir);
});

async function active(path: string): Promise<boolean> {
  const result = await store.getDocument("drive", path);
  if (!result.ok) throw new Error(result.error.message);
  return result.value?.active === true;
}

/** Run `action` just before the path at `index` is examined. */
function beforePath(index: number, action: () => Promise<void>): void {
  const list = store.listRecordDocuments.bind(store);
  store.listRecordDocuments = async (collectionName, sourcePath) => {
    if (sourcePath === name(index)) await action();
    return list(collectionName, sourcePath);
  };
}

const absentIndexes = [10, 120, TX_BATCH_SIZE + 10, TX_BATCH_SIZE + 40];

async function removeAbsent(): Promise<void> {
  for (const index of absentIndexes)
    await realFs.unlink(join(root, name(index)));
}

test("absences list the root once per batch that has any", async () => {
  await removeAbsent();
  const result = await service.syncPaths(collection, store, allPaths);
  expect(listings).toBe(2);
  expect(result.filesMarkedInactive).toBe(absentIndexes.length);
  expect(result.errors).toEqual([]);
  for (const index of absentIndexes)
    expect(await active(name(index))).toBe(false);
});

test("a run without absences lists nothing", async () => {
  const result = await service.syncPaths(collection, store, allPaths);
  expect(listings).toBe(0);
  expect(result.errors).toEqual([]);
});

test("a root that cannot be listed keeps absent documents", async () => {
  await removeAbsent();
  listingError = eio();
  const result = await service.syncPaths(collection, store, allPaths);
  expect(result.filesMarkedInactive).toBe(0);
  const errors = result.files?.filter(
    (file) => file.errorCode === "SOURCE_AVAILABILITY_UNKNOWN"
  );
  expect(errors?.map((file) => file.relPath)).toEqual(
    absentIndexes.map((index) => name(index))
  );
  expect(result.errors[0]?.message).toContain("EIO");
  for (const index of absentIndexes)
    expect(await active(name(index))).toBe(true);
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a root that loses read permission between batches keeps the later ones",
  async () => {
    await removeAbsent();
    // The first batch commits; the root is enter-only for the second.
    beforePath(TX_BATCH_SIZE, () => realFs.chmod(root, 0o311));
    const result = await service.syncPaths(collection, store, allPaths);
    expect(result.filesMarkedInactive).toBe(2);
    for (const index of absentIndexes.slice(0, 2))
      expect(await active(name(index))).toBe(false);
    for (const index of absentIndexes.slice(2)) {
      const file = result.files?.find((f) => f.relPath === name(index));
      expect(file?.errorCode).toBe("SOURCE_AVAILABILITY_UNKNOWN");
      expect(await active(name(index))).toBe(true);
    }
    expect(result.errors[0]?.message).toContain("EACCES");
    expect(listings).toBe(2);
  }
);

test("missing paths that were never indexed report the unlistable root", async () => {
  listingError = eio();
  const neverIndexed = ["new-1.md", "new-2.md"];
  const result = await service.syncPaths(collection, store, neverIndexed);
  expect(listings).toBe(1);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(result.errors[0]?.message).toContain("EIO");
});

// One batch: a deleted file, then an indexed and a new file that exist but
// look missing while the mount is out, then a present file. In name order,
// which is the order the watcher submits them in.
const deleted = name(0);
const indexed = name(1);
const added = "n0015.md";
const last = name(2);
const outageBatch = [deleted, indexed, added, last];

/** The mount is out from the second path; `recovers` ends it at the last. */
async function outage(recovers: boolean): Promise<void> {
  await realFs.unlink(join(root, deleted));
  await Bun.write(join(root, added), "# New\n\nalpha bravo\n");
  const list = store.listRecordDocuments.bind(store);
  store.listRecordDocuments = async (collectionName, sourcePath) => {
    if (sourcePath === indexed) {
      for (const path of [indexed, added]) hidden.add(join(root, path));
      listingError = eio();
    }
    if (sourcePath === last && recovers) {
      hidden.clear();
      listingError = null;
    }
    return list(collectionName, sourcePath);
  };
}

test("files hidden by an outage that clears before commit are errors, not absences", async () => {
  await outage(true);
  const result = await service.syncPaths(collection, store, outageBatch);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    undefined,
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
    undefined,
  ]);
  // Only the file that is really gone is removed.
  expect(result.filesMarkedInactive).toBe(1);
  expect(await active(deleted)).toBe(false);
  expect(await active(indexed)).toBe(true);
  expect(listings).toBe(1);
});

test.each([
  ["clears before commit", true, [indexed, added]],
  ["lasts through commit", false, [deleted, indexed, added]],
] as const)(
  "the watcher retries paths hidden by an outage that %s",
  async (_when, recovers, retried) => {
    await outage(recovers);
    const requeued: string[] = [];
    const flush = (exactTaken: string[]) =>
      flushCollectionOnce({
        collection,
        collectionName: collection.name,
        store,
        syncOptions: {},
        exactTaken,
        dirtyTaken: [],
        overflow: false,
        forceFallback: false,
        generationReconcile: false,
        previousSnapshot: null,
        ownerGeneration: 0,
        ownerRoot: normalize(root),
        disposed: () => false,
        getCurrentCollection: () => collection,
        getCurrentGeneration: () => 0,
        getCurrentSyncOptions: () => ({}),
        clock: () => 0,
        suppressedPaths: new Map(),
        onSyncStart: () => undefined,
        onSyncComplete: () => undefined,
        onSyncError: () => undefined,
        onAfterSync: () => undefined,
        commitSnapshot: () => undefined,
        invalidateSnapshot: () => undefined,
        requeue: (exact) => requeued.push(...exact),
        requeueGeneration: () => undefined,
      });
    expect((await flush(outageBatch)).status).toBe("failed");
    for (const path of retried) expect(requeued).toContain(path);
    expect(await active(indexed)).toBe(true);

    hidden.clear();
    listingError = null;
    store.listRecordDocuments =
      Object.getPrototypeOf(store).listRecordDocuments.bind(store);
    expect((await flush(requeued.splice(0))).status).toBe("synced");
    expect(requeued).toEqual([]);
    expect(await active(deleted)).toBe(false);
    expect(await active(indexed)).toBe(true);
    expect(await active(added)).toBe(true);
  }
);
