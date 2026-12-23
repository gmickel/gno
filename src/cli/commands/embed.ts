/**
 * gno embed command implementation.
 * Batch embed chunks into vector storage.
 *
 * @module src/cli/commands/embed
 */

import type { Database } from "bun:sqlite";

// node:readline/promises is the platform line-input API; Bun has no equivalent
import { createInterface } from "node:readline/promises";

import type { EmbedRunLimits } from "../../embed/backlog";
import type { EmbeddingPort } from "../../llm/types";
import type { StoreResult } from "../../store/types";

import { getIndexDbPath } from "../../app/constants";
import {
  type Config,
  getConfigPaths,
  isInitialized,
  loadConfig,
} from "../../config";
import {
  type CliWriteLeaseOptions,
  type WriteLeaseContention,
  withCliWriteLease,
} from "../../core/write-lease";
import { embedBacklog, prepareEmbeddingBacklog } from "../../embed/backlog";
import { meterEmbeddingPort } from "../../embed/batch";
import { getEmbeddingFingerprint } from "../../embed/fingerprint";
import {
  formatEmbedProgress,
  sharedGpuSuggestion,
} from "../../embed/rate-report";
import { readEmbedRates } from "../../embed/rate-store";
import {
  compareChunkCursor,
  isChunkCursor,
  readResumeCursor,
  resumeCursorKey,
  writeResumeCursor,
} from "../../embed/resume-cursor";
import {
  addUniqueSamples,
  chunkRetryKey,
  embedAndStoreBatch,
  MAX_EMBED_CHUNK_ATTEMPTS,
  type EmbedStoreBatchResult,
} from "../../embed/retry";
import {
  findInterruptedStage,
  formatInterruptedStage,
  type InterruptedStage,
  markIndexStageFinished,
  markIndexStageRunning,
  readIndexStageState,
} from "../../embed/stage-state";
import { countVariantBacklog } from "../../embed/variant-plan";
import {
  formatSourceReceipt,
  resolveVectorSources,
  type VectorSourceReceipt,
} from "../../embed/vector-sources";
import { isHttpModelUri } from "../../llm/httpEmbedding";
import { LlmAdapter } from "../../llm/nodeLlamaCpp/adapter";
import { resolveDownloadPolicy } from "../../llm/policy";
import { resolveModelUri } from "../../llm/registry";
import { SqliteAdapter } from "../../store/sqlite/adapter";
import { err, ok } from "../../store/types";
import {
  type BacklogItem,
  createVectorIndexPort,
  createVectorStatsPort,
  type VectorIndexPort,
  type VectorStatsPort,
} from "../../store/vector";
import { CliError } from "../errors";
import { getGlobals } from "../globals";
import {
  createProgressRenderer,
  createThrottledProgressRenderer,
} from "../progress";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface EmbedOptions extends CliWriteLeaseOptions {
  /** Override config path */
  configPath?: string;
  /** Index name */
  indexName?: string;
  /** Restrict embedding work to a single collection */
  collection?: string;
  /** Override model URI */
  model?: string;
  /** Batch size for embedding */
  batchSize?: number;
  /** Re-embed all chunks (not just backlog) */
  force?: boolean;
  /** Show what would be done without embedding */
  dryRun?: boolean;
  /** Stop after the batch that reaches this many attempted chunks */
  maxChunks?: number;
  /** Stop after the batch that reaches this many seconds of embedding */
  maxSeconds?: number;
  /** Asked for vectors first, instead of `embedSources` ("none": no source) */
  from?: string[];
  /** Store what the sources have and leave the rest pending */
  fetchOnly?: boolean;
  /** Skip confirmation prompts (never confirms a separate vector partition) */
  yes?: boolean;
  /** Explicitly confirm building a separate vector partition */
  newPartition?: boolean;
  /** Output as JSON */
  json?: boolean;
  /** Verbose error logging */
  verbose?: boolean;
  /** Use cached models only (also used by the standalone setup worker). */
  offline?: boolean;
  /**
   * Resume preamble already handled by the caller (`gno index`). When set
   * (including `null`), embed() neither re-detects an interrupted stage nor
   * prints its own preamble; the value is echoed in the result.
   */
  resumedFrom?: InterruptedStage | null;
}

export type EmbedResult = (
  | {
      success: true;
      embedded: number;
      errors: number;
      /** Chunks deferred by SQLITE_BUSY/LOCKED after retries (fn-127 R6). */
      contentionErrors: number;
      duration: number;
      model: string;
      searchAvailable: boolean;
      errorSamples?: string[];
      suggestion?: string;
      syncError?: string;
      /** Chunks still pending for the scope after this run (not set for dry runs). */
      remaining?: number;
      /** Set when `--max-chunks`/`--max-seconds` ended the run with work pending. */
      stopped?: "limit";
      /** The run ended early because the embedding runtime changed. */
      incomplete?: boolean;
      /** Automatic vector GC failed; the run's embeddings are unaffected. */
      vectorGcError?: string;
      /** Chunks whose vector came from a source; not part of `embedded`. */
      fetched?: number;
      /** One entry per source asked in this run. */
      sources?: VectorSourceReceipt[];
      /** Measured speed of a local model in this run and what is left at it. */
      speed?: {
        backend: string;
        chunksPerSecond: number;
        estimatedSeconds: number;
      };
    }
  | { success: false; error: string; contention?: WriteLeaseContention }
) & {
  /** Stage a previous run left `running` (fn-132 R4); null when none. */
  resumedFrom?: InterruptedStage | null;
};

/**
 * Stage outcome for the persisted marker and the `gno index` receipt: the
 * embed stage completed only when every chunk it attempted was stored.
 */
