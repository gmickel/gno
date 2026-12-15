import type { Database } from "bun:sqlite";

import type {
  GraphDocumentIdentity,
  GraphProjectionState,
  GraphReferenceDocument,
  GraphReferenceInventory,
  GraphReferenceStore,
} from "../types";

import { normalizeRelationTarget } from "../../core/change-diff";
import {
  buildWikiMatchExpression,
  lastPathSegmentExpr,
  linkTargetSegmentKeys,
} from "../../core/graph-resolver";
import {
  normalizeMarkdownPath,
  normalizeWikiName,
  stripWikiMdExt,
} from "../../core/links";
import { normalizeWorkspaceTarget } from "./workspace-link-resolver";

/**
 * Workspace wiki references whose workspace normalization can change their
 * last path segment (`target/`, `notes/..`, `.`), which the stored-spelling
 * predicate of `incomingLinkSources` cannot see.
 */
const IRREGULAR_WORKSPACE_REFS = `SELECT DISTINCT dl.source_doc_id AS sourceId,
  dl.target_ref_norm AS ref
  FROM doc_links dl JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
  WHERE dl.link_type = 'wiki' AND dl.target_collection IS NULL AND (
    substr(dl.target_ref_norm, -1) = '/' OR dl.target_ref_norm LIKE '%/.'
    OR dl.target_ref_norm LIKE '%/..' OR dl.target_ref_norm IN ('.', '..'))`;

/**
 * Unqualified wiki references holding a percent escape, from active sources
 * of the given (graph-hinted) content types. Graph-hint resolution decodes
 * one as a path relative to its source (`normalizeMarkdownPath`), a spelling
 * the stored-spelling predicate of `incomingLinkSources` cannot see.
 */
const ENCODED_WIKI_REFS = `SELECT DISTINCT dl.source_doc_id AS sourceId,
  dl.target_ref_norm AS ref, src.collection, src.rel_path AS relPath
  FROM doc_links dl JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
  WHERE src.content_type IN (SELECT value FROM json_each(?))
    AND dl.link_type = 'wiki' AND dl.target_collection IS NULL
    AND instr(dl.target_ref_norm, '%') > 0`;

/**
 * The last segments a workspace reference can have when the workspace
 * resolver matches it to this document: it compares the ASCII-lowered NFC
 * basename (spaces kept) with the reference's last segment, with or without
 * `.md`.
 */
const workspaceSegments = (relPath: string): string[] => {
  const name = (relPath.normalize("NFC").split("/").pop() ?? "").replace(
    /[A-Z]+/g,
    (match) => match.toLowerCase()
  );
  return [name, `${name}.md`, name.endsWith(".md") ? name.slice(0, -3) : name];
};

/** A reference holding NUL, which SQLite text functions truncate at. */
const HAS_NUL = (expr: string) => `instr(CAST(${expr} AS BLOB), x'00') > 0`;

const SNAPSHOT_COLUMNS = `document_id AS documentId, collection, rel_path AS relPath,
  docid, uri, title, mirror_hash AS mirrorHash, source_hash AS sourceHash,
  content_type AS contentType`;

/** Active documents whose snapshot is missing or differs from the document. */
const STALE_SNAPSHOTS = `FROM documents d
  LEFT JOIN graph_reference_documents r ON r.document_id = d.id
  WHERE d.active = 1 AND (r.document_id IS NULL
  OR r.collection IS NOT d.collection OR r.rel_path IS NOT d.rel_path
  OR r.docid IS NOT d.docid OR r.uri IS NOT d.uri OR r.title IS NOT d.title
  OR r.mirror_hash IS NOT d.mirror_hash OR r.source_hash IS NOT d.source_hash
  OR r.content_type IS NOT d.content_type)`;

/** Snapshots whose document is no longer active. */
const ORPHAN_SNAPSHOTS =
  "document_id NOT IN (SELECT id FROM documents WHERE active = 1)";

const IN_IDS = "IN (SELECT value FROM json_each(?))";

/** Raw references preserve resolver precedence; resolution belongs to ingestion.
 * Keep old snapshots through deletion/rename until the affected closure is consumed.
 * No second parsed-link inventory: use doc_links alongside these frontmatter rows. */
