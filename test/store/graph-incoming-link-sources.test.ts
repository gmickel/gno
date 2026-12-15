/**
 * `incomingLinkSources` narrows its link scan by last path segment. The
 * result must equal the unfiltered predicate for every identity and link,
 * including case, `.md`, nested-path and suffix edge cases.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { GraphReferenceDocument } from "../../src/store/types";

import { buildWikiMatchExpression } from "../../src/core/graph-resolver";
import { normalizeWikiName, stripWikiMdExt } from "../../src/core/links";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";

let store: SqliteAdapter;

const identities: GraphReferenceDocument[] = (
  [
    ["notes", "Plan.md", "Roadmap 2026"],
    ["notes", "deep/nested/Task.MD", "Task"],
    ["notes", "a/b.md", "x/y"],
    ["notes", "x.md.md", " Spaced "],
    ["other", "deep/nested/task.md", null],
    ["notes", "Ünïcode/Straße.md", "Größe"],
    ["notes", "dir/", "Trailing"],
    ["notes", "q.md", ""],
    ["other", "readme.md", "README"],
    ["notes", "Ärger/ÜBER.md", "ÄRGER Plan"],
  ] as const
).map(([collection, relPath, title], index) => ({
  documentId: 10_000 + index,
  collection,
  relPath,
  docid: `#id${index}`,
  uri: `gno://${collection}/${relPath}`,
  title,
  mirrorHash: null,
  sourceHash: `h${index}`,
  contentType: null,
}));

/** Every reference spelling a link could use for these identities, plus noise. */
function references(): string[] {
  const refs = new Set<string>(["", "/", "md", ".md", "unrelated", "z/q"]);
  for (const { relPath, title } of identities) {
    const base = relPath.split("/").pop() ?? relPath;
    const stem = relPath.replace(/\.[^/.]+$/, "");
    for (const value of [
      relPath,
      stem,
      base,
      stripWikiMdExt(base),
      `x/${relPath}`,
      `x/${stem}`,
      `${relPath}.md`,
      ...(title === null
        ? []
        : [title, title.trim(), `${title}.md`, `z/${title}`]),
    ]) {
      refs.add(value);
      // SQLite lower() folds ASCII only.
      refs.add(value.replace(/[A-Z]/g, (c) => c.toLowerCase()));
      refs.add(value.toLowerCase());
      refs.add(value.toUpperCase());
      refs.add(normalizeWikiName(value));
    }
  }
  return [...refs];
}

/** The predicate without the segment prefilter, as it was before it. */
function unfiltered(targets: GraphReferenceDocument[]): number[] {
  const rows = targets.map((d) => ({
    collection: d.collection,
    rel_path: d.relPath,
    title: d.title,
    wiki_title: normalizeWikiName(
      d.title ?? d.relPath.split("/").pop() ?? d.relPath
    ),
    wiki_rel: normalizeWikiName(d.relPath),
    wiki_stem: normalizeWikiName(d.relPath.replace(/\.[^/.]+$/, "")),
    wiki_base: stripWikiMdExt(
      normalizeWikiName(d.relPath.split("/").pop() ?? d.relPath)
    ),
  }));
  return store
    .getRawDb()
    .query<{ sourceId: number }, [string]>(`
      WITH targets AS (
        SELECT json_extract(value, '$.collection') AS collection,
          json_extract(value, '$.rel_path') AS rel_path,
          json_extract(value, '$.title') AS title,
          json_extract(value, '$.wiki_title') AS wiki_title,
          json_extract(value, '$.wiki_rel') AS wiki_rel,
          json_extract(value, '$.wiki_stem') AS wiki_stem,
          json_extract(value, '$.wiki_base') AS wiki_base
        FROM json_each(?)
      )
      SELECT DISTINCT dl.source_doc_id AS sourceId
      FROM doc_links dl JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
      JOIN targets t ON (
        (t.collection = COALESCE(dl.target_collection, src.collection) AND (
          (dl.link_type = 'markdown' AND dl.target_ref_norm = t.rel_path) OR
          (dl.link_type = 'wiki' AND ${buildWikiMatchExpression("t", "dl.target_ref_norm")})
        )) OR
        (dl.link_type = 'wiki' AND dl.target_ref_norm IN (t.wiki_title, t.wiki_rel, t.wiki_stem))
        OR (dl.link_type = 'wiki' AND dl.target_collection IS NULL AND (
          dl.target_ref_norm IN (t.wiki_base, t.wiki_base || '.md')
          OR substr(dl.target_ref_norm, -length(t.wiki_base) - 1) = '/' || t.wiki_base
          OR substr(dl.target_ref_norm, -length(t.wiki_base) - 4) = '/' || t.wiki_base || '.md'
        ))
        OR (dl.link_type = 'markdown' AND t.collection = src.collection AND dl.target_ref_norm = t.rel_path)
      )
      ORDER BY dl.source_doc_id`)
    .all(JSON.stringify(rows))
    .map((row) => row.sourceId);
}

beforeAll(async () => {
  store = new SqliteAdapter();
  const opened = await store.open(":memory:", "porter");
  if (!opened.ok) throw new Error(opened.error.message);
  const collections = ["notes", "other"].map((name) => ({
    name,
    path: `/tmp/${name}`,
    pattern: "**/*.md",
    include: [],
    exclude: [],
  }));
  if (!(await store.syncCollections(collections)).ok)
    throw new Error("collections");
  // One source document per (reference, link type, target collection, source
  // collection), so a source id names exactly one link.
  let index = 0;
  for (const ref of references())
    for (const linkType of ["wiki", "markdown"] as const)
      for (const targetCollection of [undefined, "notes", "other"])
        for (const sourceCollection of ["notes", "other"]) {
          const relPath = `src/${index++}.md`;
          const doc = await store.upsertDocument({
            collection: sourceCollection,
            relPath,
            sourceHash: relPath,
            sourceMime: "text/markdown",
            sourceExt: ".md",
            sourceSize: 1,
            sourceMtime: "2026-12-15T00:00:00Z",
          });
          if (!doc.ok) throw new Error(doc.error.message);
          const linked = await store.setDocLinks(
            doc.value.id,
            [
              {
                targetRef: ref,
                targetRefNorm: ref,
                linkType,
                ...(targetCollection ? { targetCollection } : {}),
                startLine: 1,
                startCol: 1,
                endLine: 1,
                endCol: 2,
              },
            ],
            "parsed"
          );
          if (!linked.ok) throw new Error(linked.error.message);
        }
});

afterAll(async () => {
  await store.close();
});

test("segment-narrowed incoming link sources equal the unfiltered predicate", () => {
  const graph = store.graphReferenceStore();
  let matched = 0;
  for (const identity of identities) {
    const expected = unfiltered([identity]);
    matched += expected.length;
    expect({
      identity: identity.relPath,
      sources: graph.incomingLinkSources([identity]),
    }).toEqual({ identity: identity.relPath, sources: expected });
  }
  expect(graph.incomingLinkSources(identities)).toEqual(unfiltered(identities));
  // The fixture exercises real matches across the branches, not only misses.
  expect(matched).toBeGreaterThan(100);
});
