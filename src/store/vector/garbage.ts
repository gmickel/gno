/**
 * Owner-aware garbage collection of stored vector variants, across every
 * stored partition (active, shadow and legacy-keyed).
 *
 * A variant is live when an active document whose content matches the
 * content of one of the variant's owner bindings (same mirror hash and chunk
 * sequence) produces the variant's exact embedding input under the
 * partition's model. That covers every valid active owner, in any
 * collection, and identical content that is active but not re-bound yet (a
 * moved file before the next embed), which embedding reuses by input hash.
 * Everything else is collectible. `gno vec gc --strict` keeps only variants
 * with a valid owner, and rebuilds the vec0 tables when it removes most of a
 * partition (see collectPartitionStrict).
 *
 * Evaluation needs only the database and the partition's stored model; it
 * never constructs a `VectorVariantStore`, whose constructor creates
 * partition and mirror state. Removal deletes the vec0 mirror rows, owner
 * bindings and variants of one batch in one transaction; the migration 028
 * triggers advance the variant epoch, which fences concurrent embedding and
 * cached proofs. Partition state and activation are never changed.
 *
 * @module src/store/vector/garbage
 */
import type { Database } from "bun:sqlite";

import { envIsSet } from "../../llm/policy";
import { formatDocForEmbedding } from "../../pipeline/contextual";
import { v2TableName } from "./coarse-router";
import {
  hasNullCosineColumn,
  markMirrorClean,
  type NullCosineMark,
  rebuildPartitionIndexWithDetails,
} from "./partition-index";
import { provenOwners, vectorProofKey } from "./proof-cache";
import {
  hasV2MirrorTables,
  hasV2Table,
  markV2MirrorClean,
  readV2MirrorState,
} from "./v2-mirror";
import {
  chunkKeyHint,
  embeddingInputHash,
  ownerPartitionVariantHint,
  variantPartitionIdHint,
} from "./variants";

/** Set to disable automatic collection at the end of embed passes. */
export const AUTO_VECTOR_GC_DISABLE_ENV = "GNO_NO_AUTO_VECTOR_GC";

/** Variants evaluated per transaction. */
export const VECTOR_GC_BATCH_SIZE = 500;
/** Automatic collection: at most this many queued candidates per pass. */
export const AUTO_VECTOR_GC_MAX_CANDIDATES = 5000;
/** Automatic collection: stop starting new batches after this long. */
export const AUTO_VECTOR_GC_BUDGET_MS = 250;
/**
 * Automatic collection: a candidate is collected only once it has been
 * queued this long (7 days), so restoring identical content (a file deleted
 * and brought back, a branch switched and switched back) within it costs no
 * embedding. `gno vec gc` collects at once.
 */
export const AUTO_VECTOR_GC_GRACE_SECONDS = 7 * 24 * 60 * 60;
/**
 * A strict run rebuilds a partition's vec0 tables instead of deleting their
 * rows one by one once it removes at least one variant for every this many
 * it keeps (a fifth of the partition). On sqlite-vec 0.1.9 (50,000 rows,
 * random rows deleted in id order, 500 per transaction, against dropping the
 * table and inserting the kept rows) both take the same time at about a
 * fifth removed with 1,024 dimensions and about 6% with 384; beyond that the
 * rebuild is faster, and only it frees the chunks (1,024 rows each) that
 * still hold a row.
 */
export const STRICT_REBUILD_RATIO = 4;

/** The partition fields evaluation and removal need. */
export interface GcPartition {
  partitionId: string;
  model: string;
}

interface StoredPartitionRow {
  partition_id: string;
  model: string;
  dimensions: number;
  state: string;
  activated_epoch: number | null;
  legacy: number;
}

interface VariantRow {
  variant_id: number;
  input_hash: string;
  bytes: number;
}

interface EvidenceRow {
  variantId: number;
  documentId: number;
  mirrorHash: string;
  seq: number;
  text: string;
  title: string | null;
}

