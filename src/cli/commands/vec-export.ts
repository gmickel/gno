/**
 * `gno vec export`: hand finished vectors to another machine.
 *
 * With `--hashes-stdin` it answers one request over standard output (what
 * `gno embed --from <host>` runs over SSH); with `--collection` and `--output`
 * it writes a file. Both only read: no migration, write lease or model.
 *
 * @module src/cli/commands/vec-export
 */

import type { Database } from "bun:sqlite";

// node:fs/promises: Bun has no atomic rename or unlink API.
import { rename, unlink } from "node:fs/promises";

import type { Config } from "../../config";

import { getIndexDbPath } from "../../app/constants";
import { isInitialized, loadConfig } from "../../config";
import { VECTOR_FILE_SUFFIX } from "../../config/embed-sources";
import { toAbsolutePath } from "../../config/paths";
import {
  encodeEnd,
  encodeHeader,
  encodeRecords,
  parseRequest,
  VECTOR_PAGE_SIZE,
  type VectorExportHeader,
} from "../../embed/vector-exchange";
import { ModelCache } from "../../llm/cache";
import { resolveModelUri } from "../../llm/registry";
import { SqliteAdapter } from "../../store/sqlite/adapter";
import { storedVectorPartition } from "../../store/vector/status";
import { CliError } from "../errors";

export interface VecExportOptions {
  configPath?: string;
  indexName?: string;
}

export interface VecExportReceipt {
  output: string;
  collections: string[];
  partition: string;
  model: string;
  dimensions: number;
  vectors: number;
  bytes: number;
}

type Partition = NonNullable<VectorExportHeader["partition"]>;
type VectorRow = { input_hash: string; embedding: Uint8Array };

async function openIndex(
  options: VecExportOptions
): Promise<{ config: Config; store: SqliteAdapter }> {
  if (!(await isInitialized(options.configPath)))
    throw new CliError("RUNTIME", "GNO not initialized. Run: gno init");
  const loaded = await loadConfig(options.configPath);
  if (!loaded.ok) throw new CliError("RUNTIME", loaded.error.message);
  const dbPath = getIndexDbPath(options.indexName);
  if (!(await Bun.file(dbPath).exists()))
    throw new CliError("RUNTIME", "This index has no database yet");
  const store = new SqliteAdapter();
  const opened = store.openReadOnly(dbPath, loaded.value.busyTimeoutMs);
  if (!opened.ok) throw new CliError("RUNTIME", opened.error.message);
  return { config: loaded.value, store };
}

function hasPartitions(db: Database): boolean {
  return (
    db
      .query("SELECT 1 FROM sqlite_master WHERE name = 'vector_partitions'")
      .get() !== null
  );
}

/** The requested partition, else the one this machine would name instead. */
function answeringPartition(
  db: Database,
  requested: { partition: string; model: string }
): Partition | null {
  if (!hasPartitions(db)) return null;
  return db
    .query<Partition, [string, string]>(`
      SELECT partition_id AS id, model, dimensions FROM vector_partitions
      ORDER BY partition_id = ? DESC, model = ? DESC, state = 'active' DESC,
        activated_epoch DESC
      LIMIT 1
    `)
    .get(requested.partition, requested.model);
}

async function headerFor(
  partition: Partition | null
): Promise<VectorExportHeader> {
  const entry =
    partition &&
    (await new ModelCache().list()).find(({ uri }) => uri === partition.model);
  return {
    partition,
    ...(entry?.checksum ? { modelSha256: entry.checksum } : {}),
  };
}

