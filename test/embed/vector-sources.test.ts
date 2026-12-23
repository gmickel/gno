/**
 * Taking vectors from another machine: two real indexes over the same notes,
 * joined by a stand-in `ssh` that runs the requested command against the other
 * index in a real `gno vec export` process. Only the embedding model is fake.
 */

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
// Bun has no directory, copy, permission or OS/path equivalents.
import { chmod, cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import type { EmbedSourceConfig } from "../../src/config/embed-sources";
import type { EmbedBacklogDeps } from "../../src/embed/backlog";
import type { VectorSourceDeps } from "../../src/embed/vector-sources";
import type { EmbeddingPort } from "../../src/llm/types";
import type { VectorIndexPort } from "../../src/store/vector";

import { getIndexDbPath } from "../../src/app/constants";
import { formatEmbed } from "../../src/cli/commands/embed";
import { runCli } from "../../src/cli/run";
import { DEFAULT_FTS_TOKENIZER } from "../../src/config/types";
import { acquireCliWriteLease } from "../../src/core/write-lease";
import { embedBacklog } from "../../src/embed/backlog";
import { resolveVectorSources } from "../../src/embed/vector-sources";
import {
  withBackgroundInference,
  withOwnedInferenceScope,
} from "../../src/llm/inference-scope";
import { getActivePreset } from "../../src/llm/registry";
import { createEmbedScheduler } from "../../src/serve/embed-scheduler";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { createVectorStatsPort } from "../../src/store/vector/stats";
import { safeRm } from "../helpers/cleanup";

const MODEL = getActivePreset({
  version: "1.0" as const,
  ftsTokenizer: DEFAULT_FTS_TOKENIZER,
  collections: [],
  contexts: [],
}).embed;
const DIMENSIONS = 8;
const NOTES = 12;
const SECRET = "Zebrafish";
const envKeys = [
  "GNO_CONFIG_DIR",
  "GNO_DATA_DIR",
  "GNO_CACHE_DIR",
  "PATH",
  "FAKE_ROOT",
] as const;
const savedEnv = envKeys.map((key) => [key, process.env[key]] as const);
/** The stand-in is a shell script, and SSH sources need macOS or Linux. */
const sshTest = test.skipIf(process.platform === "win32");

let root: string;

const SSH = `#!/bin/sh
while [ "$1" != "--" ]; do shift; done
host=$2
echo "$host" >> "$FAKE_ROOT/ssh.log"
export GNO_CONFIG_DIR="$FAKE_ROOT/peer/config" GNO_DATA_DIR="$FAKE_ROOT/peer/data" GNO_CACHE_DIR="$FAKE_ROOT/peer/cache"
export PATH=/usr/bin:/bin SHELL="$FAKE_ROOT/bin/login-shell"
echo "Welcome to $host"
case "$host" in
  down) echo "ssh: connect to host down port 22: No route to host" >&2; exit 255 ;;
  old) echo "error: unknown command 'export'" >&2; exit 1 ;;
  bare) export SHELL=/bin/false ;;
  hangs) exec sleep 60 ;;
  cut)
    sh -c "$3" > "$FAKE_ROOT/cut.bin"
    head -c "$(($(wc -c < "$FAKE_ROOT/cut.bin") - ${32 + 4 * (32 + DIMENSIONS * 4)}))" "$FAKE_ROOT/cut.bin"
    exit 0 ;;
esac
exec sh -c "$3"
`;

/** Only this shell knows where gno is, and it prints a greeting first. */
const LOGIN_SHELL = `#!/bin/sh
echo "Good morning"
PATH="$FAKE_ROOT/remote-bin:$PATH"
eval "$2"
`;

/** Unit vector derived from the text alone, as a real model's would be. */
function vectorFor(text: string, salt = ""): number[] {
  const digest = new Bun.CryptoHasher("sha256").update(salt + text).digest();
  const raw = [...digest.subarray(0, DIMENSIONS)].map((byte) => byte - 127.5);
  const length = Math.hypot(...raw);
  return raw.map((value) => value / length);
}

function createPort(options: {
  salt?: string;
  weights?: string;
  onEmbed?: () => void;
}) {
  const embedded: string[] = [];
  const embedBatch = (texts: string[]) => {
    options.onEmbed?.();
    embedded.push(...texts);
    return Promise.resolve({
      ok: true as const,
      value: texts.map((text) => vectorFor(text, options.salt)),
    });
  };
  const port: EmbeddingPort = {
    modelUri: MODEL,
    init: () => Promise.resolve({ ok: true, value: undefined }),
    embed: async (text) => {
      const result = await embedBatch([text]);
      return { ok: true, value: result.value[0]! };
    },
    embedBatch,
    dimensions: () => DIMENSIONS,
    getIdentity: () => ({
      contextSize: 512,
      truncationPolicy: "test-tail-v1",
      modelFingerprint: (options.weights ?? "b").repeat(64),
      runtimeFingerprint: "a".repeat(64),
      runtimeLabel: "CPU, Bun test",
    }),
    dispose: () => Promise.resolve(),
  };
  return { port, embedded };
}

function useMachine(name: "peer" | "here"): void {
  process.env.GNO_CONFIG_DIR = join(root, name, "config");
  process.env.GNO_DATA_DIR = join(root, name, "data");
  process.env.GNO_CACHE_DIR = join(root, name, "cache");
}

async function cli(...args: string[]): Promise<{ code: number; out: string }> {
  const writeOut = process.stdout.write.bind(process.stdout);
  const writeErr = process.stderr.write.bind(process.stderr);
  let out = "";
  const capture = (chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  };
  process.stdout.write = capture;
  process.stderr.write = capture;
  try {
    return { code: await runCli(["node", "gno", ...args]), out };
  } finally {
    process.stdout.write = writeOut;
    process.stderr.write = writeErr;
  }
}

async function withStore<T>(
  run: (store: SqliteAdapter) => Promise<T>
): Promise<T> {
  const store = new SqliteAdapter();
  const opened = await store.open(getIndexDbPath(), DEFAULT_FTS_TOKENIZER);
  if (!opened.ok) throw new Error(opened.error.message);
  try {
    return await run(store);
  } finally {
    await store.close();
  }
}

const count = (store: SqliteAdapter, sql: string): number =>
  store.getRawDb().query<{ n: number }, []>(`SELECT count(*) AS n ${sql}`).get()
    ?.n ?? -1;

const vectorIndex = {
  searchAvailable: true,
  model: MODEL,
  dimensions: DIMENSIONS,
  vecDirty: false,
} as unknown as VectorIndexPort;

/** One embedding pass on this machine's index. */
function pass(
  sources: EmbedSourceConfig[],
  options: {
    port?: Parameters<typeof createPort>[0];
    deps?: Partial<EmbedBacklogDeps>;
    sources?: Partial<VectorSourceDeps>;
    onEmbed?: (store: SqliteAdapter) => void;
  } = {}
) {
  return withStore(async (store) => {
    const { port, embedded } = createPort({
      ...options.port,
      onEmbed: () => options.onEmbed?.(store),
    });
    const result = await embedBacklog({
      statsPort: createVectorStatsPort(store.getRawDb()),
      embedPort: port,
      vectorIndex,
      modelUri: MODEL,
      sources: {
        list: resolveVectorSources(undefined, sources),
        ...options.sources,
      },
      ...options.deps,
    });
    if (!result.ok) throw new Error(result.error.message);
    return {
      ...result.value,
      /** Texts this machine computed itself, the sample check included. */
      computed: embedded.length,
      vectors: count(store, "FROM vector_owners"),
      active: count(store, "FROM vector_partitions WHERE state = 'active'"),
    };
  });
}

async function connections(): Promise<string[]> {
  const log = Bun.file(join(root, "ssh.log"));
  return (await log.exists()) ? (await log.text()).trim().split("\n") : [];
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gno-vector-sources-"));
  process.env.FAKE_ROOT = root;
  for (const directory of ["bin", "remote-bin"])
    await mkdir(join(root, directory));
  await Bun.write(join(root, "bin", "ssh"), SSH);
  await Bun.write(join(root, "bin", "login-shell"), LOGIN_SHELL);
  await Bun.write(
    join(root, "remote-bin", "gno"),
    `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dir, "../../src/index.ts")}" "$@"\n`
  );
  for (const script of ["bin/ssh", "bin/login-shell", "remote-bin/gno"])
    await chmod(join(root, script), 0o755);
  process.env.PATH = `${join(root, "bin")}${delimiter}${process.env.PATH}`;

  // The same notes under another path and collection name on each machine;
  // this one has a note the peer never saw.
  for (const machine of ["peer", "here"] as const) {
    const notes = join(root, machine, "notes");
    for (let i = 0; i < NOTES; i++)
      await Bun.write(
        join(notes, `note-${i}.md`),
        `# ${SECRET} ${i}\n\nBody of note ${i}.\n`
      );
    useMachine(machine);
    expect((await cli("init", notes, "--name", `${machine}-notes`)).code).toBe(
      0
    );
    expect((await cli("update")).code).toBe(0);
  }
  await Bun.write(join(root, "here/notes/own.md"), "# Own\n\nOnly here.\n");
  expect((await cli("update")).code).toBe(0);
  useMachine("peer");
  expect((await pass([])).vectors).toBe(NOTES);
  for (const machine of ["peer", "here"])
    await cp(join(root, machine), join(root, `${machine}-clean`), {
      recursive: true,
    });
}, 60_000);

