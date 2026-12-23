import { z } from "zod";

import type { InferenceOptions } from "../types";
import type {
  EmbeddingPort,
  EmbeddingIdentity,
  GenerationPort,
  GenParams,
  LlmResult,
  RerankPort,
  RerankScore,
} from "../types";
import type { NativeWorkerClient } from "./client";
import type { NativeResponse } from "./protocol";

import { inferenceOptions, finishInferenceCleanup } from "../inference-scope";
import { NativeWorkerError } from "./errors";
import {
  EmbeddingIdentitySchema,
  isPrevalidatedEmbedValue,
  validateFiniteVector,
  validateFiniteVectorBatch,
} from "./protocol";

const scores = z.array(
  z.strictObject({
    index: z.number().int().nonnegative(),
    score: z.number().finite(),
    rank: z.number().int().positive(),
  })
);
const metadata = z.object({
  dimensions: z.number().int().positive(),
  embeddingIdentity: EmbeddingIdentitySchema,
});

function decode<T>(
  result: NativeResponse["result"],
  schema: z.ZodType<T>
): LlmResult<T> {
  if (!result.ok) return result;
  const parsed = schema.safeParse(result.value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: new NativeWorkerError("protocol").detail };
}

function decodeVector(
  result: NativeResponse["result"],
  expectedDims?: number
): LlmResult<number[]> {
  if (!result.ok) return result;
  if (isPrevalidatedEmbedValue(result.value) && Array.isArray(result.value)) {
    const vec = result.value as number[];
    if (expectedDims !== undefined && vec.length !== expectedDims) {
      return { ok: false, error: new NativeWorkerError("protocol").detail };
    }
    return { ok: true, value: vec };
  }
  try {
    return {
      ok: true,
      value: validateFiniteVector(result.value, expectedDims),
    };
  } catch {
    return { ok: false, error: new NativeWorkerError("protocol").detail };
  }
}

function decodeVectorBatch(
  result: NativeResponse["result"],
  expectedCount: number,
  expectedDims?: number
): LlmResult<number[][]> {
  if (!result.ok) return result;
  if (isPrevalidatedEmbedValue(result.value) && Array.isArray(result.value)) {
    const batch = result.value as number[][];
    if (batch.length !== expectedCount) {
      return { ok: false, error: new NativeWorkerError("protocol").detail };
    }
    if (
      expectedDims !== undefined &&
      batch.length > 0 &&
      batch[0]!.length !== expectedDims
    ) {
      return { ok: false, error: new NativeWorkerError("protocol").detail };
    }
    return { ok: true, value: batch };
  }
  try {
    return {
      ok: true,
      value: validateFiniteVectorBatch(
        result.value,
        expectedCount,
        expectedDims
      ),
    };
  } catch {
    return { ok: false, error: new NativeWorkerError("protocol").detail };
  }
}

class NativePort {
  constructor(
    protected readonly client: NativeWorkerClient,
    protected readonly modelId: string,
    readonly modelUri: string,
    readonly modelPath?: string,
    readonly modelFingerprint?: string
  ) {}

  async dispose(): Promise<void> {
    // Disposing an unused/retired port must not launch a child.
    if (this.client.processId === undefined) return;
    return finishInferenceCleanup(async () => {
      const result = await this.client.request({
        op: "dispose",
        modelId: this.modelId,
      });
      if (!result.ok) throw new Error(result.error.message);
    });
  }
}

/** Metadata and complete vectors cross IPC; no tokenizer/native objects in parent. */
export class NativeEmbeddingPort extends NativePort implements EmbeddingPort {
  private dims: number | undefined;
  private generation = 0;
  private identity?: EmbeddingIdentity;
  private initializing?: Promise<LlmResult<void>>;
  private version = 0;
  private disposing = false;

  get batchTimeoutMs(): number {
    return this.client.inferenceTimeout;
  }

  async init(options?: InferenceOptions): Promise<LlmResult<void>> {
    return this.withIdentity(
      async () => ({ ok: true, value: undefined }),
      options
    );
  }

  private async loadIdentity(
    version: number,
    options?: InferenceOptions
  ): Promise<LlmResult<void>> {
    const result = decode(
      await this.client.request(
        { op: "init", modelId: this.modelId },
        undefined,
        options
      ),
      metadata
    );
    if (!result.ok) return result;
    if (
      version !== this.version ||
      this.disposing ||
      this.client.processId === undefined
    )
      return {
        ok: false,
        error: new NativeWorkerError("stale_generation").detail,
      };
    this.dims = result.value.dimensions;
    this.identity = result.value.embeddingIdentity;
    this.generation = this.client.currentGeneration;
    return { ok: true, value: undefined };
  }

  private async ensureIdentity(
    options?: InferenceOptions
  ): Promise<LlmResult<void>> {
    if (this.getIdentity()) return { ok: true, value: undefined };
    if (options?.signal || options?.deadlineAt !== undefined)
      return this.loadIdentity(this.version, options);
    if (this.initializing) return this.initializing;
    this.identity = undefined;
    this.dims = undefined;
    const pending = this.loadIdentity(this.version);
    this.initializing = pending;
    try {
      return await pending;
    } finally {
      if (this.initializing === pending) this.initializing = undefined;
    }
  }

