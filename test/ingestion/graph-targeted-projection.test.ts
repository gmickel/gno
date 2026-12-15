/**
 * Targeted graph projection: with no graph hints, no stored frontmatter
 * reference and no affected source declaring relations, an incremental
 * projection plans from the SQL inventory delta instead of loading every
 * document. Each step must match a fresh full projection exactly; anything
 * needing workspace-wide resolution falls back to the full-inventory plan.
 */
import { expect, test } from "bun:test";

import type { NormalizedContentTypeRule } from "../../src/config";
import type { GraphReferenceDocument } from "../../src/store/types";

import { rules } from "../../evals/fixtures/acceptance/graph-reconciliation/fixture";
import {
  compareGraph,
  openFixture,
  snapshot,
} from "../../evals/fixtures/acceptance/graph-reconciliation/oracle";
import { SyncService } from "../../src/ingestion";
import { projectGraph } from "../../src/ingestion/graph-reconciliation";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";

type Fixture = Awaited<ReturnType<typeof openFixture>>;

/** Link-only sources: wiki by title, cross-collection, path and markdown links. */
function linkSources(): Record<string, string> {
  return {
    "outside/source.md":
      "# Source\n[[targets:Future]]\n[[targets:Renamed]]\n[[targets:moved]]\n",
    "outside/peer.md": "# Peer\n[[targets:Future]]\n",
    "targets/anchor.md":
      "# Anchor\n[[Future]]\n[[sub/deep]]\n[opaque](opaque.md)\n[moved](moved.md)\n",
  };
}

const steps: Array<[string, (sources: Record<string, string>) => void]> = [
  ["add", (s) => void (s["targets/opaque.md"] = "# Future\n")],
  ["ambiguous", (s) => void (s["targets/duplicate.md"] = "# Future\n")],
  ["nested", (s) => void (s["targets/sub/deep.md"] = "# Deep\n[[Anchor]]\n")],
  ["unique", (s) => void delete s["targets/duplicate.md"]],
  ["body-only", (s) => void (s["targets/opaque.md"] = "# Future\nmore\n")],
  [
    "rename",
    (s) => {
      s["targets/moved.md"] = s["targets/opaque.md"]!;
      delete s["targets/opaque.md"];
    },
  ],
  ["title", (s) => void (s["targets/moved.md"] = "# Renamed\n")],
  [
    "link-edit",
    (s) => void (s["targets/sub/deep.md"] = "# Deep\n[[Renamed]]\n"),
  ],
  ["delete", (s) => void delete s["targets/moved.md"]],
];

/** Count whole-index graph reads; the targeted plan never makes one. */
function spyWholeIndexReads(store: SqliteAdapter): { count: number } {
  const reads = { count: 0 };
  const identities = store.listGraphDocumentIdentities.bind(store);
  store.listGraphDocumentIdentities = () => {
    reads.count++;
    return identities();
  };
  const graph = store.graphReferenceStore.bind(store);
  store.graphReferenceStore = () => {
    const inner = graph();
    return {
      ...inner,
      readInventory: () => {
        reads.count++;
        return inner.readInventory();
      },
    };
  };
  return reads;
}

/**
 * Sync every path of `targets` the step can have touched, as a watcher would.
 * `closure-only` projects afterwards without requested sources, so the
 * inventory closure alone must find every affected source.
 */
async function syncTargets(
  fixture: Fixture,
  paths: Iterable<string>,
  contentTypeRules: NormalizedContentTypeRule[] = [],
  mode: "sync-paths" | "closure-only" = "sync-paths"
) {
  const relPaths = [...new Set(paths)]
    .filter((path) => path.startsWith("targets/"))
    .map((path) => path.slice("targets/".length))
    .sort();
  const result = await new SyncService().syncPaths(
    fixture.collections[0]!,
    fixture.store,
    relPaths,
    { contentTypeRules, projectTypedEdges: mode === "sync-paths" }
  );
  if (mode === "closure-only")
    result.errors.push(
      ...(await projectGraph(fixture.store, { contentTypeRules }))
    );
  return result;
}

/** A fresh index of the same sources, inserted in the same order, projected in full. */
async function freshProjection(
  sources: Record<string, string>,
  order: string[],
  contentTypeRules: NormalizedContentTypeRule[] = []
) {
  const fresh = await openFixture();
  try {
    await fresh.write(sources);
    const service = new SyncService();
    for (const path of order) {
      if (!(path in sources)) continue;
      const collection = fresh.collections.find((item) =>
        path.startsWith(`${item.name}/`)
      )!;
      await service.syncPaths(
        collection,
        fresh.store,
        [path.slice(collection.name.length + 1)],
        { contentTypeRules, projectTypedEdges: false }
      );
    }
    const errors = await service.reconcileTypedEdges(fresh.store, {
      contentTypeRules,
    });
    if (errors.length) throw new Error(JSON.stringify(errors));
    return await snapshot(fresh.store);
  } finally {
    await fresh.close();
  }
}

