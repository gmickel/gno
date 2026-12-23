/** Read-only coverage of persisted variant authority; never initializes models. */
import type { Database } from "bun:sqlite";

import type { VectorVariantIdentity } from "./types";

import { getEmbeddingFingerprint } from "../../embed/fingerprint";
import { formatDocForEmbedding } from "../../pipeline/contextual";
import { provenOwners, vectorProofKey } from "./proof-cache";
import {
  currentOwnerCount,
  identityPartitionId,
  recordedRuntimeCaller,
  retrievalUse,
  selectRuntimePartition,
} from "./runtime-compat";
import {
  dropV2PartitionMirrorInTx,
  getV2MirrorStatus,
  hasV2MirrorTables,
  type V2MirrorStatusInfo,
} from "./v2-mirror";
import {
  embeddingInputHash,
  loadSqliteVec,
  SELECTED_VECTOR_PARTITION_PREFIX,
  vectorVariantFingerprint,
} from "./variants";

interface Partition {
  partition_id: string;
  version: number;
  model: string;
  fingerprint: string;
  dimensions: number;
  state: string;
  activated_epoch: number | null;
  legacy: number;
  provenance: string | null;
  fork: string | null;
  base_fingerprint: string | null;
}

export interface VectorPartitionStatus {
  id: string;
  model: string;
  dimensions: number;
  state: "active" | "shadow";
  /** Pre-fn-184 runtime-keyed partition awaiting measured re-keying. */
  legacy: boolean;
  /**
   * This caller's retrieval reads this partition, selected by the same rule
   * queries use (see `vectorRuntime`); status counts use it.
   */
  retrieval: boolean;
  /**
   * `gno vec drop` accepts it: a shadow partition this runtime does not read,
   * or an active one the partition this runtime reads has replaced.
   */
  droppable: boolean;
  /** Current document chunks bound to this partition. */
  owners: number;
  /** Runtime that built the partition, e.g. "CUDA, Bun 1.4.2". */
  provenance: string;
  /** Runtimes measured (or recorded as the builder) to read this partition. */
  compatibleRuntimes: string[];
  /** Runtimes measured incompatible; they need another partition or lexical. */
  incompatibleRuntimes: string[];
  /** Bit coarse vec0 mirror status (fn-235); omitted on pre-v39 schemas. */
  coarseMirror?: V2MirrorStatusInfo;
}

/** The calling process's runtime, resolved exactly as its queries resolve it. */
export interface VectorRuntimeStatus {
  /** Runtime label recorded by this caller's last query or embed. */
  label: string | null;
  /**
   * vectors: queries read `partition`; unavailable: queries use lexical
   * retrieval only; unresolved: no query or embed has resolved this caller
   * yet (or a verdict is pending).
   */
  state: "vectors" | "unavailable" | "unresolved";
  partition: string | null;
  reason?: string;
}

const activated = (p: Partition): boolean =>
  p.state === "active" && p.activated_epoch !== null;

/** Apply retrieval's selection to the caller recorded for this process. */
export function vectorRuntimeStatus(
  db: Database,
  model: string
): VectorRuntimeStatus {
  const caller = recordedRuntimeCaller(db, model);
  if (!caller) return { label: null, state: "unresolved", partition: null };
  const use = retrievalUse(
    db,
    selectRuntimePartition(db, caller.identity, {
      fingerprint: caller.runtime,
      label: caller.label,
    })
  );
  if (use.kind === "vectors")
    return {
      label: caller.label,
      state: "vectors",
      partition: identityPartitionId(use.identity),
    };
  return use.kind === "unavailable"
    ? {
        label: caller.label,
        state: "unavailable",
        partition: null,
        reason: use.reason,
      }
    : { label: caller.label, state: "unresolved", partition: null };
}

/** The partition status counts: the caller's retrieval partition, else the fallback. */
function countedPartition(
  db: Database,
  model: string,
  candidates: Partition[],
  selection: string | undefined
): Partition | undefined {
  const { partition } = vectorRuntimeStatus(db, model);
  return (
    candidates.find((p) => p.partition_id === partition) ??
    retrievalPartition(db, candidates, selection)
  );
}

/**
 * Fallback for a caller that has not resolved yet: the activated primary first,
 * then an activated confirmed fork, then an activated legacy one, so an
 * incomplete shadow never reads as lost embeddings. The last embedding
 * selection, then coverage, breaks ties within a tier.
 */