export interface PartitionGcResult {
  id: string;
  model: string;
  dimensions: number;
  state: "active" | "shadow";
  legacy: boolean;
  /** Variants examined in this partition. */
  examined: number;
  /** Collectible (dry run) or removed (real run) variants. */
  variants: number;
  /** Stored embedding bytes of those variants: sum(length(embedding)). */
  bytes: number;
  /**
   * Strict runs only: the vec0 tables were (dry run: would be) rebuilt from
   * the kept variants instead of losing rows one by one. Absent on default
   * runs, whose report keeps its original shape.
   */
  rebuilt?: boolean;
  /** Why the partition was not processed; absent when it was. */
  skipped?: string;
}

export interface VectorGcReport {
  dryRun: boolean;
  /** `"strict"` on strict runs; absent on default (`reuse`) runs. */
  liveness?: "strict";
  partitions: PartitionGcResult[];
  /** Totals over processed partitions. */
  variants: number;
  bytes: number;
  /** Legacy `content_vectors` rows; excluded here, `gno cleanup` owns them. */
  legacyContentVectors: number;
  /** Main database file size on disk (WAL excluded), unaffected by deletion. */
  databaseBytes: number;
  /** Free pages (freelist_count x page_size) SQLite reuses before growing. */
  freeBytes: number;
}

export interface QueuedGcResult {
  /** Queued candidates examined. */
  examined: number;
  /** Variants removed. */
  variants: number;
  bytes: number;
  /** Candidates past the grace remain queued for this partition. */
  remaining: boolean;
}

const tableExists = (db: Database, name: string): boolean =>
  !!db.query("SELECT 1 FROM sqlite_master WHERE name = ?").get(name);

const mirrorTable = (partitionId: string): string => `vec_v1_${partitionId}`;

const documentsMirrorHint = (db: Database): string =>
  db
    .query("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?")
    .get("idx_documents_mirror_hash")
    ? " INDEXED BY idx_documents_mirror_hash"
    : "";

/** Whether automatic collection is turned off for this process. */
export function autoVectorGcDisabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return envIsSet(env, AUTO_VECTOR_GC_DISABLE_ENV);
}

/**
 * How removal can keep the partition's vec0 mirror in step: `"mirror"`
 * (the table exists and sqlite-vec is loaded), `"none"` (no table:
 * storage-only partition), or `"unsafe"` (a table sqlite-vec cannot write).
 */
export function mirrorAccess(
  db: Database,
  partitionId: string,
  vecLoaded: boolean
): "mirror" | "none" | "unsafe" {
  const hasVecTable =
    tableExists(db, mirrorTable(partitionId)) || hasV2Table(db, partitionId);
  if (!hasVecTable) return "none";
  return vecLoaded ? "mirror" : "unsafe";
}

/**
 * `strict`: a variant is live only through a valid owner (its own binding's
 * document is active and produces its input). `reuse`: also through any
 * active document with the same content that produces its input, which the
 * next embed pass binds by input hash.
 */
export type GcLiveness = "strict" | "reuse";

/**
 * Variants of `variants` with no live use in their partition. Valid owners
 * are checked first, so the same-content join only runs for the remainder.
 */
function collectible(
  db: Database,
  partition: GcPartition,
  variants: readonly VariantRow[],
  proofs: Map<string, boolean>,
  liveness: GcLiveness = "reuse"
): VariantRow[] {
  const owned = liveVariants(db, partition, variants, proofs, true);
  const rest = variants.filter((v) => !owned.has(v.variant_id));
  if (liveness === "strict" || rest.length === 0) return rest;
  const reusable = liveVariants(db, partition, rest, proofs, false);
  return rest.filter((v) => !reusable.has(v.variant_id));
}

