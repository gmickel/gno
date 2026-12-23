import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
// node:fs/promises provides directory fixture APIs without Bun equivalents.
import { mkdir, mkdtemp } from "node:fs/promises";
// node:os has no Bun temporary-directory helper.
import { tmpdir } from "node:os";
// node:path has no Bun path utilities.
import { join, resolve } from "node:path";

import type { Config } from "../../src/config/types";

import { createDefaultConfig } from "../../src/config/defaults";
import { saveConfigToPath } from "../../src/config/saver";
import { safeRm } from "../helpers/cleanup";

const CLI_ENTRY = resolve(import.meta.dir, "../../src/index.ts");
const SELECTED_MODEL = "file:/models/selected.gguf";

let root: string;
let selectedPath: string;
let defaultPath: string;

async function runSelected(args: string[]): Promise<string> {
  const child = Bun.spawn(
    [process.execPath, CLI_ENTRY, "--config", selectedPath, ...args],
    {
      cwd: root,
      env: {
        ...process.env,
        GNO_CONFIG_DIR: join(root, "default"),
        GNO_DATA_DIR: join(root, "data"),
        GNO_CACHE_DIR: join(root, "cache"),
        GNO_OFFLINE: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    }
  );
  const [stdout] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return stdout;
}

function configFor(label: "default" | "selected", activePreset: string) {
  const config: Config = createDefaultConfig();
  config.collections = [
    {
      name: "notes",
      path: join(root, `${label}-notes`),
      pattern: "**/*.md",
      include: [],
      exclude: [],
      models: { embed: `file:/models/${label}.gguf` },
    },
  ];
  config.contexts = [
    { scopeType: "global", scopeKey: "/", text: `${label} context` },
    // Only the default config has a context error to report.
    ...(label === "default"
      ? [
          {
            scopeType: "collection" as const,
            scopeKey: "missing:",
            text: "No such collection",
          },
        ]
      : []),
  ];
  config.models = { ...config.models!, activePreset };
  return config;
}

// Both configs are valid, so a command that reads the wrong one still succeeds.
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gno-config-flag-"));
  defaultPath = join(root, "default", "index.yml");
  selectedPath = join(root, "selected", "index.yml");
  for (const label of ["default", "selected"]) {
    await mkdir(join(root, `${label}-notes`), { recursive: true });
  }
  await Bun.write(join(root, "selected-notes", "a.md"), "# Selected note\n");
  const saved = await Promise.all([
    saveConfigToPath(configFor("default", "slim"), defaultPath),
    saveConfigToPath(configFor("selected", "quality"), selectedPath),
  ]);
  expect(saved.every((result) => result.ok)).toBe(true);
});

afterAll(async () => {
  await safeRm(root);
});

describe("commands that read the config honor --config", () => {
  test("collection list", async () => {
    const collections = JSON.parse(
      await runSelected(["collection", "list", "--json"])
    ) as Array<{ path: string }>;
    expect(collections.map((item) => item.path)).toEqual([
      join(root, "selected-notes"),
    ]);
  });

  test("context list", async () => {
    expect(
      JSON.parse(await runSelected(["context", "list", "--json"]))
    ).toEqual([{ scope: "/", text: "selected context" }]);
  });

  test("context check", async () => {
    expect(
      JSON.parse(await runSelected(["context", "check", "--json"]))
    ).toEqual({ valid: true, warnings: [], errors: [] });
  });

  test("models list", async () => {
    const models = JSON.parse(
      await runSelected(["models", "list", "--json"])
    ) as { activePreset: string };
    expect(models.activePreset).toBe("quality");
  });

  test("doctor names the config it loaded", async () => {
    const report = JSON.parse(await runSelected(["doctor", "--json"])) as {
      checks: Array<{ name: string; message: string }>;
    };
    expect(
      report.checks.find((check) => check.name === "config")?.message
    ).toBe(`Config loaded: ${selectedPath}`);
  });

  test("collection clear-embeddings keeps the selected config's embeddings", async () => {
    await runSelected(["update"]);
    const dbPath = join(root, "data", "index-default.sqlite");
    const seed = new Database(dbPath);
    const seeded = seed.run(
      `INSERT INTO content_vectors (mirror_hash, seq, model, embedding)
       SELECT mirror_hash, seq, ?, X'0000803f' FROM content_chunks`,
      [SELECTED_MODEL]
    ).changes;
    seed.close();
    expect(seeded).toBeGreaterThan(0);

    expect(
      await runSelected(["collection", "clear-embeddings", "notes"])
    ).toContain("Mode: stale");

    const after = new Database(dbPath, { readonly: true });
    const kept = after
      .query<{ count: number }, []>(
        "SELECT COUNT(*) AS count FROM content_vectors"
      )
      .get()?.count;
    after.close();
    expect(kept).toBe(seeded);
  });
});