export function embedStageOutcome(result: EmbedResult): "completed" | "failed" {
  if (!result.success) {
    return "failed";
  }
  return result.errors === 0 && !result.syncError ? "completed" : "failed";
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs.toFixed(0)}s`;
}

function isDisposedBatchError(message: string): boolean {
  return message.toLowerCase().includes("object is disposed");
}

interface BatchContext {
  db: import("bun:sqlite").Database;
  stats: VectorStatsPort;
  embedPort: EmbeddingPort;
  vectorIndex: VectorIndexPort;
  modelUri: string;
  collection?: string;
  batchSize: number;
  force: boolean;
  showProgress: boolean;
  totalToEmbed: number;
  verbose: boolean;
  recreateEmbedPort?: () => Promise<
    { ok: true; value: EmbeddingPort } | { ok: false; error: string }
  >;
  limits?: EmbedRunLimits;
}

type BatchResult =
  | {
      ok: true;
      embedded: number;
      errors: number;
      contentionErrors: number;
      duration: number;
      errorSamples: string[];
      suggestion?: string;
      stopped?: "limit";
    }
  | { ok: false; error: string };

interface Cursor {
  mirrorHash: string;
  seq: number;
}

async function processBatches(ctx: BatchContext): Promise<BatchResult> {
  // Monotonic: a wall-clock adjustment cannot shorten or negate the run.
  const startTime = performance.now();
  let embedded = 0;
  let errors = 0;
  let contentionErrors = 0;
  const errorSamples: string[] = [];
  let suggestion: string | undefined;
  let cursor: Cursor | undefined;
  let stopped: "limit" | undefined;
  // Chunks charged against --max-chunks: every chunk submitted to the
  // provider, so a disposed-port retry and adaptive recovery resubmissions
  // count. Charged at batch boundaries, where the limit is checked.
  let attempted = ctx.limits?.spent ?? 0;
  let batchesStarted = 0;
  const onSubmit = (texts: number): void => {
    attempted += texts;
  };
  const limitReached = (): boolean =>
    runLimitReached(ctx.limits, attempted, startTime);
  const resumeKey = resumeCursorKey(
    `legacy:${ctx.force ? "force:" : ""}${ctx.modelUri}`,
    ctx.collection
  );
  // A bounded run resumes after the previous slice and wraps to the start,
  // so chunks that keep failing stay pending without blocking later ones.
  const resumeFrom = ctx.limits
    ? readResumeCursor(ctx.db, resumeKey, isChunkCursor)
    : undefined;
  let wrapped = !resumeFrom;
  cursor = resumeFrom;
  const retryQueue = new Map<string, { item: BacklogItem; attempts: number }>();
  const embedFingerprint = getEmbeddingFingerprint({
    modelUri: ctx.modelUri,
    dimensions: ctx.vectorIndex.dimensions,
  });

  const pushErrorSamples = (samples: string[]): void => {
    addUniqueSamples(errorSamples, samples);
  };

  const enqueueRetryItems = (items: BacklogItem[], attempts: number): void => {
    for (const item of items) {
      const key = chunkRetryKey(item);
      const existing = retryQueue.get(key);
      retryQueue.set(key, {
        item,
        attempts: Math.max(existing?.attempts ?? 0, attempts),
      });
    }
  };

  const writeBatchDiagnostics = (
    batch: BacklogItem[],
    result: EmbedStoreBatchResult
  ): void => {
    if (ctx.verbose && result.batchFailed) {
      const titles = batch
        .slice(0, 3)
        .map((item) => item.title ?? item.mirrorHash.slice(0, 8))
        .join(", ");
      process.stderr.write(
        `\n[embed] Batch fallback (${batch.length} chunks: ${titles}${batch.length > 3 ? "..." : ""}): ${result.batchError ?? "unknown batch error"}\n`
      );
    }
    if (ctx.verbose && result.errorSamples.length > 0) {
      for (const sample of result.errorSamples) {
        process.stderr.write(`\n[embed] Sample failure: ${sample}\n`);
      }
    }
  };

  const processStoreBatch = async (
    batch: BacklogItem[]
  ): Promise<EmbedStoreBatchResult> => {
    let result = await embedAndStoreBatch({
      embedPort: ctx.embedPort,
      vectorIndex: ctx.vectorIndex,
      items: batch,
      modelUri: ctx.modelUri,
      embedFingerprint,
      onSubmit,
    });

    if (
      ctx.recreateEmbedPort &&
      result.retryItems.length === batch.length &&
      result.batchError &&
      isDisposedBatchError(result.batchError)
    ) {
      if (ctx.verbose) {
        process.stderr.write(
          "\n[embed] Embedding port disposed; recreating model/contexts and retrying batch once\n"
        );
      }
      const recreated = await ctx.recreateEmbedPort();
      if (recreated.ok) {
        ctx.embedPort = recreated.value;
        result = await embedAndStoreBatch({
          embedPort: ctx.embedPort,
          vectorIndex: ctx.vectorIndex,
          items: batch,
          modelUri: ctx.modelUri,
          embedFingerprint,
          onSubmit,
        });
        if (ctx.verbose && result.embedded > 0) {
          process.stderr.write("\n[embed] Retry after port reset succeeded\n");
        }
      }
    }

    return result;
  };

  const renderProgress = (): void => {
    if (!ctx.showProgress) {
      return;
    }
    const embeddedDisplay = Math.min(embedded, ctx.totalToEmbed);
    const completed = Math.min(embedded + errors, ctx.totalToEmbed);
    const pct = (completed / ctx.totalToEmbed) * 100;
    const elapsed = (performance.now() - startTime) / 1000;
    const rate = embedded / Math.max(elapsed, 0.001);
    const eta =
      Math.max(0, ctx.totalToEmbed - completed) / Math.max(rate, 0.001);
    process.stdout.write(
      `\rEmbedding: ${embeddedDisplay.toLocaleString()}/${ctx.totalToEmbed.toLocaleString()} (${pct.toFixed(1)}%) | ${rate.toFixed(1)} chunks/s | ETA ${formatDuration(eta)}`
    );
  };

  const drainRetryQueue = async (): Promise<number> => {
    if (retryQueue.size === 0) {
      return 0;
    }
    let retryEmbedded = 0;
    const entries = [...retryQueue.values()].filter(
      (entry) => entry.attempts < MAX_EMBED_CHUNK_ATTEMPTS
    );
    for (let idx = 0; idx < entries.length; idx += ctx.batchSize) {
      // Retries count against the run limits; the rest stay queued.
      if (limitReached()) break;
      const slice = entries.slice(idx, idx + ctx.batchSize);
      for (const entry of slice) {
        retryQueue.delete(chunkRetryKey(entry.item));
        entry.attempts += 1;
      }

      const retryResult = await processStoreBatch(
        slice.map((entry) => entry.item)
      );
      writeBatchDiagnostics(
        slice.map((entry) => entry.item),
        retryResult
      );
      pushErrorSamples(retryResult.errorSamples);
      suggestion ||= retryResult.suggestion;
      embedded += retryResult.embedded;
      errors += retryResult.errors;
      contentionErrors += retryResult.contentionErrors;
      retryEmbedded += retryResult.embedded;

      const retryByKey = new Set(
        retryResult.retryItems.map((item) => chunkRetryKey(item))
      );
      for (const entry of slice) {
        if (!retryByKey.has(chunkRetryKey(entry.item))) {
          continue;
        }
        if (entry.attempts >= MAX_EMBED_CHUNK_ATTEMPTS) {
          errors += 1;
        } else {
          retryQueue.set(chunkRetryKey(entry.item), entry);
        }
      }
      renderProgress();
    }
    return retryEmbedded;
  };

  while (embedded + errors < ctx.totalToEmbed) {
    // Get next batch using seek pagination (cursor-based)
    const fetched = ctx.force
      ? await getActiveChunks(ctx.db, ctx.batchSize, cursor, ctx.collection)
      : await ctx.stats.getBacklog(ctx.modelUri, embedFingerprint, {
          limit: ctx.batchSize,
          after: cursor,
          collection: ctx.collection,
        });

    if (!fetched.ok) {
      return { ok: false, error: fetched.error.message };
    }

    // After wrapping, a bounded run stops where it started.
    const batch =
      wrapped && resumeFrom
        ? fetched.value.filter(
            (item) => compareChunkCursor(item, resumeFrom) <= 0
          )
        : fetched.value;
    if (batch.length === 0) {
      if (wrapped) break;
      wrapped = true;
      cursor = undefined;
      continue;
    }

    // Time can run out while the batch is fetched: stop before inference,
    // keeping this batch eligible for the next run (the cursor stays put).
    // Every run processes at least one batch, even one that submits nothing
    // or follows a runtime verification that spent the budget, so bounded
    // runs always progress.
    if (batchesStarted > 0 && limitReached()) {
      stopped = "limit";
      break;
    }
    batchesStarted += 1;

    // Advance cursor to last item (even on failure, to avoid infinite loops)
    const lastItem = batch.at(-1);
    if (lastItem) {
      cursor = { mirrorHash: lastItem.mirrorHash, seq: lastItem.seq };
    }

    const beforeEmbedded = embedded;
    const batchStoreResult = await processStoreBatch(batch);
    writeBatchDiagnostics(batch, batchStoreResult);
    pushErrorSamples(batchStoreResult.errorSamples);
    suggestion ||= batchStoreResult.suggestion;
    embedded += batchStoreResult.embedded;
    errors += batchStoreResult.errors;
    contentionErrors += batchStoreResult.contentionErrors;
    enqueueRetryItems(batchStoreResult.retryItems, 1);

    if (embedded > beforeEmbedded && !limitReached()) {
      await drainRetryQueue();
    }

    renderProgress();

    if (embedded + errors < ctx.totalToEmbed && limitReached()) {
      stopped = "limit";
      break;
    }
  }

  if (!stopped) {
    await drainRetryQueue();
    // The limit can be reached by the last batch or the final retry drain.
    // It ended the run with work pending when chunks are still queued for a
    // retry or, for a non-forced run, still in the backlog (including
    // chunks that used every attempt).
    if (limitReached()) {
      const queued = [...retryQueue.values()].some(
        (entry) => entry.attempts < MAX_EMBED_CHUNK_ATTEMPTS
      );
      // Under the CLI write lease the starting backlog minus what was
      // embedded is exact (chunks that failed stay pending).
      const pending = queued || (!ctx.force && ctx.totalToEmbed - embedded > 0);
      if (pending) stopped = "limit";
    }
  }
  if (stopped) {
    // Queued retries stay pending for the next run instead of spending more
    // than the limit; they are counted in `remaining`, not as failures.
    // Retries that used every attempt remain failures.
    for (const [key, entry] of retryQueue)
      if (entry.attempts < MAX_EMBED_CHUNK_ATTEMPTS) retryQueue.delete(key);
  }

  // Bounded runs continue after this slice next time; a finished traversal
  // leaves nothing to resume.
  try {
    if (stopped) writeResumeCursor(ctx.db, resumeKey, cursor);
    else if (readResumeCursor(ctx.db, resumeKey, isChunkCursor))
      writeResumeCursor(ctx.db, resumeKey, undefined);
  } catch {
    // Advisory: a busy database must not fail a finished slice.
  }

  if (retryQueue.size > 0) {
    errors += retryQueue.size;
    pushErrorSamples(["Some chunks failed after same-run retry attempts"]);
    suggestion ??=
      "Some chunks failed after retry. Rerun `gno --verbose embed --batch-size 1` to isolate failing chunks.";
    retryQueue.clear();
  }

  if (ctx.showProgress) {
    process.stdout.write("\n");
  }

  return {
    ok: true,
    embedded,
    errors,
    contentionErrors,
    duration: (performance.now() - startTime) / 1000,
    errorSamples,
    suggestion,
    stopped,
  };
}

function getSchemaMeta(db: Database, key: string): string | undefined {
  try {
    return (
      db
        .query<{ value: string }, [string]>(
          "SELECT value FROM schema_meta WHERE key = ?"
        )
        .get(key)?.value ?? undefined
    );
  } catch {
    return undefined;
  }
}

function setSchemaMeta(
  db: Database,
  key: string,
  value: string | undefined
): void {
  if (value === undefined) {
    db.run("DELETE FROM schema_meta WHERE key = ?", [key]);
    return;
  }
  db.run(
    `INSERT INTO schema_meta (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value]
  );
}

