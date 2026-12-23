import type { Database } from "bun:sqlite";

import type { EmbeddingPort } from "../llm/types";
/**
 * Shared embedding backlog processor.
 * Used by CLI embed, Web scheduler, and MCP tools.
 *
 * @module src/embed/backlog
 */
import type { StoreResult } from "../store/types";
import type {
  BacklogItem,
  VectorIndexPort,
  VectorStatsPort,
} from "../store/vector";
import type { VectorVariantStore } from "../store/vector/variants";
import type { EmbedBatchSizer } from "./batch-sizing";
import type { AcquireWriteTurn } from "./retry";

import { isHttpModelUri } from "../llm/httpEmbedding";
import {
  assertInferenceActive,
  isBackgroundInference,
  withInferencePage,
} from "../llm/inference-scope";
import { formatDocForEmbedding } from "../pipeline/contextual";
import { err, ok } from "../store/types";
import {
  embeddingPartitionIdentity,
  recordReferenceRuntime,
  resolveRuntimePartition,
} from "../store/vector/runtime-compat";
import { getVectorStatsDatabase } from "../store/vector/stats";
import { createVectorVariantStore } from "../store/vector/variants";
import { createEmbedBatchSizer, embedTextsSized } from "./batch-sizing";
import { getEmbeddingFingerprint } from "./fingerprint";
import { formatEstimate } from "./rate-report";
import {
  chunkRetryKey,
  embedAndStoreBatch,
  inWriteTurn,
  MAX_EMBED_CHUNK_ATTEMPTS,
} from "./retry";
import { embedVariantBacklog } from "./variant-backlog";
import {
  embedWithSources,
  type VectorSourceDeps,
  type VectorSourceReceipt,
} from "./vector-sources";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface EmbedBacklogDeps {
  statsPort: VectorStatsPort;
  embedPort: EmbeddingPort;
  vectorIndex: VectorIndexPort;
  collection?: string;
  modelUri: string;
  batchSize?: number;
  force?: boolean;
  onProgress?: (embedded: number, errors: number) => void;
  variantStore?: VectorVariantStore;
  /** Recheck the effective runtime identity after asynchronous inference. */
  identityStillCurrent?: () => boolean;
  /**
   * Write gate for callers that do not already hold the shared writer lease
   * (the resident scheduler): taken around each page's writes and released
   * after. null means another writer holds it; the pass stops as deferred.
   */
  acquireWriteTurn?: AcquireWriteTurn;
  /**
   * Write gate for automatic vector GC only, for callers whose embedding
   * writes take no lease (the SDK): null defers GC. Absent, GC runs under
   * acquireWriteTurn (the resident) or the caller's own lease (the CLI).
   */
  acquireGcTurn?: AcquireWriteTurn;
  /** Explicit confirmation to build a separate vector partition (never implied by --yes). */
  allowNewPartition?: boolean;
  /**
   * Bounded run (verified variant passes): stop at the first batch boundary
   * at or past either limit. Chunks count every owner attempted, embedded or
   * failed; seconds run from the start of the pass.
   */
  limits?: EmbedRunLimits;
  /** Set by `prepareEmbeddingBacklog` for local models: sizes each batch. */
  sizer?: EmbedBatchSizer;
  /** Machines and files that may already have the vectors (local models only). */
  sources?: VectorSourceDeps;
}

export interface EmbedRunLimits {
  maxChunks?: number;
  maxSeconds?: number;
  /**
   * Pending owners in scope when the pass started, for callers that hold the
   * write lease for the whole pass (the CLI): the stop classification then
   * uses this count minus committed owners instead of probing the backlog.
   */
  pendingAtStart?: number;
  /**
   * Chunks already sent to the provider for this run before the embedding
   * loop (runtime verification). They count toward `maxChunks`; the run
   * still embeds its first batch, so it always progresses.
   */
  spent?: number;
}

export interface EmbedBacklogResult {
  embedded: number;
  errors: number;
  /**
   * Chunks whose persistence failed after SQLITE_BUSY/SQLITE_LOCKED retries.
   * Distinct from `errors` (embedding-provider failures). Default 0.
   */
  contentionErrors?: number;
  /** Error message if vec index sync failed (embeddings stored, but search may be stale) */
  syncError?: string;
  /** The pass stopped early because another writer held the write gate. */
  deferred?: boolean;
  /**
   * The pass stopped at a batch boundary because a `limits` bound was reached
   * while owners were still pending. Activation is skipped, as for any
   * incomplete pass; committed batches stay.
   */
  stopped?: "limit";
  /** The pass ended early because the runtime identity changed; work may remain. */
  incomplete?: boolean;
  /** Automatic vector GC at the end of the pass, when it examined candidates. */
  vectorGc?: { variants: number; bytes: number; remaining: boolean };
  /** Automatic vector GC failed; the pass's embeddings are unaffected. */
  vectorGcError?: string;
  /** Chunks whose vector came from a source; not part of `embedded`. */
  fetched?: number;
  /** One entry per source asked in this pass. */
  sources?: VectorSourceReceipt[];
}