/** Ids among `variants` with live evidence (see GcLiveness). */
function liveVariants(
  db: Database,
  partition: GcPartition,
  variants: readonly VariantRow[],
  proofs: Map<string, boolean>,
  ownDocument: boolean
): Set<number> {
  const live = new Set<number>();
  if (variants.length === 0) return live;
  const hashes = new Map(variants.map((v) => [v.variant_id, v.input_hash]));
  // Valid owners: each binding against its own document. Same content: each
  // distinct (variant, content, chunk) once against the active documents on
  // that content, so many historical bindings never multiply the rows.
  const owners = ownDocument
    ? `vector_owners o${ownerPartitionVariantHint(db)}`
    : `(SELECT DISTINCT variant_id, mirror_hash, seq
        FROM vector_owners${ownerPartitionVariantHint(db)}
        WHERE partition_id = ?1
          AND variant_id IN (SELECT value FROM json_each(?2))) o`;
  const documentJoin = ownDocument
    ? " ON d.id = o.document_id AND d.mirror_hash = o.mirror_hash AND d.active = 1"
    : `${documentsMirrorHint(db)} ON d.mirror_hash = o.mirror_hash AND d.active = 1`;
  const evidence = db.prepare<EvidenceRow, [string, string]>(`
    SELECT o.variant_id AS variantId, d.id AS documentId,
      o.mirror_hash AS mirrorHash, o.seq AS seq, c.text AS text, d.title AS title
    FROM ${owners}
    JOIN documents d${documentJoin}
    JOIN content_chunks c${chunkKeyHint(db)}
      ON c.mirror_hash = o.mirror_hash AND c.seq = o.seq
    WHERE ${
      ownDocument
        ? "o.partition_id = ?1 AND o.variant_id IN (SELECT value FROM json_each(?2))"
        : "1"
    }
  `);
  // One hash per (variant, content, chunk, title) within this call.
  const inputs = new Map<string, boolean>();
  try {
    const ids = JSON.stringify(variants.map((v) => v.variant_id));
    for (const row of evidence.iterate(partition.partitionId, ids)) {
      if (live.has(row.variantId)) continue;
      const inputHash = hashes.get(row.variantId)!;
      const key = vectorProofKey(
        partition.model,
        row.documentId,
        row.mirrorHash,
        row.seq,
        inputHash
      );
      let valid = proofs.get(key);
      if (valid === undefined) {
        const local = `${row.variantId}\0${row.mirrorHash}\0${row.seq}\0${row.title ?? ""}`;
        valid = inputs.get(local);
        if (valid === undefined) {
          const input = formatDocForEmbedding(
            row.text,
            row.title ?? undefined,
            partition.model
          );
          valid = embeddingInputHash(input) === inputHash;
          inputs.set(local, valid);
        }
        proofs.set(key, valid);
      }
      if (valid) live.add(row.variantId);
    }
  } finally {
    evidence.finalize();
  }
  return live;
}

/**
 * Delete variants with their owner bindings and, with `"mirror"`, their vec0
 * rows (`vec_v1_<partition>` and `vec_v2_<partition>` plus `vector_partition_rows`).
 * Runs inside the caller's transaction.
 */
function removeVariants(
  db: Database,
  partitionId: string,
  variantIds: readonly number[],
  access: "mirror" | "none"
): void {
  if (variantIds.length === 0) return;
  const ids = JSON.stringify(variantIds);
  if (access === "mirror" && tableExists(db, mirrorTable(partitionId))) {
    // One primary-key delete per variant: vec0 does not use its key for an
    // IN (json_each) constraint and would scan the whole index.
    const remove = db.query<unknown, [number]>(
      `DELETE FROM ${mirrorTable(partitionId)} WHERE variant_id = ?`
    );
    for (const id of variantIds) remove.run(id);
  }
  if (hasV2MirrorTables(db)) {
    const v2RowIds = db
      .query<{ id: number }, [string, string]>(
        `SELECT id FROM vector_partition_rows
         WHERE partition_id = ?
           AND variant_id IN (SELECT value FROM json_each(?))`
      )
      .all(partitionId, ids)
      .map((row) => row.id);
    if (v2RowIds.length > 0) {
      if (access === "mirror" && hasV2Table(db, partitionId)) {
        const v2Tbl = v2TableName(partitionId);
        const removeV2 = db.query<unknown, [number]>(
          `DELETE FROM "${v2Tbl}" WHERE rowid = ?`
        );
        for (const rowid of v2RowIds) removeV2.run(rowid);
      }
      db.query(
        "DELETE FROM vector_partition_rows WHERE id IN (SELECT value FROM json_each(?))"
      ).run(JSON.stringify(v2RowIds));
    }
  }
  db.query(
    "DELETE FROM vector_owners WHERE partition_id = ? AND variant_id IN (SELECT value FROM json_each(?))"
  ).run(partitionId, ids);
  db.query(
    "DELETE FROM vector_variants WHERE partition_id = ? AND variant_id IN (SELECT value FROM json_each(?))"
  ).run(partitionId, ids);
}

