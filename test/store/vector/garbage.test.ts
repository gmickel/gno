/**
 * Owner-aware vector GC (gno#361): liveness across partitions and shared
 * content, a read-only dry run, the trigger-fed candidate queue, bounded
 * resumable collection, mirror-mark guarantees and snapshot consistency.
 */
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
// Bun has no temporary-directory creation API.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { VectorVariantIdentity } from "../../../src/store/vector/types";

import { formatDocForEmbedding } from "../../../src/pipeline/contextual";
import {
  getSchemaVersion,
  migrations,
  runMigrations,
} from "../../../src/store/migrations";
import { migration as variantsMigration } from "../../../src/store/migrations/028-vector-variants";
import { migration as runtimeMigration } from "../../../src/store/migrations/031-runtime-independent-vectors";
import { migration as mirrorMigration } from "../../../src/store/migrations/036-vector-mirror-state";
import { migration as nullCosineMigration } from "../../../src/store/migrations/038-vector-mirror-null-cosine";
import { migration as v2MirrorMigration } from "../../../src/store/migrations/039-vector-mirror-v2";
import { migration as gcMigration } from "../../../src/store/migrations/040-vector-gc-candidates";
import { v2TableName } from "../../../src/store/vector/coarse-router";
import {
  collectQueuedGarbage,
  hasQueuedGarbage,
  lowerRecallCheck,
  mirrorAccess,
  runVectorGc,
} from "../../../src/store/vector/garbage";
import { syncPartitionIndexWithDetails } from "../../../src/store/vector/partition-index";
import {
  hasV2Table,
  markV2MirrorClean,
  readV2MirrorState,
  v2MirrorFreshnessState,
} from "../../../src/store/vector/v2-mirror";
import {
  createVectorVariantStore,
  embeddingInputHash,
  type VectorVariantStore,
} from "../../../src/store/vector/variants";
import { safeRm } from "../../helpers/cleanup";

const A: VectorVariantIdentity = {
  model: "model-a",
  modelFingerprint: "weights-a",
  contextSize: 512,
  truncationPolicy: "truncate-tail-v1",
  dimensions: 2,
};
const B: VectorVariantIdentity = { ...A, modelFingerprint: "weights-b" };

const databases: Database[] = [];
const directories: string[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const directory of directories.splice(0)) await safeRm(directory);
});

/**
 * Documents 1 and 3 share content and title (one variant); 2 has the same
 * content under another title (its own variant); 4 has its own content.
 */