export function createGraphReferenceStore(db: Database): GraphReferenceStore {
  function readInventoryWhere(
    documentFilter: string,
    referenceFilter: string,
    params: string[]
  ): GraphReferenceInventory[] {
    const docs = db
      .query<GraphReferenceDocument, string[]>(
        `SELECT ${SNAPSHOT_COLUMNS} FROM graph_reference_documents ${documentFilter} ORDER BY document_id`
      )
      .all(...params);
    const refs = db
      .query<{ sourceId: number; edgeType: string; target: string }, string[]>(
        `SELECT source_doc_id AS sourceId, edge_type AS edgeType, target FROM graph_frontmatter_references ${referenceFilter} ORDER BY source_doc_id, ordinal`
      )
      .all(...params);
    const inventories = new Map<number, GraphReferenceInventory>(
      docs.map((document) => [
        document.documentId,
        { document, references: [] },
      ])
    );
    for (const ref of refs)
      inventories
        .get(ref.sourceId)
        ?.references.push({ edgeType: ref.edgeType, target: ref.target });
    return [...inventories.values()];
  }
  function readInventoryFor(
    documentIds: readonly number[]
  ): GraphReferenceInventory[] {
    if (documentIds.length === 0) return [];
    return readInventoryWhere(
      `WHERE document_id ${IN_IDS}`,
      `WHERE source_doc_id ${IN_IDS}`,
      [JSON.stringify(documentIds)]
    );
  }
  function state(
    version: number,
    configFingerprint: string
  ): GraphProjectionState {
    const row = db
      .query<
        {
          epoch: number;
          version: number | null;
          configFingerprint: string | null;
          dirty: number;
          inProgress: number;
        },
        []
      >(`SELECT epoch, version, config_fingerprint AS configFingerprint, dirty, in_progress AS inProgress
      FROM graph_projection_state WHERE id = 1`)
      .get();
    if (!row)
      throw new Error("Missing graph projection state; rebuild required");
    return {
      ...row,
      dirty: row.dirty !== 0,
      inProgress: row.inProgress !== 0,
      complete:
        row.dirty === 0 &&
        row.inProgress === 0 &&
        row.version === version &&
        row.configFingerprint === configFingerprint,
    };
  }
  return {
    state,
    begin(version, configFingerprint) {
      if (!Number.isSafeInteger(version) || version < 1 || !configFingerprint)
        throw new Error("Invalid graph projection identity");
      return db.transaction(() => {
        const previous = state(version, configFingerprint);
        if (
          previous.version !== version ||
          previous.configFingerprint !== configFingerprint
        )
          db.run("DELETE FROM graph_reference_documents");
        db.run(
          `UPDATE graph_projection_state SET epoch = epoch + 1, dirty = 1, in_progress = 1, version = ?, config_fingerprint = ? WHERE id = 1`,
          [version, configFingerprint]
        );
        return state(version, configFingerprint).epoch;
      })();
    },
    readInventory() {
      return readInventoryWhere("", "", []);
    },
    readInventoryFor,
    hasFrontmatterReferences() {
      return (
        db.query("SELECT 1 FROM graph_frontmatter_references LIMIT 1").get() !==
        null
      );
    },
    inventoryDelta() {
      const current = db
        .query<GraphReferenceDocument, []>(
          `SELECT d.id AS documentId, d.collection, d.rel_path AS relPath,
          d.docid, d.uri, d.title, d.mirror_hash AS mirrorHash,
          d.source_hash AS sourceHash, d.content_type AS contentType
          ${STALE_SNAPSHOTS} ORDER BY d.id`
        )
        .all();
      const orphans = db
        .query<{ id: number }, []>(
          `SELECT document_id AS id FROM graph_reference_documents WHERE ${ORPHAN_SNAPSHOTS}`
        )
        .all();
      const previous = readInventoryFor([
        ...current.map((doc) => doc.documentId),
        ...orphans.map((row) => row.id),
      ]);
      return { current, previous };
    },
    documentIdentities(documentIds) {
      if (documentIds.length === 0) return [];
      return db
        .query<GraphReferenceDocument & { active: number }, [string]>(
          `SELECT id AS documentId, collection, rel_path AS relPath, docid, uri,
          title, mirror_hash AS mirrorHash, source_hash AS sourceHash,
          content_type AS contentType, active
          FROM documents WHERE id ${IN_IDS} ORDER BY id`
        )
        .all(JSON.stringify(documentIds))
        .map(
          (row): GraphDocumentIdentity => ({ ...row, active: row.active === 1 })
        );
    },
    incomingLinkSources(identities) {
      if (identities.length === 0) return [];
      const targets = identities.map((d) => ({
        collection: d.collection,
        rel_path: d.relPath,
        title: d.title,
        wiki_title: normalizeWikiName(
          d.title ?? d.relPath.split("/").pop() ?? d.relPath
        ),
        wiki_rel: normalizeWikiName(d.relPath),
        wiki_stem: normalizeWikiName(d.relPath.replace(/\.[^/.]+$/, "")),
        // Workspace links name a file by its last path segment from any
        // collection; every such referrer may re-resolve after this change.
        wiki_base: stripWikiMdExt(
          normalizeWikiName(d.relPath.split("/").pop() ?? d.relPath)
        ),
        ws_segments: workspaceSegments(d.relPath),
      }));
      const matched = db
        .query<{ sourceId: number }, [string]>(`
        WITH targets AS (
          SELECT key AS tid,
            json_extract(value, '$.collection') AS collection,
            json_extract(value, '$.rel_path') AS rel_path,
            json_extract(value, '$.title') AS title,
            json_extract(value, '$.wiki_title') AS wiki_title,
            json_extract(value, '$.wiki_rel') AS wiki_rel,
            json_extract(value, '$.wiki_stem') AS wiki_stem,
            json_extract(value, '$.wiki_base') AS wiki_base,
            json_extract(value, '$.ws_segments') AS ws_segments
          FROM json_each(?)
        ),
        -- Each branch below compares the reference (as stored, without or
        -- with .md) with one of these values by equality or path suffix, so
        -- the two share a last segment. Narrowing the scan to links with a
        -- shared key, and pairing each with only the targets sharing it,
        -- leaves the result exact and links x targets small, even when one
        -- target's popular name keys many links.
        segment_keys(tid, segment) AS (
          ${[
            "lower(trim(title))",
            "lower(rel_path)",
            "rel_path",
            "wiki_title",
            "wiki_rel",
            "wiki_stem",
            "wiki_base",
            "wiki_base || '.md'",
          ]
            .map(
              (value) =>
                `SELECT tid, ${lastPathSegmentExpr(value)} FROM targets`
            )
            .join(" UNION ")}
          UNION SELECT targets.tid, s.value
            FROM targets, json_each(targets.ws_segments) s
        ),
        -- SQLite text functions stop at an embedded NUL, so such a
        -- reference's segment keys are unreliable: keep it unfiltered.
        -- Materialized: the branches below would otherwise each rescan links.
        candidates AS MATERIALIZED (
          SELECT id, target_ref_norm FROM doc_links WHERE ${[
            ...linkTargetSegmentKeys("target_ref_norm").map(
              (key) => `${key} IN (SELECT segment FROM segment_keys)`
            ),
            HAS_NUL("target_ref_norm"),
          ].join(" OR ")}
        ),
        candidate_keys(id, segment) AS (
          ${linkTargetSegmentKeys("target_ref_norm")
            .map((key) => `SELECT id, ${key} FROM candidates`)
            .join(" UNION ALL ")}
        ),
        pairs(id, tid) AS (
          SELECT ck.id, sk.tid FROM candidate_keys ck
            JOIN segment_keys sk ON sk.segment = ck.segment
          UNION SELECT c.id, t.tid FROM candidates c, targets t
            WHERE ${HAS_NUL("c.target_ref_norm")}
        )
        SELECT DISTINCT dl.source_doc_id AS sourceId
        FROM pairs p JOIN doc_links dl ON dl.id = p.id
        JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
        JOIN targets t ON t.tid = p.tid AND (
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
        ORDER BY dl.source_doc_id
      `)
        .all(JSON.stringify(targets))
        .map((row) => row.sourceId);
      // The workspace resolver matches a document's basename against the
      // last segment of the normalized reference; add the sources whose
      // normalization changes that segment. A relative one depends on the
      // source's workspace folder, so it is always re-resolved.
      const segments = new Set(targets.flatMap((t) => t.ws_segments));
      const sources = new Set(matched);
      for (const { sourceId, ref } of db
        .query<{ sourceId: number; ref: string }, []>(IRREGULAR_WORKSPACE_REFS)
        .all()) {
        if (sources.has(sourceId)) continue;
        if (ref.startsWith("./") || ref.startsWith("../")) {
          sources.add(sourceId);
          continue;
        }
        const normalized = normalizeWorkspaceTarget(ref, "");
        if (normalized === null) continue;
        const segment = normalized.slice(normalized.lastIndexOf("/") + 1);
        if (segments.has(segment)) sources.add(sourceId);
      }
      return [...sources].sort((a, b) => a - b);
    },
    encodedPathSources(identities, contentTypes) {
      if (identities.length === 0 || contentTypes.length === 0) return [];
      // Graph-hint resolution also tries a reference as a path relative to
      // its source, percent-decoded: select the hinted sources whose decoded
      // path names one of these documents in their own collection.
      const paths = new Set(
        identities.map((d) => `${d.collection}\0${d.relPath}`)
      );
      const sources = new Set<number>();
      for (const { sourceId, ref, collection, relPath } of db
        .query<
          {
            sourceId: number;
            ref: string;
            collection: string;
            relPath: string;
          },
          [string]
        >(ENCODED_WIKI_REFS)
        .all(JSON.stringify(contentTypes))) {
        if (sources.has(sourceId)) continue;
        const decoded = normalizeMarkdownPath(
          normalizeRelationTarget(ref),
          relPath
        );
        if (decoded !== null && paths.has(`${collection}\0${decoded}`))
          sources.add(sourceId);
      }
      return [...sources].sort((a, b) => a - b);
    },
    edgeSources(documentIds) {
      if (documentIds.length === 0) return [];
      return db
        .query<{ sourceId: number }, [string]>(
          `SELECT DISTINCT src_doc_id AS sourceId FROM doc_edges
           WHERE dst_doc_id ${IN_IDS} ORDER BY src_doc_id`
        )
        .all(JSON.stringify(documentIds))
        .map((row) => row.sourceId);
    },
    docidReferenceSources(docids) {
      if (docids.length === 0) return [];
      const docidSet = new Set(docids);
      const rows = db
        .query<{ sourceId: number; target: string }, []>(
          `SELECT source_doc_id AS sourceId, target
           FROM graph_frontmatter_references
           WHERE instr(target, '#') > 0`
        )
        .all();
      const sources = new Set<number>();
      for (const row of rows) {
        if (docidSet.has(normalizeRelationTarget(row.target))) {
          sources.add(row.sourceId);
        }
      }
      return [...sources];
    },
    writeInventory({ document: d, references }) {
      const write = () => {
        db.run(
          `INSERT INTO graph_reference_documents
          (document_id, collection, rel_path, docid, uri, title, mirror_hash, source_hash, content_type)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(document_id) DO UPDATE SET collection=excluded.collection, rel_path=excluded.rel_path,
          docid=excluded.docid, uri=excluded.uri, title=excluded.title, mirror_hash=excluded.mirror_hash,
          source_hash=excluded.source_hash, content_type=excluded.content_type`,
          [
            d.documentId,
            d.collection,
            d.relPath,
            d.docid,
            d.uri,
            d.title,
            d.mirrorHash,
            d.sourceHash,
            d.contentType,
          ]
        );
        db.run(
          "DELETE FROM graph_frontmatter_references WHERE source_doc_id = ?",
          [d.documentId]
        );
        for (const [ordinal, ref] of references.entries()) {
          db.run(
            "INSERT INTO graph_frontmatter_references(source_doc_id, ordinal, edge_type, target) VALUES (?, ?, ?, ?)",
            [d.documentId, ordinal, ref.edgeType, ref.target]
          );
        }
      };
      // Avoid nested savepoints when already inside projectGraph's outer transaction.
      if (db.inTransaction) {
        write();
      } else {
        db.transaction(write)();
      }
    },
    complete(expectedEpoch) {
      db.transaction(() => {
        const row = db
          .query<{ epoch: number; version: number | null }, []>(
            "SELECT epoch, version FROM graph_projection_state WHERE id = 1"
          )
          .get();
        if (!row?.version || row.epoch !== expectedEpoch)
          throw new Error("Graph inputs changed during projection");
        const missing = db
          .query<{ id: number }, []>(`SELECT d.id ${STALE_SNAPSHOTS} LIMIT 1`)
          .get();
        if (missing)
          throw new Error("Graph reference inventory is incomplete or stale");
        db.run(
          `DELETE FROM graph_reference_documents WHERE ${ORPHAN_SNAPSHOTS}`
        );
        db.run(
          "UPDATE graph_projection_state SET dirty = 0, in_progress = 0 WHERE id = 1"
        );
      })();
    },
  };
}
