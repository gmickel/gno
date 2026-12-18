/**
 * `gno vec gc --strict` on a real index whose second collection is never
 * embedded (keyword-only): its copies of deleted notes keep their vectors
 * alive by content under the default rule, and only `--strict` removes them.
 * Search by meaning returns the same results before, during (after a cut
 * run) and after collection.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
// Bun has no directory creation or OS/path equivalents.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getIndexDbPath } from "../../src/app/constants";
import { runCli } from "../../src/cli/run";
import { DEFAULT_FTS_TOKENIZER } from "../../src/config/types";
import { getActivePreset } from "../../src/llm/registry";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { runVectorGc } from "../../src/store/vector/garbage";
import { storedVectorPartition } from "../../src/store/vector/status";
import { searchVectorVariants } from "../../src/store/vector/variant-search";
import { loadSqliteVec } from "../../src/store/vector/variants";
import { safeRm } from "../helpers/cleanup";
import {
  embedStoredSimilarityVectors,
  SIMILARITY_DOCS,
} from "../helpers/stored-similarity-fixture";

type Db = ReturnType<SqliteAdapter["getRawDb"]>;

const MODEL = getActivePreset({
  version: "1.0" as const,
  ftsTokenizer: DEFAULT_FTS_TOKENIZER,
  collections: [],
  contexts: [],
}).embed;
const envKeys = ["GNO_CONFIG_DIR", "GNO_DATA_DIR", "GNO_CACHE_DIR"] as const;
let testDir: string;

async function cli(...args: string[]): Promise<{ code: number; out: string }> {
  const write = process.stdout.write.bind(process.stdout);
  let out = "";
  process.stdout.write = (chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  };
  try {
    return { code: await runCli(["node", "gno", ...args]), out };
  } finally {
    process.stdout.write = write;
  }
}

async function withIndex<T>(
  fn: (db: Db, partitionId: string) => T
): Promise<T> {
  const store = new SqliteAdapter();
  const opened = await store.open(getIndexDbPath(), DEFAULT_FTS_TOKENIZER);
  if (!opened.ok) throw new Error(opened.error.message);
  try {
    const db = store.getRawDb();
    expect(await loadSqliteVec(db)).toBe(true);
    const partition = storedVectorPartition(db, MODEL);
    if (!partition) throw new Error("no active partition");
    return fn(db, partition.partitionId);
  } finally {
    await store.close();
  }
}

const count = (db: Db, sql: string) =>
  db.query<{ n: number }, []>(sql).get()?.n ?? -1;

/** Search by meaning from each synthetic direction; hits with their owners. */
const searches = (db: Db, partitionId: string) =>
  [
    [1, 0, 0],
    [0.9, 0.1, 0],
    [0, 0, 1],
  ].map((query) =>
    searchVectorVariants(db, MODEL, 3, new Float32Array(query), 10, {
      partitionId,
    })
  );

const state = (db: Db, pid: string) => ({
  variants: count(
    db,
    `SELECT count(*) AS n FROM vector_variants WHERE partition_id = '${pid}'`
  ),
  mirrored: count(db, `SELECT count(*) AS n FROM vec_v1_${pid}`),
  clean: count(
    db,
    `SELECT count(*) AS n FROM vector_mirror_state WHERE partition_id = '${pid}' AND dirty = 0`
  ),
});

beforeAll(async () => {
  testDir = await mkdtemp(join(tmpdir(), "gno-vec-gc-strict-"));
  const notesDir = join(testDir, "notes");
  const keywordDir = join(testDir, "keyword");
  await mkdir(notesDir, { recursive: true });
  await mkdir(keywordDir, { recursive: true });
  for (const [relPath, body] of Object.entries(SIMILARITY_DOCS))
    await writeFile(join(notesDir, relPath), body);
  process.env.GNO_CONFIG_DIR = join(testDir, "config");
  process.env.GNO_DATA_DIR = join(testDir, "data");
  process.env.GNO_CACHE_DIR = join(testDir, "cache");
  expect((await cli("init", notesDir, "--name", "notes")).code).toBe(0);
  expect((await cli("update")).code).toBe(0);
  const store = new SqliteAdapter();
  const opened = await store.open(getIndexDbPath(), DEFAULT_FTS_TOKENIZER);
  if (!opened.ok) throw new Error(opened.error.message);
  try {
    await embedStoredSimilarityVectors(store.getRawDb(), MODEL);
  } finally {
    await store.close();
  }
  // A collection that is only searched by keyword holds copies of alpha and
  // gamma; then both notes are deleted.
  for (const relPath of ["alpha.md", "gamma.md"])
    await writeFile(join(keywordDir, relPath), SIMILARITY_DOCS[relPath]!);
  expect(
    (await cli("collection", "add", keywordDir, "--name", "keyword")).code
  ).toBe(0);
  await rm(join(notesDir, "alpha.md"));
  await rm(join(notesDir, "gamma.md"));
  expect((await cli("update")).code).toBe(0);
}, 30_000);