async function reset(machine: "peer" | "here"): Promise<void> {
  await safeRm(join(root, machine));
  await cp(join(root, `${machine}-clean`), join(root, machine), {
    recursive: true,
  });
}

/** Every test starts with a full index on the peer and no vectors here. */
beforeEach(async () => {
  await reset("peer");
  await reset("here");
  await safeRm(join(root, "ssh.log"));
  useMachine("here");
});

afterAll(async () => {
  for (const [key, value] of savedEnv)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  await safeRm(root);
});

sshTest(
  "takes the peer's vectors, embeds only the rest, and then needs no peer",
  async () => {
    const result = await pass(["peer"]);
    expect(result.sources).toEqual([
      { source: "peer", requested: NOTES + 1, received: NOTES, rejected: 0 },
    ]);
    expect(result).toMatchObject({
      fetched: NOTES,
      embedded: 1,
      errors: 0,
      // The sample of 8, and the note the peer does not have.
      computed: 9,
      vectors: NOTES + 1,
      active: 1,
    });
    await withStore(async (store) => {
      const stored = store
        .getRawDb()
        .query<{ text: string; embedding: Uint8Array }, []>(
          `SELECT c.text, v.embedding FROM vector_owners o
           JOIN vector_variants v ON v.variant_id = o.variant_id
           JOIN content_chunks c ON c.mirror_hash = o.mirror_hash AND c.seq = o.seq`
        )
        .all();
      expect(stored).toHaveLength(NOTES + 1);
    });

    // Nothing pending: no connection.
    await pass(["peer"]);
    expect(await connections()).toEqual(["peer"]);

    // One edited note on both machines; the peer passed its check before.
    for (const machine of ["peer", "here"] as const) {
      useMachine(machine);
      await Bun.write(
        join(root, machine, "notes/note-0.md"),
        "# Edited\n\nNew body.\n"
      );
      expect((await cli("update")).code).toBe(0);
      if (machine === "peer") await pass([]);
    }
    expect(await pass(["peer"])).toMatchObject({ fetched: 1, computed: 0 });
  },
  30_000
);