function retrievalPartition(
  db: Database,
  candidates: Partition[],
  selection: string | undefined
): Partition | undefined {
  for (const tier of [
    candidates.filter((p) => activated(p) && !p.legacy && !p.fork),
    candidates.filter((p) => activated(p) && !p.legacy),
    candidates.filter(activated),
  ]) {
    if (!tier.length) continue;
    const selected = tier.find((p) => p.partition_id === selection);
    if (selected) return selected;
    let best = tier[0]!;
    let bestOwners = currentOwnerCount(db, best.partition_id);
    for (const partition of tier.slice(1)) {
      const owners = currentOwnerCount(db, partition.partition_id);
      if (owners > bestOwners) [best, bestOwners] = [partition, owners];
    }
    return best;
  }
  return selection === undefined
    ? candidates.length === 1
      ? candidates[0]
      : undefined
    : candidates.find((p) => p.partition_id === selection);
}

/**
 * The activated partition that stored-vector readers (document similarity)
 * use for `model`, chosen as status counts it. Undefined leaves legacy
 * `content_vectors` authority, exactly as vector search does before any
 * partition activates.
 */
export function storedVectorPartition(
  db: Database,
  model: string
): { partitionId: string; dimensions: number } | undefined {
  return db.transaction(() => {
    if (!hasPartitionTable(db)) return undefined;
    const partition = countedPartition(
      db,
      model,
      readPartitions(db, model),
      readSelections(db).get(model)
    );
    return partition && activated(partition)
      ? {
          partitionId: partition.partition_id,
          dimensions: partition.dimensions,
        }
      : undefined;
  })();
}

function readPartitions(db: Database, model: string | null): Partition[] {
  return db
    .query<Partition, [string | null, string | null]>(`
      SELECT partition_id, version, model, fingerprint, dimensions, state,
        activated_epoch, legacy, provenance, fork, base_fingerprint
      FROM vector_partitions WHERE (? IS NULL OR model = ?)
      ORDER BY model, partition_id
    `)
    .all(model, model);
}

function readSelections(db: Database): Map<string, string> {
  return new Map(
    db
      .query<{ key: string; value: string }, [string]>(
        "SELECT key, value FROM schema_meta WHERE key GLOB ?"
      )
      .all(`${SELECTED_VECTOR_PARTITION_PREFIX}*`)
      .map((row) => [
        row.key.slice(SELECTED_VECTOR_PARTITION_PREFIX.length),
        row.value,
      ])
  );
}

function hasPartitionTable(db: Database): boolean {
  return !!db
    .query(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vector_partitions'"
    )
    .get();
}

/**
 * Whether the partition this runtime reads has replaced an active `p`: it was
 * activated later under another model file or input format, and no recorded
 * caller would read `p` with the current model file. The file a record names
 * may be outdated, but every caller loads the current one, because workers
 * check the file on every request. Forks and partitions awaiting their re-key
 * are never replaced.
 */
function replaced(
  db: Database,
  p: Partition,
  current: Partition | undefined
): boolean {
  if (
    !current ||
    !activated(current) ||
    p.legacy ||
    current.legacy ||
    p.base_fingerprint === current.base_fingerprint ||
    p.activated_epoch! >= current.activated_epoch!
  )
    return false;
  const caller = recordedRuntimeCaller(db, p.model);
  if (!caller) return false;
  const { modelFingerprint } = caller.identity;
  return !db
    .query<{ identity: string }, []>(
      "SELECT identity FROM vector_runtime_callers"
    )
    .all()
    .map((row) => JSON.parse(row.identity) as VectorVariantIdentity)
    .some(
      (reader) =>
        reader.model === p.model &&
        reader.dimensions === p.dimensions &&
        vectorVariantFingerprint({ ...reader, modelFingerprint }) ===
          p.base_fingerprint
    );
}

