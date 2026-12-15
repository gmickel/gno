/**
 * `gno index --no-graph` end to end, in an isolated GNO environment: the
 * lexical index updates, the typed-edge graph is left dirty, and the next
 * graph-enabled index reconciles every change made meanwhile.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
// node:fs/promises (directory operations only), node:os, and node:path build the isolated environment.
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { safeRm } from "../helpers/cleanup";

const ENTRY = join(import.meta.dir, "../../src/index.ts");
let root = "";
let docs = "";
let env: Record<string, string>;

const gno = (stdin: string | undefined, ...args: string[]) => {
  const run = Bun.spawnSync(["bun", ENTRY, ...args], {
    env,
    stdin: stdin === undefined ? undefined : Buffer.from(stdin, "utf8"),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: run.exitCode, stderr: run.stderr.toString() };
};

interface GraphView {
  active: string[];
  edges: string[];
  state: { dirty: number; in_progress: number };
}

async function graph(): Promise<GraphView> {
  const store = new SqliteAdapter();
  const opened = await store.open(
    join(env.GNO_DATA_DIR ?? "", "index-default.sqlite"),
    "snowball english"
  );
  expect(opened.ok ? "ok" : opened.error.message).toBe("ok");
  try {
    const db = store.getRawDb();
    return {
      active: db
        .query<{ path: string }, []>(
          "SELECT rel_path AS path FROM documents WHERE active = 1 ORDER BY rel_path"
        )
        .all()
        .map(({ path }) => path),
      edges: db
        .query<{ edge: string }, []>(
          `SELECT s.rel_path || ' -> ' || d.rel_path AS edge FROM doc_edges e
           JOIN documents s ON s.id = e.src_doc_id
           JOIN documents d ON d.id = e.dst_doc_id ORDER BY edge`
        )
        .all()
        .map(({ edge }) => edge),
      state: db
        .query<{ dirty: number; in_progress: number }, []>(
          "SELECT dirty, in_progress FROM graph_projection_state"
        )
        .get()!,
    };
  } finally {
    await store.close();
  }
}

const clean = { dirty: 0, in_progress: 0 };

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gno-index-no-graph-"));
  docs = join(root, "docs");
  // A link workspace, so `[[target/]]` resolves by normalized basename.
  await mkdir(join(docs, ".obsidian"), { recursive: true });
  await Bun.write(join(docs, "a.md"), "# A\n\nSee [[Target]].\n");
  env = {
    ...(process.env as Record<string, string>),
    GNO_CONFIG_DIR: join(root, "config"),
    GNO_DATA_DIR: join(root, "data"),
    GNO_CACHE_DIR: join(root, "cache"),
    GNO_OFFLINE: "1",
  };
  expect(gno(undefined, "init").code).toBe(0);
  expect(
    gno(undefined, "collection", "add", docs, "--name", "notes").code
  ).toBe(0);
  expect(gno(undefined, "index", "notes", "--no-embed").code).toBe(0);
});

afterAll(async () => {
  await safeRm(root);
});

test("--no-graph leaves the graph dirty with and without --paths-stdin; the next graph-enabled index repairs it", async () => {
  expect(await graph()).toEqual({
    active: ["a.md"],
    edges: [],
    state: clean,
  });

  // Targeted: the new target is indexed, but no edge is projected yet.
  await Bun.write(join(docs, "target.md"), "# Target\n");
  let run = gno(
    "target.md\n",
    "index",
    "notes",
    "--paths-stdin",
    "--no-graph",
    "--no-embed"
  );
  expect(run.stderr).toBe("");
  expect(run.code).toBe(0);
  expect(await graph()).toEqual({
    active: ["a.md", "target.md"],
    edges: [],
    state: { dirty: 1, in_progress: 0 },
  });

  // Whole collection: same contract.
  await Bun.write(join(docs, "c.md"), "# C\n\n[t](target.md)\n");
  run = gno(undefined, "index", "notes", "--no-graph", "--no-embed");
  expect(run.code).toBe(0);
  expect(await graph()).toEqual({
    active: ["a.md", "c.md", "target.md"],
    edges: [],
    state: { dirty: 1, in_progress: 0 },
  });

  // A graph-enabled targeted index of an unrelated path reconciles both
  // earlier changes, including sources it was not given.
  await Bun.write(join(docs, "d.md"), "# D\n");
  run = gno("d.md\n", "index", "notes", "--paths-stdin", "--no-embed");
  expect(run.code).toBe(0);
  expect(await graph()).toEqual({
    active: ["a.md", "c.md", "d.md", "target.md"],
    edges: ["a.md -> target.md", "c.md -> target.md"],
    state: clean,
  });

  // A workspace reference whose normalization drops a trailing slash.
  await Bun.write(join(docs, "e.md"), "# E\n\nSee [[target/]].\n");
  run = gno("e.md\n", "index", "notes", "--paths-stdin", "--no-embed");
  expect(run.code).toBe(0);
  expect((await graph()).edges).toEqual([
    "a.md -> target.md",
    "c.md -> target.md",
    "e.md -> target.md",
  ]);

  // Deleting the target under --no-graph, then repairing from an unrelated
  // path, drops every edge to it, the trailing-slash one included.
  await safeRm(join(docs, "target.md"));
  run = gno(
    "target.md\n",
    "index",
    "notes",
    "--paths-stdin",
    "--no-graph",
    "--no-embed"
  );
  expect(run.code).toBe(0);
  await Bun.write(join(docs, "d.md"), "# D\n\nchanged\n");
  run = gno("d.md\n", "index", "notes", "--paths-stdin", "--no-embed");
  expect(run.code).toBe(0);
  expect(await graph()).toEqual({
    active: ["a.md", "c.md", "d.md", "e.md"],
    edges: [],
    state: clean,
  });

  // The workspace resolver keeps a basename's leading space.
  await mkdir(join(docs, "dir"), { recursive: true });
  await Bun.write(join(docs, "dir", " spaced.md"), "# Spaced\n");
  await Bun.write(join(docs, "f.md"), "# F\n\nSee [[dir/ spaced.md/]].\n");
  run = gno(
    "dir/ spaced.md\nf.md\n",
    "index",
    "notes",
    "--paths-stdin",
    "--no-embed"
  );
  expect(run.code).toBe(0);
  expect((await graph()).edges).toEqual(["f.md -> dir/ spaced.md"]);
  await safeRm(join(docs, "dir", " spaced.md"));
  run = gno(
    "dir/ spaced.md\n",
    "index",
    "notes",
    "--paths-stdin",
    "--no-graph",
    "--no-embed"
  );
  expect(run.code).toBe(0);
  await Bun.write(join(docs, "d.md"), "# D\n\nchanged again\n");
  run = gno("d.md\n", "index", "notes", "--paths-stdin", "--no-embed");
  expect(run.code).toBe(0);
  expect(await graph()).toEqual({
    active: ["a.md", "c.md", "d.md", "e.md", "f.md"],
    edges: [],
    state: clean,
  });
});

test("--no-graph is listed in gno index --help", () => {
  const run = Bun.spawnSync(["bun", ENTRY, "index", "--help"], {
    env,
    stdout: "pipe",
  });
  expect(run.stdout.toString()).toContain("--no-graph");
});
