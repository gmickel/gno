/** Incremental graph inventory closure; full projection remains the repair oracle. */
import type {
  DocEdgeInput,
  DocumentRow,
  GraphDocumentIdentity,
  GraphFrontmatterReference,
  GraphReferenceDocument,
  GraphReferenceInventory,
  GraphReferenceStore,
  StorePort,
} from "../store/types";
import type { SyncOptions } from "./types";

import {
  isRelationMap,
  normalizeRelationEdgeType,
  normalizeRelationTarget,
} from "../core/change-diff";
import { LINK_RESOLVER_VERSION } from "../core/link-workspace";
import {
  normalizeMarkdownPath,
  normalizeWikiName,
  parseTargetParts,
} from "../core/links";
import { createTimeSlicer } from "../core/time-slice";
import {
  createInMemoryWorkspaceResolver,
  membershipsFromCollectionRows,
} from "../store/sqlite/workspace-link-resolver";
import { parseFrontmatter } from "./frontmatter";

/**
 * Projection version. 2: workspace-wide wiki resolution; a stored version
 * mismatch forces one full projection on the first sync after upgrade.
 */
const VERSION = 2;
const EDGE_TYPE = /^[a-z][a-z0-9_]*$/;
const RELATIVE_REF = /^\.\.?\//;
type ProjectionError = { relPath: string; code: string; message: string };

function identity(doc: DocumentRow): GraphDocumentIdentity {
  return {
    documentId: doc.id,
    collection: doc.collection,
    relPath: doc.relPath,
    docid: doc.docid,
    uri: doc.uri,
    title: doc.title,
    mirrorHash: doc.mirrorHash,
    sourceHash: doc.sourceHash,
    contentType: doc.contentType ?? null,
    active: doc.active,
  };
}

function toReferenceDocument(
  doc: GraphDocumentIdentity
): GraphReferenceDocument {
  return {
    documentId: doc.documentId,
    collection: doc.collection,
    relPath: doc.relPath,
    docid: doc.docid,
    uri: doc.uri,
    title: doc.title,
    mirrorHash: doc.mirrorHash,
    sourceHash: doc.sourceHash,
    contentType: doc.contentType,
  };
}

function sameIdentity(
  a: GraphReferenceDocument,
  b: GraphReferenceDocument
): boolean {
  return (
    a.documentId === b.documentId &&
    a.collection === b.collection &&
    a.relPath === b.relPath &&
    a.docid === b.docid &&
    a.uri === b.uri &&
    a.title === b.title &&
    a.mirrorHash === b.mirrorHash &&
    a.sourceHash === b.sourceHash &&
    a.contentType === b.contentType
  );
}

/**
 * Whether fields that parsed wiki/markdown links can address are unchanged.
 * `incomingLinkSources` only matches `(collection, relPath, title)`; body-only
 * edits mutate `sourceHash`, `mirrorHash`, and content-derived `docid` without
 * changing how parsed links resolve.
 */
function sameLinkAddressableIdentity(
  a: GraphReferenceDocument,
  b: GraphReferenceDocument
): boolean {
  return (
    a.collection === b.collection &&
    a.relPath === b.relPath &&
    a.title === b.title
  );
}

/**
 * Insert once in catalog order: preserves legacy Array.find ambiguity precedence.
 * Plain wiki-style targets from a document inside a link workspace use the
 * shared workspace ranking (a tie resolves to nothing); URIs, docids,
 * collection-qualified paths and relative markdown keep their contracts.
 */
