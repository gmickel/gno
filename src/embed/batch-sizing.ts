/**
 * Embedding batches sized from the measured time per chunk.
 *
 * One local `embedBatch` call has a fixed execution limit and blocks searches
 * while it runs, so its size has to follow the speed of the machine. Ports
 * without `batchTimeoutMs` (HTTP endpoints) are not resized.
 *
 * @module src/embed/batch-sizing
 */

import type { EmbeddingPort, LlmResult } from "../llm/types";

import { getEmbeddingCompatibilityProfile } from "../llm/embedding-compatibility";
import {
  isBackgroundInference,
  withInferencePage,
} from "../llm/inference-scope";
import {
  type EmbedBatchRecoveryResult,
  type EmbedRecoveryOptions,
  embedTextsWithRecovery,
} from "./batch";
import { backendOf, readEmbedRates, recordEmbedRate } from "./rate-store";

const FOREGROUND_TARGET_MS = 10_000;
/** A search waits for the background batch in progress. */
const BACKGROUND_TARGET_MS = 5_000;
/** Share of the execution limit a batch may plan to use. */
const TIMEOUT_SHARE = 1 / 3;
/** First batch on a machine and runtime that were never measured. */
const UNMEASURED_BATCH_SIZE = 4;
/** Batches the size follows; the slowest of them decides. */
const RECENT_BATCHES = 4;
const TIMEOUT_SHRINK = 4;
/** A model that finishes no single chunk this many times in a row is stuck. */
const MAX_SINGLE_CHUNK_TIMEOUTS = 3;
const SAVE_INTERVAL_MS = 30_000;
const MAX_FAILURE_SAMPLES = 5;

const TIMEOUT_MESSAGE = "Inference deadline exceeded";

/** The model did not answer in time, unlike a cancelled or failed request. */
export class EmbedTimeoutError extends Error {}

interface Measurement {
  chunks: number;
  ms: number;
}

const msPerChunk = ({ chunks, ms }: Measurement): number => ms / chunks;

/** Tracks one runtime's speed for the length of a pass. */
export class EmbedBatchSizer {
  private readonly targetMs: number;
  /** Time per chunk of the last batches, including those that timed out. */
  private pace: number[] = [];
  private readonly recent: Measurement[] = [];
  private readonly run: Measurement = { chunks: 0, ms: 0 };
  private unsaved: Measurement = { chunks: 0, ms: 0 };
  private saving: Promise<void> = Promise.resolve();
  private savedAt = performance.now();
  private singleTimeouts = 0;
  /** Chunks that timed out on their own; not submitted again in this pass. */
  private readonly timedOutAlone = new Set<string>();

  constructor(
    private readonly runtime: {
      model: string;
      runtime: string;
      label: string;
    },
    readonly batchTimeoutMs: number,
    private readonly storedMsPerChunk?: number
  ) {
    this.targetMs = Math.min(
      isBackgroundInference() ? BACKGROUND_TARGET_MS : FOREGROUND_TARGET_MS,
      batchTimeoutMs * TIMEOUT_SHARE
    );
  }

  /** Chunks the next batch may hold, between one and `ceiling`. */
  size(ceiling: number): number {
    const pace = this.pace.length
      ? Math.max(...this.pace)
      : this.storedMsPerChunk;
    if (pace === undefined) return Math.min(ceiling, UNMEASURED_BATCH_SIZE);
    // The epsilon keeps an exact quotient from rounding down.
    const fitting = Math.floor(this.targetMs / pace + 1e-9);
    return Math.max(1, Math.min(ceiling, fitting));
  }

  record(chunks: number, ms: number): void {
    if (chunks < 1 || ms <= 0) return;
    this.singleTimeouts = 0;
    this.setPace(ms / chunks);
    this.recent.push({ chunks, ms });
    if (this.recent.length > RECENT_BATCHES) this.recent.shift();
    for (const sum of [this.run, this.unsaved]) {
      sum.chunks += chunks;
      sum.ms += ms;
    }
    if (performance.now() - this.savedAt >= SAVE_INTERVAL_MS) void this.save();
  }

  /** The next batches hold at most a quarter of the size that timed out. */
  recordTimeout(texts: readonly string[]): void {
    const next = Math.max(1, Math.floor(texts.length / TIMEOUT_SHRINK));
    this.setPace(this.targetMs / next);
    if (texts.length > 1) return;
    this.timedOutAlone.add(texts[0]!);
    this.singleTimeouts += 1;
  }

  hasTimedOutAlone(text: string): boolean {
    return this.timedOutAlone.has(text);
  }

  get stuck(): boolean {
    return this.singleTimeouts >= MAX_SINGLE_CHUNK_TIMEOUTS;
  }

  /** What this pass measured; undefined before its first batch. */
  get measured(): Measurement | undefined {
    return this.run.chunks ? { ...this.run } : undefined;
  }

  /** Backend such as "CUDA" or "CPU". */
  get backend(): string {
    return backendOf(this.runtime.label);
  }