function fixture(path = ":memory:", migrate = true): Database {
  const db = new Database(path);
  databases.push(db);
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE documents(id INTEGER PRIMARY KEY, mirror_hash TEXT, title TEXT, active INTEGER, updated_at TEXT);
    CREATE INDEX idx_documents_mirror_hash ON documents(mirror_hash);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));
    CREATE TABLE content_vectors(mirror_hash TEXT, seq INTEGER, model TEXT, embedding BLOB);
    INSERT INTO documents(id, mirror_hash, title, active) VALUES (1, 'body', 'Alpha', 1), (2, 'body', 'Beta', 1),
      (3, 'body', 'Alpha', 1), (4, 'other', 'Delta', 1);
    INSERT INTO content_chunks VALUES ('body', 0, 'Shared body'), ('other', 0, 'Other body');
    INSERT INTO content_vectors VALUES ('body', 0, 'model-a', X'0000803f00000000');
  `);
  variantsMigration.up(db, "unicode61");
  runtimeMigration.up(db, "unicode61");
  mirrorMigration.up(db, "unicode61");
  nullCosineMigration.up(db, "unicode61");
  if (migrate) gcMigration.up(db, "unicode61");
  return db;
}

async function embedAll(
  db: Database,
  identity: VectorVariantIdentity
): Promise<VectorVariantStore> {
  const store = await createVectorVariantStore(db, identity);
  store.write(
    store.pending().map((owner) => ({
      owner,
      embedding: new Float32Array([1, owner.documentId]),
    }))
  );
  store.syncIndex();
  return store;
}

/** The partition fields GC needs, taken from a store. */
const gc = (store: VectorVariantStore) => ({
  partitionId: store.partitionId,
  model: store.identity.model,
});

const count = (db: Database, sql: string): number =>
  db.query<{ n: number }, []>(sql).get()!.n;

const variants = (db: Database, store: VectorVariantStore): number =>
  count(
    db,
    `SELECT count(*) AS n FROM vector_variants WHERE partition_id = '${store.partitionId}'`
  );
const mirrored = (db: Database, store: VectorVariantStore): number =>
  count(db, `SELECT count(*) AS n FROM ${store.tableName}`);

const partitionResult = (
  report: ReturnType<typeof runVectorGc>,
  store: VectorVariantStore
) => report.partitions.find((p) => p.id === store.partitionId)!;

test("a variant stays while any active document with its content produces it, in every partition", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  const b = await embedAll(db, B);
  expect(variants(db, a)).toBe(3);
  expect(variants(db, b)).toBe(3);

  // Shared content: deactivating one of two owners keeps the variant.
  db.run("UPDATE documents SET active = 0 WHERE id = 1");
  let report = runVectorGc(db, { dryRun: true, vecLoaded: true });
  expect(report.variants).toBe(0);
  expect(report.partitions.map((p) => p.examined)).toEqual([3, 3]);

  // Last owner gone: collectible in both partitions, each on its own owners.
  db.run("UPDATE documents SET active = 0 WHERE id IN (3, 4)");
  report = runVectorGc(db, { dryRun: true, vecLoaded: true });
  expect(partitionResult(report, a).variants).toBe(2);
  expect(partitionResult(report, b).variants).toBe(2);
  expect(report.bytes).toBe(4 * 2 * 4);
  expect(report.legacyContentVectors).toBe(1);

  const real = runVectorGc(db, { dryRun: false, vecLoaded: true });
  expect(real.partitions.map((p) => [p.variants, p.bytes])).toEqual(
    report.partitions.map((p) => [p.variants, p.bytes])
  );
  for (const store of [a, b]) {
    expect(variants(db, store)).toBe(1);
    expect(mirrored(db, store)).toBe(1);
    // Beta (document 2) keeps its variant and its binding.
    expect(
      store.owners(store.reusable(store.current(2, 0)!)!.variantId)
    ).toHaveLength(1);
  }
  // Legacy vectors are not touched.
  expect(count(db, "SELECT count(*) AS n FROM content_vectors")).toBe(1);
  expect(runVectorGc(db, { dryRun: false, vecLoaded: true }).variants).toBe(0);
});

test("legacy-keyed and shadow partitions are traversed with the same rule", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  db.run(
    "UPDATE vector_partitions SET legacy = 1, state = 'shadow', activated_epoch = NULL"
  );
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  const report = runVectorGc(db, { dryRun: false, vecLoaded: true });
  expect(report.partitions).toEqual([
    expect.objectContaining({
      id: a.partitionId,
      state: "shadow",
      legacy: true,
      examined: 3,
      variants: 1,
    }),
  ]);
});

test("identical content not yet re-bound keeps its variant (a moved file before embedding)", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  db.run(
    "INSERT INTO documents(id, mirror_hash, title, active) VALUES (5, 'other', 'Delta', 1)"
  );
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(0);
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(0);
  // The next embed reuses it without a new vector.
  expect(a.reusable(a.current(5, 0)!)).not.toBeNull();
  // A title change alters the input: the old vector is garbage.
  db.run("UPDATE documents SET title = 'Delta moved' WHERE id = 5");
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(1);
});

test("dry run is read-only: file bytes, rows, epoch, mirror marks and partitions unchanged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gno-vec-gc-dry-"));
  directories.push(directory);
  const path = join(directory, "index.sqlite");
  const db = fixture(path);
  await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id IN (2, 4)");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const snapshot = (target: Database) => ({
    tables: [
      "documents",
      "vector_variants",
      "vector_owners",
      "vector_partitions",
      "vector_mirror_state",
      "vector_gc_candidates",
    ].map((table) =>
      target.query(`SELECT * FROM ${table} ORDER BY 1, 2`).all()
    ),
    epoch: target.query("SELECT epoch FROM vector_variant_epoch").get(),
  });
  const before = snapshot(db);
  const bytes = await Bun.file(path).bytes();
  const wal = await Bun.file(`${path}-wal`).bytes();

  const readOnly = new Database(path, { readonly: true });
  databases.push(readOnly);
  readOnly.exec("PRAGMA query_only = ON");
  const { loadSqliteVec } = await import("../../../src/store/vector/variants");
  const report = runVectorGc(readOnly, {
    dryRun: true,
    vecLoaded: await loadSqliteVec(readOnly),
  });
  expect(report.variants).toBe(2);
  expect(report.dryRun).toBe(true);

  expect(snapshot(db)).toEqual(before);
  expect(await Bun.file(path).bytes()).toEqual(bytes);
  expect(await Bun.file(`${path}-wal`).bytes()).toEqual(wal);
});

test("dry run works on a schema without the candidate queue", async () => {
  const db = fixture(":memory:", false);
  await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(1);
});

test("deactivation, unbinding and cascade deletes queue candidates; queued GC removes exactly the unowned", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  const b = await embedAll(db, B);
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(false);
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
  ).toEqual({
    examined: 0,
    variants: 0,
    bytes: 0,
    remaining: false,
  });

  db.run("UPDATE documents SET active = 0 WHERE id IN (1, 4)");
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(true);
  const result = collectQueuedGarbage(db, gc(a), {
    vecLoaded: true,
    graceSeconds: 0,
  });
  // Alpha (shared with 3) stays; Delta goes with its vec0 row.
  expect(result).toEqual({
    examined: 2,
    variants: 1,
    bytes: 8,
    remaining: false,
  });
  expect(variants(db, a)).toBe(2);
  expect(mirrored(db, a)).toBe(2);
  expect(
    count(
      db,
      "SELECT count(*) AS n FROM vector_gc_candidates WHERE partition_id = '" +
        a.partitionId +
        "'"
    )
  ).toBe(0);
  // The other partition's candidates wait for it.
  expect(hasQueuedGarbage(db, b.partitionId)).toBe(true);
  expect(variants(db, b)).toBe(3);

  // A deleted document's bindings go by cascade and still queue.
  db.run("DELETE FROM documents WHERE id = 2");
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(true);
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(1);

  // Re-pointing a binding queues the variant it left.
  db.run("UPDATE documents SET active = 1 WHERE id = 4");
  const delta = a.pending()[0]!;
  a.write([{ owner: delta, embedding: new Float32Array([0, 1]) }]);
  db.run(
    "UPDATE content_chunks SET text = 'Other body v2' WHERE mirror_hash = 'other'"
  );
  const changed = a.pending()[0]!;
  const [newId] = a.write([
    { owner: changed, embedding: new Float32Array([1, 1]) },
  ]);
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(true);
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(1);
  expect(a.owners(newId!)).toHaveLength(1);
});

test("bounded queued runs resume where they stopped", async () => {
  const db = fixture();
  for (let id = 10; id < 17; id++) {
    db.run("INSERT INTO content_chunks VALUES (?, 0, ?)", [
      `m${id}`,
      `text ${id}`,
    ]);
    db.run(
      "INSERT INTO documents(id, mirror_hash, title, active) VALUES (?, ?, 'T', 1)",
      [id, `m${id}`]
    );
  }
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id >= 10");
  const first = collectQueuedGarbage(db, gc(a), {
    vecLoaded: true,
    graceSeconds: 0,
    batchSize: 2,
    maxCandidates: 4,
  });
  expect(first).toEqual({
    examined: 4,
    variants: 4,
    bytes: 32,
    remaining: true,
  });
  const second = collectQueuedGarbage(db, gc(a), {
    vecLoaded: true,
    graceSeconds: 0,
    batchSize: 2,
  });
  expect(second).toEqual({
    examined: 3,
    variants: 3,
    bytes: 24,
    remaining: false,
  });
  expect(variants(db, a)).toBe(3);
  expect(mirrored(db, a)).toBe(3);
  // A zero time budget starts no batch and leaves everything queued.
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  expect(
    collectQueuedGarbage(db, gc(a), {
      vecLoaded: true,
      graceSeconds: 0,
      budgetMs: 0,
    }).remaining
  ).toBe(true);
});

test("a clean mirror stays clean, a dirty mirror stays dirty", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  a.activate(a.epoch());
  expect(a.mirrorState()).toBe("clean");
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(1);
  expect(a.mirrorState()).toBe("clean");
  expect(a.hasActivated()).toBe(true);

  db.run("DELETE FROM vector_mirror_state");
  expect(a.mirrorState()).toBe("dirty");
  db.run("UPDATE documents SET active = 0 WHERE id = 2");
  expect(runVectorGc(db, { dryRun: false, vecLoaded: true }).variants).toBe(1);
  expect(a.mirrorState()).toBe("dirty");
  expect(a.hasActivated()).toBe(true);
});

test("a vec0 index without sqlite-vec is skipped and reported, never mutated", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  const report = runVectorGc(db, { dryRun: false, vecLoaded: false });
  expect(partitionResult(report, a)).toEqual(
    expect.objectContaining({
      variants: 0,
      skipped: expect.stringContaining("sqlite-vec"),
    })
  );
  expect(variants(db, a)).toBe(3);
  expect(() =>
    collectQueuedGarbage(db, gc(a), { vecLoaded: false, graceSeconds: 0 })
  ).toThrow("sqlite-vec");
  expect(variants(db, a)).toBe(3);
});

test("a concurrent reader sees each GC batch entirely or not at all", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gno-vec-gc-read-"));
  directories.push(directory);
  const path = join(directory, "index.sqlite");
  const db = fixture(path);
  for (let id = 10; id < 20; id++) {
    db.run("INSERT INTO content_chunks VALUES (?, 0, ?)", [
      `m${id}`,
      `text ${id}`,
    ]);
    db.run(
      "INSERT INTO documents(id, mirror_hash, title, active) VALUES (?, ?, 'T', 1)",
      [id, `m${id}`]
    );
  }
  const a = await embedAll(db, A);
  const reader = new Database(path);
  databases.push(reader);
  const { loadSqliteVec } = await import("../../../src/store/vector/variants");
  expect(await loadSqliteVec(reader)).toBe(true);
  const observe = () => ({
    variants: count(reader, "SELECT count(*) AS n FROM vector_variants"),
    mirrored: count(reader, `SELECT count(*) AS n FROM ${a.tableName}`),
    dangling: count(
      reader,
      `SELECT count(*) AS n FROM vector_owners o WHERE NOT EXISTS (
        SELECT 1 FROM vector_variants v WHERE v.variant_id = o.variant_id)`
    ),
  });
  db.run("UPDATE documents SET active = 0 WHERE id >= 10");
  // A read transaction keeps its snapshot through the whole collection.
  reader.exec("BEGIN");
  const before = observe();
  const collected = collectQueuedGarbage(db, gc(a), {
    vecLoaded: true,
    graceSeconds: 0,
    batchSize: 3,
  });
  expect(collected.variants).toBe(10);
  expect(observe()).toEqual(before);
  reader.exec("COMMIT");
  const after = observe();
  expect(after).toEqual({ variants: 3, mirrored: 3, dangling: 0 });
  expect(before).toEqual({ variants: 13, mirrored: 13, dangling: 0 });
});

test("automatic collection waits out the grace; a new loss restarts it", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  const age = (seconds: number) =>
    db.run("UPDATE vector_gc_candidates SET queued_at = queued_at - ?", [
      seconds,
    ]);
  // Inside the 7-day default grace nothing is due or touched.
  expect(collectQueuedGarbage(db, gc(a), { vecLoaded: true })).toEqual({
    examined: 0,
    variants: 0,
    bytes: 0,
    remaining: false,
  });
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(true);
  // Restored and lost again after six days: the grace starts over.
  age(6 * 86_400);
  db.run("UPDATE documents SET active = 1 WHERE id = 4");
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  age(2 * 86_400);
  expect(collectQueuedGarbage(db, gc(a), { vecLoaded: true }).examined).toBe(0);
  age(6 * 86_400);
  expect(collectQueuedGarbage(db, gc(a), { vecLoaded: true }).variants).toBe(1);
});

test("store GC keeps its strict rule: unbound identical content does not keep a variant", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  db.run(
    "INSERT INTO documents(id, mirror_hash, title, active) VALUES (5, 'other', 'Delta', 1)"
  );
  // vec gc and automatic GC keep it for reuse ...
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(0);
  // ... runtime-reference maintenance does not.
  expect(a.collectGarbage()).toBe(1);
  expect(a.reusable(a.current(5, 0)!)).toBeNull();
});

test("GC never makes a count-drifted mirror look clean", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  a.activate(a.epoch());
  expect(a.mirrorState()).toBe("clean");
  // vec0 lost Beta's and Delta's rows and gained a stray one; the clean
  // mark survives (vec0 has no triggers), the row counts give it away.
  const beta = a.reusable(a.current(2, 0)!)!.variantId;
  const delta = a.reusable(a.current(4, 0)!)!.variantId;
  db.run(`DELETE FROM ${a.tableName} WHERE variant_id IN (?, ?)`, [
    beta,
    delta,
  ]);
  db.run(`INSERT INTO ${a.tableName}(variant_id, embedding) VALUES (999, ?)`, [
    new Uint8Array(new Float32Array([0, 1]).buffer),
  ]);
  expect(a.mirrorState()).toBe("dirty");
  // Collecting Delta (no vec0 row) would equalize the counts.
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(1);
  expect(a.mirrorState()).toBe("dirty");
});

test("a dry run reads a schema from before runtime-independent partitions", () => {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec(`CREATE TABLE documents(id INTEGER PRIMARY KEY, mirror_hash TEXT, title TEXT, active INTEGER);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));
    INSERT INTO documents VALUES (1, 'm', 'Kept', 1), (2, 'n', 'Gone', 0);
    INSERT INTO content_chunks VALUES ('m', 0, 'kept body'), ('n', 0, 'gone body');`);
  variantsMigration.up(db, "unicode61");
  db.run(
    "INSERT INTO vector_partitions(partition_id, version, model, fingerprint, dimensions) VALUES ('p28', 1, 'model-a', 'f', 2)"
  );
  const hash = (text: string, title: string) =>
    embeddingInputHash(formatDocForEmbedding(text, title, "model-a"));
  for (const [id, doc, mirror, text, title] of [
    [1, 1, "m", "kept body", "Kept"],
    [2, 2, "n", "gone body", "Gone"],
  ] as const) {
    db.run(
      "INSERT INTO vector_variants(variant_id, partition_id, input_hash, embedding) VALUES (?, 'p28', ?, ?)",
      [id, hash(text, title), new Uint8Array(8)]
    );
    db.run("INSERT INTO vector_owners VALUES (?, ?, 0, 'p28', ?)", [
      doc,
      mirror,
      id,
    ]);
  }
  const report = runVectorGc(db, { dryRun: true, vecLoaded: true });
  expect(report.partitions).toEqual([
    expect.objectContaining({
      id: "p28",
      legacy: true,
      examined: 2,
      variants: 1,
      bytes: 8,
    }),
  ]);
});

test("many bindings of shared content are judged once per content and title", async () => {
  const db = fixture();
  // 60 deactivated copies bound to one variant, 60 active copies whose
  // title differs (a different input): collectible; one active copy with
  // the original title keeps it.
  for (let id = 100; id < 160; id++)
    db.run(
      "INSERT INTO documents(id, mirror_hash, title, active) VALUES (?, 'shared', 'Same', 1)",
      [id]
    );
  db.run("INSERT INTO content_chunks VALUES ('shared', 0, 'shared body')");
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id >= 100");
  for (let id = 200; id < 260; id++)
    db.run(
      "INSERT INTO documents(id, mirror_hash, title, active) VALUES (?, 'shared', 'Other', 1)",
      [id]
    );
  const shared = db
    .query<{ n: number }, []>(
      "SELECT count(DISTINCT variant_id) AS n FROM vector_owners WHERE document_id >= 100"
    )
    .get()!.n;
  expect(shared).toBe(1);
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(1);
  db.run(
    "INSERT INTO documents(id, mirror_hash, title, active) VALUES (300, 'shared', 'Same', 1)"
  );
  expect(runVectorGc(db, { dryRun: true, vecLoaded: true }).variants).toBe(0);
});

test("GC keeps a known null-cosine state of a clean mirror", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  a.activate(a.epoch());
  const mark = () =>
    db
      .query(
        "SELECT dirty, null_cosine FROM vector_mirror_state WHERE partition_id = ?"
      )
      .get(a.partitionId);
  expect(mark()).toEqual({ dirty: 0, null_cosine: 0 });
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  expect(
    collectQueuedGarbage(db, gc(a), { vecLoaded: true, graceSeconds: 0 })
      .variants
  ).toBe(1);
  expect(mark()).toEqual({ dirty: 0, null_cosine: 0 });
});

test("upgrading queues bindings of already-inactive documents, dated by their deactivation", async () => {
  const db = fixture(":memory:", false);
  const a = await embedAll(db, A);
  db.run(
    "UPDATE documents SET active = 0, updated_at = '2026-01-01 00:00:00' WHERE id = 4"
  );
  db.run(
    "UPDATE documents SET active = 0, updated_at = datetime('now') WHERE id = 1"
  );
  gcMigration.up(db, "unicode61");
  const queued = db
    .query<{ variant_id: number; queued_at: number }, []>(
      "SELECT variant_id, queued_at FROM vector_gc_candidates ORDER BY queued_at"
    )
    .all();
  expect(queued).toHaveLength(2);
  expect(queued[0]!.queued_at).toBe(Date.UTC(2026, 0, 1) / 1000);
  // The long-deactivated one is due at once (and removed); the recent one
  // (shared with active document 3) waits for its grace.
  expect(collectQueuedGarbage(db, gc(a), { vecLoaded: true })).toEqual({
    examined: 1,
    variants: 1,
    bytes: 8,
    remaining: false,
  });
  expect(hasQueuedGarbage(db, a.partitionId)).toBe(true);
});

test("migration 040 upgrades a database already at schema v39 and installs the GC queue", () => {
  const db = new Database(":memory:");
  databases.push(db);
  expect(runMigrations(db, migrations.slice(0, 39), "unicode61").ok).toBe(true);
  expect(getSchemaVersion(db)).toBe(39);
  expect(
    db
      .query(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vector_gc_candidates'"
      )
      .get()
  ).toBeNull();

  const upgraded = runMigrations(db, migrations, "unicode61");
  expect(upgraded.ok).toBe(true);
  if (upgraded.ok) expect(upgraded.value.applied).toEqual([40]);
  expect(getSchemaVersion(db)).toBe(40);
  expect(
    db
      .query(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vector_gc_candidates'"
      )
      .get()
  ).not.toBeNull();
  // v2 mirror tables from migration 39 remain intact.
  expect(
    db
      .query(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('vector_partition_rows', 'vector_mirror_v2_state')"
      )
      .get()
  ).toEqual({ n: 2 });
});

test("gno vec gc removes vec_v2 and vector_partition_rows, keeps v2 mirror clean with check values, and vec sync is a no-op", async () => {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE documents(id INTEGER PRIMARY KEY, collection TEXT, mirror_hash TEXT, title TEXT, active INTEGER, updated_at TEXT);
    CREATE INDEX idx_documents_mirror_hash ON documents(mirror_hash);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));
    CREATE TABLE content_vectors(mirror_hash TEXT, seq INTEGER, model TEXT, embedding BLOB);
    INSERT INTO documents(id, collection, mirror_hash, title, active)
      VALUES (1, 'alpha', 'h1', 'Keep', 1), (2, 'beta', 'h2', 'Drop', 1);
    INSERT INTO content_chunks VALUES ('h1', 0, 'keep body'), ('h2', 0, 'drop body');`);
  for (const m of [
    variantsMigration,
    runtimeMigration,
    mirrorMigration,
    nullCosineMigration,
    v2MirrorMigration,
    gcMigration,
  ]) {
    m.up(db, "unicode61");
  }

  const v2Id: VectorVariantIdentity = { ...A, dimensions: 8 };
  const store = await createVectorVariantStore(db, v2Id);
  store.write(
    store.pending().map((owner) => ({
      owner,
      embedding: new Float32Array([
        owner.documentId,
        1,
        -1,
        0.5,
        -0.5,
        0.25,
        -0.25,
        1,
      ]),
    }))
  );
  store.activate(store.epoch());
  markV2MirrorClean(db, store.partitionId, {
    recall: 0.99,
    queries: 16,
    coarseK: 200,
  });

  expect(hasV2Table(db, store.partitionId)).toBe(true);
  expect(v2MirrorFreshnessState(db, store.partitionId, 8, true)).toBe("clean");
  expect(mirrorAccess(db, store.partitionId, false)).toBe("unsafe");

  const droppedVariantId = db
    .query<{ variant_id: number }, [string]>(
      "SELECT variant_id FROM vector_owners WHERE partition_id = ? AND document_id = 2"
    )
    .get(store.partitionId)!.variant_id;

  db.run("UPDATE documents SET active = 0 WHERE id = 2");

  const report = runVectorGc(db, { dryRun: false, vecLoaded: true });
  expect(report.variants).toBe(1);
  expect(v2MirrorFreshnessState(db, store.partitionId, 8, true)).toBe("clean");
  expect(readV2MirrorState(db, store.partitionId)).toEqual({
    dirty: 0,
    checkRecall: 0.99,
    checkQueries: 16,
    checkCoarseK: 200,
  });
  expect(
    db
      .query<{ n: number }, [string, number]>(
        "SELECT count(*) AS n FROM vector_partition_rows WHERE partition_id = ? AND variant_id = ?"
      )
      .get(store.partitionId, droppedVariantId)?.n
  ).toBe(0);
  const v2Tbl = v2TableName(store.partitionId);
  expect(
    db.query<{ n: number }, []>(`SELECT count(*) AS n FROM "${v2Tbl}"`).get()?.n
  ).toBe(1);

  const synced = syncPartitionIndexWithDetails(db, {
    partitionId: store.partitionId,
    dimensions: 8,
  });
  expect(synced.v2Added).toBe(0);
  expect(synced.v2Removed).toBe(0);
});

