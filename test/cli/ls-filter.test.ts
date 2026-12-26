/**
 * gno ls --filter and SDK list({ filter }): typed metadata listing.
 */

import { createDefaultConfig, createGnoClient } from "@gmickel/gno";
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { LsResponse as LsJson } from "../../src/cli/commands/ls";

import { runCli } from "../../src/cli/run";
import { safeRm } from "../helpers/cleanup";
import { assertValid, loadSchema } from "../spec/schemas/validator";

const DRAFTS = 30;
const DRAFT = '{"op":"eq","key":"status","value":"draft"}';
const NOT_DRAFT =
  '{"op":"not","predicate":{"op":"eq","key":"status","value":"draft"}}';

let testDir: string;
let docsDir: string;
let stdoutData = "";
let stderrData = "";
const originalStdoutWrite = process.stdout.write.bind(process.stdout);
const originalStderrWrite = process.stderr.write.bind(process.stderr);
const originalConsoleLog = console.log.bind(console);
const originalConsoleError = console.error.bind(console);

async function cli(...args: string[]) {
  stdoutData = "";
  stderrData = "";
  process.stdout.write = (chunk: string | Uint8Array): boolean => {
    stdoutData += typeof chunk === "string" ? chunk : chunk.toString();
    return true;
  };
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    stderrData += typeof chunk === "string" ? chunk : chunk.toString();
    return true;
  };
  console.log = (...parts: unknown[]) => {
    stdoutData += `${parts.join(" ")}\n`;
  };
  console.error = (...parts: unknown[]) => {
    stderrData += `${parts.join(" ")}\n`;
  };
  try {
    const code = await runCli(["node", "gno", ...args]);
    return { code, stdout: stdoutData, stderr: stderrData };
  } finally {
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
  }
}

const note = (status: string, title: string) =>
  `---\ntitle: ${title}\ngno:\n  metadata:\n    status: ${status}\n    project: [atlas]\n---\n\n# ${title}\n`;

const lsJson = async (...args: string[]): Promise<LsJson> => {
  const result = await cli("ls", ...args, "--json");
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as LsJson;
};

beforeAll(async () => {
  testDir = await mkdtemp(join(tmpdir(), "gno-ls-filter-"));
  docsDir = join(testDir, "docs");
  await mkdir(join(docsDir, "drafts"), { recursive: true });
  process.env.GNO_CONFIG_DIR = join(testDir, "config");
  process.env.GNO_DATA_DIR = join(testDir, "data");
  process.env.GNO_CACHE_DIR = join(testDir, "cache");
  for (let index = 0; index < DRAFTS; index += 1) {
    const name = `d${String(index).padStart(2, "0")}`;
    await writeFile(join(docsDir, "drafts", `${name}.md`), note("draft", name));
  }
  await writeFile(join(docsDir, "a1.md"), note("approved", "a1"));
  await writeFile(join(docsDir, "a2.md"), note("approved", "a2"));
  await writeFile(join(docsDir, "plain.md"), "# Plain\n");
  // A null value is invalid typed metadata.
  await writeFile(
    join(docsDir, "broken.md"),
    "---\ngno:\n  metadata:\n    status: null\n---\n\n# Broken\n"
  );
  expect((await cli("init", docsDir, "--name", "work")).code).toBe(0);
  expect((await cli("update")).code).toBe(0);
}, 60_000);

afterAll(async () => {
  await safeRm(testDir);
  Reflect.deleteProperty(process.env, "GNO_CONFIG_DIR");
  Reflect.deleteProperty(process.env, "GNO_DATA_DIR");
  Reflect.deleteProperty(process.env, "GNO_CACHE_DIR");
});

