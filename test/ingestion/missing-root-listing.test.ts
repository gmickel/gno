import { afterEach, beforeEach, expect, mock, test } from "bun:test";
// node:fs/promises: the real module, wrapped below to count and fail opendir
// (directory handles have no Bun equivalent)
import * as fsPromises from "node:fs/promises";
// node:os provides the temporary root
import { tmpdir } from "node:os";
// node:path has no Bun path utilities
import { join } from "node:path";

import type { Collection } from "../../src/config/types";
import type { SqliteAdapter as SqliteAdapterType } from "../../src/store/sqlite/adapter";

import { TX_BATCH_SIZE } from "../../src/ingestion/sync";
import { safeRm } from "../helpers/cleanup";

// A run lists the collection root at its first absent path and checks it
// with stat and access after that; a root error makes it list again.
const realFs = { ...fsPromises };
let listings = 0;
let listingError: NodeJS.ErrnoException | null = null;
const eio = (): NodeJS.ErrnoException =>
  Object.assign(new Error("EIO: i/o error, opendir"), { code: "EIO" });
void mock.module("node:fs/promises", () => ({
  ...realFs,
  opendir: (...args: Parameters<typeof realFs.opendir>) => {
    listings += 1;
    if (listingError) return Promise.reject(listingError);
    return realFs.opendir(...args);
  },
}));

const { SyncService } = await import("../../src/ingestion");
const { SqliteAdapter } = await import("../../src/store/sqlite/adapter");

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

test("sparse absences across batches list the root once per run", async () => {
  await removeAbsent();
  const result = await service.syncPaths(collection, store, allPaths);
  expect(listings).toBe(1);
  expect(result.filesMarkedInactive).toBe(absentIndexes.length);
  expect(result.errors).toEqual([]);
  for (const index of absentIndexes)
    expect(await active(name(index))).toBe(false);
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
  "a root that loses read permission after the first listing fails closed in later batches",
  async () => {
    await removeAbsent();
    // After the first absence is proven, the root becomes enter-only.
    beforePath(absentIndexes[1] ?? 0, () => realFs.chmod(root, 0o311));
    const result = await service.syncPaths(collection, store, allPaths);
    expect(result.filesMarkedInactive).toBe(1);
    expect(await active(name(absentIndexes[0] ?? 0))).toBe(false);
    for (const index of absentIndexes.slice(1)) {
      const file = result.files?.find((f) => f.relPath === name(index));
      expect(file?.errorCode).toBe("SOURCE_AVAILABILITY_UNKNOWN");
      expect(await active(name(index))).toBe(true);
    }
    expect(result.errors[0]?.message).toContain("EACCES");
    // stat and access caught it, then each later absence listed again.
    expect(listings).toBe(1 + absentIndexes.length - 2);
  }
);

test("a root that fails and recovers is listed again at the next absence", async () => {
  await removeAbsent();
  const [first = 0, second = 0, third = 0, fourth = 0] = absentIndexes;
  const list = store.listRecordDocuments.bind(store);
  store.listRecordDocuments = async (collectionName, sourcePath) => {
    // Offline for the second absence only: stat finds no root.
    if (sourcePath === name(second))
      await realFs.rename(root, `${root}.offline`);
    if (sourcePath === name(second + 1))
      await realFs.rename(`${root}.offline`, root);
    // Back, but unlistable, from the third absence on.
    if (sourcePath === name(third)) listingError = eio();
    return list(collectionName, sourcePath);
  };
  const result = await service.syncPaths(collection, store, allPaths);
  // The first absence, then the third and fourth: the error at the second
  // means the root is listed again rather than trusted.
  expect(listings).toBe(3);
  expect(result.filesMarkedInactive).toBe(1);
  expect(await active(name(first))).toBe(false);
  for (const index of [second, third, fourth])
    expect(await active(name(index))).toBe(true);
  const recovered = result.files?.find((file) => file.relPath === name(third));
  expect(recovered?.errorCode).toBe("SOURCE_AVAILABILITY_UNKNOWN");
  expect(recovered?.errorMessage).toContain("EIO");
});

test("missing paths that were never indexed report the unlistable root", async () => {
  listingError = eio();
  const neverIndexed = ["new-1.md", "new-2.md"];
  const result = await service.syncPaths(collection, store, neverIndexed);
  // Nothing to remove, but each is still checked: the failed listing leaves
  // the root unproven, so the second lists again.
  expect(listings).toBe(2);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(result.errors[0]?.message).toContain("EIO");
});