test("unbalanced vec_v2 removal does not re-certify a drifted v2 mirror clean", async () => {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE documents(id INTEGER PRIMARY KEY, collection TEXT, mirror_hash TEXT, title TEXT, active INTEGER, updated_at TEXT);
    CREATE INDEX idx_documents_mirror_hash ON documents(mirror_hash);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));
    CREATE TABLE content_vectors(mirror_hash TEXT, seq INTEGER, model TEXT, embedding BLOB);
    INSERT INTO documents(id, collection, mirror_hash, title, active)
      VALUES (1, 'alpha', 'h1', 'Keep', 1), (2, 'beta', 'h2', 'Drop', 1);
    INSERT INTO content_chunks VALUES ('h1', 0, 'keep body'), ('h2', 0, 'drop body');`);
  for (const m of [
    variantsMigration,
    runtimeMigration,
    mirrorMigration,
    nullCosineMigration,
    v2MirrorMigration,
    gcMigration,
  ]) {
    m.up(db, "unicode61");
  }
  const v2Id: VectorVariantIdentity = { ...A, dimensions: 8 };
  const store = await createVectorVariantStore(db, v2Id);
  store.write(
    store.pending().map((owner) => ({
      owner,
      embedding: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]),
    }))
  );
  store.activate(store.epoch());

  // Manually drop one vec_v2 row without touching vector_partition_rows or state.
  const v2Tbl = v2TableName(store.partitionId);
  const row = db
    .query<{ id: number }, [string]>(
      `SELECT r.id FROM vector_partition_rows r
       JOIN vector_owners o ON o.partition_id = r.partition_id AND o.variant_id = r.variant_id
       WHERE r.partition_id = ? AND o.document_id = 2`
    )
    .get(store.partitionId)!;
  db.run(`DELETE FROM "${v2Tbl}" WHERE rowid = ?`, [row.id]);
  db.run("UPDATE documents SET active = 0 WHERE id = 2");

  expect(runVectorGc(db, { dryRun: false, vecLoaded: true }).variants).toBe(1);
  expect(readV2MirrorState(db, store.partitionId)).toBeNull();
  expect(v2MirrorFreshnessState(db, store.partitionId, 8, true)).toBe("dirty");
});

// ── Strict liveness (`gno vec gc --strict`) ─────────────────────────────────

/** Add `n` active one-chunk documents with their own content, ids from `from`. */
function addDocuments(db: Database, from: number, n: number): void {
  const chunk = db.query("INSERT INTO content_chunks VALUES (?, 0, ?)");
  const doc = db.query(
    "INSERT INTO documents(id, mirror_hash, title, active) VALUES (?, ?, 'T', 1)"
  );
  db.transaction(() => {
    for (let id = from; id < from + n; id++) {
      chunk.run(`m${id}`, `text ${id}`);
      doc.run(id, `m${id}`);
    }
  })();
}

/** Document 4 is deleted; document 5 has its content and title but no vector. */
function unboundCopy(db: Database): void {
  db.run("UPDATE documents SET active = 0 WHERE id = 4");
  db.run(
    "INSERT INTO documents(id, mirror_hash, title, active) VALUES (5, 'other', 'Delta', 1)"
  );
}

const strict = (
  db: Database,
  options: { dryRun?: boolean; vecLoaded?: boolean; batchSize?: number } = {}
) =>
  runVectorGc(db, {
    dryRun: options.dryRun ?? false,
    vecLoaded: options.vecLoaded ?? true,
    batchSize: options.batchSize,
    liveness: "strict",
  });

const partitionRows = (db: Database) =>
  db.query("SELECT * FROM vector_partitions ORDER BY partition_id").all();

/** Rows in the vec0 table's chunk table: one per 1,024-row chunk it holds. */
const vec0Chunks = (db: Database, store: VectorVariantStore): number =>
  count(db, `SELECT count(*) AS n FROM ${store.tableName}_chunks`);

test("strict liveness removes a vector only unbound identical content keeps, in every partition", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  const b = await embedAll(db, B);
  unboundCopy(db);

  const reuse = runVectorGc(db, { dryRun: true, vecLoaded: true });
  expect(reuse).toMatchObject({ variants: 0 });
  // The default report keeps its original shape: no strict-only fields.
  expect(reuse).not.toHaveProperty("liveness");
  expect(reuse.partitions.some((p) => "rebuilt" in p)).toBe(false);

  const epoch = db.query("SELECT epoch FROM vector_variant_epoch").get();
  const partitions = partitionRows(db);
  const dry = strict(db, { dryRun: true });
  expect(dry).toMatchObject({ dryRun: true, liveness: "strict", variants: 2 });
  expect(
    dry.partitions.map((p) => [p.examined, p.variants, p.rebuilt])
  ).toEqual([
    [3, 1, true],
    [3, 1, true],
  ]);
  // The dry run wrote nothing.
  expect(db.query("SELECT epoch FROM vector_variant_epoch").get()).toEqual(
    epoch
  );
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    3,
    3,
    "clean",
  ]);

  const real = strict(db);
  expect(real.partitions.map((p) => [p.variants, p.bytes, p.rebuilt])).toEqual(
    dry.partitions.map((p) => [p.variants, p.bytes, p.rebuilt])
  );
  for (const store of [a, b]) {
    expect([variants(db, store), mirrored(db, store)]).toEqual([2, 2]);
    expect(store.mirrorState()).toBe("clean");
    // Valid owners keep their vectors: Alpha (1 and 3 share it) and Beta.
    expect(store.reusable(store.current(1, 0)!)).not.toBeNull();
    expect(store.reusable(store.current(2, 0)!)).not.toBeNull();
    // The unbound copy is embedded again by the next pass.
    expect(store.reusable(store.current(5, 0)!)).toBeNull();
  }
  // Partition state and activation are untouched; the queue is empty.
  expect(partitionRows(db)).toEqual(partitions);
  expect(count(db, "SELECT count(*) AS n FROM vector_gc_candidates")).toBe(0);
  // Nothing left: a second run removes and rebuilds nothing.
  expect(strict(db).partitions.map((p) => [p.variants, p.rebuilt])).toEqual([
    [0, false],
    [0, false],
  ]);
});

test("a small strict removal deletes its vec0 rows in place and keeps the clean marks", async () => {
  const db = fixture();
  addDocuments(db, 10, 20);
  const a = await embedAll(db, A);
  unboundCopy(db);
  // 1 removed against 22 kept is under STRICT_REBUILD_RATIO (1 in 4).
  const report = strict(db);
  expect(partitionResult(report, a)).toMatchObject({
    examined: 23,
    variants: 1,
    rebuilt: false,
  });
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    22,
    22,
    "clean",
  ]);
});

async function strictMirrorFixture(size: number) {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE documents(id INTEGER PRIMARY KEY, collection TEXT, mirror_hash TEXT, title TEXT, active INTEGER, updated_at TEXT);
    CREATE INDEX idx_documents_mirror_hash ON documents(mirror_hash);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));`);
  for (const m of [
    variantsMigration,
    runtimeMigration,
    mirrorMigration,
    nullCosineMigration,
    v2MirrorMigration,
    gcMigration,
  ])
    m.up(db, "unicode61");
  addDocuments(db, 1, size);
  db.run("UPDATE documents SET collection = 'notes'");
  const store = await createVectorVariantStore(db, { ...A, dimensions: 8 });
  for (;;) {
    const pending = store.pending({ limit: 1000 });
    if (pending.length === 0) break;
    store.write(
      pending.map((owner) => ({
        owner,
        embedding: new Float32Array([
          owner.documentId,
          1,
          -1,
          0.5,
          -0.5,
          1,
          2,
          3,
        ]),
      }))
    );
  }
  store.activate(store.epoch());
  syncPartitionIndexWithDetails(db, {
    partitionId: store.partitionId,
    dimensions: 8,
  });
  return { db, store };
}