describe("gno ls --filter", () => {
  test("lists exactly the matching documents, paginated over matches only", async () => {
    const all = await lsJson("--filter", DRAFT, "-n", "100");
    expect(all.meta.total).toBe(DRAFTS);
    expect(all.documents.every((d) => d.uri.includes("/drafts/"))).toBe(true);

    const page = await lsJson("--filter", DRAFT, "-n", "10", "--offset", "20");
    expect(page.meta).toMatchObject({
      total: DRAFTS,
      returned: 10,
      offset: 20,
    });
    expect(page.documents.map((d) => d.uri)).toEqual(
      all.documents.slice(20).map((d) => d.uri)
    );
  });

  test("combines with the scope argument", async () => {
    const scoped = await lsJson("gno://work/drafts/", "--filter", NOT_DRAFT);
    expect(scoped.meta.total).toBe(0);
    const approved = await lsJson("work", "--filter", NOT_DRAFT);
    // plain.md has a valid empty map, so not(eq) matches it; broken.md never.
    expect(approved.documents.map((d) => d.uri)).toEqual([
      "gno://work/a1.md",
      "gno://work/a2.md",
      "gno://work/plain.md",
    ]);
  });

  test("invalid metadata never matches and is reported as incomplete coverage", async () => {
    const result = await lsJson("--filter", NOT_DRAFT);
    expect(result.documents.some((d) => d.uri.includes("broken"))).toBe(false);
    expect(result.meta.warnings).toEqual([
      {
        code: "METADATA_COVERAGE_INCOMPLETE",
        message: expect.stringContaining("1 have invalid metadata"),
      },
    ]);

    const terminal = await cli("ls", "--filter", NOT_DRAFT);
    expect(terminal.code).toBe(0);
    expect(terminal.stdout).not.toContain("METADATA_COVERAGE");
    expect(terminal.stderr).toContain("Warning: METADATA_COVERAGE_INCOMPLETE:");
  });

  test("documents pending re-ingestion never match, even when negated", async () => {
    const db = new Database(join(testDir, "data", "index-default.sqlite"));
    try {
      db.exec(
        "UPDATE documents SET ingest_version = 6 WHERE rel_path = 'a1.md'"
      );
    } finally {
      db.close();
    }
    const result = await lsJson("--filter", NOT_DRAFT);
    expect(result.documents.map((d) => d.uri)).toEqual([
      "gno://work/a2.md",
      "gno://work/plain.md",
    ]);
    expect(result.meta.warnings?.[0]?.message).toContain(
      "1 documents need re-ingestion"
    );
    expect((await cli("update")).code).toBe(0);
  });

  test("real output validates against the ls schema", async () => {
    const schema = await loadSchema("ls");
    expect(assertValid(await lsJson("-n", "3"), schema)).toBe(true);
    expect(assertValid(await lsJson("--filter", NOT_DRAFT), schema)).toBe(true);
  });

  test("without --filter the output carries no warnings", async () => {
    const result = await lsJson("-n", "100");
    expect(result.meta).toEqual({
      total: DRAFTS + 4,
      returned: DRAFTS + 4,
      offset: 0,
    });
  });

  test("an invalid filter is the same VALIDATION error as search", async () => {
    for (const filter of ["{", '{"op":"gte","key":"n","value":"1"}']) {
      const listed = await cli("ls", "--filter", filter, "--json");
      const searched = await cli("search", "x", "--filter", filter, "--json");
      expect(listed.code).toBe(1);
      expect(searched.code).toBe(1);
      expect(listed.stderr).toContain("filter:");
      expect(listed.stderr).toBe(searched.stderr);
    }
  });
});

describe("SDK list({ filter })", () => {
  test("returns the same documents and total as the CLI", async () => {
    const config = createDefaultConfig();
    config.collections = [
      {
        name: "work",
        path: docsDir,
        pattern: "**/*",
        include: [],
        exclude: [],
      },
    ];
    const client = await createGnoClient({
      config,
      dbPath: join(testDir, "data", "index-sdk.sqlite"),
      downloadPolicy: { offline: true, allowDownload: false },
    });
    try {
      await client.update();
      const filter = { op: "eq", key: "status", value: "draft" } as const;
      const sdk = await client.list({ filter, limit: 10, offset: 20 });
      const viaCli = await lsJson(
        "--filter",
        DRAFT,
        "-n",
        "10",
        "--offset",
        "20"
      );
      expect(sdk.meta.total).toBe(viaCli.meta.total);
      expect(sdk.documents.map((d) => d.docid)).toEqual(
        viaCli.documents.map((d) => d.docid)
      );
      const negated = await client.list({
        filter: { op: "not", predicate: filter },
      });
      expect(negated.meta.warnings?.[0]?.code).toBe(
        "METADATA_COVERAGE_INCOMPLETE"
      );
      await expect(
        client.list({ filter: { op: "gte", key: "n", value: "1" } as never })
      ).rejects.toMatchObject({ code: "VALIDATION" });
    } finally {
      await client.close();
    }
  }, 60_000);
});