  /** Speed of the last batches, for estimates while the pass runs. */
  get chunksPerSecond(): number | undefined {
    const sum = { chunks: 0, ms: 0 };
    for (const { chunks, ms } of this.recent) {
      sum.chunks += chunks;
      sum.ms += ms;
    }
    return sum.ms ? 1000 / msPerChunk(sum) : undefined;
  }

  /** Store what was measured since the last save for later runs and doctor. */
  save(): Promise<void> {
    const { chunks, ms } = this.unsaved;
    if (chunks) {
      this.unsaved = { chunks: 0, ms: 0 };
      this.savedAt = performance.now();
      this.saving = this.saving.then(() =>
        recordEmbedRate({ ...this.runtime, chunks, ms })
      );
    }
    return this.saving;
  }

  private setPace(ms: number): void {
    this.pace = [...this.pace, ms].slice(-RECENT_BATCHES);
  }
}

/** Sizer for an initialized local port; undefined when batches are not resized. */
export async function createEmbedBatchSizer(
  port: EmbeddingPort
): Promise<EmbedBatchSizer | undefined> {
  const identity = port.getIdentity?.();
  if (!identity || port.batchTimeoutMs === undefined) return undefined;
  const stored = (await readEmbedRates(port.modelUri)).find(
    (rate) => rate.runtime === identity.runtimeFingerprint
  );
  return new EmbedBatchSizer(
    {
      model: port.modelUri,
      runtime: identity.runtimeFingerprint,
      label: identity.runtimeLabel ?? "unknown runtime",
    },
    port.batchTimeoutMs,
    stored?.msPerChunk
  );
}

/**
 * `embedTextsWithRecovery` in requests the sizer allows. A request that times
 * out is repeated at a quarter of its size. A chunk that times out on its own
 * gets no vector and the rest continues; `requireAll` fails instead, for
 * callers that need every vector. Throws when the model appears stuck.
 */
export async function embedTextsSized(
  embedPort: EmbeddingPort,
  texts: string[],
  sizer: EmbedBatchSizer | undefined,
  options: EmbedRecoveryOptions & { requireAll?: boolean } = {}
): Promise<LlmResult<EmbedBatchRecoveryResult>> {
  if (!sizer || !texts.length)
    return embedTextsWithRecovery(embedPort, texts, options);
  const { batchEmbeddingTrusted } = getEmbeddingCompatibilityProfile(
    embedPort.modelUri
  );
  const merged: EmbedBatchRecoveryResult = {
    vectors: [],
    batchFailed: false,
    fallbackErrors: 0,
    failureSamples: [],
  };
  const fail = (chunks: number, message: string): void => {
    for (let i = 0; i < chunks; i++) merged.vectors.push(null);
    merged.batchFailed = true;
    merged.batchError ??= message;
    merged.fallbackErrors += chunks;
    if (merged.failureSamples.length < MAX_FAILURE_SAMPLES)
      merged.failureSamples.push(message);
  };

  while (merged.vectors.length < texts.length) {
    const start = merged.vectors.length;
    if (sizer.hasTimedOutAlone(texts[start]!)) {
      fail(1, TIMEOUT_MESSAGE);
      continue;
    }
    const batch = texts.slice(start, start + sizer.size(texts.length - start));
    let executedMs = 0;
    const startedAt = performance.now();
    // Its own scope: a timeout here must not fail the enclosing pass.
    const result = await withInferencePage(() =>
      embedTextsWithRecovery(embedPort, batch, {
        onSubmit: options.onSubmit,
        onExecuted: (ms) => {
          executedMs += ms;
        },
      })
    );
    if (!result) {
      sizer.recordTimeout(batch);
      if (sizer.stuck || (options.requireAll && batch.length === 1))
        throw new EmbedTimeoutError(
          `${TIMEOUT_MESSAGE}: a single chunk did not finish within ${sizer.batchTimeoutMs / 1000} s (models.inferenceTimeout)`
        );
      // The timed-out native worker may have been retired; load it again.
      const reloaded = await withInferencePage(() => embedPort.init());
      if (!reloaded)
        throw new EmbedTimeoutError(
          "Embedding model reload exceeded its inference deadline"
        );
      if (!reloaded.ok) throw new Error(reloaded.error.message);
      continue;
    }
    if (!result.ok) {
      if (batch.length === texts.length) return result;
      fail(batch.length, result.error.message);
      continue;
    }
    const value = result.value;
    // Repeated requests after a failure say nothing about the speed.
    if (!value.fallbackErrors && (!value.batchFailed || !batchEmbeddingTrusted))
      sizer.record(batch.length, executedMs || performance.now() - startedAt);
    if (batch.length === texts.length) return result;
    for (const vector of value.vectors) merged.vectors.push(vector);
    merged.batchFailed ||= value.batchFailed;
    merged.batchError ??= value.batchError;
    merged.fallbackErrors += value.fallbackErrors;
    merged.failureSamples = [
      ...merged.failureSamples,
      ...value.failureSamples,
    ].slice(0, MAX_FAILURE_SAMPLES);
    merged.retrySuggestion ??= value.retrySuggestion;
  }
  return { ok: true, value: merged };
}