/** Every partition with its state, owners and provenance (R4). */
export function listVectorPartitions(
  db: Database,
  model?: string
): VectorPartitionStatus[] {
  return db.transaction(() => {
    if (!hasPartitionTable(db)) return [];
    const partitions = readPartitions(db, model ?? null);
    const retrieval = new Map<string, Partition>();
    for (const name of new Set(partitions.map((p) => p.model))) {
      const { partition } = vectorRuntimeStatus(db, name);
      const current = partitions.find((p) => p.partition_id === partition);
      if (current) retrieval.set(name, current);
    }
    const isRetrieval = (p: Partition) => retrieval.get(p.model) === p;
    const runtimes = db.prepare<{ label: string }, [string, string]>(
      "SELECT DISTINCT label FROM vector_runtime_verdicts WHERE partition_id = ? AND verdict = ? ORDER BY label"
    );
    const trackV2 = hasV2MirrorTables(db);
    return partitions.map(
      (p): VectorPartitionStatus => ({
        id: p.partition_id,
        model: p.model,
        dimensions: p.dimensions,
        state: activated(p) ? "active" : "shadow",
        legacy: p.legacy === 1,
        retrieval: isRetrieval(p),
        // Shadows (legacy shadows included) and replaced partitions. Any other
        // activated partition may be another runtime's retrieval partition, or
        // a legacy one awaiting its measured re-key: possibly the only copy of
        // its vectors.
        droppable:
          !isRetrieval(p) &&
          (!activated(p) || replaced(db, p, retrieval.get(p.model))),
        owners: currentOwnerCount(db, p.partition_id),
        provenance:
          p.provenance ??
          (p.legacy ? "unrecorded (pre-fn-184 key)" : "unrecorded"),
        compatibleRuntimes: runtimes
          .all(p.partition_id, "compatible")
          .map((row) => row.label),
        incompatibleRuntimes: runtimes
          .all(p.partition_id, "incompatible")
          .map((row) => row.label),
        ...(trackV2
          ? {
              coarseMirror: getV2MirrorStatus(db, p.partition_id, p.dimensions),
            }
          : {}),
      })
    );
  })();
}

interface OwnerCoverage {
  document_id: number;
  partition_id: string | null;
  collection: string;
  mirror_hash: string;
  seq: number;
  title: string | null;
  input_hash: string | null;
  embedding_bytes: number | null;
  legacy_embedded: number;
}