describe("literal URI listing on a named index", () => {
  const indexName = "prefix";
  const root = "gno://work/";
  const paths = [
    "livez",
    "live_more",
    "Live/other",
    "live/A.md.bak",
    "live/a.md",
    "live/A.md",
    "live/A.md",
    "live/_one",
    "live/%25",
    "live/%C3%A9",
    "live/two%20words",
    "live/inactive",
    "live/pending",
    "live/invalid",
    "outside/pending",
    "outside/invalid",
  ];
  let client: Awaited<ReturnType<typeof createGnoClient>>;

  beforeAll(async () => {
    client = await createGnoClient({ indexName });
    const db = new Database(client.dbPath);
    try {
      const insert = db.query(`INSERT INTO documents
        (collection, rel_path, source_hash, source_mime, source_ext, source_size,
         source_mtime, docid, uri, active, ingest_version, typed_metadata,
         metadata_error, record_source_path)
        VALUES ('work', ?, 'hash', 'text/markdown', '.md', 1, '2026-01-01',
                ?, ?, ?, ?, '{}', ?, ?)`);
      for (const [i, path] of paths.entries()) {
        insert.run(
          `row-${i}.md`,
          `#${i.toString(16).padStart(8, "0")}`,
          root + path,
          path.endsWith("inactive") ? 0 : 1,
          path.endsWith("pending") ? 6 : 7,
          path.endsWith("invalid") || path.endsWith("inactive")
            ? "invalid"
            : null,
          path === "live/A.md" ? "records.jsonl" : null
        );
      }
    } finally {
      db.close();
    }
  });

  afterAll(async () => {
    await client.close();
  });

  test("both surfaces agree with filtering the full sorted listing before pagination", async () => {
    const cliAll = await lsJson("--index", indexName);
    const sdkAll = await client.list();
    expect(cliAll.meta.total).toBe(paths.length - 1);
    expect(sdkAll.meta).toEqual(cliAll.meta);
    const isRecord = (d: { uri: string }) =>
      d.uri === "gno://work/live/A.md?index=prefix";
    expect(
      cliAll.documents.filter(isRecord).map((d) => d.source.relPath)
    ).toEqual(["row-5.md", "row-6.md"]);
    expect(
      sdkAll.documents.filter(isRecord).map((d) => d.source.relPath)
    ).toEqual(["records.jsonl", "records.jsonl"]);
    for (const suffix of [
      "",
      "live",
      "live/",
      "Live",
      "live_",
      "live/A.md",
      "live/%",
      "live/%C",
      "live/%C3%A9",
      "live/é",
      "live/two ",
      "live/A.md?index=prefix",
    ]) {
      const scope = root + suffix;
      for (const offset of [0, 2, 30]) {
        const limit = 4;
        const page = (all: LsJson) => {
          const matches = all.documents.filter((d) =>
            d.uri.split("?")[0]?.startsWith(scope)
          );
          const documents = matches.slice(offset, offset + limit);
          return {
            documents,
            meta: { total: matches.length, returned: documents.length, offset },
          };
        };
        expect(
          await lsJson(
            scope,
            "--index",
            indexName,
            "-n",
            String(limit),
            ...(offset ? ["--offset", String(offset)] : [])
          )
        ).toEqual(page(cliAll));
        expect(await client.list({ scope, limit, offset })).toEqual(
          page(sdkAll)
        );
      }
    }
  });

  test("negation counts only active, in-scope metadata gaps", async () => {
    const scope = `${root}live/`;
    const meta = {
      total: 8,
      returned: 8,
      offset: 0,
      warnings: [
        {
          code: "METADATA_COVERAGE_INCOMPLETE",
          message:
            "Typed metadata coverage is incomplete: 1 documents need re-ingestion and 1 have invalid metadata within the listing scope.",
        },
      ],
    };
    expect(
      (await lsJson(scope, "--index", indexName, "--filter", NOT_DRAFT)).meta
    ).toEqual(meta);
    expect(
      (await client.list({ scope, filter: JSON.parse(NOT_DRAFT) })).meta
    ).toEqual(meta);
  });

  test("invalid SDK URI scopes still fail validation", async () => {
    for (const scope of ["gno://", "gno://work"]) {
      const result = await client
        .list({ scope })
        .catch((error: unknown) => error);
      expect(result).toMatchObject({ code: "VALIDATION" });
    }
  });
});

test("URI listings map only scoped rows and never truncate broad prefixes", async () => {
  const indexName = "broad";
  const client = await createGnoClient({ indexName });
  try {
    const db = new Database(client.dbPath);
    try {
      db.exec(`WITH RECURSIVE ids(i) AS (
          SELECT 0 UNION ALL SELECT i + 1 FROM ids WHERE i < 4101
        )
        INSERT INTO documents (collection, rel_path, source_hash, source_mime,
          source_ext, source_size, source_mtime, docid, uri, typed_metadata, active)
        SELECT 'work', i || '.md', 'hash', 'text/markdown', '.md', 1, '2026-01-01',
          printf('#%08x', i), CASE i
            WHEN 0 THEN 'gno://work/corrupt.md'
            WHEN 4101 THEN 'gno://work/live_more/inactive.md'
            ELSE printf('gno://work/live/%04d.md', i) END,
          CASE WHEN i IN (0, 4101) THEN '[]' ELSE '{}' END, i <> 4101 FROM ids`);
    } finally {
      db.close();
    }
    const scope = "gno://work/live/";
    const sdk = await client.list({ scope, offset: 4096 });
    expect(sdk.meta).toEqual({ total: 4100, returned: 4, offset: 4096 });
    expect(
      await lsJson(scope, "--index", indexName, "--offset", "4096")
    ).toEqual(JSON.parse(JSON.stringify(sdk)));
    expect((await client.list({ scope: `${scope}0001` })).meta.total).toBe(1);
    // Removing the slash includes the corrupt inactive sibling. A raw
    // non-ASCII prefix still reads every row before applying startsWith.
    for (const prefix of ["corrupt", "live_more/", "live", "é"]) {
      const uri = `gno://work/${prefix}`;
      const result = await client
        .list({ scope: uri })
        .catch((error: unknown) => error);
      expect(result).toMatchObject({ code: "STORE" });
      const listed = await cli("ls", uri, "--index", indexName, "--json");
      expect(listed.code).toBe(2);
      expect(listed.stderr).toContain("Invalid typed metadata");
    }
  } finally {
    await client.close();
  }
});
