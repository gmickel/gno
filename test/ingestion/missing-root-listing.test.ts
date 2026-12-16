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

import { safeRm } from "../helpers/cleanup";

// A mounted folder can keep answering stat and access from cached metadata
// while listing it fails; only the listing proves a missing file deleted.
const realFs = { ...fsPromises };
let listings = 0;
let listingError: NodeJS.ErrnoException | null = null;
// Listings from this one on (1-based) fail with EIO; 0 never.
let failFromListing = 0;
const eio = (): NodeJS.ErrnoException =>
  Object.assign(new Error("EIO: i/o error, opendir"), { code: "EIO" });
// Paths that stat reports missing, although the file is there, until the
// root has been listed this many times: a mount that drops out and recovers.
const missingUntilListing = new Map<string, number>();
void mock.module("node:fs/promises", () => ({
  ...realFs,
  stat: (...args: Parameters<typeof realFs.stat>) => {
    const path = String(args[0]);
    if (listings < (missingUntilListing.get(path) ?? 0)) {
      return Promise.reject(
        Object.assign(new Error(`ENOENT: no such file, stat '${path}'`), {
          code: "ENOENT",
        })
      );
    }
    return realFs.stat(...args);
  },
  opendir: (...args: Parameters<typeof realFs.opendir>) => {
    listings += 1;
    if (failFromListing > 0 && listings >= failFromListing) {
      return Promise.reject(eio());
    }
    if (listingError) return Promise.reject(listingError);
    return realFs.opendir(...args);
  },
}));

const { SyncService } = await import("../../src/ingestion");
const { SqliteAdapter } = await import("../../src/store/sqlite/adapter");

let tempDir: string;
let root: string;
let store: SqliteAdapterType;
let collection: Collection;
const service = new SyncService();

beforeEach(async () => {
  missingUntilListing.clear();
  listingError = null;
  failFromListing = 0;
  tempDir = await realFs.mkdtemp(join(tmpdir(), "gno-root-listing-"));
  root = join(tempDir, "drive");
  await realFs.mkdir(root);
  for (const index of [1, 2, 3])
    await Bun.write(
      join(root, `n${index}.md`),
      `# Note ${index}\n\nalpha bravo ${index}\n`
    );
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
});

afterEach(async () => {
  listingError = null;
  failFromListing = 0;
  await store.close();
  await safeRm(tempDir);
});

async function hits(): Promise<number> {
  const result = await store.searchFts("alpha", { collection: "drive" });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.length;
}

test("absent paths keep their documents while the root cannot be listed", async () => {
  for (const index of [1, 2]) await realFs.unlink(join(root, `n${index}.md`));
  listingError = eio();
  const result = await service.syncPaths(collection, store, ["n1.md", "n2.md"]);
  expect(result.filesMarkedInactive).toBe(0);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(result.errors[0]?.message).toContain("EIO");
  expect(await hits()).toBe(3);
});

test("a batch of absent paths lists the root once", async () => {
  for (const index of [1, 2, 3])
    await realFs.unlink(join(root, `n${index}.md`));
  listings = 0;
  const result = await service.syncPaths(collection, store, [
    "n1.md",
    "n2.md",
    "n3.md",
  ]);
  expect(result.filesMarkedInactive).toBe(3);
  // At the first absence, and again before committing the other two.
  expect(listings).toBe(2);
  expect(await hits()).toBe(0);
});

test("a root whose listing fails mid-batch keeps the absences checked after it", async () => {
  for (const index of [1, 2, 3])
    await realFs.unlink(join(root, `n${index}.md`));
  listings = 0;
  failFromListing = 2;
  const result = await service.syncPaths(collection, store, [
    "n1.md",
    "n2.md",
    "n3.md",
  ]);
  // n1 was proven by a listing; n2 and n3 only by stat and access.
  expect(result.filesMarkedInactive).toBe(1);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    undefined,
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(result.errors[0]?.message).toContain("EIO");
  expect(await hits()).toBe(2);
});

test("a file that was missing for a moment is not removed when the root lists again", async () => {
  await realFs.unlink(join(root, "n1.md"));
  listings = 0;
  // n2 and n3 are there, but stat misses them until the closing listing.
  for (const index of [2, 3])
    missingUntilListing.set(join(root, `n${index}.md`), 2);
  const result = await service.syncPaths(collection, store, [
    "n1.md",
    "n2.md",
    "n3.md",
  ]);
  expect(result.filesMarkedInactive).toBe(1);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    undefined,
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(listings).toBe(2);
  expect(await hits()).toBe(2);
});