test.each(["batch", "rebuild"])(
  "strict GC preserves the failed recall check after a cut during a %s",
  async (stage) => {
    const { db, store } = await strictMirrorFixture(12);
    const id = store.partitionId;
    markV2MirrorClean(db, id, { recall: 0.5, queries: 16, coarseK: 200 });
    db.run("UPDATE documents SET active = 0 WHERE id <= 8");
    db.exec(
      stage === "batch"
        ? `CREATE TEMP TRIGGER cut BEFORE DELETE ON vector_variants
           WHEN (SELECT count(*) FROM vector_variants) = 8
           BEGIN SELECT RAISE(ABORT, 'cut'); END`
        : `CREATE TEMP TRIGGER cut BEFORE INSERT ON vector_mirror_state
           BEGIN SELECT RAISE(ABORT, 'cut'); END`
    );
    expect(() => strict(db, { batchSize: 2 })).toThrow("cut");
    expect(v2MirrorFreshnessState(db, id, 8, true)).toBe("dirty");
    db.exec("DROP TRIGGER cut");
    const resumed = strict(db, { batchSize: 2 });
    expect(partitionResult(resumed, store)).toMatchObject({
      variants: stage === "batch" ? 4 : 0,
      rebuilt: true,
    });
    expect(readV2MirrorState(db, id)).toEqual({
      dirty: 0,
      checkRecall: 0.5,
      checkQueries: 16,
      checkCoarseK: 200,
    });
  }
);

