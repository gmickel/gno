/**
 * Batches follow the measured speed of a local model: a simulated machine with
 * a set time per chunk runs behind the real backlog loop.
 */

import type { Database as DatabaseType } from "bun:sqlite";

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

import type { EmbedBacklogDeps } from "../../src/embed/backlog";
import type { EmbeddingPort, InferenceOptions } from "../../src/llm/types";
import type { VectorIndexPort } from "../../src/store/vector";

import { getEmbedRatesPath } from "../../src/app/constants";
import { embedBacklog } from "../../src/embed/backlog";
import { type EmbedRate, readEmbedRates } from "../../src/embed/rate-store";
import { llmError } from "../../src/llm/errors";
import {
  recordInferenceTimeout,
  withBackgroundInference,
  withOwnedInferenceScope,
} from "../../src/llm/inference-scope";
import { migration } from "../../src/store/migrations/028-vector-variants";
import { migration as runtimeMigration } from "../../src/store/migrations/031-runtime-independent-vectors";
import { createVectorStatsPort } from "../../src/store/vector/stats";
import { safeRm } from "../helpers/cleanup";

const MODEL = "test-model";
const TIMEOUT_MS = 30_000;
const RUNTIME = "a".repeat(64);

const databases: DatabaseType[] = [];
let cacheDir: string;
let previousCacheDir: string | undefined;

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "gno-batch-sizing-"));
  previousCacheDir = process.env.GNO_CACHE_DIR;
  process.env.GNO_CACHE_DIR = cacheDir;
});

afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  if (previousCacheDir === undefined) delete process.env.GNO_CACHE_DIR;
  else process.env.GNO_CACHE_DIR = previousCacheDir;
  await safeRm(cacheDir);
});

interface Machine {
  /** Reported evaluation time of one chunk; no real time passes. */
  msPerChunk: number;
  /** Texts containing this never finish. */
  poison?: string;
  /** The first request with a text containing this ends the model process. */
  crash?: string;
  timeoutMs?: number;
  runtime?: string;
  label?: string;
}

/** A local model whose requests take simulated time and really time out. */
function machinePort(machine: Machine) {
  const requests: number[] = [];
  let alive = true;
  let crashed = false;
  let reloads = 0;
  const timeoutMs = machine.timeoutMs ?? TIMEOUT_MS;
  const embedBatch = async (texts: string[], options?: InferenceOptions) => {
    requests.push(texts.length);
    await Promise.resolve();
    const ms = texts.length * machine.msPerChunk;
    const { poison } = machine;
    if (ms > timeoutMs || (poison && texts.some((t) => t.includes(poison)))) {
      alive = false;
      recordInferenceTimeout();
      return {
        ok: false as const,
        error: llmError("TIMEOUT", {
          message: "Inference deadline exceeded",
          retryable: false,
        }),
      };
    }
    const { crash } = machine;
    if (crash && !crashed && texts.some((t) => t.includes(crash))) {
      crashed = true;
      alive = false;
      return {
        ok: false as const,
        error: llmError("INFERENCE_FAILED", {
          message: "Model process ended",
          retryable: false,
        }),
      };
    }
    options?.onExecuted?.(ms);
    return { ok: true as const, value: texts.map(() => [0.1, 0.2, 0.3]) };
  };
  const port: EmbeddingPort = {
    modelUri: MODEL,
    batchTimeoutMs: timeoutMs,
    init: () => {
      if (!alive) reloads += 1;
      alive = true;
      return Promise.resolve({ ok: true, value: undefined });
    },
    embed: async (text, options) => {
      const result = await embedBatch([text], options);
      return result.ok ? { ok: true, value: result.value[0]! } : result;
    },
    embedBatch,
    dimensions: () => 3,
    getIdentity: () =>
      alive
        ? {
            contextSize: 512,
            truncationPolicy: "test-tail-v1",
            modelFingerprint: "b".repeat(64),
            runtimeFingerprint: machine.runtime ?? RUNTIME,
            runtimeLabel: machine.label ?? "CPU, Bun test",
          }
        : undefined,
    dispose: () => Promise.resolve(),
  };
  return { port, requests, reloads: () => reloads };
}

function openIndex(chunks: number, bodies: Record<number, string> = {}) {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec(`CREATE TABLE schema_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
    CREATE TABLE documents(id INTEGER PRIMARY KEY, mirror_hash TEXT, title TEXT, active INTEGER, collection TEXT);
    CREATE TABLE content_chunks(mirror_hash TEXT, seq INTEGER, text TEXT, PRIMARY KEY(mirror_hash, seq));
    CREATE TABLE content_vectors(mirror_hash TEXT, seq INTEGER, model TEXT, embedding BLOB);`);
  for (let id = 1; id <= chunks; id++) {
    db.run("INSERT INTO documents VALUES (?, ?, ?, 1, 'docs')", [
      id,
      `m${id}`,
      `Doc ${id}`,
    ]);
    db.run("INSERT INTO content_chunks VALUES (?, 0, ?)", [
      `m${id}`,
      bodies[id] ?? `body ${id}`,
    ]);
  }
  migration.up(db, "unicode61");
  runtimeMigration.up(db, "unicode61");
  return db;
}