function insertionOrder(store: SqliteAdapter): string[] {
  return store
    .getRawDb()
    .query<{ path: string }, []>(
      "SELECT collection || '/' || rel_path AS path FROM documents ORDER BY id"
    )
    .all()
    .map(({ path }) => path);
}

/** The inventory holds exactly the active documents' identities. */
function expectExactInventory(store: SqliteAdapter) {
  const db = store.getRawDb();
  expect(
    db.query("SELECT dirty, in_progress FROM graph_projection_state").get()
  ).toEqual({ dirty: 0, in_progress: 0 });
  expect(
    db
      .query(
        `SELECT d.id FROM documents d LEFT JOIN graph_reference_documents r ON r.document_id = d.id
         WHERE d.active = 1 AND (r.document_id IS NULL OR r.rel_path IS NOT d.rel_path
           OR r.title IS NOT d.title OR r.source_hash IS NOT d.source_hash)
         UNION ALL
         SELECT document_id FROM graph_reference_documents
         WHERE document_id NOT IN (SELECT id FROM documents WHERE active = 1)`
      )
      .all()
  ).toEqual([]);
}

for (const mode of ["sync-paths", "closure-only"] as const)
  test(`link-only path syncs project without whole-index reads and match a fresh full projection (${mode})`, async () => {
    const fixture = await openFixture();
    try {
      const sources = linkSources();
      await fixture.write(sources);
      await new SyncService().syncAll(fixture.collections, fixture.store);
      const reads = spyWholeIndexReads(fixture.store);
      let linkEdges = 0;
      for (const [step, apply] of steps) {
        const before = new Set(Object.keys(sources));
        apply(sources);
        await fixture.write(sources);
        const result = await syncTargets(
          fixture,
          [...before, ...Object.keys(sources)],
          [],
          mode
        );
        expect({ step, errors: result.errors }).toEqual({ step, errors: [] });
        expect({ step, reads: reads.count }).toEqual({ step, reads: 0 });
        expectExactInventory(fixture.store);
        const actual = await snapshot(fixture.store);
        const expected = await freshProjection(
          sources,
          insertionOrder(fixture.store)
        );
        expect(compareGraph(step, expected, actual).failures).toEqual([]);
        linkEdges = Math.max(
          linkEdges,
          (actual as { edges: unknown[] }).edges.length
        );
      }
      // The scenario exercises resolved links, not only an empty graph.
      expect(linkEdges).toBeGreaterThan(4);
    } finally {
      await fixture.close();
    }
  }, 60_000);

test("a declared relation, a stored reference or a graph hint selects the full-inventory plan", async () => {
  const fixture = await openFixture();
  try {
    const sources = linkSources();
    sources["targets/opaque.md"] = "# Future\n";
    await fixture.write(sources);
    await new SyncService().syncAll(fixture.collections, fixture.store);
    const reads = spyWholeIndexReads(fixture.store);

    // A changed source declaring a relation needs workspace-wide resolution.
    sources["targets/anchor.md"] =
      '---\nrelations:\n  knows: ["Future"]\n---\n# Anchor\n[[Future]]\n';
    await fixture.write(sources);
    expect((await syncTargets(fixture, ["targets/anchor.md"])).errors).toEqual(
      []
    );
    expect(reads.count).toBeGreaterThan(0);
    expectExactInventory(fixture.store);
    const relation = await snapshot(fixture.store);
    expect(JSON.stringify(relation)).toContain('"confidence":"manual"');
    expect(
      compareGraph(
        "relation",
        await freshProjection(sources, insertionOrder(fixture.store)),
        relation
      ).failures
    ).toEqual([]);

    // Any stored reference keeps later projections on the full plan: a
    // body-only edit elsewhere can still change how that reference resolves.
    reads.count = 0;
    sources["targets/opaque.md"] = "# Future\nedited\n";
    await fixture.write(sources);
    expect((await syncTargets(fixture, ["targets/opaque.md"])).errors).toEqual(
      []
    );
    expect(reads.count).toBeGreaterThan(0);
    expect(
      compareGraph(
        "stored-reference",
        await freshProjection(sources, insertionOrder(fixture.store)),
        await snapshot(fixture.store)
      ).failures
    ).toEqual([]);

    // Removing the relation returns to the targeted plan once its stored
    // reference is gone.
    sources["targets/anchor.md"] = "# Anchor\n[[Future]]\n";
    await fixture.write(sources);
    await syncTargets(fixture, ["targets/anchor.md"]);
    reads.count = 0;
    sources["targets/opaque.md"] = "# Future\nagain\n";
    await fixture.write(sources);
    expect((await syncTargets(fixture, ["targets/opaque.md"])).errors).toEqual(
      []
    );
    expect(reads.count).toBe(0);

    // Configured graph hints resolve hinted sources' links in memory.
    reads.count = 0;
    sources["targets/opaque.md"] = "# Future\nhinted\n";
    await fixture.write(sources);
    expect(
      (await syncTargets(fixture, ["targets/opaque.md"], rules())).errors
    ).toEqual([]);
    expect(reads.count).toBeGreaterThan(0);
    expectExactInventory(fixture.store);
  } finally {
    await fixture.close();
  }
}, 60_000);