sshTest(
  "asks the next source for what is missing",
  async () => {
    const file = join(root, "own.gnovec");
    await pass([]);
    const exported = await cli(
      "vec",
      "export",
      "-c",
      "here-notes",
      "-o",
      file,
      "--json"
    );
    expect(exported.code).toBe(0);
    expect(JSON.parse(exported.out)).toMatchObject({ vectors: NOTES + 1 });
    await reset("here");

    const result = await pass(["down", "peer", file]);
    expect(result.sources).toMatchObject([
      { source: "down", requested: NOTES + 1, received: 0 },
      { source: "peer", requested: NOTES + 1, received: NOTES },
      { source: file, requested: 1, received: 1 },
    ]);
    expect(result).toMatchObject({ fetched: NOTES + 1, embedded: 0 });
  },
  30_000
);

sshTest(
  "a source that cannot help is named once and the notes are embedded here",
  async () => {
    const reasons = {
      down: "not reachable (ssh: connect to host down port 22: No route to host)",
      old: "its GNO is too old to share vectors; update it",
      bare: "GNO could not be started there",
    };
    const result = await pass(Object.keys(reasons));
    expect(result).toMatchObject({ fetched: 0, embedded: NOTES + 1 });
    for (const [index, reason] of Object.values(reasons).entries())
      expect(result.sources?.[index]?.error).toContain(reason);
    expect(result.sources?.[2]?.error).toContain("set `command`");
  },
  30_000
);