function relationResolver(
  docs: GraphReferenceDocument[],
  memberships: ReturnType<typeof membershipsFromCollectionRows>
) {
  const workspace = createInMemoryWorkspaceResolver(
    memberships,
    docs.map((doc) => ({
      id: doc.documentId,
      docid: doc.docid,
      collection: doc.collection,
      relPath: doc.relPath,
      title: doc.title,
    }))
  );
  const byId = new Map(docs.map((doc) => [doc.documentId, doc]));
  const docids = new Map<string, GraphReferenceDocument>();
  const uris = new Map<string, GraphReferenceDocument>();
  const paths = new Map<string, GraphReferenceDocument>();
  const wiki = new Map<string, GraphReferenceDocument>();
  const localWiki = new Map<string, GraphReferenceDocument>();
  const put = (
    map: Map<string, GraphReferenceDocument>,
    key: string,
    doc: GraphReferenceDocument
  ) => {
    if (!map.has(key)) map.set(key, doc);
  };
  for (const doc of docs) {
    put(docids, doc.docid, doc);
    put(uris, doc.uri, doc);
    put(paths, `${doc.collection}/${doc.relPath}`, doc);
    const title = doc.title ?? doc.relPath.split("/").pop() ?? doc.relPath;
    for (const value of [
      title,
      doc.relPath,
      doc.relPath.replace(/\.[^/.]+$/, ""),
    ]) {
      const key = normalizeWikiName(value);
      put(wiki, key, doc);
      put(localWiki, `${doc.collection}\0${key}`, doc);
    }
  }
  return (
    source: GraphReferenceDocument,
    raw: string
  ): GraphReferenceDocument | undefined => {
    const target = normalizeRelationTarget(raw);
    if (!target) return;
    if (target.startsWith("#")) return docids.get(target);
    if (target.startsWith("gno://")) return uris.get(target);
    const parts = parseTargetParts(target);
    if (!parts.ref) return;
    const key = normalizeWikiName(parts.ref);
    if (parts.collection)
      return (
        paths.get(`${parts.collection}/${parts.ref}`) ??
        localWiki.get(`${parts.collection}\0${key}`)
      );
    const relativePath = normalizeMarkdownPath(parts.ref, source.relPath);
    const relativeHit = relativePath
      ? paths.get(`${source.collection}/${relativePath}`)
      : undefined;
    const ranked = workspace(source, key);
    if (ranked === undefined) {
      // Source outside any link workspace: the collection-scoped contract.
      return (
        relativeHit ??
        paths.get(parts.ref) ??
        localWiki.get(`${source.collection}\0${key}`) ??
        wiki.get(key)
      );
    }
    // Inside a workspace only the preserved contracts bypass the shared
    // ranking: a collection-qualified path (`collection/relPath`) and an
    // explicitly relative Markdown path (`./x.md`, `../x.md`). Every other
    // name or path resolves exactly as the shared link resolver does.
    const qualified = paths.get(parts.ref);
    if (qualified) return qualified;
    if (RELATIVE_REF.test(parts.ref) && relativeHit) return relativeHit;
    return ranked?.traversable ? byId.get(ranked.target.id) : undefined;
  };
}

type Resolve = ReturnType<typeof relationResolver>;
type Slicer = ReturnType<typeof createTimeSlicer>;

/**
 * Changed identities per incoming-link lookup (one statement each). A lookup
 * scans the links once by last path segment, then matches only the links that
 * share one with these identities, so it costs about links + candidates x
 * identities.
 */
const INCOMING_LINK_CHUNK = 128;

/** Moved documents per stored-edge source lookup (an indexed probe each). */
const EDGE_SOURCE_CHUNK = 1024;

/**
 * Sources whose typed edges may change: the drifted identities between the
 * active documents (`current`) and their prior snapshots (`previous`), and the
 * sources whose parsed links or frontmatter references can address them.
 * Both lists must hold every drifted identity. Unchanged ones may be omitted
 * only while no frontmatter reference is stored: the reference branches read
 * `current` as the whole active set, and select nothing without references.
 * `undefined` asks for a full rebuild: the inputs changed without a changed
 * identity to locate them by.
 */