test("a link edit without a changed identity still recovers in full", async () => {
  const fixture = await openFixture();
  try {
    const sources = linkSources();
    sources["targets/opaque.md"] = "# Future\n";
    await fixture.write(sources);
    await new SyncService().syncAll(fixture.collections, fixture.store);
    const anchor = await fixture.store.getDocument("targets", "anchor.md");
    if (!anchor.ok || !anchor.value) throw new Error("missing anchor");
    expect(
      (await fixture.store.setDocLinks(anchor.value.id, [], "parsed")).ok
    ).toBe(true);
    const reads = spyWholeIndexReads(fixture.store);
    const result = await new SyncService().syncPaths(
      fixture.collections[0]!,
      fixture.store,
      ["opaque.md"]
    );
    expect(result.errors).toEqual([]);
    expect(reads.count).toBeGreaterThan(0);
    expectExactInventory(fixture.store);
  } finally {
    await fixture.close();
  }
});

/**
 * A configured (graph-hint) source linking `[[some%20file.md]]`: the hint
 * resolver decodes `%20` as a relative path, while the stored reference keeps
 * the encoded spelling. Each change is synced without projection, then an
 * unrelated graph-enabled sync must repair it exactly as a forced rebuild.
 */
async function encodedConfiguredLink(
  initial: Record<string, string>,
  initialEdges: string[],
  steps: Array<[string, (sources: Record<string, string>) => void, string[]]>
) {
  const fixture = await openFixture();
  try {
    const contentTypeRules = rules();
    const db = fixture.store.getRawDb();
    const edges = () =>
      db
        .query<{ edge: string }, []>(
          `SELECT s.rel_path || ' -> ' || d.rel_path AS edge FROM doc_edges e
           JOIN documents s ON s.id = e.src_doc_id
           JOIN documents d ON d.id = e.dst_doc_id ORDER BY edge`
        )
        .all()
        .map(({ edge }) => edge);
    const sources: Record<string, string> = {
      "targets/a.md": "---\ntype: meeting\n---\n# A\n[[some%20file.md]]\n",
      "targets/b.md": "# B\n",
      ...initial,
    };
    await fixture.write(sources);
    await new SyncService().syncAll(fixture.collections, fixture.store, {
      contentTypeRules,
    });
    expect(edges()).toEqual(initialEdges);
    const service = new SyncService();
    for (const [index, [changed, mutate, expected]] of steps.entries()) {
      mutate(sources);
      await fixture.write(sources);
      const deferred = await service.syncPaths(
        fixture.collections[0]!,
        fixture.store,
        [changed],
        { contentTypeRules, projectTypedEdges: false }
      );
      expect(deferred.errors).toEqual([]);
      sources["targets/b.md"] = `# B\n${index}\n`;
      await fixture.write(sources);
      const repaired = await service.syncPaths(
        fixture.collections[0]!,
        fixture.store,
        ["b.md"],
        { contentTypeRules }
      );
      expect(repaired.errors).toEqual([]);
      expect(
        db.query("SELECT dirty, in_progress FROM graph_projection_state").get()
      ).toEqual({ dirty: 0, in_progress: 0 });
      const incremental = edges();
      expect(incremental).toEqual(expected);
      expect(
        await projectGraph(fixture.store, { contentTypeRules }, undefined, true)
      ).toEqual([]);
      expect(edges()).toEqual(incremental);
    }
  } finally {
    await fixture.close();
  }
}

test("deferred repair follows a percent-encoded configured link through delete and restore", async () => {
  const target = "# Some file\n";
  await encodedConfiguredLink(
    {
      "targets/some file.md": target,
      "targets/fallback.md": "# some%20file.md\n",
    },
    ["a.md -> some file.md"],
    [
      [
        "some file.md",
        (s) => void delete s["targets/some file.md"],
        ["a.md -> fallback.md"],
      ],
      [
        "some file.md",
        (s) => void (s["targets/some file.md"] = target),
        ["a.md -> some file.md"],
      ],
    ]
  );
});

test("deferred repair adds a percent-encoded configured link when its target appears", async () => {
  await encodedConfiguredLink(
    {},
    [],
    [
      [
        "some file.md",
        (s) => void (s["targets/some file.md"] = "# Some file\n"),
        ["a.md -> some file.md"],
      ],
      ["some file.md", (s) => void delete s["targets/some file.md"], []],
    ]
  );
});