const hasQueue = (db: Database): boolean =>
  tableExists(db, "vector_gc_candidates");

function dequeue(
  db: Database,
  partitionId: string,
  variantIds: readonly number[]
): void {
  if (variantIds.length === 0 || !hasQueue(db)) return;
  db.query(
    "DELETE FROM vector_gc_candidates WHERE partition_id = ? AND variant_id IN (SELECT value FROM json_each(?))"
  ).run(partitionId, JSON.stringify(variantIds));
}

/**
 * Remove variants (see removeVariants) and leave the partition's v1 and v2
 * mirror marks as they were only when every removed variant took its own vec0
 * rows with it. Such a balanced removal keeps any count difference
 * `mirrorState()` / `v2MirrorState()` detects, so a drifted mirror still reads
 * dirty. An unbalanced one (a removed variant whose vec0 row was already
 * missing) could equalize the counts and hide the drift, so the triggers'
 * invalidation stands; GC never certifies a dirty or never-recorded mirror
 * clean. No full count is needed.
 */
/**
 * The coarse mirror's stored recall check, when it is complete. Removing
 * vectors keeps it, pass or fail, so collection never changes how a partition
 * is searched.
 */
function storedCheck(
  state: ReturnType<typeof readV2MirrorState>
): RecallCheck | null {
  return state !== null &&
    state.checkRecall !== null &&
    state.checkQueries !== null &&
    state.checkCoarseK !== null
    ? {
        recall: state.checkRecall,
        queries: state.checkQueries,
        coarseK: state.checkCoarseK,
      }
    : null;
}

type RecallCheck = { recall: number; queries: number; coarseK: number };

/**
 * The stricter of two recall checks: the lower recall, or whichever exists.
 * A strict rebuild keeps this one, so collecting never turns on the coarse
 * route that a stored check had kept off, and never hides a fresh failure.
 */
export function lowerRecallCheck(
  stored: RecallCheck | null,
  fresh: RecallCheck | null
): RecallCheck | null {
  if (!stored || !fresh) return stored ?? fresh;
  return fresh.recall <= stored.recall ? fresh : stored;
}

function removeKeepingMirror(
  db: Database,
  partitionId: string,
  variantIds: readonly number[],
  access: "mirror" | "none"
): void {
  if (variantIds.length === 0) return;
  const hasV1 =
    access === "mirror" && tableExists(db, mirrorTable(partitionId));
  const tracked = hasV1 && tableExists(db, "vector_mirror_state");
  const withNullCosine = tracked && hasNullCosineColumn(db);
  const before = tracked
    ? db
        .query<{ dirty: number; null_cosine: number | null }, [string]>(
          `SELECT dirty, ${withNullCosine ? "null_cosine" : "NULL AS null_cosine"}
           FROM vector_mirror_state WHERE partition_id = ?`
        )
        .get(partitionId)
    : null;
  const markedClean = before?.dirty === 0;
  // Removing vectors cannot add a null-cosine one: a known "none" (0) stays
  // known, a known "some" (1) may have been removed and becomes unknown, as
  // the store's own removals do (migration 38).
  const nullCosine: NullCosineMark = before?.null_cosine === 0 ? 0 : null;
  let balanced = false;
  if (markedClean) {
    const lookup = db.query<unknown, [number]>(
      `SELECT 1 FROM ${mirrorTable(partitionId)} WHERE variant_id = ?`
    );
    balanced = variantIds.every((id) => lookup.get(id) !== null);
  }

  const v2Tracked =
    access === "mirror" && hasV2MirrorTables(db) && hasV2Table(db, partitionId);
  const v2Before = v2Tracked ? readV2MirrorState(db, partitionId) : null;
  const v2MarkedClean = v2Before?.dirty === 0;
  let v2Balanced = false;
  if (v2MarkedClean) {
    const v2RowIds = db
      .query<{ id: number }, [string, string]>(
        `SELECT id FROM vector_partition_rows
         WHERE partition_id = ?
           AND variant_id IN (SELECT value FROM json_each(?))`
      )
      .all(partitionId, JSON.stringify(variantIds))
      .map((row) => row.id);
    const v2Tbl = v2TableName(partitionId);
    const v2Lookup = db.query<unknown, [number]>(
      `SELECT 1 FROM "${v2Tbl}" WHERE rowid = ?`
    );
    v2Balanced = v2RowIds.every((rowid) => v2Lookup.get(rowid) !== null);
  }

  removeVariants(db, partitionId, variantIds, access);

  if (tracked) {
    if (markedClean && balanced) markMirrorClean(db, partitionId, nullCosine);
    else
      db.run("DELETE FROM vector_mirror_state WHERE partition_id = ?", [
        partitionId,
      ]);
  }
  if (v2Tracked) {
    if (v2MarkedClean && v2Balanced) {
      markV2MirrorClean(db, partitionId, storedCheck(v2Before));
    } else {
      db.run("DELETE FROM vector_mirror_v2_state WHERE partition_id = ?", [
        partitionId,
      ]);
    }
  }
}