function depsFor(db: DatabaseType, port: EmbeddingPort): EmbedBacklogDeps {
  return {
    statsPort: createVectorStatsPort(db),
    embedPort: port,
    vectorIndex: {
      searchAvailable: true,
      model: MODEL,
      dimensions: 3,
      vecDirty: false,
    } as unknown as VectorIndexPort,
    modelUri: MODEL,
  };
}

const embeddedCount = (db: DatabaseType): number =>
  db.query<{ n: number }, []>("SELECT count(*) AS n FROM vector_owners").get()!
    .n;

test("an unmeasured fast machine reaches full batches after two small ones", async () => {
  const db = openIndex(300);
  const { port, requests } = machinePort({ msPerChunk: 50 });
  const result = await embedBacklog(depsFor(db, port));
  expect(result).toMatchObject({ ok: true, value: { embedded: 300 } });
  expect(requests).toEqual([4, 4, 64, 64, 64, 64, 36]);
});

test("a measured fast machine starts with full batches", async () => {
  const machine = { msPerChunk: 50 };
  await embedBacklog(depsFor(openIndex(100), machinePort(machine).port));
  const db = openIndex(130);
  const { port, requests } = machinePort(machine);
  await embedBacklog(depsFor(db, port));
  expect(requests).toEqual([64, 64, 2]);
});

test("a slow machine embeds everything in batches of about ten seconds", async () => {
  const db = openIndex(60);
  const { port, requests, reloads } = machinePort({ msPerChunk: 1200 });
  const result = await embedBacklog(depsFor(db, port));
  expect(result).toMatchObject({
    ok: true,
    value: { embedded: 60, errors: 0 },
  });
  expect(Math.max(...requests)).toBe(8);
  expect(reloads()).toBe(0);
});

test("a short inference timeout lowers the batch to a third of it", async () => {
  const db = openIndex(60);
  const { port, requests } = machinePort({ msPerChunk: 500, timeoutMs: 6000 });
  await embedBacklog(depsFor(db, port));
  expect(Math.max(...requests)).toBe(4);
  expect(embeddedCount(db)).toBe(60);
});

test("background batches stay below five seconds and 32 chunks", async () => {
  const slow = machinePort({ msPerChunk: 440 });
  const slowDb = openIndex(60);
  await withBackgroundInference(() => embedBacklog(depsFor(slowDb, slow.port)));
  expect(Math.max(...slow.requests)).toBe(11);
  expect(embeddedCount(slowDb)).toBe(60);

  const fast = machinePort({ msPerChunk: 50, runtime: "c".repeat(64) });
  await withBackgroundInference(() =>
    embedBacklog(depsFor(openIndex(100), fast.port))
  );
  expect(fast.requests).toEqual([4, 32, 32, 32]);
});

test("a machine that becomes busy gets smaller batches, then full ones again", async () => {
  const machine: Machine = { msPerChunk: 50 };
  await embedBacklog(depsFor(openIndex(100), machinePort(machine).port));
  const db = openIndex(900);
  const { port, requests, reloads } = machinePort(machine);
  const result = await embedBacklog({
    ...depsFor(db, port),
    onProgress: (embedded) => {
      machine.msPerChunk = embedded >= 128 && embedded < 300 ? 600 : 50;
    },
  });
  expect(result).toMatchObject({
    ok: true,
    value: { embedded: 900, errors: 0 },
  });
  // The first busy batch was planned for an idle machine and timed out.
  expect(reloads()).toBeGreaterThan(0);
  const firstSmall = requests.findIndex((size) => size === 16);
  expect(firstSmall).toBeGreaterThan(0);
  expect(requests.slice(firstSmall)).toContain(64);
});

test("a chunk that never finishes stays pending and the pass continues", async () => {
  const db = openIndex(80, { 30: "poison pill" });
  const { port, requests } = machinePort({ msPerChunk: 50, poison: "poison" });
  const result = await embedBacklog(depsFor(db, port));
  expect(result).toMatchObject({
    ok: true,
    value: { embedded: 79, errors: 1 },
  });
  expect(embeddedCount(db)).toBe(79);
  // Once alone, never again in this pass.
  expect(requests.filter((size) => size === 1).length).toBeLessThan(8);
});

test.each(["foreground", "background"])(
  "a stuck model ends the %s pass instead of trying every chunk",
  async (mode) => {
    const db = openIndex(200);
    const { port, requests } = machinePort({ msPerChunk: TIMEOUT_MS + 1 });
    const run = () => embedBacklog(depsFor(db, port));
    const result = await (mode === "background"
      ? withBackgroundInference(run)
      : run());
    expect(result).toMatchObject({
      ok: false,
      error: {
        message: expect.stringContaining("Inference deadline exceeded"),
      },
    });
    expect(requests.length).toBeLessThanOrEqual(4);
  }
);