/** Answer one request from standard input on standard output. */
export async function vecExportRequested(
  options: VecExportOptions
): Promise<void> {
  let request: ReturnType<typeof parseRequest>;
  try {
    request = parseRequest(await Bun.stdin.text());
  } catch (cause) {
    throw new CliError(
      "VALIDATION",
      cause instanceof Error ? cause.message : String(cause)
    );
  }
  const { store } = await openIndex(options);
  try {
    const db = store.getRawDb();
    const partition = answeringPartition(db, request);
    const out = Bun.stdout.writer();
    await out.write(encodeHeader(await headerFor(partition)));
    if (partition?.id === request.partition) {
      const page = db.query<VectorRow, [string, string]>(`
        SELECT input_hash, embedding FROM vector_variants
        WHERE partition_id = ? AND input_hash IN (SELECT value FROM json_each(?))
        ORDER BY input_hash
      `);
      for (let at = 0; at < request.hashes.length; at += VECTOR_PAGE_SIZE) {
        const hashes = request.hashes.slice(at, at + VECTOR_PAGE_SIZE);
        await out.write(
          encodeRecords(page.all(partition.id, JSON.stringify(hashes)))
        );
        await out.flush();
      }
    }
    await out.write(encodeEnd());
    await out.end();
  } finally {
    await store.close();
  }
}

/** Write the vectors of the named collections to a file. */
export async function vecExportFile(
  options: VecExportOptions & { collections: string[]; output: string }
): Promise<VecExportReceipt> {
  const { collections } = options;
  if (!options.output.endsWith(VECTOR_FILE_SUFFIX))
    throw new CliError(
      "VALIDATION",
      `--output must end in ${VECTOR_FILE_SUFFIX}`
    );
  const output = toAbsolutePath(options.output);
  const { config, store } = await openIndex(options);
  const temporary = `${output}.${process.pid}.tmp`;
  try {
    for (const name of collections)
      if (!config.collections.some((collection) => collection.name === name))
        throw new CliError("VALIDATION", `Collection not found: ${name}`);
    const models = new Set(
      collections.map((name) =>
        resolveModelUri(config, "embed", undefined, name)
      )
    );
    const [model] = models;
    if (!model || models.size > 1)
      throw new CliError(
        "VALIDATION",
        "These collections use different embedding models; export them separately"
      );
    const db = store.getRawDb();
    const stored = storedVectorPartition(db, model);
    if (!stored)
      throw new CliError(
        "RUNTIME",
        `No finished embeddings for ${model}. Run: gno embed`
      );
    const partition: Partition = {
      id: stored.partitionId,
      model,
      dimensions: stored.dimensions,
    };
    // In hash order the file does not depend on when each note was embedded.
    const rows = db
      .query<VectorRow, [string, string, string]>(`
        SELECT input_hash, embedding FROM vector_variants
        WHERE partition_id = ? AND variant_id IN (
          SELECT o.variant_id FROM documents d
          JOIN vector_owners o ON o.document_id = d.id
            AND o.mirror_hash = d.mirror_hash AND o.partition_id = ?
          WHERE d.active = 1
            AND d.collection IN (SELECT value FROM json_each(?))
        )
        ORDER BY input_hash
      `)
      .iterate(partition.id, partition.id, JSON.stringify(collections));
    const out = Bun.file(temporary).writer();
    await out.write(encodeHeader(await headerFor(partition)));
    let vectors = 0;
    for (const row of rows) {
      await out.write(encodeRecords([row]));
      vectors += 1;
      if (vectors % VECTOR_PAGE_SIZE === 0) await out.flush();
    }
    await out.write(encodeEnd());
    await out.end();
    await rename(temporary, output);
    return {
      output,
      collections,
      partition: partition.id,
      model,
      dimensions: partition.dimensions,
      vectors,
      bytes: Bun.file(output).size,
    };
  } catch (cause) {
    await unlink(temporary).catch(() => undefined);
    throw cause;
  } finally {
    await store.close();
  }
}

export function formatVecExport(
  receipt: VecExportReceipt,
  options: { json?: boolean }
): string {
  if (options.json) return JSON.stringify(receipt, null, 2);
  return [
    `Exported ${receipt.vectors.toLocaleString()} vectors (${(receipt.bytes / 1024 / 1024).toFixed(1)} MB) to ${receipt.output}`,
    "Vectors can partly reveal their text: share this file only with people who may read the notes.",
  ].join("\n");
}