interface Cursor {
  mirrorHash: string;
  seq: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Process embedding backlog in batches.
 * Cursor-based pagination, batch embedding, vector storage.
 */
export async function embedBacklog(
  deps: EmbedBacklogDeps
): Promise<StoreResult<EmbedBacklogResult>> {
  assertInferenceActive();
  if (deps.acquireWriteTurn && !deps.variantStore) {
    // Model loading stays outside the write turn; preparation's partition
    // writes below take one like every other background write.
    const initialized = await deps.embedPort.init();
    if (!initialized.ok) return err("INTERNAL", initialized.error.message);
  }
  const turn = await inWriteTurn(deps.acquireWriteTurn, () =>
    prepareEmbeddingBacklog(deps)
  );
  if (turn.deferred)
    return ok({ embedded: 0, errors: 0, contentionErrors: 0, deferred: true });
  const prepared = turn.value;
  if (!prepared.ok) return prepared;
  deps = prepared.value;
  if (deps.variantStore)
    return deps.sources?.list.length && !isHttpModelUri(deps.modelUri)
      ? embedWithSources(deps, deps.variantStore)
      : embedVariantBacklog(deps, deps.variantStore);
  const { statsPort, embedPort, vectorIndex, modelUri, collection } = deps;
  const background = isBackgroundInference();
  const batchSize = background
    ? Math.min(deps.batchSize ?? 32, 32)
    : (deps.batchSize ?? 64);
  const embedFingerprint = getEmbeddingFingerprint({
    modelUri,
    dimensions: vectorIndex.dimensions,
  });

  let embedded = 0;
  let errors = 0;
  let contentionErrors = 0;
  let cursor: Cursor | undefined;
  const retryQueue = new Map<string, { item: BacklogItem; attempts: number }>();

  const enqueueRetryItems = (items: BacklogItem[], attempts: number): void => {
    for (const item of items) {
      assertInferenceActive();
      const key = chunkRetryKey(item);
      const existing = retryQueue.get(key);
      retryQueue.set(key, {
        item,
        attempts: Math.max(existing?.attempts ?? 0, attempts),
      });
    }
  };

  const drainRetryQueue = async (): Promise<number> => {
    if (retryQueue.size === 0) {
      return 0;
    }

    let retryEmbedded = 0;
    const entries = [...retryQueue.values()].filter(
      (entry) => entry.attempts < MAX_EMBED_CHUNK_ATTEMPTS
    );

    for (let idx = 0; idx < entries.length; idx += batchSize) {
      assertInferenceActive();
      const slice = entries.slice(idx, idx + batchSize);
      for (const entry of slice) {
        assertInferenceActive();
        retryQueue.delete(chunkRetryKey(entry.item));
        entry.attempts += 1;
      }

      const retryResult = await embedAndStoreBatch({
        embedPort,
        vectorIndex,
        items: slice.map((entry) => entry.item),
        modelUri,
        embedFingerprint,
        identityStillCurrent: deps.identityStillCurrent,
        statsPort,
      });

      embedded += retryResult.embedded;
      errors += retryResult.errors;
      contentionErrors += retryResult.contentionErrors;
      retryEmbedded += retryResult.embedded;

      const retryByKey = new Set(
        retryResult.retryItems.map((item) => chunkRetryKey(item))
      );
      for (const entry of slice) {
        assertInferenceActive();
        if (!retryByKey.has(chunkRetryKey(entry.item))) {
          continue;
        }
        if (entry.attempts >= MAX_EMBED_CHUNK_ATTEMPTS) {
          errors += 1;
        } else {
          retryQueue.set(chunkRetryKey(entry.item), entry);
        }
      }
    }

    return retryEmbedded;
  };

  try {
    const httpConcurrency =
      !background && !deps.acquireWriteTurn && isHttpModelUri(modelUri) ? 3 : 1;

    if (httpConcurrency > 1) {
      type InFlightBatch = Promise<
        Awaited<ReturnType<typeof embedAndStoreBatch>>
      >;
      const inFlight: InFlightBatch[] = [];
      let exhausted = false;

      const fillHttpWindow = async (): Promise<
        StoreResult<EmbedBacklogResult> | undefined
      > => {
        while (!exhausted && inFlight.length < httpConcurrency) {
          assertInferenceActive();
          const batchResult = await statsPort.getBacklog(
            modelUri,
            embedFingerprint,
            {
              limit: batchSize,
              after: cursor,
              collection,
            }
          );
          if (!batchResult.ok) {
            return err("QUERY_FAILED", batchResult.error.message);
          }
          const batch = batchResult.value;
          if (batch.length === 0) {
            exhausted = true;
            return undefined;
          }
          const lastItem = batch.at(-1);
          if (lastItem) {
            cursor = { mirrorHash: lastItem.mirrorHash, seq: lastItem.seq };
          }
          inFlight.push(
            embedAndStoreBatch({
              embedPort,
              vectorIndex,
              items: batch,
              modelUri,
              embedFingerprint,
              identityStillCurrent: deps.identityStillCurrent,
              statsPort,
            })
          );
        }
        return undefined;
      };

      const fillErr = await fillHttpWindow();
      if (fillErr) {
        await Promise.allSettled(inFlight);
        return fillErr;
      }

      while (inFlight.length > 0) {
        const nextPromise = inFlight.shift()!;
        const batchStoreResult = await nextPromise;
        if (batchStoreResult.deferred) {
          await Promise.allSettled(inFlight);
          return ok({ embedded, errors, contentionErrors, deferred: true });
        }
        const beforeEmbedded = embedded;
        embedded += batchStoreResult.embedded;
        errors += batchStoreResult.errors;
        contentionErrors += batchStoreResult.contentionErrors;
        enqueueRetryItems(batchStoreResult.retryItems, 1);
        deps.onProgress?.(embedded, errors);
        if (embedded > beforeEmbedded && retryQueue.size > 0) {
          await drainRetryQueue();
        }
        const nextErr = await fillHttpWindow();
        if (nextErr) {
          await Promise.allSettled(inFlight);
          return nextErr;
        }
      }
    } else {
      while (true) {
        assertInferenceActive();
        // Get next batch using seek pagination
        const batchResult = await statsPort.getBacklog(
          modelUri,
          embedFingerprint,
          {
            limit: batchSize,
            after: cursor,
            collection,
          }
        );

        if (!batchResult.ok) {
          return err("QUERY_FAILED", batchResult.error.message);
        }

        const batch = batchResult.value;
        if (batch.length === 0) {
          break;
        }

        // Advance cursor (even on failure, to avoid infinite loops)
        const lastItem = batch.at(-1);
        if (lastItem) {
          cursor = { mirrorHash: lastItem.mirrorHash, seq: lastItem.seq };
        }

        const beforeEmbedded = embedded;
        const storePage = () =>
          embedAndStoreBatch({
            embedPort,
            vectorIndex,
            items: batch,
            modelUri,
            embedFingerprint,
            identityStillCurrent: deps.identityStillCurrent,
            statsPort,
            acquireWriteTurn: deps.acquireWriteTurn,
          });
        const batchStoreResult = background
          ? await withInferencePage(storePage)
          : await storePage();
        if (!batchStoreResult) {
          // Past its deadline: this page stays pending for the next pass.
          errors += batch.length;
          deps.onProgress?.(embedded, errors);
          await Bun.sleep(0);
          continue;
        }
        if (batchStoreResult.deferred)
          return ok({ embedded, errors, contentionErrors, deferred: true });
        embedded += batchStoreResult.embedded;
        errors += batchStoreResult.errors;
        contentionErrors += batchStoreResult.contentionErrors;
        if (background) {
          errors += batchStoreResult.retryItems.length;
          deps.onProgress?.(embedded, errors);
          // Each cursor page is a turn. Failed early pages cannot starve later work.
          await Bun.sleep(0);
          if (deps.identityStillCurrent && !deps.identityStillCurrent()) break;
          continue;
        }
        enqueueRetryItems(batchStoreResult.retryItems, 1);

        if (embedded > beforeEmbedded) {
          await drainRetryQueue();
        }
      }
    }

    await drainRetryQueue();

    // Sync vec index once at end if any vec0 writes failed
    let syncError: string | undefined;
    if (vectorIndex.vecDirty) {
      const turn = await inWriteTurn(deps.acquireWriteTurn, () =>
        vectorIndex.syncVecIndex()
      );
      if (turn.deferred)
        return ok({ embedded, errors, contentionErrors, deferred: true });
      const syncResult = turn.value;
      if (syncResult.ok) {
        const { added, removed } = syncResult.value;
        if (added > 0 || removed > 0) {
          console.log(`[vec] Synced index: +${added} -${removed}`);
        }
        vectorIndex.vecDirty = false;
      } else {
        syncError = syncResult.error.message;
        console.warn(`[vec] Sync failed: ${syncError}`);
      }
    }

    assertInferenceActive();
    return ok({ embedded, errors, contentionErrors, syncError });
  } catch (e) {
    return err(
      "INTERNAL",
      `Embedding failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
}

/** Time this port on a few current chunks when no compatibility sample ran. */
async function measureEmbedRate(
  db: Database,
  port: EmbeddingPort,
  sizer: EmbedBatchSizer | undefined
): Promise<number | undefined> {
  const inputs = db
    .query<{ text: string; title: string | null }, []>(`
      SELECT c.text, d.title FROM documents d
      JOIN content_chunks c ON c.mirror_hash = d.mirror_hash
      WHERE d.active = 1 ORDER BY d.id, c.seq LIMIT 8
    `)
    .all()
    .map((row) =>
      formatDocForEmbedding(row.text, row.title ?? undefined, port.modelUri)
    );
  if (!inputs.length) return undefined;
  const startedAt = performance.now();
  if (sizer) {
    await embedTextsSized(port, inputs, sizer);
    const measured = sizer.measured;
    return measured && measured.ms / measured.chunks;
  }
  const result = await port.embedBatch(inputs);
  return result.ok
    ? (performance.now() - startedAt) / inputs.length
    : undefined;
}

/** R3: a fork names itself, its full size and a measured estimate before it runs. */
async function separatePartitionMessage(
  db: Database,
  port: EmbeddingPort,
  reason: string,
  msPerChunk: number | undefined,
  sizer: EmbedBatchSizer | undefined
): Promise<string> {
  const chunks = db
    .query<{ count: number }, []>(`
      SELECT count(*) AS count FROM documents d
      JOIN content_chunks c ON c.mirror_hash = d.mirror_hash WHERE d.active = 1
    `)
    .get()!.count;
  const rate = msPerChunk ?? (await measureEmbedRate(db, port, sizer));
  const estimate =
    rate === undefined
      ? "no estimate: embedding could not be timed"
      : `estimated ${formatEstimate(rate * chunks)} at the measured ${Math.round(rate)} ms per chunk`;
  return `Embedding would build a separate vector partition (${reason}). It re-embeds all ${chunks} chunks (${estimate}). Confirm with \`gno embed --new-partition\`; --yes alone does not confirm.`;
}

/** Resolve authority before counts, dry runs, forced work, or early returns. */
export async function prepareEmbeddingBacklog(
  deps: EmbedBacklogDeps
): Promise<StoreResult<EmbedBacklogDeps>> {
  if (deps.variantStore) return ok(deps);
  const db = getVectorStatsDatabase(deps.statsPort);
  if (db) {
    try {
      const initialized = await deps.embedPort.init();
      if (!initialized.ok) return err("INTERNAL", initialized.error.message);
      const identity = deps.embedPort.getIdentity?.();
      const primary = embeddingPartitionIdentity(deps.embedPort);
      if (identity && primary) {
        const identitySnapshot = JSON.stringify(identity);
        const dimensions = primary.dimensions;
        const sizer = await createEmbedBatchSizer(deps.embedPort);
        const resolved = await resolveRuntimePartition(
          db,
          deps.embedPort,
          primary,
          sizer
        );
        if (resolved.blocked && !deps.allowNewPartition)
          return err(
            "VECTOR_PARTITION_FORK",
            await separatePartitionMessage(
              db,
              deps.embedPort,
              resolved.blocked.reason,
              resolved.msPerChunk,
              sizer
            )
          );
        const variantStore = await createVectorVariantStore(
          db,
          resolved.blocked?.separate ?? resolved.identity,
          identity.runtimeLabel
        );
        if (resolved.blocked || resolved.verdict === "unverified") {
          // Vectors without a current owner cannot be measured; they must not
          // survive to be reused by the runtime that becomes the reference.
          variantStore.collectGarbage();
          recordReferenceRuntime(db, variantStore.partitionId, identity);
        }
        variantStore.selectForEmbedding();
        return ok({
          ...deps,
          variantStore,
          sizer,
          identityStillCurrent: () =>
            (deps.identityStillCurrent?.() ?? true) &&
            deps.embedPort.modelUri === deps.modelUri &&
            deps.embedPort.dimensions() === dimensions &&
            JSON.stringify(deps.embedPort.getIdentity?.()) === identitySnapshot,
        });
      }
      // Unverified/HTTP ports retain legacy behavior until variant authority exists.
      if (
        db
          .query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vector_partitions'"
          )
          .get() &&
        db
          .query(
            "SELECT 1 FROM vector_partitions WHERE model = ? AND state = ? AND activated_epoch IS NOT NULL LIMIT 1"
          )
          .get(deps.modelUri, "active")
      ) {
        return err(
          "INVALID_INPUT",
          "Effective embedding identity unavailable after variant activation"
        );
      }
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : String(cause)
      );
    }
  }
  return ok(deps);
}