const variantPage = (
  db: Database,
  partitionId: string,
  after: number,
  limit: number
): VariantRow[] =>
  db
    .query<VariantRow, [string, number, number]>(
      `SELECT variant_id, input_hash, length(embedding) AS bytes
       FROM vector_variants${variantPartitionIdHint(db)}
       WHERE partition_id = ? AND variant_id > ?
       ORDER BY variant_id LIMIT ?`
    )
    .all(partitionId, after, limit);

const variantsById = (
  db: Database,
  partitionId: string,
  variantIds: readonly number[]
): VariantRow[] =>
  db
    .query<VariantRow, [string, string]>(
      `SELECT variant_id, input_hash, length(embedding) AS bytes
       FROM vector_variants${variantPartitionIdHint(db)}
       WHERE partition_id = ? AND variant_id IN (SELECT value FROM json_each(?))
       ORDER BY variant_id`
    )
    .all(partitionId, JSON.stringify(variantIds));

/**
 * Remove every variant without a valid owner (strict liveness) from one
 * partition inside the caller's transaction. The store's single-partition
 * collector and owner release delegate here: runtime-reference maintenance
 * relies on unmeasured vectors without a current owner never surviving to be
 * reused. Returns the number removed.
 */
export function collectPartitionInTransaction(
  db: Database,
  partition: GcPartition,
  access: "mirror" | "none",
  inOuterTx: boolean
): number {
  const proofs = provenOwners(db, inOuterTx);
  const remove: number[] = [];
  let after = 0;
  for (;;) {
    const page = variantPage(
      db,
      partition.partitionId,
      after,
      VECTOR_GC_BATCH_SIZE
    );
    if (page.length === 0) break;
    after = page.at(-1)!.variant_id;
    for (const v of collectible(db, partition, page, proofs, "strict"))
      remove.push(v.variant_id);
  }
  removeVariants(db, partition.partitionId, remove, access);
  dequeue(db, partition.partitionId, remove);
  return remove.length;
}

function storedPartitions(db: Database): StoredPartitionRow[] {
  if (!tableExists(db, "vector_partitions")) return [];
  // Before migration 31 every partition is runtime-keyed (it sets legacy = 1).
  const hasLegacy = !!db
    .query(
      "SELECT 1 FROM pragma_table_info('vector_partitions') WHERE name = 'legacy'"
    )
    .get();
  return db
    .query<StoredPartitionRow, []>(
      `SELECT partition_id, model, dimensions, state, activated_epoch,
         ${hasLegacy ? "legacy" : "1 AS legacy"}
       FROM vector_partitions ORDER BY model, partition_id`
    )
    .all();
}

function sizeReport(db: Database): {
  databaseBytes: number;
  freeBytes: number;
} {
  const pageSize =
    db.query<{ page_size: number }, []>("PRAGMA page_size").get()?.page_size ??
    0;
  const pages =
    db.query<{ page_count: number }, []>("PRAGMA page_count").get()
      ?.page_count ?? 0;
  const free =
    db.query<{ freelist_count: number }, []>("PRAGMA freelist_count").get()
      ?.freelist_count ?? 0;
  // The main file on disk; the snapshot's page count also covers pages still
  // in the WAL. In-memory databases fall back to it.
  const file =
    db.filename && db.filename !== ":memory:" ? Bun.file(db.filename) : null;
  return {
    databaseBytes: file ? file.size : pages * pageSize,
    freeBytes: free * pageSize,
  };
}

