/**
 * `incomingLinkSources` narrows its link scan by last path segment. The
 * result must equal the unfiltered predicate for every identity and link,
 * including case, `.md`, nested-path, suffix and embedded-NUL edge cases,
 * plus the workspace references whose normalization changes their last
 * segment (`target/`, `x/target/y/..`, relative `./` and `../`).
 */
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { GraphReferenceDocument } from "../../src/store/types";

import {
  buildWikiMatchExpression,
  lastPathSegmentExpr,
} from "../../src/core/graph-resolver";
import { normalizeWikiName, stripWikiMdExt } from "../../src/core/links";
import { SqliteAdapter } from "../../src/store/sqlite/adapter";
import { normalizeWorkspaceTarget } from "../../src/store/sqlite/workspace-link-resolver";

let store: SqliteAdapter;
const links = new Map<
  number,
  { ref: string; linkType: string; targetCollection?: string }
>();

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
    ["notes", "Foo.md", "Foo"],
    // The workspace resolver keeps a leading space in a basename.
    ["notes", "dir/ target.md", null],
    ["notes", "Mixed/Case.MD", null],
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
  const refs = new Set<string>([
    "",
    "/",
    "md",
    ".md",
    "unrelated",
    "z/q",
    ".",
    "..",
    "../x/..",
    // SQLite text functions stop at NUL: `dir/foo` matches by suffix.
    "dir/foo\u0000bar",
    "foo\u0000",
  ]);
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
      // Workspace normalization changes these references' last segment.
      `${base}/`,
      `${relPath}/`,
      `x/${stem}/`,
      `${stem}/.`,
      `x/${stem}/y/..`,
      `./${stem}/`,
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

/** Workspace basenames as the resolver keys them: NFC, ASCII-lowered. */
const wsName = (relPath: string) =>
  (relPath.normalize("NFC").split("/").pop() ?? "").replace(/[A-Z]/g, (c) =>
    c.toLowerCase()
  );

/** Last segments a workspace reference may have to resolve to the target. */
const wsSegments = (relPath: string) => {
  const name = wsName(relPath);
  return [name, `${name}.md`, name.endsWith(".md") ? name.slice(0, -3) : name];
};

/** The predicate without the segment prefilter. */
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
    ws_segments: wsSegments(d.relPath),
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
          json_extract(value, '$.wiki_base') AS wiki_base,
        json_extract(value, '$.ws_segments') AS ws_segments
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
          OR ${lastPathSegmentExpr("dl.target_ref_norm")} IN (SELECT value FROM json_each(t.ws_segments))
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
          links.set(doc.value.id, {
            ref,
            linkType,
            ...(targetCollection ? { targetCollection } : {}),
          });
        }
});

afterAll(async () => {
  await store.close();
});

/**
 * Workspace wiki links the workspace resolver could match to a target by
 * basename after normalizing the reference (relative ones: always).
 */
function workspaceNormalized(targets: GraphReferenceDocument[]): number[] {
  const segments = new Set(targets.flatMap((d) => wsSegments(d.relPath)));
  const sources: number[] = [];
  for (const [sourceId, { ref, linkType, targetCollection }] of links) {
    if (linkType !== "wiki" || targetCollection) continue;
    if (!/(?:\/|\/\.|\/\.\.)$|^\.\.?$/.test(ref)) continue;
    if (ref.startsWith("./") || ref.startsWith("../")) {
      sources.push(sourceId);
      continue;
    }
    const normalized = normalizeWorkspaceTarget(ref, "");
    if (normalized === null) continue;
    if (segments.has(normalized.split("/").pop() ?? "")) sources.push(sourceId);
  }
  return sources;
}

const expected = (targets: GraphReferenceDocument[]) =>
  [...new Set([...unfiltered(targets), ...workspaceNormalized(targets)])].sort(
    (a, b) => a - b
  );

test("segment-narrowed incoming link sources equal the unfiltered predicate plus workspace-normalized references", () => {
  const graph = store.graphReferenceStore();
  let matched = 0;
  let normalized = 0;
  for (const identity of identities) {
    const sources = expected([identity]);
    matched += sources.length;
    normalized += workspaceNormalized([identity]).length;
    expect({
      identity: identity.relPath,
      sources: graph.incomingLinkSources([identity]),
    }).toEqual({ identity: identity.relPath, sources });
  }
  expect(graph.incomingLinkSources(identities)).toEqual(expected(identities));
  // The fixture exercises real matches across the branches, not only misses.
  expect(matched).toBeGreaterThan(100);
  expect(normalized).toBeGreaterThan(10);
});

test("a NUL reference the SQLite suffix predicate matches is not filtered out", () => {
  const foo = identities.find((d) => d.relPath === "Foo.md")!;
  const nul = [...links]
    .filter(([, link]) => link.ref === "dir/foo\u0000bar")
    .map(([id]) => id);
  const sources = store.graphReferenceStore().incomingLinkSources([foo]);
  expect(unfiltered([foo]).some((id) => nul.includes(id))).toBe(true);
  expect(sources.some((id) => nul.includes(id))).toBe(true);
});

test("workspace references to a basename with a leading space are incoming sources", () => {
  const spaced = identities.find((d) => d.relPath === "dir/ target.md")!;
  const sources = store.graphReferenceStore().incomingLinkSources([spaced]);
  for (const ref of [
    "dir/ target.md",
    " target",
    "dir/ target.md/",
    "x/dir/ target/",
  ]) {
    const ids = [...links]
      .filter(
        ([, link]) =>
          link.ref === ref && link.linkType === "wiki" && !link.targetCollection
      )
      .map(([id]) => id);
    expect({ ref, found: ids.length > 0 }).toEqual({ ref, found: true });
    for (const id of ids) expect(sources).toContain(id);
  }
});

test("a trailing-slash workspace reference is an incoming source of its target", () => {
  const plan = identities.find((d) => d.relPath === "Plan.md")!;
  const slash = [...links]
    .filter(
      ([, link]) =>
        link.ref === "plan.md/" &&
        link.linkType === "wiki" &&
        !link.targetCollection
    )
    .map(([id]) => id);
  expect(slash.length).toBeGreaterThan(0);
  expect(unfiltered([plan]).some((id) => slash.includes(id))).toBe(false);
  const sources = store.graphReferenceStore().incomingLinkSources([plan]);
  for (const id of slash) expect(sources).toContain(id);
});