async function affectedSources(
  graph: GraphReferenceStore,
  current: readonly GraphReferenceDocument[],
  previous: readonly GraphReferenceInventory[],
  requestedSources: Set<number> | undefined,
  dirty: boolean,
  resolvers: { current: () => Resolve; previous: () => Resolve },
  hintedContentTypes: readonly string[],
  slicer: Slicer
): Promise<Set<number> | undefined> {
  const currentById = new Map(current.map((doc) => [doc.documentId, doc]));
  const previousById = new Map(
    previous.map((row) => [row.document.documentId, row])
  );
  const selected = new Set(requestedSources);
  let anyChanged = false;
  const linkAddressableIdentities: GraphReferenceDocument[] = [];
  let uriOrLinkTargetChanged = false;
  const changedDocids = new Set<string>();
  for (const doc of current) {
    const old = previousById.get(doc.documentId)?.document;
    if (!old || !sameIdentity(old, doc)) {
      anyChanged = true;
      selected.add(doc.documentId);
      if (!old) {
        linkAddressableIdentities.push(doc);
        uriOrLinkTargetChanged = true;
      } else {
        if (!sameLinkAddressableIdentity(old, doc)) {
          linkAddressableIdentities.push(old, doc);
          uriOrLinkTargetChanged = true;
        }
        if (old.uri !== doc.uri) {
          uriOrLinkTargetChanged = true;
        }
        if (old.docid !== doc.docid) {
          changedDocids.add(old.docid);
          changedDocids.add(doc.docid);
        }
      }
    }
  }
  for (const row of previous) {
    if (!currentById.has(row.document.documentId)) {
      anyChanged = true;
      linkAddressableIdentities.push(row.document);
      uriOrLinkTargetChanged = true;
      selected.add(row.document.documentId);
    }
  }
  // Input mutation without a changed identity can be a direct parsed-link edit.
  // No durable per-source link journal exists; conservatively rebuild in that case.
  if (!anyChanged && dirty) return undefined;
  // A stored edge into a document whose link-addressable identity moved marks
  // its source, as the projecting sync's edge backlinks do. A change synced
  // without projection (`--no-graph`) then still reprojects every source whose
  // edge may move, whatever spelling its reference used.
  if (graph.edgeSources && linkAddressableIdentities.length > 0) {
    const moved = [
      ...new Set(linkAddressableIdentities.map((doc) => doc.documentId)),
    ];
    for (let i = 0; i < moved.length; i += EDGE_SOURCE_CHUNK) {
      await slicer.maybeYield();
      for (const id of graph.edgeSources(moved.slice(i, i + EDGE_SOURCE_CHUNK)))
        selected.add(id);
    }
  }
  if (linkAddressableIdentities.length > 0) {
    // A statement cannot yield; chunk the identities for event-loop turns.
    for (
      let i = 0;
      i < linkAddressableIdentities.length;
      i += INCOMING_LINK_CHUNK
    ) {
      await slicer.maybeYield();
      for (const id of graph.incomingLinkSources(
        linkAddressableIdentities.slice(i, i + INCOMING_LINK_CHUNK)
      ))
        selected.add(id);
    }
    // Graph-hinted sources also resolve a reference as a percent-decoded
    // relative path; one pass over their encoded references covers them all.
    if (graph.encodedPathSources && hintedContentTypes.length > 0) {
      await slicer.maybeYield();
      for (const id of graph.encodedPathSources(
        linkAddressableIdentities,
        hintedContentTypes
      ))
        selected.add(id);
    }
  }
  if (uriOrLinkTargetChanged) {
    let resolveOld: Resolve | undefined;
    let resolve: Resolve | undefined;
    for (const row of previous) {
      const source = currentById.get(row.document.documentId);
      if (!source || selected.has(source.documentId)) continue;
      if (row.references.length === 0) continue;
      resolveOld ??= resolvers.previous();
      resolve ??= resolvers.current();
      if (
        row.references.some(
          (ref) =>
            resolveOld!(row.document, ref.target)?.documentId !==
            resolve!(source, ref.target)?.documentId
        )
      )
        selected.add(source.documentId);
    }
  } else if (changedDocids.size > 0) {
    // Body-only edits change content-derived docid without altering
    // collection/relPath/uri/title; only explicit `#docid` frontmatter
    // relations can be affected. Query those directly without scanning
    // every prior inventory row or rebuilding resolveOld.
    if (typeof graph.docidReferenceSources === "function") {
      for (const sourceId of graph.docidReferenceSources([...changedDocids])) {
        if (currentById.has(sourceId)) {
          selected.add(sourceId);
        }
      }
    } else {
      for (const row of previous) {
        if (row.references.length === 0) continue;
        const source = currentById.get(row.document.documentId);
        if (!source || selected.has(source.documentId)) continue;
        if (
          row.references.some(
            (ref) =>
              ref.target.includes("#") &&
              changedDocids.has(normalizeRelationTarget(ref.target))
          )
        ) {
          selected.add(source.documentId);
        }
      }
    }
  }
  return selected;
}

/** What one projection writes, computed before its transaction begins. */
interface ProjectionPlan {
  /** Documents to project, in id order; inactive ones have their edges cleared. */
  targets: GraphDocumentIdentity[];
  /** Snapshot of every active target. */
  snapshots: ReadonlyMap<number, GraphReferenceDocument>;
  /** Prior inventory, reused while a target's hashes are unchanged. */
  cached?: ReadonlyMap<number, GraphReferenceInventory>;
  /** References already parsed while planning. */
  parsed?: ReadonlyMap<number, GraphFrontmatterReference[]>;
  /** Workspace-wide relation resolver, built on first use. */
  resolve: () => Resolve;
}

