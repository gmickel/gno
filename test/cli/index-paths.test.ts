/**
 * `gno index <collection> --path` end to end, in an isolated GNO environment.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
// node:fs/promises, node:os, and node:path build the isolated environment.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { safeRm } from "../helpers/cleanup";

const ENTRY = join(import.meta.dir, "../../src/index.ts");
let root = "";
let docs = "";
let env: Record<string, string>;

const gnoWithStdin = (stdin: string | undefined, ...args: string[]) => {
  const run = Bun.spawnSync(["bun", ENTRY, ...args], {
    env,
    stdin: stdin === undefined ? undefined : Buffer.from(stdin, "utf8"),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
};

const gno = (...args: string[]) => gnoWithStdin(undefined, ...args);

async function titles(): Promise<Record<string, string | null | boolean>> {
  const store = new SqliteAdapter();
  const opened = await store.open(
    join(env.GNO_DATA_DIR ?? "", "index-default.sqlite"),
    "snowball english"
  );
  expect(opened.ok ? "ok" : opened.error.message).toBe("ok");
  try {
    const out: Record<string, string | null | boolean> = {};
    for (const relPath of ["a.md", "b.md"]) {
      const read = await store.getDocument("notes", relPath);
      const doc = read.ok ? read.value : null;
      out[relPath] = doc?.active === false ? false : (doc?.title ?? null);
    }
    return out;
  } finally {
    await store.close();
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gno-index-paths-"));
  docs = join(root, "docs");
  await mkdir(docs, { recursive: true });
  await writeFile(join(docs, "a.md"), "# A one\n\nalpha\n");
  await writeFile(join(docs, "b.md"), "# B one\n\nbravo\n");
  env = {
    ...(process.env as Record<string, string>),
    GNO_CONFIG_DIR: join(root, "config"),
    GNO_DATA_DIR: join(root, "data"),
    GNO_CACHE_DIR: join(root, "cache"),
    GNO_OFFLINE: "1",
  };
  expect(gno("init").code).toBe(0);
  expect(gno("collection", "add", docs, "--name", "notes").code).toBe(0);
  expect(gno("index", "notes", "--no-embed").code).toBe(0);
});

afterAll(async () => {
  await safeRm(root);
});

test("--path re-reads only the listed files and drops a deleted one", async () => {
  expect(await titles()).toEqual({ "a.md": "A one", "b.md": "B one" });
  await writeFile(join(docs, "a.md"), "# A two\n\nalpha\n");
  await writeFile(join(docs, "b.md"), "# B two\n\nbravo\n");

  const run = gno("index", "notes", "--path", "a.md", "--no-embed");
  expect(run.code).toBe(0);
  expect(await titles()).toEqual({ "a.md": "A two", "b.md": "B one" });

  await rm(join(docs, "b.md"));
  expect(gno("index", "notes", "--path", "b.md", "--no-embed").code).toBe(0);
  expect((await titles())["b.md"]).toBe(false);
});

test("invalid --path use exits 1 before writing", () => {
  for (const args of [
    ["index", "--path", "a.md", "--no-embed"],
    ["index", "notes", "--path", "../outside.md", "--no-embed"],
    ["index", "notes", "--path", "a.md", "--git-pull", "--no-embed"],
  ]) {
    const run = gno(...args);
    expect(run.code).toBe(1);
    expect(run.stderr.length).toBeGreaterThan(0);
  }
});

test("--paths-stdin handles blank lines, filenames with spaces, deduplication, combining with --path, deletions, and --json", async () => {
  await writeFile(join(docs, "a.md"), "# A stdin\n\nalpha\n");
  await writeFile(join(docs, "b.md"), "# B stdin\n\nbravo\n");
  await writeFile(
    join(docs, " leading-space.md"),
    "# Leading Space\n\nspaced\n"
  );

  const stdinPayload =
    "\na.md\r\n\r\n./a.md\nb.md\n leading-space.md\n   \t \n";
  const run = gnoWithStdin(
    stdinPayload,
    "index",
    "notes",
    "--path",
    "a.md",
    "--paths-stdin",
    "--no-embed",
    "--json"
  );
  expect(run.code).toBe(0);
  const receipt = JSON.parse(run.stdout) as {
    success: boolean;
    stages: { lexical: { state: string; filesProcessed: number } };
    syncResult: {
      collections: Array<{
        filesProcessed: number;
        files?: Array<{ relPath: string }>;
      }>;
    };
  };
  expect(receipt.success).toBe(true);
  expect(receipt.stages.lexical.state).toBe("completed");
  expect(receipt.stages.lexical.filesProcessed).toBe(3);
  expect(
    receipt.syncResult.collections[0]?.files?.map((f) => f.relPath)
  ).toEqual(["a.md", "b.md", " leading-space.md"]);
  expect(await titles()).toEqual({ "a.md": "A stdin", "b.md": "B stdin" });

  // Clean up leading-space.md and test deletion + nonexistent path handling.
  await rm(join(docs, " leading-space.md"));
  await rm(join(docs, "b.md"));
  const delRun = gnoWithStdin(
    "b.md\n leading-space.md\nnever-existed.md\n",
    "index",
    "notes",
    "--paths-stdin",
    "--no-embed",
    "--json"
  );
  expect(delRun.code).toBe(0);
  const delReceipt = JSON.parse(delRun.stdout) as {
    syncResult: {
      collections: Array<{
        filesMarkedInactive: number;
        filesSkipped: number;
      }>;
    };
  };
  expect(delReceipt.syncResult.collections[0]?.filesMarkedInactive).toBe(2);
  expect(delReceipt.syncResult.collections[0]?.filesSkipped).toBe(1);
  expect((await titles())["b.md"]).toBe(false);
});

test("--paths-stdin indexes large batches past MAX_REINDEX_PATHS and TX_BATCH_SIZE", async () => {
  const bulkDir = join(docs, "bulk");
  await mkdir(bulkDir, { recursive: true });
  const count = 600;
  const relPaths: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const rel = `bulk/file-${String(i).padStart(4, "0")}.md`;
    relPaths.push(rel);
    await writeFile(join(docs, rel), `# Bulk ${i}\n\nBody for file ${i}.\n`);
  }

  const run = gnoWithStdin(
    `${relPaths.join("\n")}\n`,
    "index",
    "notes",
    "--paths-stdin",
    "--no-embed",
    "--json"
  );
  expect(run.code).toBe(0);
  const receipt = JSON.parse(run.stdout) as {
    success: boolean;
    stages: {
      lexical: {
        filesProcessed: number;
        filesAdded: number;
        filesErrored: number;
      };
    };
  };
  expect(receipt.success).toBe(true);
  expect(receipt.stages.lexical.filesProcessed).toBe(count);
  expect(receipt.stages.lexical.filesAdded).toBe(count);
  expect(receipt.stages.lexical.filesErrored).toBe(0);
});

test("invalid --paths-stdin use exits 1 before acquiring the write lease or mutating the DB", async () => {
  // Use a separate data dir without a DB yet so any write-lease or initStore
  // call would create `.mcp-write.lock` or `index-default.sqlite`.
  const freshDataDir = join(root, "fresh-data-for-validation");
  const freshEnv = { ...env, GNO_DATA_DIR: freshDataDir };
  const cases: Array<{ stdin: string; args: string[] }> = [
    { stdin: "a.md\n", args: ["index", "--paths-stdin", "--no-embed"] },
    {
      stdin: "a.md\n",
      args: ["index", "notes", "--paths-stdin", "--git-pull", "--no-embed"],
    },
    {
      stdin: "   \n\n",
      args: ["index", "notes", "--paths-stdin", "--no-embed"],
    },
    {
      stdin: "../outside.md\n",
      args: ["index", "notes", "--paths-stdin", "--no-embed"],
    },
  ];
  for (const c of cases) {
    const run = Bun.spawnSync(["bun", ENTRY, ...c.args], {
      env: freshEnv,
      stdin: Buffer.from(c.stdin, "utf8"),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString().length).toBeGreaterThan(0);
    expect(
      await Bun.file(join(freshDataDir, "index-default.sqlite")).exists()
    ).toBe(false);
    expect(await Bun.file(join(freshDataDir, ".mcp-write.lock")).exists()).toBe(
      false
    );
  }
});