sshTest(
  "a configured command and index name are used on the other machine",
  async () => {
    const gno = join(root, "remote-bin", "gno");
    expect(await pass([{ host: "bare", command: gno }])).toMatchObject({
      fetched: NOTES,
    });
    await reset("here");
    const other = await pass([
      { host: "bare", command: gno, index: "it's-missing" },
    ]);
    expect(other.fetched).toBe(0);
    expect(other.sources?.[0]?.error).toBeTruthy();
  },
  30_000
);

sshTest(
  "stores nothing from other weights and says what differs",
  async () => {
    const result = await pass(["peer"], { port: { weights: "c" } });
    expect(result).toMatchObject({ fetched: 0, embedded: NOTES + 1 });
    expect(result.sources?.[0]).toMatchObject({ received: 0, rejected: 0 });
    expect(result.sources?.[0]?.error).toContain("embeds with other settings");
  },
  30_000
);

sshTest(
  "rejects a source whose vectors differ from the ones computed here",
  async () => {
    const result = await pass(["peer"], { port: { salt: "damaged" } });
    expect(result).toMatchObject({ fetched: 0, embedded: NOTES + 1 });
    expect(result.sources?.[0]).toMatchObject({
      received: NOTES,
      rejected: NOTES,
    });
    expect(result.sources?.[0]?.error).toContain("do not match");
  },
  30_000
);

sshTest(
  "keeps what arrived before a transfer broke off, and asks for the rest next time",
  async () => {
    const first = await pass(["cut"], { sources: { fetchOnly: true } });
    expect(first).toMatchObject({ fetched: 8, embedded: 0, active: 0 });
    expect(first.sources?.[0]).toMatchObject({
      received: 8,
      error: "the transfer broke off",
    });
    const second = await pass(["peer"]);
    expect(second.sources).toMatchObject([
      { requested: NOTES + 1 - 8, received: NOTES - 8 },
    ]);
    expect(second).toMatchObject({ vectors: NOTES + 1, active: 1 });
  },
  30_000
);

sshTest(
  "a note edited during the transfer does not get its old vector",
  async () => {
    let edited = false;
    const result = await pass(["peer"], {
      sources: { fetchOnly: true },
      // The sample check runs between receiving and storing.
      onEmbed: (store) => {
        if (edited) return;
        edited = true;
        store
          .getRawDb()
          .run(
            "UPDATE documents SET title = 'New' WHERE rel_path = 'note-3.md'"
          );
      },
    });
    expect(result).toMatchObject({ fetched: NOTES - 1, vectors: NOTES - 1 });
  },
  30_000
);

