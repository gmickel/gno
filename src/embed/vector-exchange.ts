/**
 * Format of the vectors `gno vec export` writes, to standard output for another
 * machine and to `.gnovec` files alike: a marker, one JSON header line, then one
 * record per vector (SHA-256 of the embedded text, float32 values in
 * little-endian order) and an all-zero hash as the end mark. It carries no text,
 * titles, paths or collection names.
 *
 * @module src/embed/vector-exchange
 */

import { decodeEmbedding } from "../store/vector/sqlite-vec";

/** Vectors looked up, written or stored at a time. */
export const VECTOR_PAGE_SIZE = 500;

const FORMAT_VERSION = 1;
const MARKER = Buffer.from("\0GNOVEC\n");
const HASH_BYTES = 32;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
/** A login shell may print this much before the marker. */
const MAX_PREAMBLE_BYTES = 1024 * 1024;
const MAX_HEADER_BYTES = 64 * 1024;

export interface VectorExportHeader {
  /** Where the vectors come from; null when the index has no embeddings. */
  partition: { id: string; model: string; dimensions: number } | null;
  /** SHA-256 of the exporting machine's model file, when it is known. */
  modelSha256?: string;
}

export interface VectorRequest {
  partition: string;
  model: string;
  /** Input hashes the requester needs, in ascending order. */
  hashes: string[];
}

export function encodeRequest(request: VectorRequest): Uint8Array {
  const { partition, model, hashes } = request;
  return Buffer.from(
    `${JSON.stringify({ version: FORMAT_VERSION, partition, model })}\n${hashes.join("\n")}\n`
  );
}

export function parseRequest(text: string): VectorRequest {
  const [first = "", ...hashes] = text.split("\n");
  let request: { version?: unknown; partition?: unknown; model?: unknown };
  try {
    request = JSON.parse(first) as typeof request;
  } catch {
    throw new Error("Expected a vector request on standard input");
  }
  if (typeof request?.version === "number" && request.version > FORMAT_VERSION)
    throw new Error("This GNO is too old for the request; update it");
  if (
    typeof request?.partition !== "string" ||
    typeof request.model !== "string"
  )
    throw new Error("Expected a vector request on standard input");
  if (hashes.at(-1) === "") hashes.pop();
  if (!hashes.every((hash) => HASH_PATTERN.test(hash)))
    throw new Error("Invalid input hash in the vector request");
  return { partition: request.partition, model: request.model, hashes };
}

export function encodeHeader(header: VectorExportHeader): Uint8Array {
  return Buffer.concat([
    MARKER,
    Buffer.from(`${JSON.stringify({ version: FORMAT_VERSION, ...header })}\n`),
  ]);
}

export function encodeRecords(
  rows: { input_hash: string; embedding: Uint8Array }[]
): Uint8Array {
  return Buffer.concat(
    rows.flatMap((row) => [Buffer.from(row.input_hash, "hex"), row.embedding])
  );
}

export function encodeEnd(): Uint8Array {
  return new Uint8Array(HASH_BYTES);
}

function parseHeader(line: string): VectorExportHeader {
  let header: {
    version?: unknown;
    partition?: Record<string, unknown> | null;
    modelSha256?: unknown;
  };
  try {
    header = JSON.parse(line) as typeof header;
  } catch {
    throw new Error("the vector header is malformed");
  }
  if (header.version !== FORMAT_VERSION)
    throw new Error("was written by a newer GNO; update this machine");
  const partition = header.partition ?? null;
  if (
    partition &&
    (typeof partition.id !== "string" ||
      typeof partition.model !== "string" ||
      !Number.isSafeInteger(partition.dimensions) ||
      (partition.dimensions as number) < 1)
  )
    throw new Error("the vector header is malformed");
  return {
    partition: partition as VectorExportHeader["partition"],
    ...(typeof header.modelSha256 === "string"
      ? { modelSha256: header.modelSha256 }
      : {}),
  };
}

/** Reads one export; a stream that stays silent for `stallMs` throws. */
export class VectorExportReader {
  private readonly source: ReadableStreamDefaultReader<Uint8Array>;
  private buffer: Buffer = Buffer.alloc(0);
  private recordBytes = 0;

  constructor(
    stream: ReadableStream<Uint8Array>,
    private readonly stallMs: number
  ) {
    this.source = stream.getReader();
  }

  /** Appends the next piece of the stream; false at its end. */
  private async more(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no data for ${this.stallMs / 1000} s`)),
        this.stallMs
      );
    });
    try {
      const { done, value } = await Promise.race([this.source.read(), stalled]);
      if (done) return false;
      this.buffer = Buffer.concat([this.buffer, value]);
      return true;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The header, or undefined when the stream ends without one. */
  async header(): Promise<VectorExportHeader | undefined> {
    let start = this.buffer.indexOf(MARKER);
    while (start === -1) {
      if (this.buffer.length > MAX_PREAMBLE_BYTES)
        throw new Error("the reply is not a vector export");
      if (!(await this.more())) return undefined;
      start = this.buffer.indexOf(MARKER);
    }
    this.buffer = this.buffer.subarray(start + MARKER.length);
    let end = this.buffer.indexOf("\n");
    while (end === -1) {
      if (this.buffer.length > MAX_HEADER_BYTES)
        throw new Error("the vector header is malformed");
      if (!(await this.more())) return undefined;
      end = this.buffer.indexOf("\n");
    }
    const header = parseHeader(this.buffer.subarray(0, end).toString());
    this.buffer = this.buffer.subarray(end + 1);
    this.recordBytes = HASH_BYTES + (header.partition?.dimensions ?? 0) * 4;
    return header;
  }

  /** The next vector, "end" after the last one, undefined when cut off. */
  async next(): Promise<
    { hash: string; vector: Float32Array } | "end" | undefined
  > {
    while (this.buffer.length < HASH_BYTES)
      if (!(await this.more())) return undefined;
    if (this.buffer.subarray(0, HASH_BYTES).every((byte) => byte === 0))
      return "end";
    while (this.buffer.length < this.recordBytes)
      if (!(await this.more())) return undefined;
    const record = this.buffer.subarray(0, this.recordBytes);
    this.buffer = this.buffer.subarray(this.recordBytes);
    return {
      hash: record.toString("hex", 0, HASH_BYTES),
      vector: decodeEmbedding(record.subarray(HASH_BYTES)),
    };
  }

  /** Releases the stream; safe after a failure. */
  async close(): Promise<void> {
    await this.source.cancel().catch(() => undefined);
  }
}