test("a strict run that removes most of a partition rebuilds both vec0 tables compact", async () => {
  const { db, store } = await strictMirrorFixture(2100);
  const v2Rows = (): number =>
    count(db, `SELECT count(*) AS n FROM "${v2TableName(store.partitionId)}"`);
  expect([vec0Chunks(db, store), v2Rows()]).toEqual([3, 2100]);
  // A stored coarse recall check below the floor keeps searches exact; the
  // rebuild keeps it, as the default rule's removals do.
  const failedCheck = { recall: 0.5, queries: 16, coarseK: 200 };
  markV2MirrorClean(db, store.partitionId, failedCheck);

  // Keep 1 document in 300: 7 owned vectors out of 2,100.
  db.run("UPDATE documents SET active = 0 WHERE id % 300 != 0");
  const report = strict(db);
  expect(partitionResult(report, store)).toMatchObject({
    examined: 2100,
    variants: 2093,
    rebuilt: true,
  });
  expect([variants(db, store), mirrored(db, store), v2Rows()]).toEqual([
    7, 7, 7,
  ]);
  // Rows of whole chunks are gone, not just marked deleted.
  expect(vec0Chunks(db, store)).toBe(1);
  expect(store.mirrorState()).toBe("clean");
  expect(v2MirrorFreshnessState(db, store.partitionId, 8, true)).toBe("clean");
  expect(readV2MirrorState(db, store.partitionId)).toEqual({
    dirty: 0,
    checkRecall: 0.5,
    checkQueries: 16,
    checkCoarseK: 200,
  });
  expect(
    syncPartitionIndexWithDetails(db, {
      partitionId: store.partitionId,
      dimensions: 8,
    })
  ).toMatchObject({ added: 0, removed: 0, v2Added: 0, v2Removed: 0 });
  expect(readV2MirrorState(db, store.partitionId)?.checkRecall).toBe(0.5);
});