sshTest(
  "fetch-only leaves unknown notes pending but binds text stored here already",
  async () => {
    await pass(["peer"], { sources: { fetchOnly: true } });
    await Bun.write(
      join(root, "here/notes/copy.md"),
      `# ${SECRET} 1\n\nBody of note 1.\n`
    );
    expect((await cli("update")).code).toBe(0);
    const result = await pass(["down"], { sources: { fetchOnly: true } });
    expect(result).toMatchObject({
      embedded: 1,
      fetched: 0,
      computed: 0,
      vectors: NOTES + 1,
      active: 0,
    });
    expect(
      formatEmbed(
        {
          success: true,
          ...result,
          contentionErrors: 0,
          duration: 1,
          model: MODEL,
          searchAvailable: true,
          remaining: 1,
        },
        { fetchOnly: true }
      )
    ).toContain("1 chunks remaining");
  },
  30_000
);

sshTest(
  "cancelling a pass ends the connection",
  async () => {
    const controller = new AbortController();
    const started = performance.now();
    const running = withOwnedInferenceScope({ signal: controller.signal }, () =>
      pass(["hangs"])
    );
    setTimeout(() => controller.abort(), 500);
    expect(
      await running.then(
        () => "finished",
        () => "cancelled"
      )
    ).toBe("cancelled");
    expect(performance.now() - started).toBeLessThan(10_000);
  },
  30_000
);

sshTest(
  "the background embedder leaves a failing source alone and reports it once",
  async () => {
    const errors: string[] = [];
    const logError = console.error;
    console.error = (message: string) => errors.push(message);
    try {
      await withStore(async (store) => {
        const { port } = createPort({});
        const scheduler = createEmbedScheduler({
          db: store.getRawDb(),
          getEmbedPort: () => port,
          getVectorIndex: () => vectorIndex,
          getModelUri: () => MODEL,
          getEmbedSources: () => ["down", "peer"],
        });
        expect(await scheduler.triggerNow()).toMatchObject({
          embedded: NOTES + 1,
          errors: 0,
        });
        store.getRawDb().run("UPDATE documents SET title = 'New'");
        expect(await scheduler.triggerNow()).toMatchObject({ errors: 0 });
        await scheduler.dispose();
      });
    } finally {
      console.error = logError;
    }
    expect(await connections()).toEqual(["down", "peer", "peer"]);
    expect(errors.filter((line) => line.includes("source down"))).toHaveLength(
      1
    );
  },
  30_000
);

sshTest(
  "a background fetch stops when another writer is active and finishes later",
  async () => {
    const background = (free: boolean) => {
      let turns = 0;
      return withBackgroundInference(() =>
        withOwnedInferenceScope({}, () =>
          pass(["peer"], {
            deps: {
              // The first turn prepares the partition.
              acquireWriteTurn: () =>
                Promise.resolve(
                  free || ++turns === 1 ? () => Promise.resolve() : null
                ),
            },
          })
        )
      );
    };
    expect(await background(false)).toMatchObject({
      deferred: true,
      vectors: 0,
    });
    expect(await background(true)).toMatchObject({
      fetched: NOTES,
      vectors: NOTES + 1,
    });
  },
  30_000
);

sshTest("a receipt names only sources that were asked", async () => {
  // The only source is still in its pause.
  const paused = await pass(["down"], {
    sources: { retryAt: new Map([["down", Date.now() + 60_000]]) },
  });
  expect(paused).toMatchObject({ embedded: NOTES + 1 });
  expect(paused.sources).toBeUndefined();

  // Every pending chunk has a stored vector already.
  await withStore(async (store) => {
    store.getRawDb().run("DELETE FROM vector_owners");
  });
  const rebound = await pass(["peer"]);
  expect(rebound).toMatchObject({ embedded: NOTES + 1, computed: 0 });
  expect(rebound.sources).toBeUndefined();
  expect(await connections()).toEqual([]);
});