const legacyVectorCount = (db: Database): number =>
  tableExists(db, "content_vectors")
    ? (db
        .query<{ n: number }, []>("SELECT count(*) AS n FROM content_vectors")
        .get()?.n ?? 0)
    : 0;

/**
 * Whether the partition's float32 vec0 index (its bit coarse index when it
 * has no float32 one) is not recorded as matching its variants. A strict run
 * that removes variants without touching vec0 leaves it so (the variant
 * delete triggers clear both marks) until its rebuild commits.
 */
function mirrorStale(db: Database, partitionId: string): boolean {
  if (tableExists(db, mirrorTable(partitionId))) {
    if (!tableExists(db, "vector_mirror_state")) return true;
    const mark = db
      .query<{ dirty: number }, [string]>(
        "SELECT dirty FROM vector_mirror_state WHERE partition_id = ?"
      )
      .get(partitionId);
    return mark?.dirty !== 0;
  }
  return (
    hasV2Table(db, partitionId) &&
    readV2MirrorState(db, partitionId)?.dirty !== 0
  );
}

/**
 * Strict collection of one partition. The first pass only reads: it finds
 * every variant without a valid owner. When the partition has vec0 tables and
 * the removal is large against what stays (STRICT_REBUILD_RATIO), or a cut
 * run left the tables stale, the variants are removed without touching vec0
 * and both vec0 tables are rebuilt from the kept variants at the end;
 * otherwise each batch removes its vec0 rows as the default rule does.
 * Removal batches re-validate their variants in their own immediate
 * transaction. A run cut at any point leaves committed batches removed and,
 * on the rebuild path, the vec0 marks stale, so searches read the stored
 * variants exactly until the next run removes the rest and rebuilds.
 */
function collectPartitionStrict(
  db: Database,
  row: StoredPartitionRow,
  access: "mirror" | "none",
  options: { dryRun: boolean; batchSize: number },
  result: PartitionGcResult
): void {
  const partition = { partitionId: row.partition_id, model: row.model };
  // Ids only: a partition may hold millions of unowned variants.
  const garbage: number[] = [];
  let garbageBytes = 0;
  let after = 0;
  for (;;) {
    const page = variantPage(db, row.partition_id, after, options.batchSize);
    if (page.length === 0) break;
    after = page.at(-1)!.variant_id;
    result.examined += page.length;
    const proofs = provenOwners(db, false);
    for (const v of collectible(db, partition, page, proofs, "strict")) {
      garbage.push(v.variant_id);
      garbageBytes += v.bytes;
    }
    if (page.length < options.batchSize) break;
  }
  const kept = result.examined - garbage.length;
  result.rebuilt =
    access === "mirror" &&
    ((garbage.length > 0 && garbage.length * STRICT_REBUILD_RATIO >= kept) ||
      mirrorStale(db, row.partition_id));
  if (options.dryRun) {
    result.variants = garbage.length;
    result.bytes = garbageBytes;
    return;
  }

  // An interrupted rebuild leaves its prior check on the dirty mirror.
  const keptCheck = result.rebuilt
    ? storedCheck(readV2MirrorState(db, row.partition_id))
    : null;
  for (let start = 0; start < garbage.length; start += options.batchSize) {
    const ids = garbage.slice(start, start + options.batchSize);
    db.transaction(() => {
      const removable = collectible(
        db,
        partition,
        variantsById(db, row.partition_id, ids),
        provenOwners(db, false),
        "strict"
      );
      const removeIds = removable.map((v) => v.variant_id);
      if (result.rebuilt) {
        removeVariants(db, row.partition_id, removeIds, "none");
        // Delete triggers clear the entire state row. Save the check in the
        // same transaction without letting readers use the stale mirror.
        if (keptCheck && removeIds.length > 0) {
          db.run(
            `INSERT OR REPLACE INTO vector_mirror_v2_state
               (partition_id, dirty, check_recall, check_queries, check_coarse_k)
             VALUES (?, 1, ?, ?, ?)`,
            [
              row.partition_id,
              keptCheck.recall,
              keptCheck.queries,
              keptCheck.coarseK,
            ]
          );
        }
      } else removeKeepingMirror(db, row.partition_id, removeIds, access);
      dequeue(db, row.partition_id, ids);
      for (const v of removable) {
        result.variants += 1;
        result.bytes += v.bytes;
      }
    }).immediate();
  }
  if (result.rebuilt)
    db.transaction(() => {
      rebuildPartitionIndexWithDetails(db, {
        partitionId: row.partition_id,
        dimensions: row.dimensions,
      });
      if (keptCheck)
        markV2MirrorClean(
          db,
          row.partition_id,
          lowerRecallCheck(
            keptCheck,
            storedCheck(readV2MirrorState(db, row.partition_id))
          )
        );
    }).immediate();
  // Every variant left has a valid owner: nothing queued here is collectible.
  if (hasQueue(db))
    db.transaction(() => {
      db.run("DELETE FROM vector_gc_candidates WHERE partition_id = ?", [
        row.partition_id,
      ]);
    }).immediate();
}