afterAll(async () => {
  await safeRm(testDir);
  for (const key of envKeys) Reflect.deleteProperty(process.env, key);
});

test("vec gc --strict removes vectors only keyword-only copies keep, searches unchanged, a cut run resumes", async () => {
  const before = await withIndex((db, pid) => ({
    state: state(db, pid),
    results: searches(db, pid),
  }));
  expect(before.state).toEqual({ variants: 3, mirrored: 3, clean: 1 });
  // The kept vector (beta's) is found by each search.
  expect(before.results.every((hits) => hits?.length === 1)).toBe(true);

  // The default rule keeps both: the copies have the same content and title.
  const reuse = await cli("vec", "gc", "--dry-run", "--json");
  const reuseReport = JSON.parse(reuse.out);
  expect(reuseReport).toMatchObject({ variants: 0 });
  // The default report keeps its original shape: no strict-only fields.
  expect(reuseReport).not.toHaveProperty("liveness");
  expect(reuseReport.partitions[0]).not.toHaveProperty("rebuilt");

  const dbPath = getIndexDbPath();
  const bytes = await Bun.file(dbPath).bytes();
  const dry = await cli("vec", "gc", "--strict", "--dry-run", "--json");
  expect(dry.code).toBe(0);
  const dryReport = JSON.parse(dry.out);
  expect(dryReport).toMatchObject({
    dryRun: true,
    liveness: "strict",
    variants: 2,
    bytes: 24,
  });
  expect(dryReport.partitions[0]).toMatchObject({ variants: 2, rebuilt: true });
  expect(await Bun.file(dbPath).bytes()).toEqual(bytes);
  const text = await cli("vec", "gc", "--strict", "--dry-run");
  expect(text.out).toContain("Dry run: 2 unowned vector variants (");
  expect(text.out).toContain("vector index would be rebuilt");

  // A run cut after its first removal batch (one variant per batch here).
  await withIndex((db, pid) => {
    db.exec(`CREATE TEMP TRIGGER cut AFTER DELETE ON vector_variants
      BEGIN SELECT RAISE(ABORT, 'cut')
        WHERE (SELECT count(*) FROM vector_variants WHERE partition_id = '${pid}') < 2;
      END`);
    expect(() =>
      runVectorGc(db, {
        dryRun: false,
        vecLoaded: true,
        batchSize: 1,
        liveness: "strict",
      })
    ).toThrow("cut");
  });
  await withIndex((db, pid) => {
    expect(state(db, pid)).toEqual({ variants: 2, mirrored: 3, clean: 0 });
    expect(searches(db, pid)).toEqual(before.results);
  });

  const real = await cli("vec", "gc", "--strict", "--json");
  expect(real.code).toBe(0);
  expect(JSON.parse(real.out)).toMatchObject({
    dryRun: false,
    liveness: "strict",
    variants: 1,
    partitions: [expect.objectContaining({ variants: 1, rebuilt: true })],
  });
  await withIndex((db, pid) => {
    expect(state(db, pid)).toEqual({ variants: 1, mirrored: 1, clean: 1 });
    expect(searches(db, pid)).toEqual(before.results);
  });
  const synced = await cli("vec", "sync", "--json");
  expect(JSON.parse(synced.out)).toMatchObject({ added: 0, removed: 0 });
  const again = await cli("vec", "gc", "--strict", "--json");
  expect(JSON.parse(again.out)).toMatchObject({
    variants: 0,
    partitions: [expect.objectContaining({ rebuilt: false })],
  });
});