/** Null retains legacy counts until a verified selection or activation exists. */
export function getVariantStatus(
  db: Database,
  options?: { embedModel?: string; embedFingerprint?: string }
): { backlog: number; embeddedByCollection: Map<string, number> } | null {
  const inOuterTx = db.inTransaction;
  return db.transaction(() => {
    if (!hasPartitionTable(db)) return null;
    const partitions = readPartitions(db, options?.embedModel ?? null);
    const selected = readSelections(db);
    const models = new Set(partitions.map((p) => p.model));
    if (options?.embedModel) models.add(options.embedModel);
    else for (const model of selected.keys()) models.add(model);
    const authoritativeModels = new Set<string>();
    const usablePartitions = new Map<string, Partition>();
    for (const model of models) {
      const candidates = partitions.filter((p) => p.model === model);
      const selection = selected.get(model);
      if (selection === undefined && !candidates.some(activated)) continue;
      authoritativeModels.add(model);
      // Resolve one persisted identity per model, never combine alternative
      // partitions of the same model. Unscoped status may accept any model.
      // Stale epochs do not revoke owners whose current inputs still match.
      const partition = countedPartition(db, model, candidates, selection);
      if (
        partition &&
        partition.version === 1 &&
        partition.partition_id ===
          embeddingInputHash(
            JSON.stringify([
              partition.model,
              partition.fingerprint,
              partition.dimensions,
            ])
          ) &&
        (options?.embedFingerprint === undefined ||
          options.embedFingerprint ===
            getEmbeddingFingerprint({
              modelUri: partition.model,
              dimensions: partition.dimensions,
            }))
      )
        usablePartitions.set(partition.partition_id, partition);
    }
    if (authoritativeModels.size === 0) return null;
    const proofs = provenOwners(db, inOuterTx);
    const usableJson = JSON.stringify([...usablePartitions.keys()]);
    const scopedToModel = Boolean(options?.embedModel);
    // Unscoped legacy coverage remains valid only for models that have never
    // selected or activated verified authority; omit the legacy CTE entirely
    // when embedModel is set, and defer c.text reads to uncached bound rows.
    const sql = scopedToModel
      ? `
          SELECT d.id AS document_id, o.partition_id, d.collection, d.mirror_hash, c.seq, d.title,
            v.input_hash, length(v.embedding) AS embedding_bytes,
            0 AS legacy_embedded
          FROM documents d
          JOIN content_chunks c ON c.mirror_hash = d.mirror_hash
          LEFT JOIN vector_owners o ON o.document_id = d.id AND o.seq = c.seq
            AND o.mirror_hash = d.mirror_hash
            AND o.partition_id IN (SELECT value FROM json_each(?))
          LEFT JOIN vector_variants v ON v.variant_id = o.variant_id
            AND v.partition_id = o.partition_id
          WHERE d.active = 1
        `
      : `
          WITH legacy_vectors AS (
            SELECT mirror_hash, seq, MAX(embedded_at) AS embedded_at
            FROM content_vectors
            WHERE model NOT IN (SELECT value FROM json_each(?))
            GROUP BY mirror_hash, seq
          )
          SELECT d.id AS document_id, o.partition_id, d.collection, d.mirror_hash, c.seq, d.title,
            v.input_hash, length(v.embedding) AS embedding_bytes,
            CASE WHEN lv.embedded_at >= c.created_at THEN 1 ELSE 0 END AS legacy_embedded
          FROM documents d
          JOIN content_chunks c ON c.mirror_hash = d.mirror_hash
          LEFT JOIN vector_owners o ON o.document_id = d.id AND o.seq = c.seq
            AND o.mirror_hash = d.mirror_hash
            AND o.partition_id IN (SELECT value FROM json_each(?))
          LEFT JOIN vector_variants v ON v.variant_id = o.variant_id
            AND v.partition_id = o.partition_id
          LEFT JOIN legacy_vectors lv ON lv.mirror_hash = c.mirror_hash AND lv.seq = c.seq
          WHERE d.active = 1
        `;
    const statement = db.prepare<OwnerCoverage, string[]>(sql);
    const statementParams = scopedToModel
      ? [usableJson]
      : [JSON.stringify([...authoritativeModels]), usableJson];
    const owners = new Map<
      string,
      { collection: string; chunk: string; embedded: boolean }
    >();
    const pendingProofs: Array<{
      ownerKey: string;
      proofKey: string;
      mirrorHash: string;
      seq: number;
      title: string | null;
      model: string;
      inputHash: string;
    }> = [];
    const neededChunks = new Map<string, [string, number]>();
    const PROOF_TEXT_BATCH_SIZE = 512;
    const fetchChunkTexts = db.query<
      { mirror_hash: string; seq: number; text: string },
      [string]
    >(`
      WITH req AS (
        SELECT
          json_extract(value, '$[0]') AS mirror_hash,
          json_extract(value, '$[1]') AS seq
        FROM json_each(?)
      )
      SELECT c.mirror_hash, c.seq, c.text
      FROM req r
      JOIN content_chunks c ON c.mirror_hash = r.mirror_hash AND c.seq = r.seq
    `);
    const flushPendingProofs = (): void => {
      if (pendingProofs.length === 0) return;
      const textByChunk = new Map<string, string>();
      const chunkEntries = [...neededChunks.values()];
      for (const row of fetchChunkTexts.all(JSON.stringify(chunkEntries))) {
        textByChunk.set(`${row.mirror_hash}\0${row.seq}`, row.text);
      }
      for (const item of pendingProofs) {
        const owner = owners.get(item.ownerKey);
        if (!owner) continue;
        let valid = proofs.get(item.proofKey);
        if (valid === undefined) {
          const text = textByChunk.get(`${item.mirrorHash}\0${item.seq}`);
          valid =
            text !== undefined &&
            item.inputHash ===
              embeddingInputHash(
                formatDocForEmbedding(text, item.title ?? undefined, item.model)
              );
          proofs.set(item.proofKey, valid);
        }
        if (valid) owner.embedded = true;
      }
      pendingProofs.length = 0;
      neededChunks.clear();
    };
    try {
      for (const row of statement.iterate(...statementParams)) {
        const ownerKey = `${row.document_id}:${row.seq}`;
        let owner = owners.get(ownerKey);
        if (!owner) {
          owner = {
            collection: row.collection,
            chunk: `${row.mirror_hash}\0${row.seq}`,
            embedded: false,
          };
          owners.set(ownerKey, owner);
        }
        if (owner.embedded) continue;
        if (row.legacy_embedded) {
          owner.embedded = true;
          continue;
        }
        const partition = row.partition_id
          ? usablePartitions.get(row.partition_id)
          : undefined;
        if (
          !partition ||
          row.input_hash === null ||
          row.embedding_bytes !==
            partition.dimensions * Float32Array.BYTES_PER_ELEMENT
        ) {
          continue;
        }
        const pKey = vectorProofKey(
          partition.model,
          row.document_id,
          row.mirror_hash,
          row.seq,
          row.input_hash
        );
        const cached = proofs.get(pKey);
        if (cached !== undefined) {
          if (cached) owner.embedded = true;
          continue;
        }
        pendingProofs.push({
          ownerKey,
          proofKey: pKey,
          mirrorHash: row.mirror_hash,
          seq: row.seq,
          title: row.title,
          model: partition.model,
          inputHash: row.input_hash,
        });
        const chunkKey = `${row.mirror_hash}\0${row.seq}`;
        if (!neededChunks.has(chunkKey)) {
          neededChunks.set(chunkKey, [row.mirror_hash, row.seq]);
        }
        if (
          neededChunks.size >= PROOF_TEXT_BATCH_SIZE ||
          pendingProofs.length >= PROOF_TEXT_BATCH_SIZE
        ) {
          flushPendingProofs();
        }
      }
    } finally {
      statement.finalize();
    }
    flushPendingProofs();
    const collections = new Map<string, Map<string, boolean>>();
    let backlog = 0;
    for (const owner of owners.values()) {
      if (!owner.embedded) backlog++;
      let chunks = collections.get(owner.collection);
      if (!chunks) {
        chunks = new Map();
        collections.set(owner.collection, chunks);
      }
      // Distinct collection chunks are ready only when every active owner is.
      chunks.set(
        owner.chunk,
        (chunks.get(owner.chunk) ?? true) && owner.embedded
      );
    }
    const embeddedByCollection = new Map<string, number>();
    for (const [collection, chunks] of collections) {
      let count = 0;
      for (const embedded of chunks.values()) if (embedded) count++;
      embeddedByCollection.set(collection, count);
    }
    return { backlog, embeddedByCollection };
  })();
}