test("the runtime check of stored vectors is sized too", async () => {
  const db = openIndex(20);
  await embedBacklog(depsFor(db, machinePort({ msPerChunk: 50 }).port));
  db.run("INSERT INTO documents VALUES (21, 'm21', 'Doc 21', 1, 'docs')");
  db.run("INSERT INTO content_chunks VALUES ('m21', 0, 'body 21')");
  // Eight sampled chunks in one request would need 40 s here.
  const slow = machinePort({
    msPerChunk: 5000,
    runtime: "d".repeat(64),
    label: "Vulkan, Bun test",
  });
  const result = await embedBacklog(depsFor(db, slow.port));
  expect(result).toMatchObject({ ok: true, value: { embedded: 1, errors: 0 } });
  expect(slow.requests).toEqual([4, 2, 2, 1]);
  const verdict = db
    .query<{ verdict: string; samples: number; sample_ms: number }, [string]>(
      "SELECT verdict, samples, sample_ms FROM vector_runtime_verdicts WHERE runtime = ?"
    )
    .get("d".repeat(64));
  expect(verdict).toEqual({
    verdict: "compatible",
    samples: 8,
    sample_ms: 40_000,
  });
});

test("a batch embedded before the model crashed is stored after the reload", async () => {
  const db = openIndex(300, { 100: "crash here" });
  const { port, reloads } = machinePort({ msPerChunk: 50, crash: "crash" });
  const result = await embedBacklog(depsFor(db, port));
  // Only the batch of the crash stays pending.
  expect(result).toMatchObject({
    ok: true,
    value: { embedded: 236, errors: 64 },
  });
  expect(embeddedCount(db)).toBe(236);
  expect(reloads()).toBe(1);
});

test("cancelling the runtime check is not reported as a timeout", async () => {
  const db = openIndex(20);
  await embedBacklog(depsFor(db, machinePort({ msPerChunk: 50 }).port));
  db.run("INSERT INTO documents VALUES (21, 'm21', 'Doc 21', 1, 'docs')");
  db.run("INSERT INTO content_chunks VALUES ('m21', 0, 'body 21')");
  const { port } = machinePort({ msPerChunk: 50, runtime: "d".repeat(64) });
  const { embedBatch } = port;
  const controller = new AbortController();
  port.embedBatch = (texts, options) => {
    controller.abort();
    return embedBatch(texts, options);
  };
  const outcome = await withOwnedInferenceScope(
    { signal: controller.signal },
    () => embedBacklog(depsFor(db, port))
  ).catch(String);
  expect(outcome).toBe("AbortError: Inference cancelled");
});

test("rebinding stored vectors keeps full pages without a measurement", async () => {
  const db = openIndex(200);
  await embedBacklog(depsFor(db, machinePort({ msPerChunk: 50 }).port));
  await safeRm(getEmbedRatesPath());
  db.run("DELETE FROM vector_owners");
  const { port, requests } = machinePort({ msPerChunk: 50 });
  const deps = depsFor(db, port);
  let progress = 0;
  const result = await embedBacklog({
    ...deps,
    onProgress: () => {
      progress += 1;
    },
  });
  expect(result).toMatchObject({ ok: true, value: { embedded: 200 } });
  expect(requests).toEqual([]);
  // 4 + 64 + 64 + 64 + 4
  expect(progress).toBeLessThanOrEqual(5);
});

test("rates are kept per host; another machine's rate is never used", async () => {
  await embedBacklog(
    depsFor(openIndex(100), machinePort({ msPerChunk: 50 }).port)
  );
  const [rate] = await readEmbedRates(MODEL);
  expect(rate).toMatchObject({ host: hostname(), runtime: RUNTIME });
  expect(rate!.msPerChunk).toBeCloseTo(50);

  await Bun.write(
    getEmbedRatesPath(),
    JSON.stringify([{ ...rate, host: `${hostname()}-other` } as EmbedRate])
  );
  expect(await readEmbedRates(MODEL)).toEqual([]);
  const { port, requests } = machinePort({ msPerChunk: 50 });
  await embedBacklog(depsFor(openIndex(10), port));
  expect(requests[0]).toBe(4);
});

test("one short note does not replace a rate measured over many chunks", async () => {
  await embedBacklog(
    depsFor(openIndex(100), machinePort({ msPerChunk: 1000 }).port)
  );
  await embedBacklog(
    depsFor(openIndex(1), machinePort({ msPerChunk: 10 }).port)
  );
  const [rate] = await readEmbedRates(MODEL);
  expect(rate!.msPerChunk).toBeGreaterThan(900);
});
