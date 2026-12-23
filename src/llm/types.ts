/**
 * LLM subsystem types.
 * Port interfaces for embedding, generation, and reranking.
 *
 * @module src/llm/types
 */

import type { LlmError } from "./errors";

// ─────────────────────────────────────────────────────────────────────────────
// Result Type
// ─────────────────────────────────────────────────────────────────────────────

export type LlmResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: LlmError };

/** Optional caller lifetime; distinct from the configured native execution timeout.
 * Adapters must retain native ownership until work settles, even after abort.
 */
export interface InferenceOptions {
  signal?: AbortSignal;
  /** Absolute Unix epoch milliseconds; includes admission, queue and model load. */
  deadlineAt?: number;
  /**
   * Called after a successful native evaluation with its duration in
   * milliseconds, excluding queueing and model load.
   */
  onExecuted?: (ms: number) => void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Model Types
// ─────────────────────────────────────────────────────────────────────────────

export type ModelType = "embed" | "rerank" | "expand" | "gen";

/** Model URI format: hf:org/repo/file.gguf or file:/path */
export type ModelUri = string;

// ModelPreset is defined in config/types.ts (source of truth)
// Re-exported from index.ts for convenience

export interface ModelCacheEntry {
  uri: ModelUri;
  type: ModelType;
  path: string;
  size: number;
  checksum: string;
  cachedAt: string;
  /**
   * Result of the last comparison with the hash Hugging Face publishes;
   * `unverified` when none could be read. Absent when never compared.
   */
  verification?: "verified" | "unverified" | "damaged";
}

export interface ModelStatus {
  uri: ModelUri;
  cached: boolean;
  path: string | null;
  size?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Generation Parameters
// ─────────────────────────────────────────────────────────────────────────────

export interface GenParams {
  /** Temperature (0 = deterministic). Default: 0 */
  temperature?: number;
  /** Random seed for reproducibility. Default: 42 */
  seed?: number;
  /** Max tokens to generate. Default: 256 */
  maxTokens?: number;
  /** Optional context size override for the generation context */
  contextSize?: number;
  /** Stop sequences */
  stop?: string[];
  /** Closed JSON Schema enforced by a capable generation backend. */
  jsonSchema?: Readonly<Record<string, unknown>>;
}

export type StructuredOutputCapability = "json_schema" | "none";

// ─────────────────────────────────────────────────────────────────────────────
// Rerank Types
// ─────────────────────────────────────────────────────────────────────────────

export interface RerankScore {
  /** Original index in input array */
  index: number;
  /** Relevance score (higher = more relevant) */
  score: number;
  /** Rank position (1 = best) */
  rank: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Port Interfaces
// ─────────────────────────────────────────────────────────────────────────────

export interface EmbeddingIdentity {
  contextSize: number;
  /** Versioned policy including the effective token limit. */
  truncationPolicy: string;
  modelFingerprint: string;
  /** Runtime provenance (Bun, binding, backend, threads); not vector identity. */
  runtimeFingerprint: string;
  /** Readable provenance such as "CUDA, Bun 1.4.2". */
  runtimeLabel?: string;
  /** The GPU has no memory of its own (integrated graphics; never set for Metal). */
  sharedGpuMemory?: boolean;
}

export interface EmbeddingPort {
  readonly modelUri: string;
  /**
   * Execution limit of one `embedBatch` call on a local model. Batches are
   * sized to stay below it; absent for HTTP endpoints, which are not resized.
   */
  readonly batchTimeoutMs?: number;
  /** Initialize the embedding context (loads model). Call before dimensions(). */
  init(options?: InferenceOptions): Promise<LlmResult<void>>;
  embed(text: string, options?: InferenceOptions): Promise<LlmResult<number[]>>;
  embedBatch(
    texts: string[],
    options?: InferenceOptions
  ): Promise<LlmResult<number[][]>>;
  /** Returns embedding dimensions. Must call init() first. */
  dimensions(): number;
  /** Verified native identity after init; absent for unverified/HTTP backends. */
  getIdentity?(): EmbeddingIdentity | undefined;
  dispose(): Promise<void>;
}

export interface GenerationModelIdentity {
  modelPath?: string;
  modelFingerprint?: string;
}

export interface GenerationPort {
  readonly modelUri: string;
  /** Resolved local GGUF path when backed by a local or downloaded file. */
  readonly modelPath?: string;
  /** Optional stable model fingerprint for deterministic cache invalidation. */
  readonly modelFingerprint?: string;
  /**
   * Optional read-only probe returning cached local model identity before
   * initializing a lazy port (must not download models or spawn workers).
   */
  resolveModelIdentity?(): Promise<GenerationModelIdentity | null>;
  /** Undefined is treated as unsupported for backwards-compatible ports. */
  readonly structuredOutput?: StructuredOutputCapability;
  generate(
    prompt: string,
    params?: GenParams,
    options?: InferenceOptions
  ): Promise<LlmResult<string>>;
  dispose(): Promise<void>;
}

export interface RerankPort {
  readonly modelUri: string;
  rerank(
    query: string,
    documents: string[],
    options?: InferenceOptions
  ): Promise<LlmResult<RerankScore[]>>;
  dispose(): Promise<void>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Loaded Model (internal)
// ─────────────────────────────────────────────────────────────────────────────

export interface LoadedModel {
  uri: ModelUri;
  type: ModelType;
  model: unknown; // LlamaModel from node-llama-cpp
  loadedAt: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Config Types
// ─────────────────────────────────────────────────────────────────────────────

// ModelConfig is defined in config/types.ts (source of truth)
// Re-exported from index.ts for convenience

// ─────────────────────────────────────────────────────────────────────────────
// Progress Callback
// ─────────────────────────────────────────────────────────────────────────────

export interface DownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export type ProgressCallback = (progress: DownloadProgress) => void;