const MIN_PARTITION_PREFIX = 8;

type DropResult =
  | { ok: true; partition: VectorPartitionStatus }
  | { ok: false; error: string };

/**
 * Remove an abandoned shadow partition (legacy included) or a replaced active one
 * that this caller's retrieval does not use, with its vectors, owners and
 * verdicts. Status prints its hint for exactly the same `droppable` partitions.
 */
export async function dropVectorPartition(
  db: Database,
  idPrefix: string
): Promise<DropResult> {
  if (idPrefix.length < MIN_PARTITION_PREFIX)
    return {
      ok: false,
      error: `Give at least ${MIN_PARTITION_PREFIX} characters of the partition id (see \`gno status\`)`,
    };
  const vecLoaded = await loadSqliteVec(db);
  return db
    .transaction((): DropResult => {
      const matches = listVectorPartitions(db).filter((p) =>
        p.id.startsWith(idPrefix)
      );
      const [partition] = matches;
      if (!partition || matches.length > 1)
        return {
          ok: false,
          error: matches.length
            ? `Partition id prefix ${idPrefix} is ambiguous`
            : `No vector partition ${idPrefix}`,
        };
      if (!partition.droppable)
        return {
          ok: false,
          error: partition.retrieval
            ? `Refusing to drop partition ${partition.id.slice(0, 12)}: this runtime's retrieval uses it`
            : `Refusing to drop active partition ${partition.id.slice(0, 12)}: other runtimes may read it, or it awaits its one-time re-key`,
        };
      const table = `vec_v1_${partition.id}`;
      const v2Table = `vec_v2_${partition.id}`;
      if (
        !vecLoaded &&
        (db.query("SELECT 1 FROM sqlite_master WHERE name = ?").get(table) ||
          db.query("SELECT 1 FROM sqlite_master WHERE name = ?").get(v2Table))
      )
        return {
          ok: false,
          error:
            "sqlite-vec is unavailable; cannot drop the vector index table",
        };
      for (const statement of [
        "DELETE FROM vector_owners WHERE partition_id = ?",
        "DELETE FROM vector_variants WHERE partition_id = ?",
        "DELETE FROM vector_runtime_verdicts WHERE partition_id = ?",
        "DELETE FROM vector_partitions WHERE partition_id = ?",
        `DELETE FROM schema_meta WHERE key GLOB '${SELECTED_VECTOR_PARTITION_PREFIX}*' AND value = ?`,
      ])
        db.run(statement, [partition.id]);
      // The owner deletes above queued GC candidates for a partition that is gone.
      if (
        db
          .query(
            "SELECT 1 FROM sqlite_master WHERE name = 'vector_gc_candidates'"
          )
          .get()
      )
        db.run("DELETE FROM vector_gc_candidates WHERE partition_id = ?", [
          partition.id,
        ]);
      db.exec(`DROP TABLE IF EXISTS ${table}`);
      dropV2PartitionMirrorInTx(db, partition.id);
      return { ok: true, partition };
    })
    .immediate();
}