sshTest(
  "vectors that cannot be stored are reported and stay wanted",
  async () => {
    const file = join(root, "peer.gnovec");
    useMachine("peer");
    await cli("vec", "export", "-c", "peer-notes", "-o", file);
    useMachine("here");
    const result = await pass(["peer", file], {
      sources: { fetchOnly: true },
      onEmbed: (store) =>
        store.getRawDb()
          .run(`CREATE TRIGGER IF NOT EXISTS full BEFORE INSERT ON vector_variants
              BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`),
    });
    expect(result).toMatchObject({ fetched: 0, embedded: 0, vectors: 0 });
    expect(result.sources).toHaveLength(2);
    for (const receipt of result.sources ?? [])
      expect(receipt).toMatchObject({
        requested: NOTES + 1,
        error: "its vectors could not be stored in this index",
      });
  }
);

test("an exported file holds no text or names and imports elsewhere", async () => {
  useMachine("peer");
  const file = join(root, "peer.gnovec");
  // Exporting works while another process writes to the index.
  const lease = await acquireCliWriteLease({
    dbPath: getIndexDbPath(),
    waitMs: 0,
  });
  expect(lease.ok).toBe(true);
  const exported = await cli("vec", "export", "-c", "peer-notes", "-o", file);
  if (lease.ok) await lease.release();
  expect(exported.code).toBe(0);
  expect(exported.out).toContain(`Exported ${NOTES} vectors`);
  const content = Buffer.from(await Bun.file(file).arrayBuffer()).toString(
    "latin1"
  );
  for (const private_ of [SECRET, "Body of note", "note-", "peer-notes", root])
    expect(content).not.toContain(private_);

  useMachine("here");
  expect(await pass([file])).toMatchObject({ fetched: NOTES, embedded: 1 });

  // Another file under the same name is checked again, however few it adds.
  for (const machine of ["peer", "here"] as const) {
    useMachine(machine);
    await Bun.write(
      join(root, machine, "notes/note-0.md"),
      "# Edited\n\nNew body.\n"
    );
    expect((await cli("update")).code).toBe(0);
    if (machine === "here") continue;
    await pass([], { port: { salt: "damaged" } });
    await cli("vec", "export", "-c", "peer-notes", "-o", file);
  }
  const replaced = await pass([file]);
  expect(replaced).toMatchObject({ fetched: 0, embedded: 1 });
  expect(replaced.sources?.[0]?.error).toContain("do not match");
}, 30_000);

test("a damaged or missing file is reported and the notes are embedded here", async () => {
  const text = join(root, "text.gnovec");
  await Bun.write(text, "not vectors");
  const missing = join(dirname(text), "missing.gnovec");
  const result = await pass([text, missing]);
  expect(result.sources?.map(({ error }) => error)).toEqual([
    "the file is incomplete",
    "file not found",
  ]);
  expect(result).toMatchObject({ fetched: 0, embedded: NOTES + 1 });
});

test("vec export refuses a request it cannot answer", async () => {
  useMachine("peer");
  const file = join(root, "refused.gnovec");
  for (const args of [
    [],
    ["-o", file],
    ["-c", "peer-notes"],
    ["-c", "unknown", "-o", file],
    ["-c", "peer-notes", "-o", join(root, "refused.bin")],
    ["--hashes-stdin", "-c", "peer-notes"],
  ])
    expect((await cli("vec", "export", ...args)).code).toBe(1);
  expect(await Bun.file(file).exists()).toBe(false);
});

test("source options that cannot apply are refused before any work", async () => {
  const from = ["--from", "peer"];
  for (const args of [
    ["embed", "--from", "-oProxyCommand=true"],
    ["embed", "--from", "none,peer"],
    ["embed", "--from", ","],
    ["embed", "--fetch-only"],
    ["embed", "--force", ...from],
    ["embed", "--model", "http://localhost:9/v1/embeddings#m", ...from],
    ["index", "--no-embed", ...from],
  ])
    expect((await cli(...args)).code).toBe(1);
  expect(await connections()).toEqual([]);
});