/**
 * Collect (or, with `dryRun`, count) unowned variants in every stored
 * partition, by the `reuse` rule unless `liveness` is `"strict"`. A dry run
 * reads one snapshot and writes nothing; it works on a read-only connection
 * and on any schema with vector partitions. A real run expects the caller to
 * hold the index write lease and processes each partition in bounded batches,
 * each its own immediate transaction that re-selects and re-validates its
 * variants.
 */
export function runVectorGc(
  db: Database,
  options: {
    dryRun: boolean;
    vecLoaded: boolean;
    batchSize?: number;
    liveness?: GcLiveness;
  }
): VectorGcReport {
  const batchSize = options.batchSize ?? VECTOR_GC_BATCH_SIZE;
  const liveness = options.liveness ?? "reuse";
  const evaluatePartition = (row: StoredPartitionRow): PartitionGcResult => {
    const result: PartitionGcResult = {
      id: row.partition_id,
      model: row.model,
      dimensions: row.dimensions,
      state:
        row.state === "active" && row.activated_epoch !== null
          ? "active"
          : "shadow",
      legacy: row.legacy === 1,
      examined: 0,
      variants: 0,
      bytes: 0,
      ...(liveness === "strict" ? { rebuilt: false } : {}),
    };
    const access = mirrorAccess(db, row.partition_id, options.vecLoaded);
    if (access === "unsafe") {
      result.skipped =
        "sqlite-vec is unavailable; its vec0 index cannot be kept in step";
      return result;
    }
    if (liveness === "strict") {
      collectPartitionStrict(
        db,
        row,
        access,
        { dryRun: options.dryRun, batchSize },
        result
      );
      return result;
    }
    const partition = { partitionId: row.partition_id, model: row.model };
    let after = 0;
    for (;;) {
      const batch = (): VariantRow[] => {
        const page = variantPage(db, row.partition_id, after, batchSize);
        if (page.length === 0) return page;
        after = page.at(-1)!.variant_id;
        result.examined += page.length;
        // Never inside a caller's transaction: the shared proof cache is safe.
        const proofs = provenOwners(db, false);
        const garbage = collectible(db, partition, page, proofs);
        for (const v of garbage) {
          result.variants += 1;
          result.bytes += v.bytes;
        }
        if (!options.dryRun) {
          const ids = garbage.map((v) => v.variant_id);
          removeKeepingMirror(db, row.partition_id, ids, access);
          dequeue(
            db,
            row.partition_id,
            page.map((v) => v.variant_id)
          );
        }
        return page;
      };
      const page = options.dryRun ? batch() : db.transaction(batch).immediate();
      if (page.length < batchSize) break;
    }
    if (!options.dryRun && hasQueue(db))
      db.transaction(() => {
        db.run(
          `DELETE FROM vector_gc_candidates WHERE partition_id = ? AND NOT EXISTS (
            SELECT 1 FROM vector_variants v
            WHERE v.partition_id = vector_gc_candidates.partition_id
              AND v.variant_id = vector_gc_candidates.variant_id)`,
          [row.partition_id]
        );
      }).immediate();
    return result;
  };

  const run = (): VectorGcReport => {
    const partitions = storedPartitions(db).map(evaluatePartition);
    if (!options.dryRun && hasQueue(db))
      db.transaction(() => {
        db.run(
          `DELETE FROM vector_gc_candidates WHERE partition_id NOT IN (
            SELECT partition_id FROM vector_partitions)`
        );
      }).immediate();
    return {
      dryRun: options.dryRun,
      ...(liveness === "strict" ? { liveness } : {}),
      partitions,
      variants: partitions.reduce((sum, p) => sum + p.variants, 0),
      bytes: partitions.reduce((sum, p) => sum + p.bytes, 0),
      legacyContentVectors: legacyVectorCount(db),
      ...sizeReport(db),
    };
  };
  // A dry run reads every partition in one snapshot.
  return options.dryRun ? db.transaction(run).deferred() : run();
}

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/**
 * One indexed probe: does this partition have candidates queued at or before
 * `dueAt` (unix seconds; default now, i.e. any queued candidate)?
 */
