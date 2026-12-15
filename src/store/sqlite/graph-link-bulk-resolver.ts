/** Linear-time bulk target resolution for large graph-link inventories. */

import type { Database } from "bun:sqlite";

import type {
  GraphLinkTarget,
  ResolvedGraphLinkTarget,
} from "./graph-link-resolver";

import { stripWikiMdExt } from "../../core/links";

interface IndexedDocument {
  id: number;
  docid: string;
  collection: string;
  titleNorm: string | null;
  relNorm: string;
  relRaw: string;
}

type Lookup = Map<string, IndexedDocument[]>;

export const GRAPH_LINK_BULK_MAX_DOCUMENTS = 100_000;

const lookupKey = (collection: string, value: string): string =>
  `${collection}\0${value}`;

const suffixes = (value: string): string[] => {
  const output = [value];
  let separator = value.indexOf("/");
  while (separator >= 0) {
    const suffix = value.slice(separator + 1);
    if (suffix) output.push(suffix);
    separator = value.indexOf("/", separator + 1);
  }
  return output;
};

const appendLookup = (
  lookup: Lookup,
  collection: string,
  value: string,
  document: IndexedDocument
): void => {
  const key = lookupKey(collection, value);
  const documents = lookup.get(key) ?? [];
  documents.push(document);
  lookup.set(key, documents);
};

const candidatesFor = (
  lookup: Lookup,
  collection: string,
  values: readonly string[]
): IndexedDocument[] => {
  const byId = new Map<number, IndexedDocument>();
  for (const value of values) {
    for (const document of lookup.get(lookupKey(collection, value)) ?? []) {
      byId.set(document.id, document);
    }
  }
  return [...byId.values()].sort((left, right) => left.id - right.id);
};

const resolved = (
  documents: readonly IndexedDocument[],
  matchRank: number
): ResolvedGraphLinkTarget | null => {
  const first = documents[0];
  if (!first) return null;
  return {
    targetId: first.id,
    targetDocid: first.docid,
    matchRank,
    matchCount: documents.length,
  };
};

type LookupName = "titleExact" | "relExact" | "relExactRaw" | "relSuffix";

/** Ranked lookups that can resolve `target`, in resolver precedence order. */
const rankedLookups = (
  target: GraphLinkTarget
): Array<[number, LookupName, string[]]> => {
  if (target.linkType === "markdown")
    return [[5, "relExactRaw", [target.targetRefNorm]]];
  const baseRef = stripWikiMdExt(target.targetRefNorm);
  const baseRefMd = `${baseRef}.md`;
  return [
    [1, "titleExact", [baseRef]],
    [2, "titleExact", [baseRefMd]],
    [3, "titleExact", suffixes(baseRef)],
    [
      4,
      "titleExact",
      suffixes(baseRefMd)
        .filter((value) => value.endsWith(".md"))
        .map((value) => value.slice(0, -3)),
    ],
    [5, "relExact", [baseRef]],
    [6, "relExact", [baseRefMd]],
    [7, "relSuffix", [baseRefMd]],
    [8, "relSuffix", [baseRef]],
    [9, "relExact", suffixes(baseRefMd)],
    [10, "relExact", suffixes(baseRef)],
  ];
};

/**
 * Resolve a large target set with lookup tables equivalent to the ranked SQL
 * resolver. SQLite still performs lower()/trim(), preserving its normalization
 * semantics; resolution then scales with documents plus path segments.
 *
 * Only documents under a key some target can look up are retained, so memory
 * scales with the targets' candidates rather than the index: a lookup holds
 * exactly the documents an unfiltered table would hold under every key it is
 * asked for. `maxDocuments` bounds the retained documents; past it the caller
 * falls back to set-oriented SQL batches.
 */
export const resolveGraphLinkTargetsBulk = (
  db: Database,
  targets: readonly GraphLinkTarget[],
  maxDocuments = GRAPH_LINK_BULK_MAX_DOCUMENTS
): Array<ResolvedGraphLinkTarget | null> | null => {
  const boundedMaxDocuments = Math.max(
    1,
    Math.min(GRAPH_LINK_BULK_MAX_DOCUMENTS, maxDocuments)
  );
  const wanted: Record<LookupName, Set<string>> = {
    titleExact: new Set(),
    relExact: new Set(),
    relExactRaw: new Set(),
    relSuffix: new Set(),
  };
  for (const target of targets)
    for (const [, name, values] of rankedLookups(target))
      for (const value of values)
        wanted[name].add(lookupKey(target.targetCollection, value));
  const lookups: Record<LookupName, Lookup> = {
    titleExact: new Map(),
    relExact: new Map(),
    relExactRaw: new Map(),
    relSuffix: new Map(),
  };
  const retain = (
    name: LookupName,
    collection: string,
    value: string,
    document: IndexedDocument
  ): boolean => {
    if (!wanted[name].has(lookupKey(collection, value))) return false;
    appendLookup(lookups[name], collection, value, document);
    return true;
  };
  let retained = 0;
  // Stream: one pass over the active index without materializing every row.
  // A dedicated statement, finalized even when the cap stops the pass early,
  // so no half-read cursor keeps the connection's read snapshot open.
  const statement = db.prepare<
    {
      id: number;
      docid: string;
      collection: string;
      title_norm: string | null;
      rel_norm: string;
      rel_raw: string;
    },
    []
  >(
    `SELECT id, docid, collection, lower(trim(title)) AS title_norm,
            lower(rel_path) AS rel_norm, rel_path AS rel_raw
     FROM documents
     WHERE active = 1
     ORDER BY id`
  );
  try {
    for (const row of statement.iterate()) {
      const document: IndexedDocument = {
        id: row.id,
        docid: row.docid,
        collection: row.collection,
        titleNorm: row.title_norm,
        relNorm: row.rel_norm,
        relRaw: row.rel_raw,
      };
      let kept = false;
      if (document.titleNorm !== null)
        kept =
          retain("titleExact", row.collection, document.titleNorm, document) ||
          kept;
      kept =
        retain("relExact", row.collection, document.relNorm, document) || kept;
      kept =
        retain("relExactRaw", row.collection, document.relRaw, document) ||
        kept;
      for (const suffix of suffixes(document.relNorm))
        kept = retain("relSuffix", row.collection, suffix, document) || kept;
      // The lookup tables are intentionally bounded; callers fall back to
      // set-oriented SQL batches when the targets' candidates exceed the cap.
      if (kept && ++retained > boundedMaxDocuments) return null;
    }
  } finally {
    statement.finalize();
  }

  const cache = new Map<string, ResolvedGraphLinkTarget | null>();
  return targets.map((target) => {
    const cacheKey = JSON.stringify([
      target.linkType,
      target.targetCollection,
      target.targetRefNorm,
    ]);
    if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
    let result: ResolvedGraphLinkTarget | null = null;
    for (const [rank, name, values] of rankedLookups(target)) {
      const documents = candidatesFor(
        lookups[name],
        target.targetCollection,
        values
      );
      if (documents.length === 0) continue;
      result = resolved(documents, rank);
      break;
    }
    cache.set(cacheKey, result);
    return result;
  });
};