type ReadReferences =
  | { references: GraphFrontmatterReference[] }
  | { error: { code: string; message: string } };

/** Raw frontmatter relations of a document's current content. */
async function readReferences(
  store: StorePort,
  doc: Pick<GraphReferenceDocument, "mirrorHash">
): Promise<ReadReferences> {
  const references: GraphFrontmatterReference[] = [];
  if (!doc.mirrorHash) return { references };
  const content = await store.getContent(doc.mirrorHash);
  if (!content.ok || content.value === null)
    return {
      error: {
        code: "QUERY_FAILED",
        message: content.ok
          ? "Missing graph source content"
          : content.error.message,
      },
    };
  const relations = parseFrontmatter(content.value).metadata.relations;
  if (isRelationMap(relations)) {
    for (const [rawType, refs] of Object.entries(relations)) {
      const edgeType = normalizeRelationEdgeType(rawType);
      if (EDGE_TYPE.test(edgeType)) {
        for (const target of refs) references.push({ edgeType, target });
      }
    }
  }
  return { references };
}

const unresolvable = (): Resolve => {
  throw new Error("Targeted graph projection cannot resolve references");
};

/**
 * Incremental plan that never loads the whole document set. It applies when
 * nothing needs workspace-wide resolution: no configured graph hints, no
 * stored frontmatter reference, and no affected source declaring relations.
 * The full-inventory closure then resolves nothing in memory, so it reduces
 * to the SQL inventory delta, the parsed-link incoming lookup and the affected
 * sources' own rows. `undefined` defers to the full-inventory plan, which
 * stays the repair oracle.
 */
async function targetedPlan(
  store: StorePort,
  graph: GraphReferenceStore,
  requestedSources: Set<number> | undefined,
  dirty: boolean,
  slicer: Slicer
): Promise<ProjectionPlan | undefined> {
  if (
    !graph.inventoryDelta ||
    !graph.readInventoryFor ||
    !graph.documentIdentities ||
    graph.hasFrontmatterReferences?.() !== false
  )
    return;
  const delta = graph.inventoryDelta();
  // Only a drifted snapshot needs its content parsed: every other target's
  // hashes match its snapshot, whose stored reference list is empty.
  const parsed = new Map<number, GraphFrontmatterReference[]>();
  for (const doc of delta.current) {
    await slicer.maybeYield();
    const read = await readReferences(store, doc);
    // Relations resolve workspace-wide, and the full plan reports read errors.
    if ("error" in read || read.references.length > 0) return;
    parsed.set(doc.documentId, read.references);
  }
  const selected = await affectedSources(
    graph,
    delta.current,
    delta.previous,
    requestedSources,
    dirty,
    { current: unresolvable, previous: unresolvable },
    // Only planned without graph hints.
    [],
    slicer
  );
  if (!selected) return;
  const ids = [...selected];
  const targets = graph.documentIdentities(ids);
  const cached = new Map(
    graph.readInventoryFor(ids).map((row) => [row.document.documentId, row])
  );
  const snapshots = new Map<number, GraphReferenceDocument>();
  for (const doc of targets) {
    if (!doc.active) continue;
    snapshots.set(doc.documentId, toReferenceDocument(doc));
    const prior = cached.get(doc.documentId)?.document;
    const unchanged =
      prior !== undefined &&
      prior.mirrorHash === doc.mirrorHash &&
      prior.sourceHash === doc.sourceHash;
    // A document that drifted after the delta was read: defer to the full plan.
    if (!(unchanged || parsed.has(doc.documentId))) return;
  }
  return { targets, snapshots, cached, parsed, resolve: unresolvable };
}