export function hasQueuedGarbage(
  db: Database,
  partitionId: string,
  dueAt: number = nowSeconds()
): boolean {
  if (!hasQueue(db)) return false;
  return !!db
    .query<unknown, [string, number]>(
      "SELECT 1 FROM vector_gc_candidates WHERE partition_id = ? AND queued_at <= ? LIMIT 1"
    )
    .get(partitionId, dueAt);
}

/**
 * Examine this partition's queued candidates older than `graceSeconds` in
 * bounded batches, each its own immediate transaction, and remove the
 * collectible ones. Stops after `maxCandidates` candidates or once
 * `budgetMs` has elapsed; the rest stay queued for the next call. Candidates
 * inside the grace stay queued untouched, so restoring identical content
 * within it reuses the stored vector. The caller holds the index write lease.
 */
export function collectQueuedGarbage(
  db: Database,
  partition: GcPartition,
  options: {
    vecLoaded: boolean;
    batchSize?: number;
    maxCandidates?: number;
    budgetMs?: number;
    graceSeconds?: number;
  }
): QueuedGcResult {
  const batchSize = options.batchSize ?? VECTOR_GC_BATCH_SIZE;
  const maxCandidates = options.maxCandidates ?? AUTO_VECTOR_GC_MAX_CANDIDATES;
  const budgetMs = options.budgetMs ?? AUTO_VECTOR_GC_BUDGET_MS;
  const dueAt =
    nowSeconds() - (options.graceSeconds ?? AUTO_VECTOR_GC_GRACE_SECONDS);
  const result: QueuedGcResult = {
    examined: 0,
    variants: 0,
    bytes: 0,
    remaining: false,
  };
  if (!hasQueue(db)) return result;
  const access = mirrorAccess(db, partition.partitionId, options.vecLoaded);
  if (access === "unsafe")
    throw new Error(
      "sqlite-vec is unavailable; cannot collect vectors from an existing vec0 index"
    );
  const startedAt = performance.now();
  while (
    result.examined < maxCandidates &&
    performance.now() - startedAt < budgetMs
  ) {
    const examined = db
      .transaction((): number => {
        let ids = db
          .query<{ variant_id: number }, [string, number, number]>(
            `SELECT variant_id FROM vector_gc_candidates
             WHERE partition_id = ? AND queued_at <= ?
             ORDER BY queued_at LIMIT ?`
          )
          .all(
            partition.partitionId,
            dueAt,
            Math.min(batchSize, maxCandidates - result.examined)
          )
          .map((row) => row.variant_id);
        if (ids.length === 0) return 0;
        ids = [...new Set(ids)];
        const garbage = collectible(
          db,
          partition,
          variantsById(db, partition.partitionId, ids),
          provenOwners(db, false)
        );
        removeKeepingMirror(
          db,
          partition.partitionId,
          garbage.map((v) => v.variant_id),
          access
        );
        // Owner deletes above re-queue their variants; clear every examined id.
        dequeue(db, partition.partitionId, ids);
        for (const v of garbage) {
          result.variants += 1;
          result.bytes += v.bytes;
        }
        return ids.length;
      })
      .immediate();
    if (examined === 0) break;
    result.examined += examined;
  }
  result.remaining = hasQueuedGarbage(db, partition.partitionId, dueAt);
  return result;
}