/**
 * Record the embed stage as finished. One attempt: the connection's busy
 * timeout already waits for other writers, and retrying would hold the
 * receipt and the write lease for several timeouts. Never throws: the receipt
 * of a run that already committed its batches must survive a marker that
 * cannot be written. A marker left `running` makes the next run print a
 * resume note and continue from the committed vectors; it gates nothing.
 */
export function finishEmbedStageMarker(
  db: Database,
  outcome: "completed" | "failed",
  write: typeof markIndexStageFinished = markIndexStageFinished
): boolean {
  try {
    write(db, "embed", outcome);
    return true;
  } catch {
    return false;
  }
}

/** A bounded run stops at the first batch boundary at or past either limit. */
function runLimitReached(
  limits: EmbedRunLimits | undefined,
  attempted: number,
  startedAtMs: number
): boolean {
  if (!limits) return false;
  return (
    (limits.maxChunks !== undefined && attempted >= limits.maxChunks) ||
    (limits.maxSeconds !== undefined &&
      (performance.now() - startedAtMs) / 1000 >= limits.maxSeconds)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

interface EmbedContext {
  config: Config;
  modelUri: string;
  store: SqliteAdapter;
}

/**
 * Initialize embed context: check init, load config, open store.
 */
async function initEmbedContext(
  configPath?: string,
  indexName?: string,
  collection?: string,
  model?: string
): Promise<({ ok: true } & EmbedContext) | { ok: false; error: string }> {
  const initialized = await isInitialized(configPath);
  if (!initialized) {
    return { ok: false, error: "GNO not initialized. Run: gno init" };
  }

  const configResult = await loadConfig(configPath);
  if (!configResult.ok) {
    return { ok: false, error: configResult.error.message };
  }
  const config = configResult.value;
  if (
    collection &&
    !config.collections.some((candidate) => candidate.name === collection)
  ) {
    return { ok: false, error: `Collection not found: ${collection}` };
  }

  const modelUri = resolveModelUri(config, "embed", model, collection);

  const store = new SqliteAdapter();
  const dbPath = getIndexDbPath(indexName);
  const paths = getConfigPaths();
  store.setConfigPath(configPath ?? paths.configFile);

  const openResult = await store.open(
    dbPath,
    config.ftsTokenizer,
    config.busyTimeoutMs
  );
  if (!openResult.ok) {
    return { ok: false, error: openResult.error.message };
  }

  return { ok: true, config, modelUri, store };
}

/** Why the source options cannot apply to this run. */
function sourceOptionError(
  { from, fetchOnly, force, dryRun }: EmbedOptions,
  modelUri: string,
  sourceCount: number
): string | undefined {
  const named = from !== undefined && !from.includes("none");
  if (force && (named || fetchOnly))
    return "--force computes every vector here and cannot be combined with --from or --fetch-only";
  if (dryRun) return undefined;
  if (named && isHttpModelUri(modelUri))
    return "--from needs a local embedding model; vectors from HTTP models are not shared";
  if (fetchOnly && !sourceCount)
    return "--fetch-only needs a source: use --from or set `embedSources` in index.yml";
  return undefined;
}

async function confirmSeparatePartition(message: string): Promise<boolean> {
  process.stderr.write(`${message}\n`);
  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await prompt.question(
      "Build the separate partition? [y/N] "
    );
    return /^(?:y|yes)$/i.test(answer.trim());
  } catch {
    return false;
  } finally {
    prompt.close();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Command
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Execute gno embed command.
 */
export async function embed(options: EmbedOptions = {}): Promise<EmbedResult> {
  const batchSize = options.batchSize ?? 64;
  const force = options.force ?? false;
  const dryRun = options.dryRun ?? false;
  const limits: EmbedRunLimits | undefined =
    options.maxChunks !== undefined || options.maxSeconds !== undefined
      ? { maxChunks: options.maxChunks, maxSeconds: options.maxSeconds }
      : undefined;

  return await withCliWriteLease(options, async () => {
    // Initialize config and store
    const initResult = await initEmbedContext(
      options.configPath,
      options.indexName,
      options.collection,
      options.model
    );
    if (!initResult.ok) {
      return { success: false, error: initResult.error };
    }
    const { config, modelUri, store } = initResult;
    // A forced run computes every vector here; HTTP models are never shared.
    const sources =
      force || isHttpModelUri(modelUri)
        ? []
        : resolveVectorSources(options.from, config.embedSources);
    const sourceError = sourceOptionError(options, modelUri, sources.length);
    if (sourceError) {
      await store.close();
      throw new CliError("VALIDATION", sourceError);
    }

    // Get raw DB for vector ops (SqliteAdapter always implements SqliteDbProvider)
    const db = store.getRawDb();

    // Resume preamble (fn-132 R4): a stage left `running` by a dead process.
    // `gno index` detects it once for both stages and hands it in.
    const resumedFrom =
      options.resumedFrom === undefined
        ? findInterruptedStage(readIndexStageState(db))
        : options.resumedFrom;
    if (options.resumedFrom === undefined && resumedFrom && !options.json) {
      process.stderr.write(`${formatInterruptedStage(resumedFrom)}\n`);
    }

    const runEmbedPass = async (): Promise<EmbedResult> => {
      let embedPort: EmbeddingPort | null = null;
      let vectorIndex: VectorIndexPort | null = null;
      const runEmbedBody = async (): Promise<EmbedResult> => {
        // Create stats port for backlog detection
        const stats: VectorStatsPort = createVectorStatsPort(db);

        let totalToEmbed = 0;
        // Create LLM adapter and embedding port with auto-download
        let offline = options.offline;
        if (offline === undefined) {
          offline = getGlobals().offline;
        }
        const policy = resolveDownloadPolicy(process.env, {
          offline,
        });

        // Create progress renderer for model download (throttled to avoid spam)
        const showDownloadProgress = !options.json && process.stderr.isTTY;
        const downloadProgress = showDownloadProgress
          ? createThrottledProgressRenderer(createProgressRenderer())
          : undefined;

        const llm = new LlmAdapter(config);
        const recreateEmbedPort = async () => {
          if (embedPort) {
            await embedPort.dispose();
          }
          await llm.getManager().dispose(modelUri);
          const recreated = await llm.createEmbeddingPort(modelUri, {
            egressCollections: options.collection
              ? [options.collection]
              : "all",
            policy,
            onProgress: downloadProgress
              ? (progress) => downloadProgress("embed", progress)
              : undefined,
          });
          if (!recreated.ok) {
            return { ok: false as const, error: recreated.error.message };
          }
          const initResult = await recreated.value.init();
          if (!initResult.ok) {
            await recreated.value.dispose();
            return { ok: false as const, error: initResult.error.message };
          }
          return { ok: true as const, value: recreated.value };
        };
        const embedResult = await llm.createEmbeddingPort(modelUri, {
          egressCollections: options.collection ? [options.collection] : "all",
          policy,
          onProgress: downloadProgress
            ? (progress) => downloadProgress("embed", progress)
            : undefined,
        });
        if (!embedResult.ok) {
          return { success: false, error: embedResult.error.message };
        }
        embedPort = embedResult.value;

        // Clear download progress line if shown
        if (showDownloadProgress) {
          process.stderr.write("\n");
        }

        const initializedPort = await embedPort.init();
        if (!initializedPort.ok)
          return { success: false, error: initializedPort.error.message };
        let dimensions = embedPort.dimensions();
        if (!embedPort.getIdentity?.()) {
          const probeResult = await embedPort.embed("dimension probe");
          if (!probeResult.ok)
            return { success: false, error: probeResult.error.message };
          dimensions = probeResult.value.length;
        }

        // Create vector index port
        const vectorResult = await createVectorIndexPort(db, {
          model: modelUri,
          dimensions,
        });
        if (!vectorResult.ok) {
          return { success: false, error: vectorResult.error.message };
        }
        vectorIndex = vectorResult.value;
        // A bounded legacy run that skipped its vec index sync leaves this
        // marker; the next run that is not stopped by a limit syncs.
        const vecSyncOwedKey = `embed_vec_sync_owed:${modelUri}`;
        const vecSyncOwed =
          !dryRun && getSchemaMeta(db, vecSyncOwedKey) === "1";
        /** Performs a deferred sync; returns its error, keeping the marker. */
        const settleOwedVecSync = async (): Promise<string | undefined> => {
          if (!vecSyncOwed || !vectorIndex) return undefined;
          const synced = await vectorIndex.syncVecIndex();
          if (!synced.ok) return synced.error.message;
          // Without sqlite-vec the sync is a no-op; keep the marker for a
          // run that can repair the vector index.
          if (vectorIndex.searchAvailable)
            setSchemaMeta(db, vecSyncOwedKey, undefined);
          return undefined;
        };
        const owedSyncFields = (error: string | undefined) =>
          error
            ? {
                syncError: error,
                suggestion:
                  "Vector index sync failed. Rerun `gno embed` once more. If it repeats, run `gno vec sync`.",
              }
            : {};

        // Runtime verification during preparation can re-embed stored chunks;
        // a bounded run charges those requests against --max-chunks too.
        // Verification is not interrupted midway (the run needs a resolved
        // partition): it is at most one sample per stored partition, and the
        // verdict is cached, so it happens once per runtime (again only if
        // that cache write failed).
        let verificationSpent = 0;
        const verification = meterEmbeddingPort(embedPort, (texts) => {
          verificationSpent += texts;
        });
        const backlogDeps = {
          statsPort: stats,
          embedPort: verification.port,
          vectorIndex,
          modelUri,
          collection: options.collection,
          batchSize,
          force,
          allowNewPartition: options.newPartition,
        };
        let prepared = await prepareEmbeddingBacklog(backlogDeps);
        if (
          !prepared.ok &&
          prepared.error.code === "VECTOR_PARTITION_FORK" &&
          !dryRun &&
          !options.json &&
          !options.yes &&
          process.stdin.isTTY &&
          (await confirmSeparatePartition(prepared.error.message))
        )
          prepared = await prepareEmbeddingBacklog({
            ...backlogDeps,
            allowNewPartition: true,
          });
        verification.meter.active = false;
        if (!prepared.ok)
          return { success: false, error: prepared.error.message };
        const runLimits = limits && { ...limits, spent: verificationSpent };
        if (prepared.value.variantStore) {
          totalToEmbed = countVariantBacklog(prepared.value);
          const startedAt = performance.now();
          if (dryRun)
            return {
              success: true,
              embedded: totalToEmbed,
              errors: 0,
              contentionErrors: 0,
              duration: 0,
              model: modelUri,
              searchAvailable: prepared.value.variantStore.searchAvailable,
              errorSamples: [],
            };
          const { sizer } = prepared.value;
          const sharedGpu = embedPort.getIdentity?.()?.sharedGpuMemory === true;
          const knownRates = sharedGpu ? await readEmbedRates(modelUri) : [];
          let compareBackends = sharedGpu;
          let suggestion: string | undefined;
          let lineLength = 0;
          let fetchedChunks = 0;
          const showLine = (line: string): void => {
            if (options.json) return;
            process.stderr.write(`\r${line.padEnd(lineLength)}`);
            lineLength = line.length;
          };
          const processed = await embedBacklog({
            ...prepared.value,
            limits: runLimits && {
              ...runLimits,
              pendingAtStart: totalToEmbed,
            },
            ...(sources.length
              ? {
                  sources: {
                    list: sources,
                    fetchOnly: options.fetchOnly,
                    onProgress: ({ source, requested, received }, fetched) => {
                      fetchedChunks = fetched;
                      showLine(
                        `Fetching from ${source}: ${received.toLocaleString()}/${requested.toLocaleString()} vectors`
                      );
                    },
                  },
                }
              : {}),
            onProgress: (embedded, errors) => {
              const chunksPerSecond = sizer?.chunksPerSecond;
              if (compareBackends && chunksPerSecond) {
                compareBackends = false;
                suggestion = sharedGpuSuggestion(knownRates, chunksPerSecond);
                // Shown at once: at this speed the run can take hours.
                if (suggestion && !options.json)
                  process.stderr.write(`\rHint: ${suggestion}\n`);
              }
              showLine(
                formatEmbedProgress({
                  embedded,
                  errors,
                  total: totalToEmbed - fetchedChunks,
                  backend: sizer?.backend,
                  chunksPerSecond,
                })
              );
            },
          });
          if (!options.json) process.stderr.write("\n");
          if (!processed.ok)
            return { success: false, error: processed.error.message };
          const { stopped } = processed.value;
          // Recount only when work can be left: a limit stop, failures,
          // contention, deferral or a runtime change. The count is the real
          // pending backlog, also after `--force` (whose failed re-embeds
          // keep their previous vector).
          const leftWork =
            stopped ||
            processed.value.errors ||
            processed.value.contentionErrors ||
            processed.value.deferred ||
            processed.value.incomplete;
          // Under the CLI write lease nothing else changes the backlog, so a
          // non-forced run leaves the starting backlog minus what it embedded
          // (failed or discarded owners stay pending), with no further pass.
          // A forced run recounts the real backlog when it may have left work.
          let remaining = 0;
          if (!force)
            remaining = Math.max(
              0,
              totalToEmbed -
                processed.value.embedded -
                (processed.value.fetched ?? 0)
            );
          else if (leftWork)
            remaining = countVariantBacklog({
              ...prepared.value,
              force: false,
            });
          const measured = sizer?.measured;
          return {
            success: true,
            ...processed.value,
            ...(suggestion && options.json ? { suggestion } : {}),
            ...(sizer && measured
              ? {
                  speed: {
                    backend: sizer.backend,
                    chunksPerSecond: (measured.chunks / measured.ms) * 1000,
                    estimatedSeconds:
                      (remaining * measured.ms) / measured.chunks / 1000,
                  },
                }
              : {}),
            contentionErrors: processed.value.contentionErrors ?? 0,
            duration: (performance.now() - startedAt) / 1000,
            model: modelUri,
            searchAvailable: prepared.value.variantStore.searchAvailable,
            errorSamples: [],
            remaining,
          };
        }
        if (force) {
          const count = await getActiveChunkCount(db, options.collection);
          if (!count.ok) return { success: false, error: count.error.message };
          totalToEmbed = count.value;
          const owedError =
            !dryRun && !totalToEmbed ? await settleOwedVecSync() : undefined;
          if (dryRun || !totalToEmbed)
            return {
              ...owedSyncFields(owedError),
              success: true,
              embedded: totalToEmbed,
              errors: 0,
              contentionErrors: 0,
              duration: 0,
              model: modelUri,
              searchAvailable: vectorIndex.searchAvailable,
              errorSamples: [],
              ...(dryRun ? {} : { remaining: 0 }),
            };
        }

        if (!force) {
          const embedFingerprint = getEmbeddingFingerprint({
            modelUri,
            dimensions,
          });
          const backlogResult = await stats.countBacklog(
            modelUri,
            embedFingerprint,
            {
              collection: options.collection,
            }
          );

          if (!backlogResult.ok) {
            return { success: false, error: backlogResult.error.message };
          }

          totalToEmbed = backlogResult.value;

          if (totalToEmbed === 0 || dryRun) {
            const owedError = dryRun ? undefined : await settleOwedVecSync();
            return {
              ...owedSyncFields(owedError),
              success: true,
              embedded: totalToEmbed,
              errors: 0,
              contentionErrors: 0,
              duration: 0,
              model: modelUri,
              searchAvailable: vectorIndex.searchAvailable,
              errorSamples: [],
              ...(dryRun ? {} : { remaining: 0 }),
            };
          }
        }

        // Process batches
        const result = await processBatches({
          db,
          stats,
          embedPort,
          vectorIndex,
          modelUri,
          collection: options.collection,
          batchSize,
          force,
          showProgress: !options.json,
          totalToEmbed,
          verbose: options.verbose ?? false,
          recreateEmbedPort,
          limits: runLimits,
        });

        if (!result.ok) {
          return { success: false, error: result.error };
        }
        const legacyRemaining = async (): Promise<number> => {
          // Under the CLI write lease: the starting backlog minus what this
          // run embedded (failed chunks stay pending).
          if (!force) return Math.max(0, totalToEmbed - result.embedded);
          if (!result.stopped && !result.errors && !result.contentionErrors)
            return 0;
          // The real pending backlog, also after `--force`.
          const recount = await stats.countBacklog(
            modelUri,
            getEmbeddingFingerprint({ modelUri, dimensions }),
            { collection: options.collection }
          );
          return recount.ok
            ? recount.value
            : Math.max(0, totalToEmbed - result.embedded);
        };
        const stoppedFields = {
          remaining: await legacyRemaining(),
          ...(result.stopped ? { stopped: result.stopped } : {}),
        };

        // A bounded run that stopped at its limit does not start a
        // model-wide vec index scan while holding the lease; it records that
        // a sync is owed, and the next run that is not stopped performs it.
        if (result.stopped && (vectorIndex.vecDirty || vecSyncOwed)) {
          if (vectorIndex.vecDirty)
            try {
              setSchemaMeta(db, vecSyncOwedKey, "1");
            } catch {
              // The suggestion below still tells the user to sync.
            }
          return {
            success: true,
            embedded: result.embedded,
            errors: result.errors,
            contentionErrors: result.contentionErrors,
            duration: result.duration,
            model: modelUri,
            searchAvailable: vectorIndex.searchAvailable,
            errorSamples: result.errorSamples,
            suggestion:
              "Some vector index writes failed. Run `gno vec sync` (a bounded run does not sync the vector index).",
            ...stoppedFields,
          };
        }

        // Sync vec index if any vec0 writes failed (matches embedBacklog
        // behavior), or if an earlier bounded run deferred its sync.
        if (vectorIndex.vecDirty || vecSyncOwed) {
          const syncResult = await vectorIndex.syncVecIndex();
          if (syncResult.ok) {
            const { added, removed } = syncResult.value;
            if (added > 0 || removed > 0) {
              if (!options.json) {
                process.stdout.write(
                  `\n[vec] Synced index: +${added} -${removed}\n`
                );
              }
            }
            vectorIndex.vecDirty = false;
            if (vecSyncOwed && vectorIndex.searchAvailable)
              setSchemaMeta(db, vecSyncOwedKey, undefined);
          } else {
            if (!options.json) {
              process.stdout.write(
                `\n[vec] Sync failed: ${syncResult.error.message}\n`
              );
            }
            return {
              success: true,
              embedded: result.embedded,
              errors: result.errors,
              contentionErrors: result.contentionErrors,
              duration: result.duration,
              model: modelUri,
              searchAvailable: vectorIndex.searchAvailable,
              errorSamples: [
                ...result.errorSamples,
                syncResult.error.message,
              ].slice(0, 5),
              suggestion:
                "Vector index sync failed after embedding. Rerun `gno embed` once more. If it repeats, run `gno vec sync`.",
              syncError: syncResult.error.message,
              ...stoppedFields,
            };
          }
        }

        return {
          success: true,
          embedded: result.embedded,
          errors: result.errors,
          contentionErrors: result.contentionErrors,
          duration: result.duration,
          model: modelUri,
          searchAvailable: vectorIndex.searchAvailable,
          errorSamples: result.errorSamples,
          suggestion: result.suggestion,
          ...stoppedFields,
        };
      };

      try {
        return await runEmbedBody();
      } finally {
        // Assigned inside runEmbedBody; the cast defeats TS's null narrowing.
        await (embedPort as EmbeddingPort | null)?.dispose();
      }
    };

    // Persisted stage marker: `running` until the pass reports, so a process
    // that dies here is surfaced by the next run's resume preamble.
    markIndexStageRunning(db, "embed", { collection: options.collection });
    let outcome: "completed" | "failed" = "failed";
    try {
      const result = await runEmbedPass();
      outcome = embedStageOutcome(result);
      return { ...result, resumedFrom };
    } finally {
      // The stage marker is advisory resume metadata: a database still busy
      // after the run must not discard its receipt or leave the store open.
      try {
        finishEmbedStageMarker(db, outcome);
      } finally {
        await store.close();
      }
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: Get all active chunks (for --force mode)
// ─────────────────────────────────────────────────────────────────────────────

function getActiveChunkCount(
  db: Database,
  collection?: string
): Promise<StoreResult<number>> {
  try {
    const collectionClause = collection ? " AND d.collection = ?" : "";
    const result = db
      .prepare(
        `
        SELECT COUNT(*) as count FROM content_chunks c
        WHERE EXISTS (
          SELECT 1 FROM documents d INDEXED BY idx_documents_mirror_hash
          WHERE d.mirror_hash = c.mirror_hash AND d.active = 1${collectionClause}
        )
      `
      )
      .get(...(collection ? [collection] : [])) as { count: number };
    return Promise.resolve(ok(result.count));
  } catch (e) {
    return Promise.resolve(
      err(
        "QUERY_FAILED",
        `Failed to count chunks: ${e instanceof Error ? e.message : String(e)}`
      )
    );
  }
}

function getActiveChunks(
  db: Database,
  limit: number,
  after?: { mirrorHash: string; seq: number },
  collection?: string
): Promise<StoreResult<BacklogItem[]>> {
  try {
    const collectionClause = collection ? " AND d.collection = ?" : "";
    // Include title for contextual embedding
    const sql = after
      ? `
        SELECT c.mirror_hash as mirrorHash, c.seq, c.text,
          (SELECT d.title FROM documents d WHERE d.mirror_hash = c.mirror_hash AND d.active = 1 ORDER BY d.id LIMIT 1) as title,
          'force' as reason
        FROM content_chunks c
        WHERE EXISTS (
          SELECT 1 FROM documents d INDEXED BY idx_documents_mirror_hash
          WHERE d.mirror_hash = c.mirror_hash AND d.active = 1${collectionClause}
        )
        AND (c.mirror_hash > ? OR (c.mirror_hash = ? AND c.seq > ?))
        ORDER BY c.mirror_hash, c.seq
        LIMIT ?
      `
      : `
        SELECT c.mirror_hash as mirrorHash, c.seq, c.text,
          (SELECT d.title FROM documents d WHERE d.mirror_hash = c.mirror_hash AND d.active = 1 ORDER BY d.id LIMIT 1) as title,
          'force' as reason
        FROM content_chunks c
        WHERE EXISTS (
          SELECT 1 FROM documents d INDEXED BY idx_documents_mirror_hash
          WHERE d.mirror_hash = c.mirror_hash AND d.active = 1${collectionClause}
        )
        ORDER BY c.mirror_hash, c.seq
        LIMIT ?
      `;

    const params = after
      ? [
          ...(collection ? [collection] : []),
          after.mirrorHash,
          after.mirrorHash,
          after.seq,
          limit,
        ]
      : [...(collection ? [collection] : []), limit];

    const results = db.prepare(sql).all(...params) as BacklogItem[];
    return Promise.resolve(ok(results));
  } catch (e) {
    return Promise.resolve(
      err(
        "QUERY_FAILED",
        `Failed to get chunks: ${e instanceof Error ? e.message : String(e)}`
      )
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Format
// ─────────────────────────────────────────────────────────────────────────────

/** What happened to the chunks: one line per source asked, then the totals. */
export function formatEmbeddedChunks(result: {
  embedded: number;
  duration: number;
  fetched?: number;
  sources?: VectorSourceReceipt[];
}): string[] {
  const { sources, fetched = 0, embedded } = result;
  const duration = formatDuration(result.duration);
  if (!sources?.length)
    return [`Embedded ${embedded.toLocaleString()} chunks in ${duration}`];
  return [
    ...sources.map(formatSourceReceipt),
    `Fetched ${fetched.toLocaleString()} chunks and embedded ${embedded.toLocaleString()} here in ${duration}`,
  ];
}

/**
 * Format embed result for output.
 */
export function formatEmbed(
  result: EmbedResult,
  options: EmbedOptions
): string {
  if (!result.success) {
    return options.json
      ? JSON.stringify({ error: { code: "RUNTIME", message: result.error } })
      : `Error: ${result.error}`;
  }

  if (options.json) {
    return JSON.stringify(
      {
        embedded: result.embedded,
        errors: result.errors,
        contentionErrors: result.contentionErrors,
        duration: result.duration,
        model: result.model,
        searchAvailable: result.searchAvailable,
        errorSamples: result.errorSamples ?? [],
        suggestion: result.suggestion,
        syncError: result.syncError,
        remaining: result.remaining,
        stopped: result.stopped,
        incomplete: result.incomplete || undefined,
        vectorGcError: result.vectorGcError,
        fetched: result.fetched,
        sources: result.sources,
        ...(result.speed
          ? {
              backend: result.speed.backend,
              chunksPerSecond: Number(result.speed.chunksPerSecond.toFixed(2)),
              estimatedSeconds: Math.ceil(result.speed.estimatedSeconds),
            }
          : {}),
      },
      null,
      2
    );
  }

  if (options.dryRun) {
    return `Dry run: would embed ${result.embedded.toLocaleString()} chunks with model ${result.model}`;
  }

  if (
    result.embedded === 0 &&
    !result.sources?.length &&
    result.errors === 0 &&
    result.contentionErrors === 0 &&
    !result.stopped &&
    !result.incomplete &&
    !result.syncError
  ) {
    return result.vectorGcError
      ? `No chunks need embedding. All up to date.\nWarning: automatic vector GC failed: ${result.vectorGcError}`
      : "No chunks need embedding. All up to date.";
  }

  const lines = formatEmbeddedChunks(result);
  if (options.fetchOnly && result.remaining) {
    lines.push(
      `${result.remaining.toLocaleString()} chunks remaining. Run \`gno embed\` without --fetch-only to embed them here.`
    );
  }
  if (result.incomplete) {
    lines.push(
      `Stopped early because the embedding runtime changed; ${(result.remaining ?? 0).toLocaleString()} chunks remaining. Run \`gno embed\` again to continue.`
    );
  }
  if (result.errors === 0 && result.suggestion) {
    lines.push(`Hint: ${result.suggestion}`);
  }
  if (result.stopped === "limit") {
    lines.push(
      `Stopped at the run limit; ${(result.remaining ?? 0).toLocaleString()} chunks remaining. Run \`gno embed\` again to continue.`
    );
  }

  if (result.errors > 0) {
    lines.push(`${result.errors} chunks failed to embed.`);
    if ((result.errorSamples?.length ?? 0) > 0) {
      for (const sample of result.errorSamples ?? []) {
        lines.push(`Sample error: ${sample}`);
      }
    }
    if (result.suggestion) {
      lines.push(`Hint: ${result.suggestion}`);
    }
  }

  if (result.contentionErrors > 0) {
    lines.push(
      `${result.contentionErrors} chunks deferred by index contention (SQLITE_BUSY) — not embedding failures. Rerun \`gno embed\` when the other writer finishes.`
    );
  }

  if (!result.searchAvailable) {
    lines.push(
      "Warning: sqlite-vec not available. Embeddings stored but KNN search disabled."
    );
  }

  if (result.syncError) {
    lines.push(`Vec sync error: ${result.syncError}`);
  }

  if (result.vectorGcError) {
    lines.push(`Warning: automatic vector GC failed: ${result.vectorGcError}`);
  }

  return lines.join("\n");
}