/** Plan over every document and the whole prior inventory. */
async function fullInventoryPlan(
  store: StorePort,
  graph: GraphReferenceStore | undefined,
  memberships: ReturnType<typeof membershipsFromCollectionRows>,
  incremental: { requestedSources?: Set<number>; dirty: boolean } | undefined,
  hintedContentTypes: readonly string[],
  slicer: Slicer
): Promise<ProjectionPlan> {
  let allDocs: GraphDocumentIdentity[];
  if (typeof store.listGraphDocumentIdentities === "function") {
    const identitiesResult = await store.listGraphDocumentIdentities();
    if (!identitiesResult.ok) throw new Error(identitiesResult.error.message);
    allDocs = identitiesResult.value;
  } else {
    const documents = await store.listDocuments();
    if (!documents.ok) throw new Error(documents.error.message);
    allDocs = documents.value.map(identity);
  }
  const current: GraphReferenceDocument[] = [];
  const currentById = new Map<number, GraphReferenceDocument>();
  for (const doc of allDocs) {
    if (!doc.active) continue;
    const refDoc = toReferenceDocument(doc);
    current.push(refDoc);
    currentById.set(refDoc.documentId, refDoc);
  }
  // Read before begin: a new version/config deliberately resets the old inventory.
  const previous = graph?.readInventory() ?? [];
  let resolve: Resolve | undefined;
  const resolveCurrent = () =>
    (resolve ??= relationResolver(current, memberships));
  const selected =
    incremental && graph
      ? await affectedSources(
          graph,
          current,
          previous,
          incremental.requestedSources,
          incremental.dirty,
          {
            current: resolveCurrent,
            previous: () =>
              relationResolver(
                previous.map((row) => row.document),
                memberships
              ),
          },
          hintedContentTypes,
          slicer
        )
      : undefined;
  return {
    targets: selected
      ? allDocs.filter((doc) => selected.has(doc.documentId))
      : allDocs,
    snapshots: currentById,
    cached: selected
      ? new Map(previous.map((row) => [row.document.documentId, row]))
      : undefined,
    resolve: resolveCurrent,
  };
}