  private async withIdentity<T>(
    operation: (generation: number) => Promise<LlmResult<T>>,
    options?: InferenceOptions
  ): Promise<LlmResult<T>> {
    let lease: { release(): void } | undefined;
    const version = this.version;
    try {
      lease = this.client.acquireLease();
      if (this.disposing)
        return {
          ok: false,
          error: new NativeWorkerError("stale_generation").detail,
        };
      options = inferenceOptions(options);
      // Warm fast path: when identity is already valid for the current worker
      // generation, avoid awaiting a microtask before dispatching operation()
      // so IPC writes immediately before the caller runs overlapped SQLite work.
      if (!this.getIdentity()) {
        const initialized = await this.ensureIdentity(options);
        if (!initialized.ok) return initialized;
      }
      if (version !== this.version || this.disposing)
        return {
          ok: false,
          error: new NativeWorkerError("stale_generation").detail,
        };
      const generation = this.generation;
      const identity = this.identity;
      const result = await operation(generation);
      if (!result.ok) {
        this.identity = undefined;
        return result;
      }
      if (
        version !== this.version ||
        generation !== this.client.currentGeneration ||
        this.client.processId === undefined
      ) {
        this.identity = undefined;
        return {
          ok: false,
          error: new NativeWorkerError("stale_generation").detail,
        };
      }
      this.identity = identity;
      return result;
    } catch (cause) {
      this.identity = undefined;
      return {
        ok: false,
        error: (cause instanceof NativeWorkerError
          ? cause
          : new NativeWorkerError("exited")
        ).detail,
      };
    } finally {
      lease?.release();
    }
  }

  private acceptDimensions(length: number): boolean {
    return (
      this.generation === this.client.currentGeneration && this.dims === length
    );
  }

  async embed(
    text: string,
    options?: InferenceOptions
  ): Promise<LlmResult<number[]>> {
    return this.withIdentity(async (generation) => {
      const raw = await this.client.request(
        { op: "embed", modelId: this.modelId, text },
        generation,
        options
      );
      const result = decodeVector(raw);
      if (result.ok && !this.acceptDimensions(result.value.length)) {
        await this.client.disposeModel(this.modelUri);
        return { ok: false, error: new NativeWorkerError("protocol").detail };
      }
      return result;
    }, options);
  }

  async embedBatch(
    texts: string[],
    options?: InferenceOptions
  ): Promise<LlmResult<number[][]>> {
    if (!texts.length) return { ok: true, value: [] };
    return this.withIdentity(async (generation) => {
      const raw = await this.client.request(
        {
          op: "embedBatch",
          modelId: this.modelId,
          texts,
        },
        generation,
        options
      );
      const result = decodeVectorBatch(raw, texts.length);
      if (
        result.ok &&
        result.value.some((item) => !this.acceptDimensions(item.length))
      ) {
        await this.client.disposeModel(this.modelUri);
        return { ok: false, error: new NativeWorkerError("protocol").detail };
      }
      return result;
    }, options);
  }

  dimensions(): number {
    if (this.dims === undefined)
      throw new Error("Call init() or embed() first to initialize dimensions");
    return this.dims;
  }

  getIdentity(): EmbeddingIdentity | undefined {
    if (
      this.generation !== this.client.currentGeneration ||
      this.client.processId === undefined ||
      this.disposing
    )
      return;
    return this.identity && { ...this.identity };
  }

  override async dispose(): Promise<void> {
    this.version++;
    this.disposing = true;
    this.initializing = undefined;
    this.dims = undefined;
    this.identity = undefined;
    try {
      await super.dispose();
    } finally {
      this.disposing = false;
    }
  }
}

export class NativeGenerationPort extends NativePort implements GenerationPort {
  readonly structuredOutput = "json_schema" as const;

  async generate(
    prompt: string,
    params?: GenParams,
    options?: InferenceOptions
  ): Promise<LlmResult<string>> {
    const schema = z
      .record(z.string(), z.json())
      .optional()
      .safeParse(params?.jsonSchema);
    if (!schema.success)
      return { ok: false, error: new NativeWorkerError("protocol").detail };
    return decode(
      await this.client.request(
        {
          op: "generate",
          modelId: this.modelId,
          prompt,
          params: params && { ...params, jsonSchema: schema.data },
        },
        undefined,
        options
      ),
      z.string()
    );
  }
}

export class NativeRerankPort extends NativePort implements RerankPort {
  async rerank(
    query: string,
    documents: string[],
    options?: InferenceOptions
  ): Promise<LlmResult<RerankScore[]>> {
    return decode(
      await this.client.request(
        {
          op: "rerank",
          modelId: this.modelId,
          query,
          documents,
        },
        undefined,
        options
      ),
      scores.length(documents.length)
    );
  }
}