test("a strict rebuild keeps the lower of the stored and the fresh recall check", () => {
  const failed = { recall: 0.5, queries: 16, coarseK: 200 };
  const passed = { recall: 0.99, queries: 16, coarseK: 200 };
  // A stored failure keeps the partition exact even if the rebuild passes.
  expect(lowerRecallCheck(failed, passed)).toBe(failed);
  // A fresh failure is never hidden by an older pass.
  expect(lowerRecallCheck(passed, failed)).toBe(failed);
  // Under the exact-cost budget the rebuild runs no check: the stored stays.
  expect(lowerRecallCheck(failed, null)).toBe(failed);
  expect(lowerRecallCheck(null, passed)).toBe(passed);
  expect(lowerRecallCheck(null, null)).toBeNull();
});

test("a partition left with no owned vector keeps its state, has empty vec0 tables and embeds again", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  a.activate(a.epoch());
  const partitions = partitionRows(db);
  db.run("UPDATE documents SET active = 0");
  const report = strict(db);
  expect(partitionResult(report, a)).toMatchObject({
    variants: 3,
    rebuilt: true,
  });
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    0,
    0,
    "clean",
  ]);
  expect(partitionRows(db)).toEqual(partitions);
  expect(a.hasActivated()).toBe(true);

  db.run("UPDATE documents SET active = 1 WHERE id = 4");
  const again = await embedAll(db, A);
  expect(again.partitionId).toBe(a.partitionId);
  expect([variants(db, a), mirrored(db, a)]).toEqual([1, 1]);
});