export async function projectGraph(
  store: StorePort,
  options: SyncOptions,
  requestedSources?: Set<number>,
  forceFull = false
): Promise<ProjectionError[]> {
  const errors: ProjectionError[] = [];
  const slicer = createTimeSlicer();
  try {
    const graph = store.graphReferenceStore?.();
    let fingerprint = "";
    // Partial ports (tests, adapters without collections) resolve links
    // collection-scoped; the SQLite store always reports memberships.
    const collections =
      typeof store.getCollections === "function"
        ? await store.getCollections()
        : undefined;
    if (collections && !collections.ok)
      throw new Error(collections.error.message);
    const memberships = membershipsFromCollectionRows(collections?.value ?? []);
    if (graph) {
      if (!collections) throw new Error("Graph projection needs collections");
      // Effective workspace membership (roots, nested vaults, real paths) is
      // part of each collection row, so a membership change re-projects.
      fingerprint = new Bun.CryptoHasher("sha256")
        .update(
          JSON.stringify({
            resolver: LINK_RESOLVER_VERSION,
            rules: options.contentTypeRules ?? [],
            collections: collections.value
              .map(({ syncedAt: _syncedAt, ...config }) => config)
              .sort((a, b) => a.name.localeCompare(b.name)),
          })
        )
        .digest("hex");
    }
    const state = graph?.state(VERSION, fingerprint);
    if (!forceFull && state?.complete) return [];
    // Pre-index content-type graph hints once; record the FIRST occurrence of
    // every rule ID (including null when its hint is absent/invalid) so later
    // duplicate IDs never override the first rule's precedence.
    const graphHintsByContentType = new Map<string, string | null>();
    for (const rule of options.contentTypeRules ?? []) {
      if (graphHintsByContentType.has(rule.id)) continue;
      const hint = rule.graphHints?.[0];
      graphHintsByContentType.set(
        rule.id,
        hint && EDGE_TYPE.test(hint) ? hint : null
      );
    }
    const full =
      forceFull ||
      !graph ||
      !state ||
      state.inProgress ||
      state.version !== VERSION ||
      state.configFingerprint !== fingerprint;
    // An existing graph whose resolver or collection membership changed is
    // rebuilt in full; report it so the fallback is never silent.
    if (!forceFull && state && state.version !== null) {
      if (state.version !== VERSION)
        options.onGraphRebuild?.("resolver-upgrade");
      else if (state.configFingerprint !== fingerprint)
        options.onGraphRebuild?.("collections-changed");
    }
    // Configured graph hints resolve every hinted source's links in memory.
    const hintedContentTypes = [...graphHintsByContentType]
      .filter(([, hint]) => hint !== null)
      .map(([contentType]) => contentType);
    const hasGraphHints = hintedContentTypes.length > 0;
    const plan =
      (!full && graph && state && !hasGraphHints
        ? await targetedPlan(
            store,
            graph,
            requestedSources,
            state.dirty,
            slicer
          )
        : undefined) ??
      (await fullInventoryPlan(
        store,
        graph,
        memberships,
        !full && state ? { requestedSources, dirty: state.dirty } : undefined,
        hintedContentTypes,
        slicer
      ));
    // Persist interruption authority before starting the projection transaction.
    const epoch = graph?.begin(VERSION, fingerprint);
    if (state && epoch !== state.epoch + 1)
      throw new Error("Graph inputs changed while computing affected sources");
    const work = async () => {
      const { targets } = plan;
      // Configured sources get their final sets below. Applying defaults first
      // would delete/recreate an unchanged configured edge on every repair pass.
      const defaults = targets.filter((doc) => {
        if (!doc.active) return true;
        return !(
          doc.contentType !== null &&
          graphHintsByContentType.get(doc.contentType)
        );
      });
      const backfill = await store.backfillDocEdges(
        defaults.map((doc) => doc.documentId)
      );
      if (!backfill.ok) throw new Error(backfill.error.message);
      for (const [index, doc] of targets.entries()) {
        // Every 25 documents at least, and sooner when slow documents
        // (large link resolution) would hold the event loop past its budget.
        if (index > 0 && index % 25 === 0) await Bun.sleep(0);
        else await slicer.maybeYield();
        if (!doc.active) {
          const cleared = await store.setDocEdges(
            doc.documentId,
            [],
            "frontmatter-relation"
          );
          if (!cleared.ok)
            errors.push({ relPath: doc.relPath, ...cleared.error });
          continue;
        }
        const snapshot = plan.snapshots.get(doc.documentId)!;
        const cached = plan.cached?.get(doc.documentId);
        let references = plan.parsed?.get(doc.documentId);
        if (references) {
          // Parsed while planning.
        } else if (
          cached &&
          cached.document.mirrorHash === doc.mirrorHash &&
          cached.document.sourceHash === doc.sourceHash
        )
          references = cached.references;
        else {
          const read = await readReferences(store, doc);
          if ("error" in read) {
            errors.push({ relPath: doc.relPath, ...read.error });
            continue;
          }
          references = read.references;
        }
        const relationEdges: DocEdgeInput[] = [];
        for (const ref of references) {
          const target = plan.resolve()(snapshot, ref.target);
          if (target)
            relationEdges.push({
              targetDocId: target.documentId,
              edgeType: ref.edgeType,
              confidence: "manual",
            });
        }
        const relationsResult = await store.setDocEdges(
          doc.documentId,
          relationEdges,
          "frontmatter-relation"
        );
        if (!relationsResult.ok)
          errors.push({ relPath: doc.relPath, ...relationsResult.error });
        graph?.writeInventory({ document: snapshot, references });
        const hint =
          doc.contentType !== null
            ? (graphHintsByContentType.get(doc.contentType) ?? undefined)
            : undefined;
        if (!hint) continue;
        const links = await store.getLinksForDoc(doc.documentId);
        if (!links.ok) {
          errors.push({ relPath: doc.relPath, ...links.error });
          continue;
        }
        const relationIds = new Set(
          relationEdges.map((edge) => edge.targetDocId)
        );
        const wikiEdges: DocEdgeInput[] = [];
        const markdownEdges: DocEdgeInput[] = [];
        for (const link of links.value) {
          const ref =
            link.linkType === "markdown"
              ? `${doc.collection}/${link.targetRefNorm}`
              : link.targetCollection
                ? `${link.targetCollection}:${link.targetRef}`
                : link.targetRefNorm;
          const target = plan.resolve()(snapshot, ref);
          if (!target || relationIds.has(target.documentId)) continue;
          const edge: DocEdgeInput = {
            targetDocId: target.documentId,
            edgeType: hint,
            confidence: "configured",
          };
          (link.linkType === "wiki" ? wikiEdges : markdownEdges).push(edge);
        }
        for (const [source, edges] of [
          ["wikilink", wikiEdges],
          ["markdown-link", markdownEdges],
        ] as const) {
          const result = await store.setDocEdges(doc.documentId, edges, source);
          if (!result.ok)
            errors.push({ relPath: doc.relPath, ...result.error });
        }
      }
      if (errors.length) throw new Error("Graph projection incomplete");
      if (graph && epoch !== undefined) graph.complete(epoch);
    };
    if (store.withTransaction) {
      const result = await store.withTransaction(work);
      if (!result.ok && errors.length === 0)
        throw new Error(result.error.message);
    } else await work();
  } catch (cause) {
    if (errors.length === 0)
      errors.push({
        relPath: "(typed edge projection)",
        code: "QUERY_FAILED",
        message:
          cause instanceof Error ? cause.message : "Graph projection failed",
      });
  }
  return errors;
}
