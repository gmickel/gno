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
const eio = (): NodeJS.ErrnoException =>
  Object.assign(new Error("EIO: i/o error, opendir"), { code: "EIO" });
// Files written back while the root is listed: a mount that was out while
// the batch was prepared and is back by the time it commits.
const backOnListing = new Map<string, string>();
void mock.module("node:fs/promises", () => ({
  ...realFs,
  opendir: async (...args: Parameters<typeof realFs.opendir>) => {
    listings += 1;
    for (const [path, text] of backOnListing)
      await realFs.writeFile(path, text);
    backOnListing.clear();
    if (listingError) throw listingError;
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
  backOnListing.clear();
  listingError = null;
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
  await store.close();
  await safeRm(tempDir);
});

async function hits(): Promise<number> {
  const result = await store.searchFts("alpha", { collection: "drive" });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.length;
}

test("a listing that fails at commit keeps every absence in the batch", async () => {
  for (const index of [1, 2]) await realFs.unlink(join(root, `n${index}.md`));
  listings = 0;
  listingError = eio();
  const result = await service.syncPaths(collection, store, ["n1.md", "n2.md"]);
  expect(listings).toBe(1);
  expect(result.filesMarkedInactive).toBe(0);
  expect(result.files?.map((file) => file.errorCode)).toEqual([
    "SOURCE_AVAILABILITY_UNKNOWN",
    "SOURCE_AVAILABILITY_UNKNOWN",
  ]);
  expect(result.errors[0]?.message).toContain("EIO");
  expect(await hits()).toBe(3);
});

test("a batch of absent paths lists the root once, before committing", async () => {
  for (const index of [1, 2, 3])
    await realFs.unlink(join(root, `n${index}.md`));
  listings = 0;
  const result = await service.syncPaths(collection, store, [
    "n1.md",
    "n2.md",
    "n3.md",
  ]);
  expect(result.filesMarkedInactive).toBe(3);
  expect(listings).toBe(1);
  expect(await hits()).toBe(0);
});

test("a batch with no absences lists nothing", async () => {
  await Bun.write(join(root, "n1.md"), "# Note 1\n\nalpha bravo changed\n");
  listings = 0;
  const result = await service.syncPaths(collection, store, ["n1.md", "n2.md"]);
  expect(result.filesMarkedInactive).toBe(0);
  expect(result.errors).toEqual([]);
  expect(listings).toBe(0);
});

test("a file that was missing for a moment is not removed when the root lists again", async () => {
  for (const index of [1, 2, 3])
    await realFs.unlink(join(root, `n${index}.md`));
  listings = 0;
  // n2 and n3 are back by the listing at commit.
  for (const index of [2, 3])
    backOnListing.set(join(root, `n${index}.md`), `# Note ${index}\n`);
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
  expect(listings).toBe(1);
  expect(await hits()).toBe(2);
});