test("a popular link target keeps each synchronous incoming-link lookup bounded and exact", async () => {
  const store = new SqliteAdapter();
  expect((await store.open(":memory:", "porter")).ok).toBe(true);
  try {
    const synced = await store.syncCollections([
      {
        name: "notes",
        path: "/tmp/gno-popular-link",
        pattern: "**/*.md",
        include: [],
        exclude: [],
      },
    ]);
    expect(synced.ok).toBe(true);
    const add = async (relPath: string) => {
      const doc = await store.upsertDocument({
        collection: "notes",
        relPath,
        sourceHash: relPath,
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 1,
        sourceMtime: "2026-12-15T00:00:00Z",
      });
      if (!doc.ok) throw new Error(doc.error.message);
      return doc.value.id;
    };
    const home = await add("home.md");
    const linking: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const id = await add(`notes/n${i}.md`);
      linking.push(id);
      const links = await store.setDocLinks(
        id,
        [
          {
            targetRef: "Home",
            targetRefNorm: "home",
            linkType: "wiki",
            startLine: 1,
            startCol: 1,
            endLine: 1,
            endCol: 9,
          },
        ],
        "parsed"
      );
      expect(links.ok).toBe(true);
    }
    const unrelated: number[] = [];
    for (let i = 0; i < 127; i++) unrelated.push(await add(`other/u${i}.md`));
    expect(await projectGraph(store, {})).toEqual([]);

    // One changed identity (home.md) keys every link; 127 others key none.
    const ids = [home, ...unrelated].join(",");
    store
      .getRawDb()
      .run(`UPDATE documents SET active = 0 WHERE id IN (${ids})`);
    const calls: Array<{ ms: number; sources: number[] }> = [];
    const graph = store.graphReferenceStore.bind(store);
    store.graphReferenceStore = () => {
      const inner = graph();
      return {
        ...inner,
        incomingLinkSources: (identities) => {
          const started = performance.now();
          const sources = inner.incomingLinkSources(identities);
          calls.push({ ms: performance.now() - started, sources });
          return sources;
        },
      };
    };
    expect(await projectGraph(store, {})).toEqual([]);
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls.flatMap((call) => call.sources))).toEqual(
      new Set(linking)
    );
    // Matching all 1,000 links against all 128 identities took about 1.4 s;
    // pairing each link with its segment's identities takes tens of ms.
    expect(Math.max(...calls.map((call) => call.ms))).toBeLessThan(500);
  } finally {
    await store.close();
  }
}, 60_000);

test("only graph-hinted sources are selected by a percent-decoded path", async () => {
  const store = new SqliteAdapter();
  expect((await store.open(":memory:", "porter")).ok).toBe(true);
  try {
    expect(
      (
        await store.syncCollections([
          {
            name: "notes",
            path: "/tmp/gno-encoded-path",
            pattern: "**/*.md",
            include: [],
            exclude: [],
          },
        ])
      ).ok
    ).toBe(true);
    const add = async (relPath: string, contentType?: string) => {
      const doc = await store.upsertDocument({
        collection: "notes",
        relPath,
        contentType,
        sourceHash: relPath,
        sourceMime: "text/markdown",
        sourceExt: ".md",
        sourceSize: 1,
        sourceMtime: "2026-12-15T00:00:00Z",
      });
      if (!doc.ok) throw new Error(doc.error.message);
      return doc.value.id;
    };
    const hinted = await add("hinted.md", "meeting");
    const plain = await add("plain.md");
    for (const id of [hinted, plain])
      expect(
        (
          await store.setDocLinks(
            id,
            [
              {
                targetRef: "some%20file.md",
                targetRefNorm: "some%20file.md",
                linkType: "wiki",
                startLine: 1,
                startCol: 1,
                endLine: 1,
                endCol: 2,
              },
            ],
            "parsed"
          )
        ).ok
      ).toBe(true);
    const target = await add("some file.md");
    const identity = store
      .getRawDb()
      .query<GraphReferenceDocument, [number]>(
        `SELECT id AS documentId, collection, rel_path AS relPath, docid, uri,
          title, mirror_hash AS mirrorHash, source_hash AS sourceHash,
          content_type AS contentType FROM documents WHERE id = ?`
      )
      .get(target)!;
    const graph = store.graphReferenceStore();
    // The stored-spelling lookup sees neither; the decoded pass sees only
    // the hinted source, and nothing when no content type is hinted.
    expect(graph.incomingLinkSources([identity])).toEqual([]);
    expect(graph.encodedPathSources?.([identity], ["meeting"])).toEqual([
      hinted,
    ]);
    expect(graph.encodedPathSources?.([identity], [])).toEqual([]);
  } finally {
    await store.close();
  }
});