test("a strict run cut between removal batches leaves stale marks; running it again finishes", async () => {
  const db = fixture();
  addDocuments(db, 10, 12);
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id >= 10");
  // The process dies during the third removal batch (2 variants each): its
  // transaction rolls back, the first two batches stay committed.
  db.exec(`CREATE TEMP TABLE deleted(n INTEGER);
    INSERT INTO deleted VALUES (0);
    CREATE TEMP TRIGGER cut AFTER DELETE ON vector_variants BEGIN
      UPDATE deleted SET n = n + 1;
      SELECT RAISE(ABORT, 'cut') WHERE (SELECT n FROM deleted) > 4;
    END;`);
  expect(() => strict(db, { batchSize: 2 })).toThrow("cut");
  expect(variants(db, a)).toBe(15 - 4);
  // vec0 still holds the removed variants' rows; the marks send searches to
  // the stored variants instead.
  expect(mirrored(db, a)).toBe(15);
  expect(a.mirrorState()).toBe("dirty");

  db.exec("DROP TRIGGER cut");
  const report = strict(db, { batchSize: 2 });
  expect(partitionResult(report, a)).toMatchObject({
    variants: 8,
    rebuilt: true,
  });
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    3,
    3,
    "clean",
  ]);
});

test("a strict run cut inside the vec0 rebuild keeps the old tables; running it again rebuilds", async () => {
  const db = fixture();
  addDocuments(db, 10, 12);
  const a = await embedAll(db, A);
  db.run("UPDATE documents SET active = 0 WHERE id >= 10");
  // Fails after the rebuild dropped and refilled the vec0 table, as it marks
  // it clean: the whole rebuild transaction rolls back.
  db.exec(`CREATE TEMP TRIGGER cut BEFORE INSERT ON vector_mirror_state BEGIN
      SELECT RAISE(ABORT, 'cut');
    END;`);
  expect(() => strict(db)).toThrow("cut");
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    3,
    15,
    "dirty",
  ]);

  db.exec("DROP TRIGGER cut");
  // Nothing is left to remove, but the stale tables are rebuilt.
  const report = strict(db);
  expect(partitionResult(report, a)).toMatchObject({
    variants: 0,
    rebuilt: true,
  });
  expect([variants(db, a), mirrored(db, a), a.mirrorState()]).toEqual([
    3,
    3,
    "clean",
  ]);
});

test("strict collection skips a vec0 index it cannot write without sqlite-vec", async () => {
  const db = fixture();
  const a = await embedAll(db, A);
  unboundCopy(db);
  const report = strict(db, { vecLoaded: false });
  expect(partitionResult(report, a)).toMatchObject({
    variants: 0,
    rebuilt: false,
    skipped: expect.stringContaining("sqlite-vec"),
  });
  expect(variants(db, a)).toBe(3);
});
