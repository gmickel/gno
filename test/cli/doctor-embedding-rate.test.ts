/**
 * Doctor reports the stored embedding speed and recorded model verification
 * without loading a model or making a request.
 */

import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
// Bun has no directory creation or OS/path equivalents.
import { mkdir, mkdtemp } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

import {
  getEmbedRatesPath,
  getIndexDbPath,
  getModelsCachePath,
} from "../../src/app/constants";
import { doctor, type DoctorCheck } from "../../src/cli/commands/doctor";
import { runCli } from "../../src/cli/run";
import { createDefaultConfig } from "../../src/config";
import { DEFAULT_FTS_TOKENIZER } from "../../src/config/types";
import { runtimeCallerKey } from "../../src/llm/native-worker/embedding-identity";
import { getActivePreset } from "../../src/llm/registry";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { safeRm } from "../helpers/cleanup";
import { assertValid, loadSchema } from "../spec/schemas/validator";

const MODEL = getActivePreset(createDefaultConfig()).embed;
const envKeys = ["GNO_CONFIG_DIR", "GNO_DATA_DIR", "GNO_CACHE_DIR"] as const;
let testDir: string;

async function check(name: string): Promise<DoctorCheck | undefined> {
  const result = await doctor();
  expect(
    assertValid(JSON.parse(JSON.stringify(result)), await loadSchema("doctor"))
  ).toBe(true);
  return result.checks.find((entry) => entry.name === name);
}

const storeRates = (rates: Record<string, number>, host = hostname()) =>
  Bun.write(
    getEmbedRatesPath(),
    JSON.stringify(
      Object.entries(rates).map(([backend, msPerChunk]) => ({
        host,
        model: MODEL,
        runtime: backend,
        label: `${backend}, Bun 1.4.2`,
        msPerChunk,
        measuredAt: "2026-12-23T00:00:00.000Z",
      }))
    )
  );

beforeAll(async () => {
  testDir = await mkdtemp(join(tmpdir(), "gno-doctor-rate-"));
  const notes = join(testDir, "notes");
  await mkdir(notes);
  for (const name of ["one", "two"])
    await Bun.write(join(notes, `${name}.md`), `# ${name}\n\nText ${name}.\n`);
  process.env.GNO_CONFIG_DIR = join(testDir, "config");
  process.env.GNO_DATA_DIR = join(testDir, "data");
  process.env.GNO_CACHE_DIR = join(testDir, "cache");
  const quiet = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    expect(await runCli(["bun", "gno", "init", notes, "--name", "notes"])).toBe(
      0
    );
    expect(await runCli(["bun", "gno", "update"])).toBe(0);
  } finally {
    quiet.mockRestore();
  }
  const store = new SqliteAdapter();
  const opened = await store.open(getIndexDbPath(), DEFAULT_FTS_TOKENIZER);
  if (!opened.ok) throw new Error(opened.error.message);
  store
    .getRawDb()
    .run(
      "INSERT INTO vector_runtime_callers (caller, runtime, label, identity) VALUES (?, 'Vulkan', 'Vulkan, Bun 1.4.2', '{}')",
      [runtimeCallerKey(MODEL)]
    );
  await store.close();
}, 30_000);

afterAll(async () => {
  for (const key of envKeys) Reflect.deleteProperty(process.env, key);
  await safeRm(testDir);
});

test("an unmeasured machine is named as such, also with another machine's rates", async () => {
  expect((await check("embedding-rate"))?.status).toBe("info");
  await storeRates({ Vulkan: 100 }, "another-machine");
  const rate = await check("embedding-rate");
  expect(rate?.message).toContain("not measured on this machine");
  expect(rate?.embeddingRate).toBeUndefined();
});

test("reports backend, speed and the time to clear the backlog", async () => {
  await storeRates({ Vulkan: 500 });
  const rate = await check("embedding-rate");
  expect(rate?.status).toBe("ok");
  expect(rate?.message).toBe(
    "Vulkan, 2.0 chunks/s; 2 pending chunks need about 1 s"
  );
  expect(rate?.embeddingRate).toMatchObject({
    backend: "Vulkan",
    chunksPerSecond: 2,
    pendingChunks: 2,
    estimatedSeconds: 1,
  });
});

test("warns about a backlog above an hour and a faster backend measured here", async () => {
  await storeRates({ Vulkan: 2_000_000, CPU: 500 });
  const rate = await check("embedding-rate");
  expect(rate?.status).toBe("warn");
  expect(rate?.details?.join("\n")).toContain("gno embed --max-seconds 300");
  expect(rate?.details?.join("\n")).toContain("Set GNO_LLAMA_GPU=false");
  expect(rate?.embeddingRate?.faster).toEqual({
    backend: "CPU",
    chunksPerSecond: 2,
    setting: "GNO_LLAMA_GPU=false",
  });
});

test("lists models that were never verified and makes no request", async () => {
  const dir = getModelsCachePath();
  const entry = (name: string, verification?: string) => ({
    uri: `hf:org/repo/${name}.gguf`,
    type: "embed",
    path: join(dir, `${name}.gguf`),
    size: 4,
    checksum: "",
    cachedAt: "2026-01-01T00:00:00.000Z",
    verification,
  });
  const store = async (...models: ReturnType<typeof entry>[]) => {
    for (const { path } of models) await Bun.write(path, "GGUF");
    await Bun.write(
      join(dir, "manifest.json"),
      JSON.stringify({ version: "1.0", models })
    );
  };
  const request = spyOn(globalThis, "fetch");
  try {
    await store(entry("old"), entry("checked", "verified"));
    const never = await check("model-integrity");
    expect(never?.status).toBe("info");
    expect(never?.message).toContain("gno models verify");
    expect(never?.details).toEqual(["embed: hf:org/repo/old.gguf"]);

    await store(entry("checked", "verified"));
    expect((await check("model-integrity"))?.status).toBe("ok");

    await store(entry("old"), entry("bad", "damaged"));
    const damaged = await check("model-integrity");
    expect(damaged?.status).toBe("warn");
    expect(damaged?.details).toEqual(["embed: hf:org/repo/bad.gguf"]);
    expect(
      request.mock.calls.filter(([url]) => String(url).includes("huggingface"))
    ).toEqual([]);
  } finally {
    request.mockRestore();
  }
});
