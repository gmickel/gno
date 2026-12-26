/**
 * SQLite implementation of StorePort.
 * Uses bun:sqlite for database operations.
 *
 * Note: bun:sqlite is synchronous but we use async for interface consistency.
 *
 * @module src/store/sqlite/adapter
 */

// CRITICAL: Import setup FIRST to configure custom SQLite before any Database use
import "./setup";
import { Database } from "bun:sqlite";
// node:async_hooks binds nested transactions to one async request; Bun has no separate native equivalent.
import { AsyncLocalStorage } from "node:async_hooks";
// node:os totalmem: no Bun equivalent for total system memory.
import { totalmem } from "node:os";
// node:path basename/resolve: no Bun path utilities.
import { basename, resolve } from "node:path";

import type { EgressLineage } from "../../core/egress-provenance";
import type {
  FileRefactorJournalAdvance,
  FileRefactorRecoveryReceipt,
  FileRefactorRecoveryReceiptDraft,
} from "../../core/file-refactor-journal";
import type {
  ActivationIndexDocument,
  ActivationIndexIdentity,
  ActivationIndexSnapshot,
  ActivationVerificationReceipt,
  BacklinkRow,
  ChunkInput,
  ChunkRow,
  CleanupStats,
  CollectionRow,
  ContextRow,
  DocEdgeConfidence,
  DocEdgeInput,
  DocEdgeRow,
  DocEdgeSource,
  DocEdgeType,
  DocLinkInput,
  DocLinkRow,
  DocLinkSource,
  DocumentChangeKind,
  DocumentChangeListOptions,
  DocumentChangePage,
  DocumentChangePurgeResult,
  DocumentChangeRetentionPolicy,
  DocumentChangeRetentionResult,
  DocumentInput,
  DocumentRow,
  EmbeddingCleanupStats,
  EgressAuditCursor,
  EgressAuditDeleteResult,
  EgressAuditPage,
  EgressAuditPurgeResult,
  EgressAuditReceiptInput,
  EgressAuditReceiptRow,
  EgressAuditRetentionPolicy,
  EgressAuditRetentionResult,
  EgressAuditStatusResult,
  FtsResult,
  FtsSearchOptions,
  FileRefactorResolutionReferrerDocument,
  FileRefactorResolutionSnapshot,
  GetGraphNeighborsOptions,
  GetGraphOptions,
  GraphDocumentIdentity,
  GraphEdgeConfidence,
  GraphEdgeAudit,
  GraphLinkType,
  GraphNeighborsResult,
  GraphQueryOptions,
  GraphQueryTraversalRows,
  GraphReportNode,
  GraphResult,
  IndexStatus,
  IngestErrorInput,
  IngestErrorRow,
  MemoryEligibleDocument,
  MemoryEligibleDocumentsOptions,
  MigrationResult,
  ReplaySource,
  RetrievalTraceAppendResult,
  RetrievalTraceBundle,
  RetrievalTraceCursor,
  RetrievalTraceBoundedBundle,
  RetrievalTraceDeleteCounts,
  RetrievalTraceEventInput,
  RetrievalTraceExportInput,
  RetrievalTraceExportBundle,
  RetrievalTraceExportManifestInput,
  RetrievalTraceExportManifestRow,
  RetrievalTraceInput,
  RetrievalTraceJudgmentInput,
  RetrievalTracePurgeResult,
  RetrievalTraceRetentionPolicy,
  RetrievalTraceRetentionResult,
  RetrievalTraceRow,
  RetrievalTraceRunInput,
  RetrievalTraceTerminalStatus,
  RelocateDocumentInput,
  RenameDocumentOptions,
  SavedCapsuleRegistrationInput,
  SavedCapsuleRegistrationRecord,
  SavedCapsuleRegistrationSnapshot,
  SavedCapsuleReverificationState,
  SavedCapsuleVerificationExpectation,
  SavedCapsuleVerificationRecord,
  StaleCollection,
  StoreErrorCode,
  StorePort,
  StoreResult,
  SyncCollectionsOptions,
  TagCount,
  TagRow,
  TagSource,
  UpsertDocumentResult,
} from "../types";
import type { SqliteDbProvider } from "./types";

import {
  buildUri,
  deriveDocid,
  getIndexDbPath,
  stripUriIndex,
} from "../../app/constants";
import { indexNamesMatch, isValidIndexName } from "../../app/index-name";
import {
  DEFAULT_CHUNKING_PARAMS,
  resolveChunkingParams,
  type ChunkingParams,
} from "../../config/chunking";
import {
  type Collection,
  type Context,
  DEFAULT_BUSY_TIMEOUT_MS,
  type EgressPolicy,
  type EgressPolicySource,
  type FtsTokenizer,
  MAX_BUSY_TIMEOUT_MS,
  MIN_BUSY_TIMEOUT_MS,
  resolveConfiguredEgressPolicy,
} from "../../config/types";
import {
  getDocumentCapabilities,
  isTextLikeReferenceDocument,
} from "../../core/document-capabilities";
import { analyzeGraphCommunities } from "../../core/graph-analysis";
import {
  classifyResolvedGraphEdge,
  mergeGraphEdgeAudit,
} from "../../core/graph-edge-confidence";
import { buildContentPrefilterNeedles } from "../../core/link-relevance";
import {
  detectCollectionWorkspace,
  detectNestedWorkspacePrefixes,
  type LinkWorkspaceSource,
} from "../../core/link-workspace";
import { normalizeWikiName, stripWikiMdExt } from "../../core/links";
import { tracePhase } from "../../core/phase-trace";
import {
  parseStoredTypedMetadata,
  TYPED_METADATA_INGEST_VERSION,
  typedMetadataSchema,
} from "../../core/typed-metadata";
import {
  parseActivationReceipt,
  serializeActivationReceipt,
} from "../activation-receipts";
import {
  ChunkingPolicyConflictError,
  type ChunkingPolicyToken,
  type PendingChunkingMirror,
} from "../chunking";
import { getSchemaVersion, migrations, runMigrations } from "../migrations";
import { err, ok } from "../types";
import { getStoredEmbeddingFingerprint } from "../vector/freshness";
import { bindReadConnection, modelTableName } from "../vector/sqlite-vec";
import {
  getVariantStatus,
  listVectorPartitions,
  vectorRuntimeStatus,
} from "../vector/status";
import { hasV2MirrorTables } from "../vector/v2-mirror";
import { loadSqliteVec } from "../vector/variants";
import {
  deleteSavedCapsuleRegistration as deleteStoredSavedCapsuleRegistration,
  getSavedCapsuleRegistration as getStoredSavedCapsuleRegistration,
  getSavedCapsuleRegistrationSnapshot as getStoredSavedCapsuleRegistrationSnapshot,
  getSavedCapsuleReverificationState as getStoredSavedCapsuleReverificationState,
  getSavedCapsuleReverificationSequence as getStoredSavedCapsuleReverificationSequence,
  listSavedCapsuleIdsAffectedByChanges as listStoredSavedCapsuleIdsAffectedByChanges,
  listSavedCapsuleRegistrations as listStoredSavedCapsuleRegistrations,
  setSavedCapsuleReverificationSequence as setStoredSavedCapsuleReverificationSequence,
  upsertSavedCapsuleRegistration as upsertStoredSavedCapsuleRegistration,
  upsertSavedCapsuleVerification as upsertStoredSavedCapsuleVerification,
} from "./capsule-registry-store";
import {
  appendDocumentChange as appendStoredDocumentChange,
  type DocumentChangeSnapshot,
  enforceDocumentChangeRetention as enforceStoredDocumentChangeRetention,
  listDocumentChanges as listStoredDocumentChanges,
  purgeDocumentChanges as purgeStoredDocumentChanges,
  snapshotDocumentChange,
} from "./change-journal-store";
import {
  assertChunkingTarget,
  claimChunkingTarget,
  getChunkingStatus,
  appliedChunkingPolicyKey,
  markChunkingApplied,
  pendingChunkingMirrors,
  pruneChunkingMetadata,
  readChunkingTarget,
} from "./chunking-policy";
import {
  appendEgressAuditReceipt as appendStoredEgressAuditReceipt,
  appendEgressAuditReceiptWithRetention as appendStoredEgressAuditReceiptWithRetention,
  deleteEgressAuditReceipt as deleteStoredEgressAuditReceipt,
  enforceEgressAuditRetention as enforceStoredEgressAuditRetention,
  getEgressAuditReceipt as getStoredEgressAuditReceipt,
  getEgressAuditStatus as getStoredEgressAuditStatus,
  listEgressAuditReceipts as listStoredEgressAuditReceipts,
  purgeEgressAuditReceipts as purgeStoredEgressAuditReceipts,
} from "./egress-audit-store";
import { buildEligibleDocumentQuery } from "./eligibility";
import {
  advanceFileRefactorReceipt as advanceStoredFileRefactorReceipt,
  createFileRefactorPreparedReceipt as createStoredFileRefactorPreparedReceipt,
  getFileRefactorReceiptById as getStoredFileRefactorReceiptById,
  getLatestFileRefactorReceiptByPlanDigest as getStoredLatestFileRefactorReceiptByPlanDigest,
} from "./file-refactor-journal-store";
import { loadFts5Snowball } from "./fts5-snowball";
import {
  applyGraphEdges,
  type DesiredGraphEdge,
} from "./graph-edge-application";
import {
  type GraphLinkSourceIdentity,
  isTraversableResolution,
  linkSourceIdentity,
  resolveGraphLinkTargets,
} from "./graph-link-resolver";
import { queryGraphNeighborsForSeeds } from "./graph-neighbors";
import { createGraphReferenceStore } from "./graph-reference-state";
import { hasSqliteVec, storedSimilarityEdges } from "./graph-similarity";
import {
  snapshotLegacyTitles,
  reconcileLegacyTitles,
} from "./legacy-vector-ownership";
import {
  appendExportManifest as appendStoredTraceExportManifest,
  getBoundedTrace as getBoundedStoredTrace,
  getExportBundle as getStoredTraceExportBundle,
  getExportManifest as getStoredTraceExportManifest,
  getOrCreateRedactionSecret as getOrCreateStoredTraceRedactionSecret,
} from "./retrieval-trace-management-store";
import {
  deleteTrace as deleteStoredTrace,
  enforceRetention as enforceStoredTraceRetention,
  purgeTraces as purgeStoredTraces,
} from "./retrieval-trace-retention";
import {
  appendEvent as appendStoredTraceEvent,
  appendExport as appendStoredTraceExport,
  appendJudgment as appendStoredTraceJudgment,
  appendRun as appendStoredTraceRun,
  createTrace as createStoredTrace,
  finalizeTrace as finalizeStoredTrace,
  getTrace as getStoredTrace,
  listTraces as listStoredTraces,
  mergeTraceEgressLineage as mergeStoredTraceEgressLineage,
} from "./retrieval-trace-store";
import {
  loadLinkWorkspaceMemberships,
  workspaceKeyForDocument,
  workspaceMemberCollections,
} from "./workspace-link-resolver";

// ─────────────────────────────────────────────────────────────────────────────
// FTS5 Query Escaping
// ─────────────────────────────────────────────────────────────────────────────

/** Whitespace regex for splitting FTS5 tokens */
const WHITESPACE_REGEX = /\s+/;
const SINGLE_LINE_QUERY_PATTERN = /[\r\n]/;
const DOUBLE_QUOTE_PATTERN = /"/g;
const DOC_EDGE_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;
const PRINTABLE_ASCII_URI = /^[ -~]+$/;
// On a shuffled 100k index, range reads beat scans at 4k matches but lost at 8k.
const URI_INDEX_MATCH_LIMIT = 4096;

// Drop redundant probes only. The audit scope and its fingerprints still use
// every declared prefix, including descendants listed before their ancestors.
function auditPathRoots(prefixes: readonly string[]): string[] {
  // Sort with the separator so "a-other" cannot split "a" from "a/b".
  const paths = prefixes.map((path) => `${path}/`).sort();
  const roots: string[] = [];
  let previous: string | undefined;
  for (const path of paths) {
    if (previous && path.startsWith(previous)) continue;
    roots.push(path.slice(0, -1));
    previous = path;
  }
  return roots;
}

// Drive the two (collection, path) indexes from the requested paths. Separate
// equality and range probes keep both parts of each index usable. In BINARY
// order '0' immediately follows '/', so the range covers only descendants.
const AUDIT_PATH_IDS_SQL = `d.id IN (
    WITH scope AS (SELECT ? AS name, value AS path FROM json_each(?))
    SELECT id FROM scope s CROSS JOIN documents x ON x.collection = s.name
    WHERE x.rel_path = s.path AND x.active = 1 AND NULLIF(x.record_source_path, '') IS NULL
    UNION ALL
    SELECT id FROM scope s CROSS JOIN documents x ON x.collection = s.name
    WHERE x.rel_path >= s.path || '/' AND x.rel_path < s.path || '0'
      AND x.active = 1 AND NULLIF(x.record_source_path, '') IS NULL
    UNION ALL
    SELECT id FROM scope s CROSS JOIN documents x ON x.collection = s.name
    WHERE x.record_source_path = s.path AND x.record_source_path <> ''
    UNION ALL
    SELECT id FROM scope s CROSS JOIN documents x ON x.collection = s.name
    WHERE x.record_source_path >= s.path || '/' AND x.record_source_path < s.path || '0'
  )`;

/**
 * Effective physical source path for watcher fallback queries.
 * Record-container logical rows resolve to their source container path.
 */
const WATCHER_SOURCE_PATH_SQL =
  "COALESCE(NULLIF(record_source_path, ''), rel_path)";

/**
 * Parent directory of the effective source path (POSIX), with the collection
 * root represented as the empty string.
 */
const WATCHER_SOURCE_PARENT_SQL = `CASE WHEN instr(${WATCHER_SOURCE_PATH_SQL}, '/') = 0 THEN '' ELSE substr(${WATCHER_SOURCE_PATH_SQL}, 1, length(rtrim(${WATCHER_SOURCE_PATH_SQL}, replace(${WATCHER_SOURCE_PATH_SQL}, '/', ''))) - 1) END`;

/**
 * Normalize a collection-relative directory argument for watcher source-path
 * queries. Returns null for absolute, drive-shaped, or escaping paths.
 */
function normalizeWatcherSourceDirRelPath(dirRelPath: string): string | null {
  const normalized = dirRelPath.replaceAll("\\", "/");
  if (normalized.startsWith("/")) {
    return null;
  }
  const segments: string[] = [];
  for (const segment of normalized.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      return null;
    }
    segments.push(segment);
  }
  const canonical = segments.join("/");
  // `C:` / `C:/foo` after stripping `.` is a Windows absolute escape.
  // A single segment like `a:notes` (no slash after the colon) stays legal.
  if (
    /^[A-Za-z]:(\/|$)/.test(canonical) &&
    (canonical.length === 2 || canonical[2] === "/")
  ) {
    return null;
  }
  return canonical;
}

const FTS5_FIELD_WEIGHTS = {
  filepath: 1.5,
  title: 4.0,
  body: 1.0,
} as const;

export const FTS5_NAME_BOOST = {
  candidateLimit: 50,
  fullMatchBonus: 2,
  minPrefixLength: 3,
} as const;

const NAME_TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

export function tokenizeName(text: string): string[] {
  return text.toLowerCase().match(NAME_TOKEN_PATTERN) ?? [];
}

export function extractFilenameStem(relPath: string): string {
  const slash = Math.max(relPath.lastIndexOf("/"), relPath.lastIndexOf("\\"));
  const base = slash >= 0 ? relPath.slice(slash + 1) : relPath;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function queryTermMatchesNameToken(term: string, nameToken: string): boolean {
  if (term.length >= FTS5_NAME_BOOST.minPrefixLength) {
    return nameToken.startsWith(term);
  }
  return nameToken === term;
}

export function computeNameMatchMultiplier(
  queryTerms: readonly string[],
  name: string
): number {
  if (queryTerms.length === 0) {
    return 1;
  }
  const nameTokens = tokenizeName(name);
  if (nameTokens.length === 0) {
    return 1;
  }

  let matchedTerms = 0;
  for (const term of queryTerms) {
    if (nameTokens.some((token) => queryTermMatchesNameToken(term, token))) {
      matchedTerms += 1;
    }
  }
  if (matchedTerms === 0) {
    return 1;
  }

  let matchedName = 0;
  for (const token of nameTokens) {
    if (queryTerms.some((term) => queryTermMatchesNameToken(term, token))) {
      matchedName += 1;
    }
  }

  const q = matchedTerms / queryTerms.length;
  const n = Math.min(matchedName, matchedTerms) / nameTokens.length;

  if (q === 1 && n === 1) {
    return 1 + FTS5_NAME_BOOST.fullMatchBonus;
  }
  if (q === 1 || n === 1) {
    return 1 + (q * n) ** 2;
  }
  return 1;
}

export function computeDocumentNameMultiplier(
  queryTerms: readonly string[],
  title: string | null | undefined,
  relPath: string
): number {
  const titleMultiplier = title
    ? computeNameMatchMultiplier(queryTerms, title)
    : 1;
  const filenameMultiplier = computeNameMatchMultiplier(
    queryTerms,
    extractFilenameStem(relPath)
  );
  return Math.max(titleMultiplier, filenameMultiplier);
}

const uniqueNonEmptyValues = (values: readonly string[]): string[] => [
  ...new Set(values.filter((value) => value.trim().length > 0)),
];

/** Content-free activation snapshot query; kept exported for contract tests. */
export const ACTIVATION_INDEX_SNAPSHOT_SQL = `SELECT
  d.id,
  d.uri,
  d.source_hash,
  d.mirror_hash,
  d.active,
  CASE WHEN f.rowid IS NULL THEN 0 ELSE 1 END AS fts_present,
  CASE
    WHEN d.mirror_hash IS NULL AND f.rowid IS NULL THEN 1
    WHEN
      f.rowid IS NOT NULL
      AND f.filepath = d.rel_path
      AND f.title = COALESCE(d.title, '')
      AND d.fts_mirror_hash = d.mirror_hash
    THEN 1
    ELSE 0
  END AS fts_current
FROM documents d
LEFT JOIN documents_fts f ON f.rowid = d.id
WHERE d.collection = ? AND d.active = 1
ORDER BY d.uri ASC, d.id ASC`;

function sanitizeFts5Term(term: string): string {
  return term.replace(/[^\p{L}\p{N}'_]/gu, "").toLowerCase();
}

function isCompoundToken(token: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N}'+-]*[-+][\p{L}\p{N}][\p{L}\p{N}'+-]*$/u.test(
    token
  );
}

function sanitizeCompoundTerm(term: string): string {
  return term
    .split(/[-+]/)
    .map((part) => sanitizeFts5Term(part))
    .filter((part) => part.length > 0)
    .join(" ");
}

function normalizeDocEdgeType(edgeType: DocEdgeType): string {
  const normalized = edgeType.trim().toLowerCase();
  if (!DOC_EDGE_TYPE_PATTERN.test(normalized)) {
    throw new Error(
      `Invalid edge_type "${edgeType}" (expected lowercase snake_case)`
    );
  }
  return normalized;
}

type FtsQueryBuildResult =
  | { ok: true; query: string; positiveTerms: string[] }
  | { ok: false; error: string };

/**
 * SQL fragment excluding documents superseded by an active document via the
 * typed `supersedes` edge. `docIdExpr` names the candidate document id column.
 */
const SUPERSEDED_EXCLUSION_SQL = (docIdExpr: string): string =>
  `AND NOT EXISTS (SELECT 1 FROM doc_edges se JOIN documents sd ON sd.id = se.src_doc_id AND sd.active = 1 WHERE se.dst_doc_id = ${docIdExpr} AND se.edge_type = 'supersedes')`;

/**
 * Narrow lexical grammar for BM25/FTS queries.
 *
 * Supported:
 * - plain terms -> prefix match
 * - quoted phrases -> phrase match
 * - negation with at least one positive term
 * - hyphenated compounds handled intentionally
 */
function buildFts5Query(
  query: string,
  options: { anyTerm?: boolean } = {}
): FtsQueryBuildResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { ok: false, error: "Search query cannot be empty" };
  }

  if (SINGLE_LINE_QUERY_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: "Lexical query must be a single line. Remove newline characters.",
    };
  }

  const quoteCount = (trimmed.match(DOUBLE_QUOTE_PATTERN) ?? []).length;
  if (quoteCount % 2 === 1) {
    return {
      ok: false,
      error:
        'Lexical query has an unmatched double quote ("). Add the closing quote or remove it.',
    };
  }

  const positive: string[] = [];
  const positiveTermSet = new Set<string>();
  const negative: string[] = [];
  const recordPositiveTerms = (sanitized: string): void => {
    for (const word of tokenizeName(sanitized)) {
      positiveTermSet.add(word);
    }
  };
  let i = 0;

  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) {
      i += 1;
    }
    if (i >= trimmed.length) {
      break;
    }

    const negated = trimmed[i] === "-";
    if (negated) {
      i += 1;
    }

    if (i < trimmed.length && trimmed[i] === '"') {
      const start = i + 1;
      i += 1;
      while (i < trimmed.length && trimmed[i] !== '"') {
        i += 1;
      }
      const phrase = trimmed.slice(start, i).trim();
      i += 1;

      if (!phrase) {
        continue;
      }

      const sanitized = phrase
        .split(WHITESPACE_REGEX)
        .map((token) =>
          isCompoundToken(token)
            ? sanitizeCompoundTerm(token)
            : sanitizeFts5Term(token)
        )
        .filter((token) => token.length > 0)
        .join(" ");
      if (!sanitized) {
        continue;
      }

      const ftsPhrase = `"${sanitized}"`;
      if (negated) {
        negative.push(ftsPhrase);
      } else {
        positive.push(ftsPhrase);
        recordPositiveTerms(sanitized);
      }
      continue;
    }

    const start = i;
    while (i < trimmed.length && !/[\s"]/.test(trimmed[i]!)) {
      i += 1;
    }
    const token = trimmed.slice(start, i);
    if (!token) {
      continue;
    }

    if (isCompoundToken(token)) {
      const sanitized = sanitizeCompoundTerm(token);
      if (!sanitized) {
        continue;
      }
      const ftsPhrase = `"${sanitized}"`;
      if (negated) {
        negative.push(ftsPhrase);
      } else {
        positive.push(ftsPhrase);
        recordPositiveTerms(sanitized);
      }
      continue;
    }

    const sanitized = sanitizeFts5Term(token);
    if (!sanitized) {
      continue;
    }
    const ftsTerm = `"${sanitized}"*`;
    if (negated) {
      negative.push(ftsTerm);
    } else {
      positive.push(ftsTerm);
      recordPositiveTerms(sanitized);
    }
  }

  if (positive.length === 0 && negative.length === 0) {
    return { ok: false, error: "Search query has no searchable terms" };
  }

  if (positive.length === 0) {
    return {
      ok: false,
      error:
        "Negation requires at least one positive search term in lexical queries.",
    };
  }

  let ftsQuery = options.anyTerm
    ? `(${positive.join(" OR ")})`
    : positive.join(" AND ");
  for (const negation of negative) {
    ftsQuery = `${ftsQuery} NOT ${negation}`;
  }

  return { ok: true, query: ftsQuery, positiveTerms: [...positiveTermSet] };
}

// ─────────────────────────────────────────────────────────────────────────────
// SQLite Adapter Implementation
// ─────────────────────────────────────────────────────────────────────────────

/** Regex to strip .sqlite extension from db path */
const SQLITE_EXT_REGEX = /\.sqlite$/;

/** Regex to strip index- prefix from db name */
const INDEX_PREFIX_REGEX = /^index-/;

function isDatabaseLockedError(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    cause.message.toLowerCase().includes("database is locked")
  );
}

/**
 * Run a best-effort write without waiting for another writer: when the index
 * is locked (SQLITE_BUSY) the write is skipped instead of blocking the event
 * loop for the configured busy timeout.
 */
function withoutBusyWait(db: Database, write: () => void): void {
  const current =
    db.query<{ timeout: number }, []>("PRAGMA busy_timeout").get()?.timeout ??
    0;
  db.exec("PRAGMA busy_timeout = 0");
  try {
    write();
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    const busy =
      code === "SQLITE_BUSY" ||
      code === "SQLITE_LOCKED" ||
      isDatabaseLockedError(cause);
    if (!busy) throw cause;
  } finally {
    db.exec(`PRAGMA busy_timeout = ${current}`);
  }
}

/** Resolve a caller-supplied busy_timeout, defaulting rather than using 0. */
export const SQLITE_PRIMARY_CACHE_SIZE = -131072;
export const SQLITE_READ_CACHE_SIZE = -65536;

const SQLITE_MAX_REQUESTED_MMAP_BYTES = 8 * 1024 * 1024 * 1024;
const SQLITE_32BIT_MMAP_BYTES = 268435456;

const IS_64_BIT_ARCH =
  process.arch === "x64" ||
  process.arch === "arm64" ||
  process.arch === "ppc64" ||
  process.arch === "s390x" ||
  process.arch === "riscv64" ||
  process.arch === "loong64";

/**
 * Compute the requested SQLite mmap_size in bytes: on 64-bit systems, up to
 * 8 GiB bounded by half of total system memory (SQLite clamps to its compile-time
 * MAX_MMAP_SIZE); on 32-bit systems, 256 MiB.
 */
export function computeRequestedMmapSizeBytes(
  totalMemoryBytes: number = totalmem(),
  is64Bit: boolean = IS_64_BIT_ARCH
): number {
  if (!is64Bit) {
    return SQLITE_32BIT_MMAP_BYTES;
  }
  const halfRam = Math.floor(Math.max(0, totalMemoryBytes) * 0.5);
  return Math.min(SQLITE_MAX_REQUESTED_MMAP_BYTES, halfRam);
}

/**
 * Apply shared SQLite memory/I/O PRAGMAs across all database open paths
 * (`open`, `openReadOnly`, `openReadDb`) and return the effective `mmap_size`
 * read back from SQLite. Never throws when mmap_size is clamped or unsupported.
 */
export function applySqlitePerformancePragmas(
  db: Database,
  role: "primary" | "read"
): number {
  db.exec("PRAGMA temp_store = MEMORY");
  db.exec(
    `PRAGMA cache_size = ${
      role === "primary" ? SQLITE_PRIMARY_CACHE_SIZE : SQLITE_READ_CACHE_SIZE
    }`
  );
  const requestedMmap = computeRequestedMmapSizeBytes();
  try {
    db.exec(`PRAGMA mmap_size = ${requestedMmap}`);
  } catch {
    // Platforms/filesystems that reject mmap_size keep default file I/O.
  }
  try {
    return (
      db.query<{ mmap_size: number }, []>("PRAGMA mmap_size").get()
        ?.mmap_size ?? 0
    );
  } catch {
    return 0;
  }
}

function resolveBusyTimeoutMs(busyTimeoutMs?: number): number {
  if (
    busyTimeoutMs === undefined ||
    !Number.isInteger(busyTimeoutMs) ||
    busyTimeoutMs < MIN_BUSY_TIMEOUT_MS ||
    busyTimeoutMs > MAX_BUSY_TIMEOUT_MS
  ) {
    return DEFAULT_BUSY_TIMEOUT_MS;
  }
  return busyTimeoutMs;
}

/** The index holds collections the config omits; the message names them. */
export class StaleCollectionsError extends Error {}

/** Target metadata for a stale-collections mismatch error. */
export interface StaleCollectionsTarget {
  /** Validated CLI `--index` selector verified to resolve to the opened DB. */
  cliIndexName?: string;
  /** Opened database file path (for custom SDK dbPath or fallback display). */
  dbPath?: string;
}

/** Derive a display index name from a SQLite path when it names a real file. */
function indexNameFromDbPath(dbPath: string): string | undefined {
  if (!dbPath || dbPath === ":memory:") return undefined;
  const derived = basename(dbPath)
    .replace(SQLITE_EXT_REGEX, "")
    .replace(INDEX_PREFIX_REGEX, "");
  return derived || undefined;
}

/**
 * Determine whether a CLI `--index <name>` selector resolves to `dbPath`.
 * Only returns `cliIndexName` when `getIndexDbPath(selector)` resolves to the
 * exact same path as `dbPath`; otherwise returns `{ dbPath }` so callers never
 * emit a `gno cleanup` command that could target a different database.
 */
export function resolveStaleCollectionsTarget(
  dbPath: string,
  cliIndexName?: string
): StaleCollectionsTarget {
  if (!dbPath || dbPath === ":memory:") {
    return cliIndexName && isValidIndexName(cliIndexName)
      ? { cliIndexName }
      : {};
  }
  const resolvedDbPath = resolve(dbPath);
  if (cliIndexName && isValidIndexName(cliIndexName)) {
    try {
      if (resolve(getIndexDbPath(cliIndexName)) === resolvedDbPath) {
        return { cliIndexName, dbPath };
      }
    } catch {
      // Ambiguous or invalid in current dataDir: fall through to custom dbPath.
    }
  }
  const fileName = basename(dbPath);
  if (fileName.startsWith("index-") && fileName.endsWith(".sqlite")) {
    const derived = indexNameFromDbPath(dbPath);
    if (derived && isValidIndexName(derived)) {
      try {
        if (resolve(getIndexDbPath(derived)) === resolvedDbPath) {
          return { cliIndexName: derived, dbPath };
        }
      } catch {
        // Fall through to custom dbPath.
      }
    }
  }
  return { dbPath };
}

/** Names the collections a config omits and how to resolve it. */
export function staleCollectionsMessage(
  stale: readonly StaleCollection[],
  target: StaleCollectionsTarget = {}
): string {
  const names = stale
    .map(
      (c) =>
        `${c.name} (${c.documents} ${c.documents === 1 ? "document" : "documents"})`
    )
    .join(", ");
  const cliIndexName =
    target.cliIndexName && isValidIndexName(target.cliIndexName)
      ? target.cliIndexName
      : undefined;
  if (cliIndexName) {
    const cleanupCmd = indexNamesMatch(cliIndexName, "default")
      ? "gno cleanup"
      : `gno --index ${/\s/.test(cliIndexName) ? `'${cliIndexName}'` : cliIndexName} cleanup`;
    return (
      `Index "${cliIndexName}" holds collections the config does not list: ${names}. ` +
      "Nothing was changed. Open a separate index (--index <name>, or dbPath in the SDK), " +
      `add them back to the config, or run "${cleanupCmd}" with this config to delete their data from index "${cliIndexName}".`
    );
  }
  if (target.dbPath && target.dbPath !== ":memory:") {
    return (
      `Index "${target.dbPath}" holds collections the config does not list: ${names}. ` +
      "Nothing was changed. Open a separate index (--index <name>, or dbPath in the SDK) " +
      'or add them back to the config ("gno cleanup" only targets indexes in GNO_DATA_DIR).'
    );
  }
  return (
    `This index holds collections the config does not list: ${names}. ` +
    "Nothing was changed. Open a separate index (--index <name>, or dbPath in the SDK), " +
    'add them back to the config, or run "gno cleanup" with this config to delete their data from this index.'
  );
}

type RelocationOutcome =
  | { refused: false; row: DocumentRow }
  | { refused: true; code: StoreErrorCode; message: string };

export class SqliteAdapter implements StorePort, SqliteDbProvider {
  private db: Database | null = null;
  private dbPath = "";
  private ftsTokenizer: FtsTokenizer = "unicode61";
  private configPath = ""; // Set by CLI layer for status output
  private indexName?: string; // Validated CLI selector set by caller when known
  private txCounter = 0; // Savepoint counter for unique names
  private readonly txContext = new AsyncLocalStorage<{
    depth: number;
    token: { revoked: boolean };
  }>();
  private txTail: Promise<void> = Promise.resolve();
  private activeTransaction?: {
    token: { revoked: boolean };
    release: () => void;
    db: Database;
  };
  /** Set while a read-only caller runs; its reads use `readDb`. */
  private readonly readScope = new AsyncLocalStorage<true>();
  /** Second connection for read-only callers, opened on first use. */
  private readDb: Database | null = null;
  private shutdownFenced = false;
  private shutdownDeadline?: number;
  private contextGeneration = 0;
  private chunkingGeneration = 0;
  private staleIndexedCache: {
    dv: number;
    tc: number;
    indexedNames: string[];
  } | null = null;
  private dateFieldsCache: {
    dv: number;
    tc: number;
    byCollection: Map<string, string[]>;
  } | null = null;

  // ─────────────────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────────────────

  async open(
    dbPath: string,
    ftsTokenizer: FtsTokenizer,
    busyTimeoutMs: number = DEFAULT_BUSY_TIMEOUT_MS
  ): Promise<StoreResult<MigrationResult>> {
    try {
      this.db = new Database(dbPath, { create: true });
      tracePhase("db: connection open");
      this.shutdownFenced = false;
      this.shutdownDeadline = undefined;
      this.dbPath = dbPath;
      this.ftsTokenizer = ftsTokenizer;

      // Enable pragmas for performance and safety
      this.db.exec("PRAGMA foreign_keys = ON");
      this.db.exec(
        `PRAGMA busy_timeout = ${resolveBusyTimeoutMs(busyTimeoutMs)}`
      );

      // Keep WAL everywhere so readers can continue while a writer is active.
      // CI still relaxes fsync for speed, but MEMORY journal mode breaks the
      // cross-process read/write behavior we rely on in CLI tests.
      let isWal = false;
      try {
        let journalMode = this.db
          .query<{ journal_mode: string }, []>("PRAGMA journal_mode")
          .get()?.journal_mode;
        tracePhase(`db: journal_mode ${journalMode}`);
        if (journalMode?.toLowerCase() !== "wal") {
          journalMode = this.db
            .query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL")
            .get()?.journal_mode;
          tracePhase(`db: journal_mode set to ${journalMode}`);
        }
        isWal = journalMode?.toLowerCase() === "wal";
      } catch (cause) {
        if (!isDatabaseLockedError(cause)) {
          throw cause;
        }
        // Another process may be switching journal mode or holding a write
        // lock during startup. In that case we keep the connection usable and
        // rely on the existing DB journal mode instead of failing open().
      }

      applySqlitePerformancePragmas(this.db, "primary");

      if (process.env.CI) {
        this.db.exec("PRAGMA synchronous = OFF");
      } else if (isWal) {
        this.db.exec("PRAGMA synchronous = NORMAL");
      }

      // Load fts5-snowball extension if using snowball tokenizer
      if (ftsTokenizer.startsWith("snowball")) {
        const snowballResult = loadFts5Snowball(this.db);
        if (!snowballResult.loaded) {
          this.db.close();
          this.db = null;
          return err(
            "EXTENSION_LOAD_FAILED",
            `Failed to load fts5-snowball: ${snowballResult.error}`
          );
        }
      }

      // Run migrations
      tracePhase("db: migrations");
      const result = runMigrations(this.db, migrations, ftsTokenizer);
      tracePhase("db: migrations done");
      if (!result.ok) {
        this.db.close();
        this.db = null;
        return result;
      }

      this.chunkingGeneration = readChunkingTarget(this.db).generation;
      this.contextGeneration += 1;
      return result;
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Failed to open database";
      return err("CONNECTION_FAILED", message, cause);
    }
  }

  /** Open an existing index with SQLite enforced query-only semantics. */
  openReadOnly(
    dbPath: string,
    busyTimeoutMs: number = DEFAULT_BUSY_TIMEOUT_MS
  ): StoreResult<void> {
    try {
      this.db = new Database(dbPath, { readonly: true, strict: true });
      this.shutdownFenced = false;
      this.shutdownDeadline = undefined;
      this.dbPath = dbPath;
      this.db.exec("PRAGMA query_only = ON");
      this.db.exec(
        `PRAGMA busy_timeout = ${resolveBusyTimeoutMs(busyTimeoutMs)}`
      );
      applySqlitePerformancePragmas(this.db, "read");
      this.contextGeneration += 1;
      return ok(undefined);
    } catch (cause) {
      this.db?.close();
      this.db = null;
      return err(
        "CONNECTION_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to open database read-only",
        cause
      );
    }
  }

  async close(): Promise<void> {
    this.fenceForShutdown();
    this.staleIndexedCache = null;
    this.dateFieldsCache = null;
    this.readDb?.close(false);
    this.readDb = null;
    if (this.db) {
      try {
        // Current Bun finalizes all statements and releases Windows handles now.
        this.db.close(true);
      } catch (cause) {
        // Older Bun only finalizes cached statements. Its native SQLITE_BUSY
        // error has no code field; retain deferred close for that exact case.
        if (
          !(cause instanceof Error) ||
          cause.message !== "database is locked"
        ) {
          throw cause;
        }
        this.db.close(false);
      }
      this.db = null;
    }
  }

  /** Set this connection's SQLite busy_timeout (resident event-loop bound). */
  setBusyTimeout(ms: number): void {
    this.db?.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(ms))}`);
  }

  /** Cap subsequent SQLite lock waits to the resident settlement deadline. */
  beginShutdown(deadline: number): void {
    this.shutdownDeadline = deadline;
    if (this.db) this.capShutdownBusyWait(this.db);
  }

  private capShutdownBusyWait(db: Database): void {
    if (this.shutdownDeadline === undefined) return;
    const remaining = Math.max(
      0,
      Math.floor(this.shutdownDeadline - performance.now())
    );
    const current =
      db.query<{ timeout: number }, []>("PRAGMA busy_timeout").get()?.timeout ??
      0;
    db.exec(`PRAGMA busy_timeout = ${Math.min(current, remaining)}`);
  }

  /** Revoke suspended transaction callbacks before closing their connection. */
  fenceForShutdown(): void {
    this.shutdownFenced = true;
    const transaction = this.activeTransaction;
    if (!transaction) return;
    // JS cannot interleave this synchronous rollback with a running callback.
    // A callback suspended at await must never commit or use the store again.
    transaction.token.revoked = true;
    transaction.db.exec("ROLLBACK");
    transaction.release();
    this.activeTransaction = undefined;
  }

  isOpen(): boolean {
    return this.db !== null;
  }

  /**
   * Run a read-only caller on a second connection to the same index. All
   * writes stay on the shared connection, so a write transaction there (a
   * sync batch held open across file conversions) is never visible to these
   * reads: WAL gives this connection the last committed state. An in-memory
   * index has no second connection and reads on the shared one.
   */
  withReadConnection<T>(fn: () => Promise<T>): Promise<T> {
    if (this.dbPath === "" || this.dbPath === ":memory:") return fn();
    return this.readScope.run(true, fn);
  }

  private openReadDb(main: Database): Database {
    if (this.readDb) return this.readDb;
    const db = new Database(this.dbPath);
    try {
      // A write here would wait out the busy timeout while the shared
      // connection's batch, on the same event loop, cannot commit: fail fast.
      db.exec("PRAGMA query_only = ON");
      db.exec("PRAGMA foreign_keys = ON");
      const busyTimeout =
        main.query<{ timeout: number }, []>("PRAGMA busy_timeout").get()
          ?.timeout ?? DEFAULT_BUSY_TIMEOUT_MS;
      db.exec(`PRAGMA busy_timeout = ${busyTimeout}`);
      applySqlitePerformancePragmas(db, "read");
      if (this.ftsTokenizer.startsWith("snowball")) {
        const snowball = loadFts5Snowball(db);
        if (!snowball.loaded)
          throw new Error(`Failed to load fts5-snowball: ${snowball.error}`);
      }
    } catch (cause) {
      db.close(false);
      throw cause;
    }
    bindReadConnection(db, main, async () => {
      const release = await this.acquireTransactionWriter();
      release();
    });
    this.readDb = db;
    return db;
  }

  /**
   * Run an async function within a single SQLite transaction.
   * Uses SAVEPOINT for nesting safety.
   *
   * Note: bun:sqlite's Database#transaction is synchronous, so we use
   * explicit BEGIN/COMMIT to support async callbacks.
   */
  async withTransaction<T>(fn: () => Promise<T>): Promise<StoreResult<T>> {
    // Writes always run on the shared connection, even from a read scope.
    if (this.readScope.getStore())
      return this.readScope.exit(() => this.withTransaction(fn));
    const parent = this.txContext.getStore();
    const connection = this.ensureOpen();
    const isOuter = parent === undefined;
    const savepoint = `sp_${++this.txCounter}`;
    const releaseWriter = isOuter
      ? await this.acquireTransactionWriter()
      : null;
    const token = parent?.token ?? { revoked: false };
    let db: Database | undefined;

    try {
      const current = this.ensureOpen();
      if (current !== connection)
        throw new Error("Transaction connection retired before admission");
      db = current;
      if (isOuter) {
        // IMMEDIATE reduces lock churn for bulk writes
        db.exec("BEGIN IMMEDIATE");
        this.activeTransaction = { token, release: releaseWriter!, db };
      } else {
        db.exec(`SAVEPOINT ${savepoint}`);
      }

      const value = await this.txContext.run(
        { depth: (parent?.depth ?? 0) + 1, token },
        fn
      );

      if (token.revoked || this.shutdownFenced)
        throw new Error("Transaction revoked by resident shutdown");

      this.capShutdownBusyWait(db);

      if (isOuter) {
        db.exec("COMMIT");
      } else {
        db.exec(`RELEASE ${savepoint}`);
      }

      return ok(value);
    } catch (cause) {
      try {
        if (!db || token.revoked) {
          // Shutdown already rolled back. Never touch a replacement connection.
        } else if (isOuter) {
          db.exec("ROLLBACK");
        } else {
          db.exec(`ROLLBACK TO ${savepoint}`);
          db.exec(`RELEASE ${savepoint}`);
        }
      } catch {
        // Ignore rollback failures; report original error
      }

      const message =
        cause instanceof Error ? cause.message : "Transaction failed";
      return err("TRANSACTION_FAILED", message, cause);
    } finally {
      if (isOuter && this.activeTransaction?.token === token)
        this.activeTransaction = undefined;
      releaseWriter?.();
    }
  }

  /** Write outside a transaction, on the shared connection even from a read scope. */
  private async admitWrite<T>(write: (db: Database) => T): Promise<T> {
    return this.readScope.exit(() => write(this.ensureOpen()));
  }

  private async acquireTransactionWriter(): Promise<() => void> {
    const previous = this.txTail;
    let release!: () => void;
    this.txTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    return release;
  }

  /**
   * Set config path for status output (called by CLI layer).
   */
  setConfigPath(configPath: string): void {
    this.configPath = configPath;
  }

  /**
   * Set the validated CLI index selector for error diagnostics.
   */
  setIndexName(indexName: string): void {
    this.indexName = indexName;
  }

  /** Target metadata for stale-collections mismatch messages. */
  getStaleCollectionsTarget(): StaleCollectionsTarget {
    return resolveStaleCollectionsTarget(this.dbPath, this.indexName);
  }

  /** Path this adapter opened; names the index's request ledger. */
  getDbPath(): string {
    return this.dbPath;
  }

  /**
   * Get raw SQLite database handle for vector operations.
   * Part of SqliteDbProvider interface - use with isSqliteDbProvider() type guard.
   */
  getRawDb(): Database {
    return this.ensureOpen();
  }

  graphReferenceStore() {
    return createGraphReferenceStore(this.ensureOpen());
  }

  private ensureOpen(): Database {
    if (this.shutdownFenced || this.txContext.getStore()?.token.revoked) {
      throw new Error("Database fenced by resident shutdown");
    }
    if (!this.db) {
      throw new Error("Database not open");
    }
    const db =
      this.readScope.getStore() && !this.txContext.getStore()
        ? this.openReadDb(this.db)
        : this.db;
    this.capShutdownBusyWait(db);
    return db;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Config Sync
  // ─────────────────────────────────────────────────────────────────────────

  async syncCollections(
    collections: Collection[],
    options: SyncCollectionsOptions = {}
  ): Promise<StoreResult<void>> {
    let stale: StaleCollection[] = [];
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Opening an index with a config never deletes indexed collections
        // that config omits (their documents follow by cascade): a different
        // config on the same index would wipe it. Only explicit removals do.
        const { remove } = options;
        const removed = new Set(remove === "stale" ? [] : remove);
        const omitted = this.queryStaleCollections(
          db,
          collections.map((c) => c.name)
        );
        const unlisted = omitted.filter(
          (c) => remove !== "stale" && !removed.has(c.name)
        );
        // Unlisted collections without documents stay too; they only block
        // the sync when they hold indexed documents.
        stale = unlisted.filter((c) => c.documents > 0);
        if (stale.length > 0 && !options.keepStale) {
          throw new StaleCollectionsError();
        }
        const keep = new Set(unlisted.map((c) => c.name));
        for (const { name } of omitted) {
          if (!keep.has(name)) {
            db.run("DELETE FROM collections WHERE name = ?", [name]);
          }
        }

        // Upsert collections
        const stmt = db.prepare(`
          INSERT INTO collections (
            name, path, pattern, include, exclude, update_cmd, language_hint,
            egress_policy, egress_policy_source, egress_policy_revision,
            real_path, workspace_root, workspace_source,
            synced_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(name) DO UPDATE SET
            path = excluded.path,
            ${COLLECTION_WORKSPACE_UPSERT_SET}
            pattern = excluded.pattern,
            include = excluded.include,
            exclude = excluded.exclude,
            update_cmd = excluded.update_cmd,
            language_hint = excluded.language_hint,
            egress_policy = CASE
              WHEN excluded.egress_policy_source = 'config_default'
                AND collections.egress_policy_source = 'legacy_default'
              THEN collections.egress_policy
              ELSE excluded.egress_policy
            END,
            egress_policy_source = CASE
              WHEN excluded.egress_policy_source = 'config_default'
                AND collections.egress_policy_source = 'legacy_default'
              THEN collections.egress_policy_source
              ELSE excluded.egress_policy_source
            END,
            egress_policy_revision = CASE
              WHEN excluded.egress_policy_source = 'config_default'
                AND collections.egress_policy_source = 'legacy_default'
              THEN collections.egress_policy_revision
              ELSE excluded.egress_policy_revision
            END,
            synced_at = datetime('now')
        `);

        for (const c of collections) {
          const egress = resolveConfiguredEgressPolicy(c);
          const workspace = detectCollectionWorkspace(c);
          stmt.run(
            c.name,
            c.path,
            c.pattern,
            c.include.length > 0 ? JSON.stringify(c.include) : null,
            c.exclude.length > 0 ? JSON.stringify(c.exclude) : null,
            c.updateCmd ?? null,
            c.languageHint ?? null,
            egress.policy,
            egress.source,
            c.egressPolicyRevision ?? 0,
            workspace.realPath,
            workspace.root,
            workspace.source
          );
        }
      });

      // Read-then-write: take the write lock up front. A deferred transaction
      // whose snapshot goes stale (another process commits meanwhile) fails at
      // once with "database is locked" instead of waiting out the busy timeout.
      transaction.immediate();
      return ok(undefined);
    } catch (cause) {
      if (cause instanceof StaleCollectionsError) {
        return err(
          "STALE_COLLECTIONS",
          staleCollectionsMessage(stale, this.getStaleCollectionsTarget())
        );
      }
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to sync collections",
        cause
      );
    }
  }

  async listStaleCollections(
    configured: readonly string[]
  ): Promise<StoreResult<StaleCollection[]>> {
    try {
      return ok(this.queryStaleCollections(this.ensureOpen(), configured));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to list collections",
        cause
      );
    }
  }

  private readDbVersionTuple(db: Database): { dv: number; tc: number } {
    const row = db
      .query<{ dv: number; tc: number }, []>(
        "SELECT (SELECT * FROM pragma_data_version) AS dv, total_changes() AS tc"
      )
      .get();
    return row ?? { dv: 0, tc: 0 };
  }

  /**
   * Indexed collections `configured` omits, checked cheaply on each read of a
   * long-lived client: another client may add a collection after it opened.
   * Memoized by (PRAGMA data_version, total_changes()) so unchanged reads skip
   * the collection/document EXISTS scan.
   */
  staleIndexedCollections(configured: readonly string[]): StaleCollection[] {
    const db = this.ensureOpen();
    const canCache = !db.inTransaction;
    const { dv, tc } = this.readDbVersionTuple(db);
    let indexedNames: string[];
    if (
      canCache &&
      this.staleIndexedCache &&
      this.staleIndexedCache.dv === dv &&
      this.staleIndexedCache.tc === tc
    ) {
      indexedNames = this.staleIndexedCache.indexedNames;
    } else {
      indexedNames = db
        .query<{ name: string }, []>(
          `SELECT c.name AS name FROM collections c
           WHERE EXISTS (SELECT 1 FROM documents d WHERE d.collection = c.name)`
        )
        .all()
        .map(({ name }) => name);
      if (canCache) {
        this.staleIndexedCache = { dv, tc, indexedNames };
      }
    }
    const listed = new Set(configured);
    return indexedNames.some((name) => !listed.has(name))
      ? this.queryStaleCollections(db, configured).filter(
          (c) => c.documents > 0
        )
      : [];
  }

  private queryStaleCollections(
    db: Database,
    configured: readonly string[]
  ): StaleCollection[] {
    const listed = new Set(configured);
    // Skip counts only for names that round-trip through JSON and SQLite.
    // Keep the Set check for malformed inputs and never call their toJSON.
    const names = [...listed].filter(
      (name) =>
        typeof name === "string" && name.isWellFormed() && !name.includes("\0")
    );
    return db
      .query<StaleCollection, [string]>(
        `SELECT c.name AS name,
           (SELECT COUNT(*) FROM documents d WHERE d.collection = c.name) AS documents
         FROM collections c
         WHERE c.name IS NULL OR c.name NOT IN (
           SELECT value FROM json_each(?) WHERE type = 'text'
         )
         ORDER BY c.name`
      )
      .all(JSON.stringify(names))
      .filter((c) => !listed.has(c.name));
  }

  async upsertCollections(
    collections: Collection[]
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();
      const stmt = db.prepare(`
        INSERT INTO collections (
          name, path, pattern, include, exclude, update_cmd, language_hint,
          egress_policy, egress_policy_source, egress_policy_revision,
          real_path, workspace_root, workspace_source,
          synced_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(name) DO UPDATE SET
          path = excluded.path,
          ${COLLECTION_WORKSPACE_UPSERT_SET}
          pattern = excluded.pattern,
          include = excluded.include,
          exclude = excluded.exclude,
          update_cmd = excluded.update_cmd,
          language_hint = excluded.language_hint,
          egress_policy = CASE
            WHEN excluded.egress_policy_source = 'config_default'
              AND collections.egress_policy_source = 'legacy_default'
            THEN collections.egress_policy
            ELSE excluded.egress_policy
          END,
          egress_policy_source = CASE
            WHEN excluded.egress_policy_source = 'config_default'
              AND collections.egress_policy_source = 'legacy_default'
            THEN collections.egress_policy_source
            ELSE excluded.egress_policy_source
          END,
          egress_policy_revision = CASE
            WHEN excluded.egress_policy_source = 'config_default'
              AND collections.egress_policy_source = 'legacy_default'
            THEN collections.egress_policy_revision
            ELSE excluded.egress_policy_revision
          END,
          synced_at = datetime('now')
        WHERE collections.path IS NOT excluded.path
          OR collections.real_path IS NOT excluded.real_path
          OR collections.workspace_root IS NOT excluded.workspace_root
          OR collections.workspace_source IS NOT excluded.workspace_source
          OR collections.pattern IS NOT excluded.pattern
          OR collections.include IS NOT excluded.include
          OR collections.exclude IS NOT excluded.exclude
          OR collections.update_cmd IS NOT excluded.update_cmd
          OR collections.language_hint IS NOT excluded.language_hint
          OR (
            NOT (
              excluded.egress_policy_source = 'config_default'
              AND collections.egress_policy_source = 'legacy_default'
            )
            AND (
              collections.egress_policy IS NOT excluded.egress_policy
              OR collections.egress_policy_source IS NOT excluded.egress_policy_source
              OR collections.egress_policy_revision IS NOT excluded.egress_policy_revision
            )
          )
      `);
      const transaction = db.transaction(() => {
        for (const collection of collections) {
          const egress = resolveConfiguredEgressPolicy(collection);
          const workspace = detectCollectionWorkspace(collection);
          stmt.run(
            collection.name,
            collection.path,
            collection.pattern,
            collection.include.length > 0
              ? JSON.stringify(collection.include)
              : null,
            collection.exclude.length > 0
              ? JSON.stringify(collection.exclude)
              : null,
            collection.updateCmd ?? null,
            collection.languageHint ?? null,
            egress.policy,
            egress.source,
            collection.egressPolicyRevision ?? 0,
            workspace.realPath,
            workspace.root,
            workspace.source
          );
        }
      });
      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to upsert collections",
        cause
      );
    }
  }

  async syncContexts(contexts: Context[]): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Delete all and re-insert (contexts are small)
        db.run("DELETE FROM contexts");

        const stmt = db.prepare(`
          INSERT INTO contexts (scope_type, scope_key, text, synced_at)
          VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(scope_type, scope_key, text) DO UPDATE SET
            synced_at = excluded.synced_at
        `);

        for (const c of contexts) {
          stmt.run(c.scopeType, c.scopeKey, c.text);
        }
      });

      transaction();
      this.contextGeneration += 1;
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to sync contexts",
        cause
      );
    }
  }

  async upsertContexts(contexts: Context[]): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();
      const stmt = db.prepare(`
        INSERT INTO contexts (scope_type, scope_key, text, synced_at)
        VALUES (?, ?, ?, datetime('now'))
        ON CONFLICT(scope_type, scope_key, text) DO NOTHING
      `);
      let inserted = 0;
      const transaction = db.transaction(() => {
        for (const context of contexts) {
          inserted += stmt.run(
            context.scopeType,
            context.scopeKey,
            context.text
          ).changes;
        }
      });
      transaction();
      if (inserted > 0) this.contextGeneration += 1;
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to upsert contexts",
        cause
      );
    }
  }

  async getCollections(): Promise<StoreResult<CollectionRow[]>> {
    try {
      const db = this.ensureOpen();
      const rows = db
        .query<DbCollectionRow, []>("SELECT * FROM collections")
        .all();

      return ok(rows.map(mapCollectionRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get collections",
        cause
      );
    }
  }

  /**
   * Re-detect nested vaults (`.obsidian/` below the collection root) from the
   * directories of the collection's active documents. Returns whether the
   * stored membership changed.
   */
  async refreshCollectionNestedWorkspaces(
    collection: string
  ): Promise<StoreResult<boolean>> {
    try {
      const db = this.ensureOpen();
      const row = db
        .query<
          {
            real_path: string | null;
            workspace_source: LinkWorkspaceSource | null;
            workspace_nested: string | null;
          },
          [string]
        >(
          "SELECT real_path, workspace_source, workspace_nested FROM collections WHERE name = ?"
        )
        .get(collection);
      if (!row) return ok(false);
      const eligible =
        row.real_path !== null &&
        row.workspace_source !== "disabled" &&
        row.workspace_source !== "unavailable";
      const nested = eligible
        ? detectNestedWorkspacePrefixes(
            row.real_path as string,
            db
              .query<{ rel_path: string }, [string]>(
                "SELECT rel_path FROM documents WHERE collection = ? AND active = 1"
              )
              .all(collection)
              .map((document) => document.rel_path)
          )
        : [];
      const next = nested.length > 0 ? JSON.stringify(nested) : null;
      if (next === row.workspace_nested) return ok(false);
      db.run("UPDATE collections SET workspace_nested = ? WHERE name = ?", [
        next,
        collection,
      ]);
      return ok(true);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to refresh nested link workspaces",
        cause
      );
    }
  }

  async getContexts(): Promise<StoreResult<ContextRow[]>> {
    try {
      const db = this.ensureOpen();
      const rows = db.query<DbContextRow, []>("SELECT * FROM contexts").all();

      return ok(rows.map(mapContextRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get contexts",
        cause
      );
    }
  }

  async getActivationIndexIdentity(
    collection: string
  ): Promise<StoreResult<ActivationIndexIdentity>> {
    const snapshot = await this.getActivationIndexSnapshot(collection);
    return snapshot.ok ? ok(snapshot.value.identity) : snapshot;
  }

  async getActivationIndexSnapshot(
    collection: string
  ): Promise<StoreResult<ActivationIndexSnapshot>> {
    try {
      const db = this.ensureOpen();
      const indexName = indexNameFromDbPath(this.dbPath) ?? "default";
      const rows = db
        .query<
          {
            id: number;
            uri: string;
            source_hash: string;
            mirror_hash: string | null;
            active: number;
            fts_present: number;
            fts_current: number;
          },
          [string]
        >(ACTIVATION_INDEX_SNAPSHOT_SQL)
        .all(collection);
      const ftsHasher = new Bun.CryptoHasher("sha256");
      ftsHasher.update(
        JSON.stringify(
          rows.map(({ uri, fts_present, fts_current }) => ({
            uri,
            present: fts_present,
            current: fts_current,
          }))
        )
      );
      const documents: ActivationIndexDocument[] = rows.map((row) => ({
        id: row.id,
        uri: row.uri,
        sourceHash: row.source_hash,
        mirrorHash: row.mirror_hash,
        active: row.active === 1,
      }));
      return ok({
        identity: {
          indexName,
          schemaVersion: getSchemaVersion(db),
          ftsTokenizer: this.ftsTokenizer,
          ftsStateHash: ftsHasher.digest("hex"),
          activeDocumentCount: documents.length,
          ftsSynchronized: rows.every((row) => row.fts_current === 1),
        },
        documents,
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get activation index identity",
        cause
      );
    }
  }

  async getActivationReceipt(
    collection: string,
    expectedFingerprint: string,
    connectorTarget = ""
  ): Promise<StoreResult<ActivationVerificationReceipt | null>> {
    try {
      const db = this.ensureOpen();
      const row = db
        .query<
          {
            collection: string;
            connector_target: string;
            fingerprint: string;
            receipt_json: string;
          },
          [string, string]
        >(
          `SELECT collection, connector_target, fingerprint, receipt_json
           FROM activation_receipts
           WHERE collection = ? AND connector_target = ?`
        )
        .get(collection, connectorTarget);

      if (!row) {
        return ok(null);
      }
      if (row.fingerprint !== expectedFingerprint) {
        // Best-effort cleanup: a busy writer leaves the stale row for later.
        withoutBusyWait(db, () =>
          db.run(
            "DELETE FROM activation_receipts WHERE collection = ? AND connector_target = ?",
            [collection, connectorTarget]
          )
        );
        return ok(null);
      }

      const receipt = parseActivationReceipt(row.receipt_json);
      if (
        !receipt ||
        receipt.fingerprint !== expectedFingerprint ||
        receipt.collection !== row.collection ||
        (receipt.evidence.connectorTarget ?? "") !== row.connector_target
      ) {
        // Best-effort cleanup: a busy writer leaves the stale row for later.
        withoutBusyWait(db, () =>
          db.run(
            "DELETE FROM activation_receipts WHERE collection = ? AND connector_target = ?",
            [collection, connectorTarget]
          )
        );
        return ok(null);
      }
      return ok(receipt);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get activation receipt",
        cause
      );
    }
  }

  async upsertActivationReceipt(
    receipt: ActivationVerificationReceipt
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();
      const serialized = serializeActivationReceipt(receipt);
      if (!serialized.ok) {
        return err("INVALID_INPUT", serialized.error);
      }
      // A receipt is a cache: status paths on resident event loops must not
      // busy-wait behind another writer (for example an import child).
      withoutBusyWait(db, () =>
        db.run(
          `INSERT INTO activation_receipts (
           collection, connector_target, schema_version, fingerprint,
           receipt_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(collection, connector_target) DO UPDATE SET
           schema_version = excluded.schema_version,
           fingerprint = excluded.fingerprint,
           receipt_json = excluded.receipt_json,
           updated_at = datetime('now')`,
          [
            serialized.projected.collection,
            serialized.connectorTarget,
            serialized.projected.schemaVersion,
            serialized.projected.fingerprint,
            serialized.json,
          ]
        )
      );
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to persist activation receipt",
        cause
      );
    }
  }

  async createRetrievalTrace(
    input: RetrievalTraceInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => createStoredTrace(db, input));
  }

  async mergeRetrievalTraceEgressLineage(
    traceId: string,
    lineage: EgressLineage
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) =>
      mergeStoredTraceEgressLineage(db, traceId, lineage)
    );
  }

  async getRetrievalTrace(
    traceId: string
  ): Promise<StoreResult<RetrievalTraceBundle | null>> {
    return getStoredTrace(this.ensureOpen(), traceId);
  }

  async getBoundedRetrievalTrace(
    traceId: string,
    detailLimit: number
  ): Promise<StoreResult<RetrievalTraceBoundedBundle | null>> {
    return getBoundedStoredTrace(this.ensureOpen(), traceId, detailLimit);
  }

  async listRetrievalTraces(
    limit: number,
    cursor?: RetrievalTraceCursor
  ): Promise<StoreResult<RetrievalTraceRow[]>> {
    return listStoredTraces(this.ensureOpen(), limit, cursor);
  }

  async finalizeRetrievalTrace(
    traceId: string,
    status: RetrievalTraceTerminalStatus,
    updatedAtMs: number
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) =>
      finalizeStoredTrace(db, traceId, status, updatedAtMs)
    );
  }

  async appendRetrievalTraceRun(
    input: RetrievalTraceRunInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredTraceRun(db, input));
  }

  async appendRetrievalTraceEvent(
    input: RetrievalTraceEventInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredTraceEvent(db, input));
  }

  async appendRetrievalTraceJudgment(
    input: RetrievalTraceJudgmentInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredTraceJudgment(db, input));
  }

  async appendRetrievalTraceExport(
    input: RetrievalTraceExportInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredTraceExport(db, input));
  }

  async appendRetrievalTraceExportManifest(
    input: RetrievalTraceExportManifestInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredTraceExportManifest(db, input));
  }

  async getRetrievalTraceExportManifest(
    exportId: string
  ): Promise<StoreResult<RetrievalTraceExportManifestRow | null>> {
    return getStoredTraceExportManifest(this.ensureOpen(), exportId);
  }

  async getRetrievalTraceExportBundle(
    exportId: string
  ): Promise<StoreResult<RetrievalTraceExportBundle | null>> {
    return getStoredTraceExportBundle(this.ensureOpen(), exportId);
  }

  async listReplaySources(
    sourceHashes: ReadonlySet<string>
  ): Promise<StoreResult<ReplaySource[]>> {
    try {
      // Keep the full listing's scan order and validate unrelated metadata
      // in the same snapshot, even for a case with only URI/docid targets.
      const rows = this.ensureOpen()
        .query<
          Pick<
            DbDocumentRow,
            "source_hash" | "mirror_hash" | "active" | "typed_metadata"
          >,
          [string]
        >(
          `SELECT source_hash, mirror_hash, active, typed_metadata
           FROM documents NOT INDEXED
           WHERE typed_metadata IS NOT NULL
              OR source_hash IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify([...sourceHashes]));
      const sources: ReplaySource[] = [];
      for (const row of rows) {
        if (row.typed_metadata) parseStoredTypedMetadata(row.typed_metadata);
        if (sourceHashes.has(row.source_hash)) {
          sources.push({
            sourceHash: row.source_hash,
            mirrorHash: row.mirror_hash,
            active: row.active === 1,
          });
        }
      }
      return ok(sources);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list replay sources",
        cause
      );
    }
  }

  async getOrCreateRetrievalTraceRedactionSecret(): Promise<
    StoreResult<string>
  > {
    return this.admitWrite((db) => getOrCreateStoredTraceRedactionSecret(db));
  }

  async deleteRetrievalTrace(
    traceId: string
  ): Promise<StoreResult<RetrievalTraceDeleteCounts>> {
    return this.admitWrite((db) => deleteStoredTrace(db, traceId));
  }

  async purgeRetrievalTraces(): Promise<
    StoreResult<RetrievalTracePurgeResult>
  > {
    return this.admitWrite((db) => purgeStoredTraces(db));
  }

  async enforceRetrievalTraceRetention(
    policy: RetrievalTraceRetentionPolicy,
    nowMs: number
  ): Promise<StoreResult<RetrievalTraceRetentionResult>> {
    return this.admitWrite((db) =>
      enforceStoredTraceRetention(db, policy, nowMs)
    );
  }

  async appendEgressAuditReceipt(
    receipt: EgressAuditReceiptInput
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) => appendStoredEgressAuditReceipt(db, receipt));
  }

  async appendEgressAuditReceiptWithRetention(
    receipt: EgressAuditReceiptInput,
    policy: EgressAuditRetentionPolicy,
    nowMs: number
  ): Promise<StoreResult<RetrievalTraceAppendResult>> {
    return this.admitWrite((db) =>
      appendStoredEgressAuditReceiptWithRetention(db, receipt, policy, nowMs)
    );
  }

  async listEgressAuditReceipts(
    limit: number,
    cursor?: EgressAuditCursor
  ): Promise<StoreResult<EgressAuditPage>> {
    return listStoredEgressAuditReceipts(this.ensureOpen(), limit, cursor);
  }

  async getEgressAuditReceipt(
    auditId: string
  ): Promise<StoreResult<EgressAuditReceiptRow | null>> {
    return getStoredEgressAuditReceipt(this.ensureOpen(), auditId);
  }

  async deleteEgressAuditReceipt(
    auditId: string
  ): Promise<StoreResult<EgressAuditDeleteResult>> {
    return this.admitWrite((db) => deleteStoredEgressAuditReceipt(db, auditId));
  }

  async getEgressAuditStatus(): Promise<StoreResult<EgressAuditStatusResult>> {
    return getStoredEgressAuditStatus(this.ensureOpen());
  }

  async enforceEgressAuditRetention(
    policy: EgressAuditRetentionPolicy,
    nowMs: number
  ): Promise<StoreResult<EgressAuditRetentionResult>> {
    return this.admitWrite((db) =>
      enforceStoredEgressAuditRetention(db, policy, nowMs)
    );
  }

  async purgeEgressAuditReceipts(): Promise<
    StoreResult<EgressAuditPurgeResult>
  > {
    return this.admitWrite((db) => purgeStoredEgressAuditReceipts(db));
  }

  getContextGeneration(): number {
    return this.contextGeneration;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Documents
  // ─────────────────────────────────────────────────────────────────────────

  async getTypedMetadataCoverage(
    options: import("../types").DocumentEligibilityOptions
  ): Promise<StoreResult<{ pending: number; invalid: number }>> {
    try {
      const db = this.ensureOpen();
      const eligible = buildEligibleDocumentQuery(
        { ...options, filter: undefined },
        db
      );
      const row = db
        .query<{ pending: number; invalid: number }, (string | number)[]>(`
        SELECT COALESCE(SUM(CASE WHEN d.ingest_version IS NULL OR d.ingest_version < ${TYPED_METADATA_INGEST_VERSION} OR (d.typed_metadata IS NULL AND d.metadata_error IS NULL) THEN 1 ELSE 0 END),0) AS pending,
        COALESCE(SUM(CASE WHEN d.metadata_error IS NOT NULL THEN 1 ELSE 0 END),0) AS invalid
        FROM documents d WHERE d.mirror_hash IS NOT NULL AND d.id IN (SELECT id FROM (${eligible.sql}))
      `)
        .get(...eligible.params);
      return ok(row ?? { pending: 0, invalid: 0 });
    } catch (cause) {
      return err("QUERY_FAILED", "Cannot determine typed metadata coverage", {
        cause,
      });
    }
  }

  async upsertDocument(
    doc: DocumentInput
  ): Promise<StoreResult<UpsertDocumentResult>> {
    try {
      const db = this.ensureOpen();
      const docid = deriveDocid(doc.sourceHash);
      const uri = buildUri(doc.collection, doc.relPath);

      const transaction = db.transaction((): UpsertDocumentResult => {
        interface PreviousDocumentSnapshotRow {
          id: number;
          collection: string;
          rel_path: string;
          docid: string;
          uri: string;
          source_hash: string;
          mirror_hash: string | null;
          active: number;
          title: string | null;
        }
        const previousRow = db
          .query<PreviousDocumentSnapshotRow, [string, string]>(
            `SELECT id, collection, rel_path, docid, uri, source_hash,
                    mirror_hash, active, title
             FROM documents
             WHERE collection = ? AND rel_path = ?`
          )
          .get(doc.collection, doc.relPath);
        const legacyTitles = snapshotLegacyTitles(
          db,
          !previousRow ||
            !previousRow.active ||
            previousRow.title !== (doc.title ?? null) ||
            previousRow.mirror_hash !== (doc.mirrorHash ?? null)
            ? [previousRow?.mirror_hash, doc.mirrorHash]
            : []
        );

        const idRow = db
          .query<{ id: number }, (string | number | null)[]>(
            `
        INSERT INTO documents (
          collection, rel_path, source_hash, source_mime, source_ext,
          source_size, source_mtime, source_ctime, docid, uri, title, mirror_hash,
          converter_id, converter_version, language_hint, content_type, categories,
          content_type_source, author, frontmatter_date, date_fields, typed_metadata, metadata_error,
          record_key, record_source_path, record_source_locator, record_metadata, record_anchors,
          record_adapter_fingerprint,
          content_type_rules_fingerprint,
          active, indexed_at, last_error_code, last_error_message, last_error_at,
          ingest_version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(collection, rel_path) DO UPDATE SET
          source_hash = excluded.source_hash,
          source_mime = excluded.source_mime,
          source_ext = excluded.source_ext,
          source_size = excluded.source_size,
          source_mtime = excluded.source_mtime,
          source_ctime = excluded.source_ctime,
          docid = excluded.docid,
          uri = excluded.uri,
          title = excluded.title,
          mirror_hash = excluded.mirror_hash,
          converter_id = excluded.converter_id,
          converter_version = excluded.converter_version,
          language_hint = excluded.language_hint,
          content_type = excluded.content_type,
          categories = excluded.categories,
          content_type_source = excluded.content_type_source,
          author = excluded.author,
          frontmatter_date = excluded.frontmatter_date,
          date_fields = excluded.date_fields,
          typed_metadata = excluded.typed_metadata,
          metadata_error = excluded.metadata_error,
          record_key = excluded.record_key,
          record_source_path = excluded.record_source_path,
          record_source_locator = excluded.record_source_locator,
          record_metadata = excluded.record_metadata,
          record_anchors = excluded.record_anchors,
          record_adapter_fingerprint = excluded.record_adapter_fingerprint,
          content_type_rules_fingerprint = excluded.content_type_rules_fingerprint,
          active = 1,
          indexed_at = datetime('now'),
          last_error_code = excluded.last_error_code,
          last_error_message = excluded.last_error_message,
          last_error_at = excluded.last_error_at,
          ingest_version = excluded.ingest_version,
          updated_at = datetime('now')
        RETURNING id
      `
          )
          .get(
            doc.collection,
            doc.relPath,
            doc.sourceHash,
            doc.sourceMime,
            doc.sourceExt,
            doc.sourceSize,
            doc.sourceMtime,
            doc.sourceCtime ?? doc.sourceMtime,
            docid,
            uri,
            doc.title ?? null,
            doc.mirrorHash ?? null,
            doc.converterId ?? null,
            doc.converterVersion ?? null,
            doc.languageHint ?? null,
            doc.contentType ?? null,
            doc.categories ? JSON.stringify(doc.categories) : null,
            doc.contentTypeSource ?? null,
            doc.author ?? null,
            doc.frontmatterDate ?? null,
            doc.dateFields ? JSON.stringify(doc.dateFields) : null,
            doc.typedMetadata
              ? JSON.stringify(typedMetadataSchema.parse(doc.typedMetadata))
              : null,
            doc.metadataError ?? null,
            doc.recordKey ?? null,
            doc.recordSourcePath ?? null,
            doc.recordSourceLocator ?? null,
            doc.recordMetadata ? JSON.stringify(doc.recordMetadata) : null,
            doc.recordAnchors ? JSON.stringify(doc.recordAnchors) : null,
            doc.recordAdapterFingerprint ?? null,
            doc.contentTypeRulesFingerprint ?? null,
            doc.lastErrorCode ?? null,
            doc.lastErrorMessage ?? null,
            doc.lastErrorCode ? new Date().toISOString() : null,
            doc.ingestVersion ?? null
          );

        if (!idRow) {
          throw new Error("Failed to get document id after upsert");
        }

        reconcileLegacyTitles(db, legacyTitles);

        // Owner bindings describe the exact current source input. Keep inactive
        // bindings for identical restoration, but invalidate changed ownership.
        if (
          previousRow &&
          (previousRow.mirror_hash !== (doc.mirrorHash ?? null) ||
            previousRow.title !== (doc.title ?? null))
        ) {
          db.query("DELETE FROM vector_owners WHERE document_id = ?").run(
            idRow.id
          );
        }

        // Conversion failures deliberately drop mirror ownership. Remove the
        // old lexical projection in the same transaction so stale content can
        // never join against the newly updated document metadata.
        if (doc.mirrorHash == null) {
          db.query("DELETE FROM documents_fts WHERE rowid = ?").run(idRow.id);
          db.query(
            "UPDATE documents SET fts_mirror_hash = NULL WHERE id = ?"
          ).run(idRow.id);
        }

        if (doc.changeJournal !== false) {
          const previous: DocumentChangeSnapshot | null = previousRow
            ? {
                id: previousRow.id,
                collection: previousRow.collection,
                relPath: previousRow.rel_path,
                docid: previousRow.docid,
                uri: previousRow.uri,
                sourceHash: previousRow.source_hash,
                mirrorHash: previousRow.mirror_hash,
                active: previousRow.active === 1,
              }
            : null;
          const next: DocumentChangeSnapshot = {
            id: idRow.id,
            collection: doc.collection,
            relPath: doc.relPath,
            docid,
            uri,
            sourceHash: doc.sourceHash,
            mirrorHash: doc.mirrorHash ?? null,
            active: true,
          };
          const kind: DocumentChangeKind | null =
            previous === null
              ? "create"
              : !previous.active
                ? "reactivate"
                : previous.sourceHash !== next.sourceHash ||
                    previous.mirrorHash !== next.mirrorHash
                  ? "update"
                  : null;
          if (kind) {
            appendStoredDocumentChange(db, {
              documentId: idRow.id,
              collection: doc.collection,
              kind,
              oldSnapshot: previous,
              newSnapshot: next,
              structureDelta: doc.changeJournal?.structureDelta,
              observedAtMs: doc.changeJournal?.observedAtMs ?? Date.now(),
            });
          }
        }

        return { id: idRow.id, docid };
      });

      return ok(transaction());
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to upsert document",
        cause
      );
    }
  }

  async renameDocument(
    collection: string,
    oldRelPath: string,
    newRelPath: string,
    options: RenameDocumentOptions = {}
  ): Promise<StoreResult<DocumentRow>> {
    try {
      if (!oldRelPath || !newRelPath) {
        return err("INVALID_INPUT", "Rename paths must be non-empty");
      }
      const db = this.ensureOpen();
      const transaction = db.transaction((): DocumentRow => {
        const oldRow = db
          .query<DbDocumentRow, [string, string]>(
            "SELECT * FROM documents WHERE collection = ? AND rel_path = ?"
          )
          .get(collection, oldRelPath);
        if (!oldRow) {
          throw new Error("DOCUMENT_RENAME_NOT_FOUND");
        }
        if (oldRelPath === newRelPath) {
          return mapDocumentRow(oldRow);
        }

        const newUri = buildUri(collection, newRelPath);
        db.run(
          `UPDATE documents
           SET rel_path = ?, uri = ?, updated_at = datetime('now')
           WHERE id = ?`,
          [newRelPath, newUri, oldRow.id]
        );
        db.run("UPDATE documents_fts SET filepath = ? WHERE rowid = ?", [
          newRelPath,
          oldRow.id,
        ]);
        const nextRow = db
          .query<DbDocumentRow, [number]>(
            "SELECT * FROM documents WHERE id = ?"
          )
          .get(oldRow.id);
        if (!nextRow) {
          throw new Error("Failed to read document after rename");
        }
        const oldSnapshot = snapshotDocumentChange(mapDocumentRow(oldRow));
        const nextDocument = mapDocumentRow(nextRow);
        appendStoredDocumentChange(db, {
          documentId: oldRow.id,
          collection,
          kind: "rename",
          oldSnapshot,
          newSnapshot: snapshotDocumentChange(nextDocument),
          structureDelta: options.structureDelta,
          observedAtMs: options.observedAtMs ?? Date.now(),
        });
        return nextDocument;
      });

      return ok(transaction());
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.message === "DOCUMENT_RENAME_NOT_FOUND"
      ) {
        return err(
          "NOT_FOUND",
          `Document not found for rename: ${collection}/${oldRelPath}`
        );
      }
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to rename document",
        cause
      );
    }
  }

  async relocateDocument(
    input: RelocateDocumentInput
  ): Promise<StoreResult<DocumentRow>> {
    const { collection, relPath, expected } = input;
    if (!collection || !relPath) {
      return err("INVALID_INPUT", "Relocation targets must be non-empty");
    }
    try {
      const db = this.ensureOpen();
      const transaction = db.transaction((): RelocationOutcome => {
        const oldRow = db
          .query<DbDocumentRow, [number]>(
            "SELECT * FROM documents WHERE id = ?"
          )
          .get(input.documentId);
        if (!oldRow) {
          return {
            refused: true,
            code: "NOT_FOUND",
            message: `Document ${input.documentId} not found`,
          };
        }
        if (
          oldRow.active !== 1 ||
          oldRow.collection !== expected.collection ||
          oldRow.rel_path !== expected.relPath ||
          oldRow.source_hash !== expected.sourceHash ||
          oldRow.mirror_hash !== expected.mirrorHash
        ) {
          return {
            refused: true,
            code: "CONSTRAINT_VIOLATION",
            message: `Document ${oldRow.uri} changed since the relocation was planned`,
          };
        }
        if (oldRow.collection === collection && oldRow.rel_path === relPath) {
          return { refused: false, row: mapDocumentRow(oldRow) };
        }
        const known = db
          .query<{ name: string }, [string]>(
            "SELECT name FROM collections WHERE name = ?"
          )
          .get(collection);
        if (!known) {
          return {
            refused: true,
            code: "NOT_FOUND",
            message: `Collection not found: ${collection}`,
          };
        }
        const occupied = db
          .query<{ id: number }, [string, string]>(
            "SELECT id FROM documents WHERE collection = ? AND rel_path = ?"
          )
          .get(collection, relPath);
        if (occupied) {
          return {
            refused: true,
            code: "ALREADY_EXISTS",
            message: `Destination is already indexed: ${buildUri(collection, relPath)}`,
          };
        }

        const newUri = buildUri(collection, relPath);
        db.run(
          `UPDATE documents
             SET collection = ?, rel_path = ?, uri = ?, updated_at = datetime('now')
             WHERE id = ?`,
          [collection, relPath, newUri, oldRow.id]
        );
        // Cross-collection moves keep vector_owners bindings intact, so a
        // collection-partitioned v2 coarse mirror would still map this document
        // under its old collection. Delete the plain vector_mirror_v2_state row
        // (needs no sqlite-vec) for every partition owning this document so
        // searches stay exact until gno embed or gno vec sync repairs the mirror.
        if (oldRow.collection !== collection && hasV2MirrorTables(db)) {
          db.run(
            `DELETE FROM vector_mirror_v2_state
             WHERE partition_id IN (
               SELECT DISTINCT partition_id
               FROM vector_owners
               WHERE document_id = ?
             )`,
            [oldRow.id]
          );
        }
        // Only the searchable path changes; the body and title stay indexed.
        if (oldRow.rel_path !== relPath) {
          db.run("UPDATE documents_fts SET filepath = ? WHERE rowid = ?", [
            relPath,
            oldRow.id,
          ]);
        }
        const nextRow = db
          .query<DbDocumentRow, [number]>(
            "SELECT * FROM documents WHERE id = ?"
          )
          .get(oldRow.id);
        if (!nextRow) {
          throw new Error("Failed to read document after relocation");
        }
        const oldSnapshot = snapshotDocumentChange(mapDocumentRow(oldRow));
        const nextDocument = mapDocumentRow(nextRow);
        const newSnapshot = snapshotDocumentChange(nextDocument);
        const touched = [...new Set([oldRow.collection, collection])];
        const observedAtMs = input.observedAtMs ?? Date.now();
        // One entry per collection, so each side's change feed sees the move;
        // both carry the stricter of the two egress policies.
        for (const journalCollection of touched) {
          appendStoredDocumentChange(db, {
            documentId: oldRow.id,
            collection: journalCollection,
            kind: "rename",
            oldSnapshot,
            newSnapshot,
            structureDelta: input.structureDelta,
            observedAtMs,
            lineageCollections: touched,
          });
        }
        return { refused: false, row: nextDocument };
      });

      const outcome = transaction();
      return outcome.refused
        ? err(outcome.code, outcome.message)
        : ok(outcome.row);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to relocate document",
        cause
      );
    }
  }

  async getDocument(
    collection: string,
    relPath: string
  ): Promise<StoreResult<DocumentRow | null>> {
    try {
      const db = this.ensureOpen();
      const row = db
        .query<DbDocumentRow, [string, string]>(
          "SELECT * FROM documents WHERE collection = ? AND rel_path = ?"
        )
        .get(collection, relPath);

      return ok(row ? mapDocumentRow(row) : null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get document",
        cause
      );
    }
  }

  async getDocumentByDocid(
    docid: string
  ): Promise<StoreResult<DocumentRow | null>> {
    try {
      const db = this.ensureOpen();
      const row = db
        .query<DbDocumentRow, [string]>(
          "SELECT * FROM documents WHERE docid = ? ORDER BY active DESC, id ASC LIMIT 1"
        )
        .get(docid);

      return ok(row ? mapDocumentRow(row) : null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get document by docid",
        cause
      );
    }
  }

  async getDocumentByUri(
    uri: string
  ): Promise<StoreResult<DocumentRow | null>> {
    try {
      const db = this.ensureOpen();
      const canonicalUri = stripUriIndex(uri);
      const row = db
        .query<DbDocumentRow, [string]>("SELECT * FROM documents WHERE uri = ?")
        .get(canonicalUri);

      return ok(row ? mapDocumentRow(row) : null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get document by uri",
        cause
      );
    }
  }

  async listDocuments(
    collection?: string
  ): Promise<StoreResult<DocumentRow[]>> {
    try {
      const db = this.ensureOpen();

      const rows = collection
        ? db
            .query<DbDocumentRow, [string]>(
              "SELECT * FROM documents WHERE collection = ?"
            )
            .all(collection)
        : db.query<DbDocumentRow, []>("SELECT * FROM documents").all();

      return ok(rows.map(mapDocumentRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to list documents",
        cause
      );
    }
  }

  async listGraphDocumentIdentities(): Promise<
    StoreResult<GraphDocumentIdentity[]>
  > {
    try {
      const db = this.ensureOpen();
      const rows = db
        .query<
          {
            documentId: number;
            collection: string;
            relPath: string;
            docid: string;
            uri: string;
            title: string | null;
            mirrorHash: string | null;
            sourceHash: string;
            contentType: string | null;
            active: number;
          },
          []
        >(
          `SELECT id AS documentId, collection, rel_path AS relPath, docid, uri,
                  title, mirror_hash AS mirrorHash, source_hash AS sourceHash,
                  content_type AS contentType, active
           FROM documents`
        )
        .all();

      return ok(
        rows.map((row) => ({
          documentId: row.documentId,
          collection: row.collection,
          relPath: row.relPath,
          docid: row.docid,
          uri: row.uri,
          title: row.title,
          mirrorHash: row.mirrorHash,
          sourceHash: row.sourceHash,
          contentType: row.contentType,
          active: row.active === 1,
        }))
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list graph document identities",
        cause
      );
    }
  }

  async listDocumentsForAudit(options: {
    collections: readonly string[];
    pathPrefixes: readonly string[];
    tags: readonly string[];
    limit: number;
  }): Promise<StoreResult<{ documents: DocumentRow[]; total: number }>> {
    try {
      const db = this.ensureOpen();
      const conditions = ["d.active = 1"];
      const params: (string | number)[] = [];
      // Avoid a collection × path product for many small collections. SQLite
      // length/substr also stop at NUL, unlike a binary range.
      const collection =
        options.collections.length === 1 ? options.collections[0] : undefined;
      const roots =
        collection &&
        options.pathPrefixes.length > 1 &&
        options.pathPrefixes.every(
          (path) => !path.includes("\0") && path.isWellFormed()
        )
          ? auditPathRoots(options.pathPrefixes)
          : undefined;
      if (collection && roots && roots.length > 1) {
        conditions.push(AUDIT_PATH_IDS_SQL);
        params.push(collection, JSON.stringify(roots));
      } else {
        if (options.collections.length > 0) {
          conditions.push("d.collection IN (SELECT value FROM json_each(?))");
          params.push(JSON.stringify(options.collections));
        }
        const paths = roots ?? options.pathPrefixes;
        if (paths.length > 0) {
          conditions.push(`EXISTS (
            SELECT 1 FROM json_each(?) prefix
            WHERE COALESCE(NULLIF(d.record_source_path, ''), d.rel_path) = prefix.value
               OR (substr(COALESCE(NULLIF(d.record_source_path, ''), d.rel_path), 1, length(prefix.value)) = prefix.value
                 AND substr(COALESCE(NULLIF(d.record_source_path, ''), d.rel_path), length(prefix.value) + 1, 1) = '/')
          )`);
          params.push(JSON.stringify(paths));
        }
      }
      if (options.tags.length > 0) {
        conditions.push(`NOT EXISTS (
          SELECT 1 FROM json_each(?) requested_tag
          WHERE NOT EXISTS (
            SELECT 1 FROM doc_tags dt
            WHERE dt.document_id = d.id AND dt.tag = requested_tag.value
          )
        )`);
        params.push(JSON.stringify(options.tags));
      }
      const where = conditions.join(" AND ");
      const total =
        db
          .query<{ count: number }, (string | number)[]>(
            `SELECT COUNT(*) AS count FROM documents d WHERE ${where}`
          )
          .get(...params)?.count ?? 0;
      const rows = db
        .query<DbDocumentRow, (string | number)[]>(
          `SELECT d.* FROM documents d
           WHERE ${where}
           ORDER BY d.id
           LIMIT ?`
        )
        .all(...params, options.limit);
      return ok({ documents: rows.map(mapDocumentRow), total });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to select bounded audit documents",
        cause
      );
    }
  }

  async listRecordDocuments(
    collection: string,
    sourcePath: string
  ): Promise<StoreResult<DocumentRow[]>> {
    try {
      const db = this.ensureOpen();
      const rows = db
        .query<DbDocumentRow, [string, string]>(
          `SELECT * FROM documents INDEXED BY idx_documents_record_source_path
           WHERE collection = CAST(? AS TEXT) AND record_source_path = CAST(? AS TEXT)
           ORDER BY rel_path ASC, id ASC`
        )
        .all(collection, sourcePath);

      return ok(rows.map(mapDocumentRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list record documents",
        cause
      );
    }
  }

  /** Collision planning reserves logical paths, including inactive documents. */
  async listCollisionRelPaths(
    collection: string
  ): Promise<StoreResult<string[]>> {
    try {
      const rows = this.ensureOpen()
        .query<Pick<DbDocumentRow, "rel_path" | "typed_metadata">, [string]>(
          "SELECT rel_path, typed_metadata FROM documents WHERE collection = ?"
        )
        .all(collection);
      return ok(
        rows.map((row) => {
          // Fail before planning a write on the same invalid rows as mapDocumentRow.
          if (row.typed_metadata) parseStoredTypedMetadata(row.typed_metadata);
          return row.rel_path;
        })
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to list documents",
        cause
      );
    }
  }

  async listActiveDirectChildSourcePaths(
    collection: string,
    dirRelPath: string,
    max: number
  ): Promise<StoreResult<string[]>> {
    if (!Number.isInteger(max) || max <= 0) {
      return err("INVALID_INPUT", "max must be a positive integer");
    }
    const parentPath = normalizeWatcherSourceDirRelPath(dirRelPath);
    if (parentPath === null) {
      return err(
        "INVALID_INPUT",
        `Directory path escapes the collection root: ${dirRelPath}`
      );
    }

    try {
      const db = this.ensureOpen();
      // Effective source path: record containers resolve to physical container.
      // Parent key: empty string for root-level sources.
      // LIMIT max+1 detects overflow without returning a truncated success.
      const rows = db
        .query<{ source_path: string }, [string, string, number]>(
          `SELECT DISTINCT ${WATCHER_SOURCE_PATH_SQL} AS source_path
           FROM documents
           WHERE collection = ?
             AND active = 1
             AND ${WATCHER_SOURCE_PARENT_SQL} = ?
           ORDER BY source_path ASC
           LIMIT ?`
        )
        .all(collection, parentPath, max + 1);

      if (rows.length > max) {
        return err(
          "OVERFLOW",
          `Active direct-child source paths exceed max=${max}`
        );
      }
      return ok(rows.map((row) => row.source_path));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list active direct child source paths",
        cause
      );
    }
  }

  async listActiveDescendantSourcePaths(
    collection: string,
    dirRelPath: string,
    max: number
  ): Promise<StoreResult<string[]>> {
    if (!Number.isInteger(max) || max <= 0) {
      return err("INVALID_INPUT", "max must be a positive integer");
    }
    const directory = normalizeWatcherSourceDirRelPath(dirRelPath);
    if (directory === null) {
      return err(
        "INVALID_INPUT",
        `Directory path escapes the collection root: ${dirRelPath}`
      );
    }
    if (directory === "") {
      return err(
        "INVALID_INPUT",
        "Descendant lookup requires a directory below the collection root"
      );
    }

    try {
      const db = this.ensureOpen();
      // In SQLite's binary order '/' is immediately before '0'. This bounds
      // exactly the subtree, regardless of case, wildcards or Unicode width.
      const prefix = `${directory}/`;
      const upper = `${directory}0`;
      // The record index includes inactive history. Probe at most 129 index
      // entries without fetching documents, then prefer the active-only index
      // for dense ranges. This only chooses a plan, never a result limit.
      const denseRecords = db
        .query<{ present: number }, [string, string, string]>(
          `SELECT 1 AS present FROM documents INDEXED BY idx_documents_record_source_path
           WHERE collection = ? AND record_source_path >= ? AND record_source_path < ?
           LIMIT 1 OFFSET 128`
        )
        .get(collection, prefix, upper);
      const recordIndex = denseRecords
        ? "idx_documents_collection_mtime"
        : "idx_documents_record_source_path";
      // UNION collapses shared containers and physical duplicates before max+1.
      const rows = db
        .query<{ source_path: string }, [string, string, string, number]>(
          `SELECT rel_path AS source_path
           FROM documents INDEXED BY idx_docs_md_resolve
           WHERE collection = ?1 AND active = 1
             AND rel_path >= ?2 AND rel_path < ?3
             AND (record_source_path IS NULL OR record_source_path = '')
           UNION
           SELECT record_source_path AS source_path
           FROM documents INDEXED BY ${recordIndex}
           WHERE collection = ?1 AND active = 1
             AND record_source_path >= ?2 AND record_source_path < ?3
           ORDER BY source_path ASC
           LIMIT ?4`
        )
        .all(collection, prefix, upper, max + 1);

      if (rows.length > max) {
        return err(
          "OVERFLOW",
          `Active descendant source paths exceed max=${max}`
        );
      }
      return ok(rows.map((row) => row.source_path));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list active descendant source paths",
        cause
      );
    }
  }

  async listActiveSourcePaths(
    collection: string,
    max: number
  ): Promise<StoreResult<string[]>> {
    if (!Number.isInteger(max) || max <= 0) {
      return err("INVALID_INPUT", "max must be a positive integer");
    }

    try {
      const db = this.ensureOpen();
      // Root-wide DISTINCT physical sources; overflow after collapse (max+1).
      const rows = db
        .query<{ source_path: string }, [string, number]>(
          `SELECT DISTINCT ${WATCHER_SOURCE_PATH_SQL} AS source_path
           FROM documents
           WHERE collection = ?
             AND active = 1
           ORDER BY source_path ASC
           LIMIT ?`
        )
        .all(collection, max + 1);

      if (rows.length > max) {
        return err("OVERFLOW", `Active source paths exceed max=${max}`);
      }
      return ok(rows.map((row) => row.source_path));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list active source paths",
        cause
      );
    }
  }

  async listActiveDocumentPaths(
    collection: string,
    directory?: string
  ): Promise<StoreResult<string[]>> {
    try {
      const db = this.ensureOpen();
      const filters = ["active = 1"];
      const params: string[] = [];
      if (collection) {
        filters.push("collection = ?");
        params.push(collection);
      }
      if (directory) {
        // In SQLite's binary order, "0" immediately follows "/".
        filters.push("rel_path >= ? AND rel_path < ?");
        params.push(`${directory}/`, `${directory}0`);
      }
      const rows = db
        .query<Pick<DbDocumentRow, "rel_path" | "typed_metadata">, string[]>(
          `SELECT rel_path, typed_metadata FROM documents
           WHERE ${filters.join(" AND ")} ORDER BY id`
        )
        .all(...params);
      return ok(
        rows.map((row) => {
          // Preserve mapDocumentRow's failure for corrupt candidate metadata.
          if (row.typed_metadata) parseStoredTypedMetadata(row.typed_metadata);
          return row.rel_path;
        })
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list active document paths",
        cause
      );
    }
  }

  async listActiveDocumentsForBrowse(
    collection?: string
  ): Promise<
    StoreResult<
      Pick<
        DocumentRow,
        "collection" | "relPath" | "recordSourcePath" | "active"
      >[]
    >
  > {
    try {
      const db = this.ensureOpen();
      type BrowseRow = Pick<
        DbDocumentRow,
        | "collection"
        | "rel_path"
        | "record_source_path"
        | "active"
        | "typed_metadata"
      >;
      const select = `SELECT collection, rel_path, record_source_path, active, typed_metadata
                      FROM documents`;
      const rows = collection
        ? db
            .query<BrowseRow, [string]>(
              `${select}
               WHERE collection = ? AND active = 1
               ORDER BY rel_path ASC, id ASC`
            )
            .all(collection)
        : db
            .query<BrowseRow, []>(
              `${select}
               WHERE active = 1
               ORDER BY collection ASC, rel_path ASC, id ASC`
            )
            .all();

      return ok(
        rows.map((row) => {
          // Keep mapDocumentRow's corruption check even though Browse omits metadata.
          if (row.typed_metadata) parseStoredTypedMetadata(row.typed_metadata);
          return {
            collection: row.collection,
            relPath: row.rel_path,
            recordSourcePath: row.record_source_path,
            active: row.active === 1,
          };
        })
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list active browse documents",
        cause
      );
    }
  }

  async getDocumentsByMirrorHashes(
    mirrorHashes: string[],
    options: {
      collection?: string;
      collections?: string[];
      activeOnly?: boolean;
    } = {}
  ): Promise<StoreResult<DocumentRow[]>> {
    try {
      if (mirrorHashes.length === 0) {
        return ok([]);
      }

      const uniqueHashes = [
        ...new Set(mirrorHashes.filter((hash) => hash.trim().length > 0)),
      ];
      if (uniqueHashes.length === 0) {
        return ok([]);
      }

      const db = this.ensureOpen();
      const clauses = ["mirror_hash IN (SELECT value FROM json_each(?))"];
      const params: string[] = [JSON.stringify(uniqueHashes)];

      if (options.activeOnly ?? true) {
        clauses.push("active = 1");
      }
      if (options.collection) {
        clauses.push("collection = ?");
        params.push(options.collection);
      }
      if (options.collections !== undefined) {
        clauses.push("collection IN (SELECT value FROM json_each(?))");
        params.push(JSON.stringify(options.collections));
      }

      const sql = `SELECT * FROM documents INDEXED BY idx_documents_mirror_hash WHERE ${clauses.join(" AND ")} ORDER BY id`;
      const rows = db.query<DbDocumentRow, string[]>(sql).all(...params);

      return ok(rows.map(mapDocumentRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get documents by mirror hashes",
        cause
      );
    }
  }

  async getDocumentsByDocids(
    docids: string[],
    options: {
      collection?: string;
      activeOnly?: boolean;
      eligibility?: import("../types").DocumentEligibilityOptions;
    } = {}
  ): Promise<StoreResult<DocumentRow[]>> {
    try {
      if (docids.length === 0) {
        return ok([]);
      }

      const uniqueDocids = [
        ...new Set(docids.filter((docid) => docid.trim().length > 0)),
      ];
      if (uniqueDocids.length === 0) {
        return ok([]);
      }

      const db = this.ensureOpen();
      const requested = JSON.stringify(uniqueDocids);
      const byDocid = "docid IN (SELECT value FROM json_each(?))";
      const clauses = [byDocid];
      const params: (string | number)[] = [requested];

      if (options.activeOnly ?? true) {
        clauses.push("active = 1");
      }
      if (options.collection) {
        clauses.push("collection = ?");
        params.push(options.collection);
      }

      let index = "";
      if (options.eligibility) {
        const eligible = buildEligibleDocumentQuery(options.eligibility, db);
        // Only ordinary graph pages (20 candidates x 3). Keep other filters
        // on the original plan: narrowing can change metadata errors, and
        // each required tag adds a level to SQLite's expression tree.
        const {
          collection,
          semanticMetadata,
          excludeMetadata,
          tagsAll,
          ...rest
        } = options.eligibility;
        const smallGraphPage =
          options.activeOnly &&
          semanticMetadata &&
          excludeMetadata &&
          collection === options.collection &&
          uniqueDocids.length <= 60 &&
          (tagsAll?.length ?? 0) <= 16 &&
          Object.values(rest).every((value) => value === undefined);

        // A shared docid can have thousands of owners across collections.
        // Check for a 129th match on the covering index. Never cap results.
        if (
          smallGraphPage &&
          db
            .query(
              `SELECT 1 FROM sqlite_schema
               WHERE type = 'index' AND name = 'idx_documents_docid' AND tbl_name = 'documents'
                 AND NOT EXISTS (SELECT 1 FROM documents WHERE ${byDocid} LIMIT 1 OFFSET 128)`
            )
            .get(requested)
        ) {
          index = " INDEXED BY idx_documents_docid";
        }
        clauses.push(
          index
            ? `EXISTS (SELECT 1 FROM (${eligible.sql}) e WHERE e.id = documents.id)`
            : `id IN (SELECT id FROM (${eligible.sql}))`
        );
        params.push(...eligible.params);
      }
      const sql = `SELECT * FROM documents${index} WHERE ${clauses.join(" AND ")} ORDER BY id`;
      const rows = db
        .query<DbDocumentRow, (string | number)[]>(sql)
        .all(...params);

      return ok(rows.map(mapDocumentRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get documents by docids",
        cause
      );
    }
  }

  async listDocumentsByUriPrefix(
    prefix: string
  ): Promise<StoreResult<DocumentRow[]>> {
    // Canonical paths are percent-encoded. Keep JS semantics for other input,
    // including prefixes ending partway through a surrogate pair.
    if (!PRINTABLE_ASCII_URI.test(prefix)) {
      const docs = await this.listDocuments();
      return docs.ok
        ? ok(docs.value.filter((d) => d.uri.startsWith(prefix)))
        : docs;
    }

    try {
      const db = this.ensureOpen();
      // BINARY collation: the first key past "live/" is "live0".
      const upper =
        prefix.slice(0, -1) +
        String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
      const range = "uri >= ? AND uri < ?";
      // A bounded covering-index probe avoids random table reads and sorting
      // full rows for broad scopes. It never limits the result set.
      const broad = db
        .query<{ found: number }, [string, string]>(
          `SELECT 1 AS found FROM documents WHERE ${range} LIMIT 1 OFFSET ${URI_INDEX_MATCH_LIMIT}`
        )
        .get(prefix, upper);
      // Preserve table order for ties in the callers' stable locale sort.
      const rows = db
        .query<DbDocumentRow, [string, string]>(
          `SELECT * FROM documents ${broad ? "NOT INDEXED" : ""}
           WHERE ${range} ORDER BY id`
        )
        .all(prefix, upper);

      return ok(
        rows.filter((row) => row.uri.startsWith(prefix)).map(mapDocumentRow)
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to list documents",
        cause
      );
    }
  }

  async listDocumentsPaginated(options: {
    collection?: string;
    limit: number;
    offset: number;
    pathPrefix?: string;
    directChildrenOnly?: boolean;
    tagsAll?: string[];
    tagsAny?: string[];
    since?: string;
    until?: string;
    categories?: string[];
    author?: string;
    sortField?: string;
    sortOrder?: "asc" | "desc";
  }): Promise<StoreResult<{ documents: DocumentRow[]; total: number }>> {
    try {
      const db = this.ensureOpen();
      const {
        collection,
        limit,
        offset,
        pathPrefix,
        directChildrenOnly,
        tagsAll,
        tagsAny,
      } = options;

      // Build WHERE conditions and params
      const conditions: string[] = ["d.active = 1"];
      const params: (string | number)[] = [];

      if (collection) {
        conditions.push("d.collection = ?");
        params.push(collection);
      }

      const normalizedPathPrefix = pathPrefix
        ?.replaceAll("\\", "/")
        .replace(/^\/+|\/+$/g, "");
      const browsePathSql = "COALESCE(d.record_source_path, d.rel_path)";

      if (normalizedPathPrefix) {
        conditions.push(`${browsePathSql} LIKE ?`);
        params.push(`${normalizedPathPrefix}/%`);

        if (directChildrenOnly) {
          conditions.push(`substr(${browsePathSql}, ?) NOT LIKE '%/%'`);
          params.push(normalizedPathPrefix.length + 2);
        }
      } else if (directChildrenOnly) {
        conditions.push(`${browsePathSql} NOT LIKE '%/%'`);
      }

      if (options.since) {
        conditions.push("d.source_mtime >= ?");
        params.push(options.since);
      }
      if (options.until) {
        conditions.push("d.source_mtime <= ?");
        params.push(options.until);
      }

      if (options.categories && options.categories.length > 0) {
        const categoriesJson = JSON.stringify(options.categories);
        conditions.push(
          "(d.content_type IN (SELECT value FROM json_each(?)) OR EXISTS (SELECT 1 FROM json_each(COALESCE(d.categories, '[]')) jc WHERE jc.value IN (SELECT value FROM json_each(?))))"
        );
        params.push(categoriesJson, categoriesJson);
      }

      if (options.author) {
        conditions.push("LOWER(COALESCE(d.author, '')) LIKE ?");
        params.push(`%${options.author.toLowerCase()}%`);
      }

      // tagsAny: document has at least one of these tags (OR)
      if (tagsAny && tagsAny.length > 0) {
        conditions.push(
          "EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.document_id = d.id AND dt.tag IN (SELECT value FROM json_each(?)))"
        );
        params.push(JSON.stringify(tagsAny));
      }

      // tagsAll: document has all of these tags (AND)
      if (tagsAll && tagsAll.length > 0) {
        for (const tag of tagsAll) {
          conditions.push(
            "EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.document_id = d.id AND dt.tag = ?)"
          );
          params.push(tag);
        }
      }

      const whereClause = conditions.join(" AND ");

      // Sort options
      const sortOrder = options.sortOrder === "asc" ? "ASC" : "DESC";
      const sortField = options.sortField ?? "modified";
      const isSafeDateField = /^[a-z0-9_]+$/.test(sortField);
      let orderClause = `d.source_mtime ${sortOrder}`;
      if (sortField !== "modified" && isSafeDateField) {
        orderClause = `COALESCE(json_extract(d.date_fields, '$."${sortField}"'), d.source_mtime) ${sortOrder}`;
      }

      // Get total count
      // Use COUNT(DISTINCT d.id) to prevent duplicate counting when tag filters match multiple tags
      const countSql = `SELECT COUNT(DISTINCT d.id) as count FROM documents d WHERE ${whereClause}`;
      const countRow = db
        .query<{ count: number }, (string | number)[]>(countSql)
        .get(...params);
      const total = countRow?.count ?? 0;

      // Get paginated documents
      // Use DISTINCT to prevent duplicate rows when tag filters match multiple tags
      const selectSql = `SELECT DISTINCT d.* FROM documents d WHERE ${whereClause} ORDER BY ${orderClause}, d.id ASC LIMIT ? OFFSET ?`;
      const rows = db
        .query<DbDocumentRow, (string | number)[]>(selectSql)
        .all(...params, limit, offset);

      return ok({ documents: rows.map(mapDocumentRow), total });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to list documents",
        cause
      );
    }
  }

  async getCollectionDateFields(
    collection?: string
  ): Promise<StoreResult<string[]>> {
    try {
      const db = this.ensureOpen();
      const canCache = !db.inTransaction;
      const { dv, tc } = this.readDbVersionTuple(db);
      const cacheKey = collection ?? "";
      if (canCache) {
        if (
          this.dateFieldsCache &&
          this.dateFieldsCache.dv === dv &&
          this.dateFieldsCache.tc === tc
        ) {
          const hit = this.dateFieldsCache.byCollection.get(cacheKey);
          if (hit) {
            return ok([...hit]);
          }
        } else {
          this.dateFieldsCache = { dv, tc, byCollection: new Map() };
        }
      }

      const conditions: string[] = [
        "d.active = 1",
        "d.date_fields IS NOT NULL",
      ];
      const params: string[] = [];

      if (collection) {
        conditions.push("d.collection = ?");
        params.push(collection);
      }

      const sql = `
        SELECT DISTINCT jf.key as field
        FROM documents d
        JOIN json_each(COALESCE(d.date_fields, '{}')) jf
        WHERE ${conditions.join(" AND ")}
        ORDER BY jf.key ASC
      `;

      const fields = db
        .query<{ field: string }, string[]>(sql)
        .all(...params)
        .map((r) => r.field);
      if (canCache && this.dateFieldsCache) {
        this.dateFieldsCache.byCollection.set(cacheKey, fields);
      }
      return ok([...fields]);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list collection date fields",
        cause
      );
    }
  }

  /**
   * Targeted lookup for similarity hit hydration: fetches only the active
   * documents owning the returned vector hits instead of scanning the entire
   * documents table.
   */
  async listDocumentsForSimilarity(options: {
    documentIds: readonly number[];
    mirrorHashes: readonly string[];
    collection?: string;
  }): Promise<
    StoreResult<
      Array<{
        id: number;
        docid: string;
        uri: string;
        title: string | null;
        collection: string;
        relPath: string;
        mirrorHash: string;
        active: boolean;
      }>
    >
  > {
    const uniqueIds = [...new Set(options.documentIds)];
    const uniqueHashes = [...new Set(options.mirrorHashes)];
    if (uniqueIds.length === 0 && uniqueHashes.length === 0) {
      return ok([]);
    }
    try {
      const db = this.ensureOpen();
      const collectionClause = options.collection
        ? " AND d.collection = ?"
        : "";
      const legs: string[] = [];
      const params: string[] = [];

      // Drive each leg from json_each(?) via CROSS JOIN so SQLite seeks by PK
      // or idx_documents_mirror_hash instead of scanning idx_documents_collection
      // with a Bloom filter on scoped lookups.
      if (uniqueIds.length > 0) {
        legs.push(
          `SELECT d.id AS id, d.docid, d.uri, d.title, d.collection, d.rel_path, d.mirror_hash
           FROM json_each(?) AS j
           CROSS JOIN documents d ON d.id = j.value
           WHERE d.active = 1
             AND d.mirror_hash IS NOT NULL${collectionClause}`
        );
        params.push(JSON.stringify(uniqueIds));
        if (options.collection) params.push(options.collection);
      }

      if (uniqueHashes.length > 0) {
        legs.push(
          `SELECT d.id AS id, d.docid, d.uri, d.title, d.collection, d.rel_path, d.mirror_hash
           FROM json_each(?) AS j
           CROSS JOIN documents d INDEXED BY idx_documents_mirror_hash ON d.mirror_hash = j.value
           WHERE d.active = 1
             AND d.mirror_hash IS NOT NULL${collectionClause}`
        );
        params.push(JSON.stringify(uniqueHashes));
        if (options.collection) params.push(options.collection);
      }

      const sql = `${legs.join("\nUNION\n")}\nORDER BY 1`;
      const rows = db
        .query<
          {
            id: number;
            docid: string;
            uri: string;
            title: string | null;
            collection: string;
            rel_path: string;
            mirror_hash: string;
          },
          string[]
        >(sql)
        .all(...params);

      return ok(
        rows.map((row) => ({
          id: row.id,
          docid: row.docid,
          uri: row.uri,
          title: row.title,
          collection: row.collection,
          relPath: row.rel_path,
          mirrorHash: row.mirror_hash,
          active: true,
        }))
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to load similarity documents",
        cause
      );
    }
  }

  /**
   * Minimal-column SQL autocomplete search.
   * Selects only the 5 scalar columns needed for autocomplete (never hydrating
   * full DocumentRow blobs or parsing typedMetadata JSON). For non-empty
   * single-token ASCII queries, pushes an ASCII substring pre-filter into SQL
   * while still passing rows containing any non-ASCII character (so Unicode
   * case folding like `Kelvin` -> `kelvin` is never missed), then applies
   * exact JS display-title resolution, `.toLowerCase().includes()`,
   * `.localeCompare()` ordering, and `.slice(0, limit)`.
   */
  async searchDocumentsForAutocomplete(options: {
    query: string;
    collection?: string;
    limit: number;
  }): Promise<
    StoreResult<
      Array<{
        docid: string;
        uri: string;
        title: string;
        collection: string;
      }>
    >
  > {
    try {
      const db = this.ensureOpen();
      const query = options.query.trim().toLowerCase();
      // Preserve Array.prototype.slice(0, limit) semantics identically
      // (including fractional limits like 1.5 -> 1 and negative limits like -1).
      const sliceLimit = Math.min(options.limit, 20);
      if (sliceLimit === 0) {
        return ok([]);
      }
      const isAsciiSingleSegment =
        query.length > 0 && !/[^\x20-\x7f]/.test(query) && !query.includes(" ");

      const resolveTitle = (title: string | null, relPath: string): string =>
        title ??
        relPath
          .split("/")
          .pop()
          ?.replace(/\.[^.]+$/, "") ??
        relPath;

      type MinimalRow = {
        docid: string;
        uri: string;
        title: string | null;
        rel_path: string;
        collection: string;
      };

      const conditions = ["active = 1"];
      const params: string[] = [];
      if (options.collection) {
        conditions.push("collection = ?");
        params.push(options.collection);
      }
      if (isAsciiSingleSegment) {
        // Pure-ASCII rows can only match if SQLite's ASCII lower() matches
        // title or uri (which includes rel_path); pass rows containing any
        // non-ASCII byte through so Unicode case folding matches identically.
        conditions.push(
          "(instr(lower(COALESCE(title, '')), ?) > 0 OR instr(lower(uri), ?) > 0 OR COALESCE(title, '') GLOB '*[^' || char(1) || '-' || char(127) || ']*' OR uri GLOB '*[^' || char(1) || '-' || char(127) || ']*')"
        );
        params.push(query, query);
      }

      const rows = db
        .query<MinimalRow, string[]>(
          `SELECT docid, uri, title, rel_path, collection
           FROM documents
           WHERE ${conditions.join(" AND ")}`
        )
        .all(...params);

      const candidates = rows
        .map((row) => ({
          docid: row.docid,
          uri: row.uri,
          title: resolveTitle(row.title, row.rel_path),
          collection: row.collection,
        }))
        .filter((doc) => {
          if (!query) return true;
          return `${doc.title} ${doc.uri}`.toLowerCase().includes(query);
        })
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, sliceLimit);

      return ok(candidates);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to search autocomplete documents",
        cause
      );
    }
  }

  async markInactive(
    collection: string,
    relPaths: string[]
  ): Promise<StoreResult<number>> {
    try {
      const db = this.ensureOpen();

      if (relPaths.length === 0) {
        return ok(0);
      }

      const uniquePaths = [...new Set(relPaths)];
      const pathsJson = JSON.stringify(uniquePaths);
      const transaction = db.transaction((): number => {
        const activeRows = db
          .query<
            {
              id: number;
              collection: string;
              rel_path: string;
              docid: string;
              uri: string;
              source_hash: string;
              mirror_hash: string | null;
            },
            [string, string]
          >(
            `SELECT id, collection, rel_path, docid, uri, source_hash, mirror_hash
             FROM documents
             WHERE collection = ?
               AND active = 1
               AND rel_path IN (SELECT value FROM json_each(?))
             ORDER BY rel_path ASC, id ASC`
          )
          .all(collection, pathsJson);
        if (activeRows.length === 0) {
          return 0;
        }
        const legacyTitles = snapshotLegacyTitles(
          db,
          activeRows.map((row) => row.mirror_hash)
        );
        db.query(
          `UPDATE documents SET active = 0, updated_at = datetime('now')
           WHERE collection = ?
             AND active = 1
             AND rel_path IN (SELECT value FROM json_each(?))`
        ).run(collection, pathsJson);
        // Bun run().changes includes trigger writes; report logical document rows.
        const changed =
          db.query<{ count: number }, []>("SELECT changes() AS count").get()
            ?.count ?? 0;
        reconcileLegacyTitles(db, legacyTitles);
        const observedAtMs = Date.now();
        for (const activeRow of activeRows) {
          const previous: DocumentChangeSnapshot = {
            id: activeRow.id,
            collection: activeRow.collection,
            relPath: activeRow.rel_path,
            docid: activeRow.docid,
            uri: activeRow.uri,
            sourceHash: activeRow.source_hash,
            mirrorHash: activeRow.mirror_hash,
            active: true,
          };
          appendStoredDocumentChange(db, {
            documentId: activeRow.id,
            collection,
            kind: "inactivate",
            oldSnapshot: previous,
            newSnapshot: { ...previous, active: false },
            observedAtMs,
          });
        }
        return changed;
      });

      return ok(transaction());
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to mark documents inactive",
        cause
      );
    }
  }

  async listDocumentChanges(
    options: DocumentChangeListOptions = {}
  ): Promise<StoreResult<DocumentChangePage>> {
    return listStoredDocumentChanges(this.ensureOpen(), options);
  }

  async enforceDocumentChangeRetention(
    policy: DocumentChangeRetentionPolicy,
    nowMs: number
  ): Promise<StoreResult<DocumentChangeRetentionResult>> {
    return enforceStoredDocumentChangeRetention(
      this.ensureOpen(),
      policy,
      nowMs
    );
  }

  async purgeDocumentChanges(): Promise<
    StoreResult<DocumentChangePurgeResult>
  > {
    return purgeStoredDocumentChanges(this.ensureOpen());
  }

  async createFileRefactorPreparedReceipt(
    draft: FileRefactorRecoveryReceiptDraft
  ): Promise<StoreResult<FileRefactorRecoveryReceipt>> {
    return createStoredFileRefactorPreparedReceipt(this.ensureOpen(), draft);
  }

  async advanceFileRefactorReceipt(
    journalId: string,
    update: FileRefactorJournalAdvance
  ): Promise<StoreResult<FileRefactorRecoveryReceipt>> {
    return advanceStoredFileRefactorReceipt(
      this.ensureOpen(),
      journalId,
      update
    );
  }

  async getFileRefactorReceiptById(
    journalId: string
  ): Promise<StoreResult<FileRefactorRecoveryReceipt | null>> {
    return getStoredFileRefactorReceiptById(this.ensureOpen(), journalId);
  }

  async getLatestFileRefactorReceiptByPlanDigest(
    planDigest: string
  ): Promise<StoreResult<FileRefactorRecoveryReceipt | null>> {
    return getStoredLatestFileRefactorReceiptByPlanDigest(
      this.ensureOpen(),
      planDigest
    );
  }

  async upsertSavedCapsuleRegistration(
    input: SavedCapsuleRegistrationInput
  ): Promise<StoreResult<SavedCapsuleRegistrationRecord>> {
    return upsertStoredSavedCapsuleRegistration(this.ensureOpen(), input);
  }

  async listSavedCapsuleRegistrations(): Promise<
    StoreResult<SavedCapsuleRegistrationRecord[]>
  > {
    return listStoredSavedCapsuleRegistrations(this.ensureOpen());
  }

  async getSavedCapsuleRegistration(
    registrationId: string
  ): Promise<StoreResult<SavedCapsuleRegistrationRecord | null>> {
    return getStoredSavedCapsuleRegistration(this.ensureOpen(), registrationId);
  }

  async getSavedCapsuleRegistrationSnapshot(
    registrationId: string
  ): Promise<StoreResult<SavedCapsuleRegistrationSnapshot | null>> {
    return getStoredSavedCapsuleRegistrationSnapshot(
      this.ensureOpen(),
      registrationId
    );
  }

  async deleteSavedCapsuleRegistration(
    registrationId: string
  ): Promise<StoreResult<boolean>> {
    return deleteStoredSavedCapsuleRegistration(
      this.ensureOpen(),
      registrationId
    );
  }

  async listSavedCapsuleIdsAffectedByChanges(
    afterSequence: number,
    throughSequence: number,
    limit: number
  ): Promise<StoreResult<{ registrationIds: string[]; truncated: boolean }>> {
    return listStoredSavedCapsuleIdsAffectedByChanges(
      this.ensureOpen(),
      afterSequence,
      throughSequence,
      limit
    );
  }

  async upsertSavedCapsuleVerification(
    verification: SavedCapsuleVerificationRecord,
    expectedRegistration: SavedCapsuleVerificationExpectation
  ): Promise<StoreResult<boolean>> {
    return upsertStoredSavedCapsuleVerification(
      this.ensureOpen(),
      verification,
      expectedRegistration
    );
  }

  async getSavedCapsuleReverificationSequence(): Promise<StoreResult<number>> {
    return getStoredSavedCapsuleReverificationSequence(this.ensureOpen());
  }

  async getSavedCapsuleReverificationState(): Promise<
    StoreResult<SavedCapsuleReverificationState>
  > {
    return getStoredSavedCapsuleReverificationState(this.ensureOpen());
  }

  async setSavedCapsuleReverificationSequence(
    sequence: number,
    expectedRegistrationEpoch: number
  ): Promise<StoreResult<boolean>> {
    return setStoredSavedCapsuleReverificationSequence(
      this.ensureOpen(),
      sequence,
      expectedRegistrationEpoch
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Content
  // ─────────────────────────────────────────────────────────────────────────

  async upsertContent(
    mirrorHash: string,
    markdown: string
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      db.run(
        `INSERT INTO content (mirror_hash, markdown)
         VALUES (?, ?)
         ON CONFLICT(mirror_hash) DO NOTHING`,
        [mirrorHash, markdown]
      );

      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to upsert content",
        cause
      );
    }
  }

  async getContent(mirrorHash: string): Promise<StoreResult<string | null>> {
    try {
      const db = this.ensureOpen();

      const row = db
        .query<{ markdown: string }, [string]>(
          "SELECT markdown FROM content WHERE mirror_hash = ?"
        )
        .get(mirrorHash);

      return ok(row?.markdown ?? null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get content",
        cause
      );
    }
  }

  async getContentPrefix(
    mirrorHash: string,
    maxChars: number
  ): Promise<StoreResult<string | null>> {
    try {
      const db = this.ensureOpen();
      const boundedChars = Math.max(0, Math.floor(maxChars));
      const row = db
        .query<{ markdown: string }, [number, string]>(
          "SELECT substr(markdown, 1, ?) AS markdown FROM content WHERE mirror_hash = ?"
        )
        .get(boundedChars, mirrorHash);

      return ok(row?.markdown ?? null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get content prefix",
        cause
      );
    }
  }

  async getContentBatch(
    mirrorHashes: string[]
  ): Promise<StoreResult<Map<string, string>>> {
    try {
      const uniqueHashes = uniqueNonEmptyValues(mirrorHashes);
      if (uniqueHashes.length === 0) {
        return ok(new Map());
      }
      const db = this.ensureOpen();

      interface DbContentRow {
        mirror_hash: string;
        markdown: string;
      }

      const result = new Map<string, string>();
      const rows = db
        .query<DbContentRow, [string]>(
          `SELECT mirror_hash, markdown FROM content
           WHERE mirror_hash IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(uniqueHashes));
      for (const row of rows) result.set(row.mirror_hash, row.markdown);

      return ok(result);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get content batch",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Chunks
  // ─────────────────────────────────────────────────────────────────────────

  async upsertChunks(
    mirrorHash: string,
    chunks: ChunkInput[],
    policy?: ChunkingPolicyToken
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        assertChunkingTarget(
          db,
          policy ?? {
            params: DEFAULT_CHUNKING_PARAMS,
            generation: this.chunkingGeneration,
          }
        );
        // Retain stable rows: DELETE cascades erase valid legacy vectors even
        // when duplicate ingestion produces exactly the same embedding input.
        const existing = db
          .query<{ seq: number; text: string }, [string]>(
            "SELECT seq, text FROM content_chunks WHERE mirror_hash = ?"
          )
          .all(mirrorHash);
        if (existing.length > 0) {
          const nextBySequence = new Map(
            chunks.map((chunk) => [chunk.seq, chunk])
          );
          const deleteOwner = db.query<unknown, [string, number]>(
            "DELETE FROM vector_owners WHERE mirror_hash = ? AND seq = ?"
          );
          const deleteChunk = db.query<unknown, [string, number]>(
            "DELETE FROM content_chunks WHERE mirror_hash = ? AND seq = ?"
          );
          for (const old of existing) {
            const next = nextBySequence.get(old.seq);
            if (!next || next.text !== old.text) {
              deleteOwner.run(mirrorHash, old.seq);
              deleteChunk.run(mirrorHash, old.seq);
            }
          }
        }

        const stmt = db.query<
          unknown,
          [
            string,
            number,
            number,
            string,
            number,
            number,
            string | null,
            number | null,
          ]
        >(`
          INSERT INTO content_chunks (mirror_hash, seq, pos, text, start_line, end_line, language, token_count)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(mirror_hash, seq) DO UPDATE SET
            pos = excluded.pos, start_line = excluded.start_line,
            end_line = excluded.end_line, language = excluded.language,
            token_count = excluded.token_count
          WHERE content_chunks.pos IS NOT excluded.pos
             OR content_chunks.start_line IS NOT excluded.start_line
             OR content_chunks.end_line IS NOT excluded.end_line
             OR content_chunks.language IS NOT excluded.language
             OR content_chunks.token_count IS NOT excluded.token_count
        `);

        for (const chunk of chunks) {
          stmt.run(
            mirrorHash,
            chunk.seq,
            chunk.pos,
            chunk.text,
            chunk.startLine,
            chunk.endLine,
            chunk.language ?? null,
            chunk.tokenCount ?? null
          );
        }
      });

      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        cause instanceof ChunkingPolicyConflictError
          ? cause.code
          : "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to upsert chunks",
        cause
      );
    }
  }

  async claimChunkingPolicy(
    input: ChunkingParams
  ): Promise<StoreResult<ChunkingPolicyToken>> {
    const params = resolveChunkingParams(input);
    const result = await this.withTransaction(async () =>
      claimChunkingTarget(this.ensureOpen(), this.chunkingGeneration, params)
    );
    if (result.ok) this.chunkingGeneration = result.value.generation;
    else if (result.error.cause instanceof ChunkingPolicyConflictError) {
      return err(
        "CHUNKING_POLICY_CONFLICT",
        result.error.message,
        result.error.cause
      );
    }
    return result;
  }

  async listPendingChunkingMirrors(
    policy: ChunkingPolicyToken,
    afterHash = ""
  ): Promise<StoreResult<PendingChunkingMirror[]>> {
    try {
      return ok(pendingChunkingMirrors(this.ensureOpen(), policy, afterHash));
    } catch (cause) {
      return err(
        cause instanceof ChunkingPolicyConflictError
          ? cause.code
          : "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list pending chunk layouts",
        cause
      );
    }
  }

  async getAppliedChunkingPolicyKey(
    mirrorHash: string
  ): Promise<StoreResult<string>> {
    try {
      return ok(appliedChunkingPolicyKey(this.ensureOpen(), mirrorHash));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to read chunk layout",
        cause
      );
    }
  }

  async applyChunkLayout(
    mirrorHash: string,
    chunks: ChunkInput[],
    policy: ChunkingPolicyToken,
    sourcePath: string,
    languageHint?: string,
    processedDocumentId?: number
  ): Promise<StoreResult<void>> {
    const result = await this.withTransaction(async () => {
      const db = this.ensureOpen();
      assertChunkingTarget(db, policy);
      const applied = await this.upsertChunks(mirrorHash, chunks, policy);
      if (!applied.ok)
        throw applied.error.cause ?? new Error(applied.error.message);
      const indexed = await this.rebuildFtsForHash(
        mirrorHash,
        processedDocumentId
      );
      if (!indexed.ok)
        throw indexed.error.cause ?? new Error(indexed.error.message);
      markChunkingApplied(db, mirrorHash, policy, sourcePath, languageHint);
    });
    if (
      !result.ok &&
      result.error.cause instanceof ChunkingPolicyConflictError
    ) {
      return err(
        "CHUNKING_POLICY_CONFLICT",
        result.error.message,
        result.error.cause
      );
    }
    return result;
  }

  async getChunks(mirrorHash: string): Promise<StoreResult<ChunkRow[]>> {
    try {
      const db = this.ensureOpen();

      const rows = db
        .query<DbChunkRow, [string]>(
          "SELECT * FROM content_chunks WHERE mirror_hash = ? ORDER BY seq"
        )
        .all(mirrorHash);

      return ok(rows.map(mapChunkRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get chunks",
        cause
      );
    }
  }

  async getChunksBatch(
    mirrorHashes: string[]
  ): Promise<StoreResult<Map<string, ChunkRow[]>>> {
    try {
      // Early return for empty input
      if (mirrorHashes.length === 0) {
        return ok(new Map());
      }

      // Dedupe and filter empty strings
      const uniqueHashes = uniqueNonEmptyValues(mirrorHashes);
      if (uniqueHashes.length === 0) {
        return ok(new Map());
      }

      const db = this.ensureOpen();
      const result = new Map<string, ChunkRow[]>();
      const rows = db
        .query<DbChunkRow, [string]>(
          `SELECT * FROM content_chunks
           WHERE mirror_hash IN (SELECT value FROM json_each(?))
           ORDER BY mirror_hash, seq`
        )
        .all(JSON.stringify(uniqueHashes));

      // Group by mirrorHash, preserving seq order from ORDER BY
      for (const row of rows) {
        const mapped = mapChunkRow(row);
        const existing = result.get(mapped.mirrorHash);
        if (existing) existing.push(mapped);
        else result.set(mapped.mirrorHash, [mapped]);
      }

      return ok(result);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get chunks batch",
        cause
      );
    }
  }

  async getChunksBySequenceBatch(
    keys: { mirrorHash: string; seq: number }[]
  ): Promise<StoreResult<Map<string, ChunkRow[]>>> {
    try {
      const unique = new Map<string, { mirrorHash: string; seq: number }>();
      for (const key of keys) {
        if (key.mirrorHash)
          unique.set(JSON.stringify([key.mirrorHash, key.seq]), key);
      }
      const pairs = [...unique.values()];
      const result = new Map<string, ChunkRow[]>();
      if (pairs.length === 0) return ok(result);
      const db = this.ensureOpen();
      const rows = db
        .query<DbChunkRow, [string]>(`
          WITH requested AS (
            SELECT
              json_extract(value, '$[0]') AS mirror_hash,
              json_extract(value, '$[1]') AS seq
            FROM json_each(?)
          )
          SELECT c.* FROM requested r JOIN content_chunks c
            ON c.mirror_hash = r.mirror_hash AND c.seq = r.seq
          ORDER BY c.mirror_hash, c.seq
        `)
        .all(
          JSON.stringify(pairs.map(({ mirrorHash, seq }) => [mirrorHash, seq]))
        );
      for (const row of rows) {
        const mapped = mapChunkRow(row);
        const chunks = result.get(mapped.mirrorHash);
        if (chunks) chunks.push(mapped);
        else result.set(mapped.mirrorHash, [mapped]);
      }
      return ok(result);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get targeted chunks batch",
        cause
      );
    }
  }

  async getChunkTermPresence(
    mirrorHashes: string[],
    terms: string[]
  ): Promise<
    StoreResult<{ mirrorHash: string; seq: number; present: boolean[] }[]>
  > {
    try {
      const uniqueHashes = uniqueNonEmptyValues(mirrorHashes);
      if (uniqueHashes.length === 0 || terms.length === 0) return ok([]);
      const db = this.ensureOpen();
      // Compute lower(text) once per chunk in a derived table. SQLite lower()
      // folds ASCII only, so lowercase ASCII terms need only one instr(ltext, ?)
      // check, while non-ASCII or mixed-case terms check upper/capitalized too.
      const spellings: string[] = [];
      const columns = terms
        .map((term) => {
          let isAscii = true;
          for (let i = 0; i < term.length; i++) {
            if (term.charCodeAt(i) > 0x7f) {
              isAscii = false;
              break;
            }
          }
          const isLowerAscii = isAscii && term === term.toLowerCase();
          if (isLowerAscii) {
            spellings.push(term);
            return "instr(ltext, ?) > 0";
          }
          spellings.push(
            term,
            term.toUpperCase(),
            `${term.charAt(0).toUpperCase()}${term.slice(1)}`
          );
          return "(instr(ltext, ?) > 0 OR instr(text, ?) > 0 OR instr(text, ?) > 0)";
        })
        .join(", ");
      const values = db
        .query<unknown, string[]>(
          `WITH scoped AS MATERIALIZED (
             SELECT mirror_hash, seq, text, lower(text) AS ltext
             FROM content_chunks
             WHERE mirror_hash IN (SELECT value FROM json_each(?))
           )
           SELECT mirror_hash, seq, ${columns}
           FROM scoped
           ORDER BY mirror_hash, seq`
        )
        .values(JSON.stringify(uniqueHashes), ...spellings) as unknown[][];
      const rows: { mirrorHash: string; seq: number; present: boolean[] }[] =
        [];
      for (const [mirrorHash, seq, ...present] of values) {
        rows.push({
          mirrorHash: String(mirrorHash),
          seq: Number(seq),
          present: present.map((flag) => flag === 1),
        });
      }
      return ok(rows);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to read chunk term presence",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // FTS Search
  // ─────────────────────────────────────────────────────────────────────────

  async searchFts(
    query: string,
    options: FtsSearchOptions = {}
  ): Promise<StoreResult<FtsResult[]>> {
    const limit = options.limit ?? 20;
    const useNameBoost = Boolean(options.nameBoost) && limit > 0;
    // Keep complex scopes on the shared eligibility path. In particular,
    // malformed metadata on a non-match must still fail a filtered search.
    const narrowExclusions =
      options.exclude?.length &&
      !options.filter &&
      !options.categories?.length &&
      !options.author &&
      !options.semanticMetadata &&
      !options.excludeMetadata &&
      !options.chunkLanguage &&
      options.allowedMirrorHashes === undefined &&
      options.relPathPrefix === undefined &&
      !options.tagsAll?.length &&
      !options.tagsAny?.length &&
      !options.since &&
      !options.until &&
      !options.memoryScopesAny?.length &&
      !options.excludeSuperseded;

    function readRows(db: Database, match: string) {
      const eligible = buildEligibleDocumentQuery(
        options,
        db,
        narrowExclusions ? match : undefined
      );

      // Document-level FTS search using an FTS-first CTE to keep collection and
      // metadata filters from degrading the query plan into a broad scan.
      const ftsMatchesCte = useNameBoost
        ? `all_matches AS MATERIALIZED (
          SELECT
            rowid,
            bm25(
              documents_fts,
              ${FTS5_FIELD_WEIGHTS.filepath},
              ${FTS5_FIELD_WEIGHTS.title},
              ${FTS5_FIELD_WEIGHTS.body}
            ) as score,
            bm25(
              documents_fts,
              ${FTS5_FIELD_WEIGHTS.filepath},
              ${FTS5_FIELD_WEIGHTS.title},
              0.0
            ) as name_score
          FROM documents_fts
          WHERE documents_fts MATCH ?
          AND EXISTS (
            SELECT 1 FROM (${eligible.sql}) eligible_docs
            WHERE eligible_docs.id = documents_fts.rowid
          )
        ),
        fts_matches AS (
          SELECT rowid, score FROM (
            SELECT rowid, score FROM all_matches ORDER BY score LIMIT ?
          )
          UNION
          SELECT rowid, score FROM (
            SELECT rowid, score FROM all_matches
            WHERE name_score < 0
            ORDER BY name_score
            LIMIT ?
          )
        )`
        : `fts_matches AS (
          SELECT
            rowid,
            bm25(
              documents_fts,
              ${FTS5_FIELD_WEIGHTS.filepath},
              ${FTS5_FIELD_WEIGHTS.title},
              ${FTS5_FIELD_WEIGHTS.body}
            ) as score
          FROM documents_fts
          WHERE documents_fts MATCH ?
          AND EXISTS (
            SELECT 1 FROM (${eligible.sql}) eligible_docs
            WHERE eligible_docs.id = documents_fts.rowid
          )
          ORDER BY score
          LIMIT ?
        )`;
      const sql = `
        WITH ${ftsMatchesCte}
        SELECT
          d.mirror_hash,
          ${options.chunkLanguage ? "(SELECT min(lc.seq) FROM content_chunks lc WHERE lc.mirror_hash = d.mirror_hash AND lc.language = ?) as seq," : "0 as seq,"}
          fm.score as score,
          d.docid,
          d.uri,
          d.title,
          d.collection,
          d.rel_path,
          d.source_mime,
          d.source_ext,
          d.source_mtime,
          d.frontmatter_date,
          d.source_size,
          d.source_hash,
          d.content_type,
          d.content_type_source,
          d.categories,
          d.converter_id,
          d.converter_version,
          d.record_key,
          d.record_source_path,
          d.record_source_locator,
          d.record_metadata,
          d.record_anchors,
          d.record_adapter_fingerprint
        FROM fts_matches fm
        JOIN documents d ON d.id = fm.rowid AND d.active = 1
        WHERE 1 = 1
        ORDER BY fm.score
        LIMIT ?
      `;

      interface FtsRow {
        mirror_hash: string;
        seq: number;
        score: number;
        docid: string;
        uri: string;
        title: string | null;
        collection: string;
        rel_path: string;
        source_mime: string | null;
        source_ext: string | null;
        source_mtime: string | null;
        frontmatter_date: string | null;
        source_size: number | null;
        source_hash: string | null;
        content_type: string | null;
        content_type_source: string | null;
        categories: string | null;
        converter_id: string | null;
        converter_version: string | null;
        record_key: string | null;
        record_source_path: string | null;
        record_source_locator: string | null;
        record_metadata: string | null;
        record_anchors: string | null;
        record_adapter_fingerprint: string | null;
      }

      const queryParams = [
        match,
        ...eligible.params,
        limit,
        ...(useNameBoost ? [FTS5_NAME_BOOST.candidateLimit] : []),
        ...(options.chunkLanguage ? [options.chunkLanguage] : []),
        useNameBoost ? limit + FTS5_NAME_BOOST.candidateLimit : limit,
      ];
      return db.query<FtsRow, (string | number)[]>(sql).all(...queryParams);
    }

    try {
      const db = this.ensureOpen();
      const builtQuery = buildFts5Query(query, { anyTerm: options.anyTerm });
      if (!builtQuery.ok) {
        return err("INVALID_INPUT", builtQuery.error);
      }

      // The exclusion scan and ranking must see the same MATCH rowids.
      const allRows = narrowExclusions
        ? db.transaction(readRows)(db, builtQuery.query)
        : readRows(db, builtQuery.query);
      // Raw bm25() is negative and rows are best-first.
      // Apply minRelativeScore against raw BM25 scores before name boosting so
      // a boosted top row does not push ordinary rows under the floor and weak
      // raw matches cannot bypass the raw cutoff via the boost multiplier.
      const floor =
        options.minRelativeScore !== undefined && allRows[0]
          ? allRows[0].score * options.minRelativeScore
          : undefined;
      const eligibleRows =
        floor === undefined
          ? allRows
          : allRows.filter((row) => row.score <= floor);
      const rows = useNameBoost
        ? eligibleRows
            .map((row) => {
              const multiplier = computeDocumentNameMultiplier(
                builtQuery.positiveTerms,
                row.title,
                row.rel_path
              );
              return multiplier > 1
                ? { ...row, score: row.score * multiplier }
                : row;
            })
            .sort((a, b) => a.score - b.score)
            .slice(0, limit)
        : eligibleRows;

      return ok(
        rows.map((r) => ({
          mirrorHash: r.mirror_hash,
          seq: r.seq,
          score: r.score, // Raw bm25() - smaller (more negative) is better
          docid: r.docid,
          uri: r.uri,
          title: r.title ?? undefined,
          collection: r.collection,
          relPath: r.rel_path,
          sourceMime: r.source_mime ?? undefined,
          sourceExt: r.source_ext ?? undefined,
          sourceMtime: r.source_mtime ?? undefined,
          frontmatterDate: r.frontmatter_date ?? undefined,
          sourceSize: r.source_size ?? undefined,
          sourceHash: r.source_hash ?? undefined,
          contentType: r.content_type ?? undefined,
          contentTypeSource: r.content_type_source ?? undefined,
          categories: parseCategoriesJson(r.categories) ?? undefined,
          converterId: r.converter_id ?? undefined,
          converterVersion: r.converter_version ?? undefined,
          recordKey: r.record_key ?? undefined,
          recordSourcePath: r.record_source_path ?? undefined,
          recordSourceLocator: r.record_source_locator ?? undefined,
          recordMetadata:
            parseRecordMetadataJson(r.record_metadata) ?? undefined,
          recordAnchors: parseRecordAnchorsJson(r.record_anchors) ?? undefined,
          recordAdapterFingerprint: r.record_adapter_fingerprint ?? undefined,
        }))
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      // Detect FTS5 syntax errors and return INVALID_INPUT for consistent handling
      const isSyntaxError =
        message.includes("malformed MATCH") ||
        message.includes("fts5: syntax error") ||
        message.includes("fts5:");
      return err(
        isSyntaxError ? "INVALID_INPUT" : "QUERY_FAILED",
        message || "Failed to search FTS",
        cause
      );
    }
  }

  /**
   * Sync a document to documents_fts for full-text search.
   * Must be called after document and content are both upserted.
   * The FTS rowid matches documents.id for efficient JOINs.
   */
  async syncDocumentFts(
    collection: string,
    relPath: string
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Get document with its content
        interface DocWithContent {
          id: number;
          rel_path: string;
          title: string | null;
          mirror_hash: string | null;
          markdown: string | null;
        }

        const doc = db
          .query<DocWithContent, [string, string]>(
            `SELECT d.id, d.rel_path, d.title, d.mirror_hash, c.markdown
             FROM documents d
             LEFT JOIN content c ON c.mirror_hash = d.mirror_hash
             WHERE d.collection = ? AND d.rel_path = ? AND d.active = 1`
          )
          .get(collection, relPath);

        if (!doc) {
          return; // Document not found or inactive
        }

        // Delete existing FTS entry for this doc and update fts_mirror_hash once
        db.query("DELETE FROM documents_fts WHERE rowid = ?").run(doc.id);

        if (doc.markdown !== null) {
          db.query(
            "INSERT INTO documents_fts (rowid, filepath, title, body) VALUES (?, ?, ?, ?)"
          ).run(doc.id, doc.rel_path, doc.title ?? "", doc.markdown);
          db.query("UPDATE documents SET fts_mirror_hash = ? WHERE id = ?").run(
            doc.mirror_hash,
            doc.id
          );
        } else {
          db.query(
            "UPDATE documents SET fts_mirror_hash = NULL WHERE id = ?"
          ).run(doc.id);
        }
      });

      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to sync document FTS",
        cause
      );
    }
  }

  /**
   * Rebuild entire documents_fts index from scratch.
   * Use after migration or for recovery.
   */
  async rebuildAllDocumentsFts(): Promise<StoreResult<number>> {
    try {
      const db = this.ensureOpen();
      let count = 0;

      const transaction = db.transaction(() => {
        // Clear FTS table and rebuild purely in SQL without loading bodies into JS
        db.exec("DELETE FROM documents_fts");
        db.exec("UPDATE documents SET fts_mirror_hash = NULL");
        db.query(
          `INSERT INTO documents_fts (rowid, filepath, title, body)
           SELECT d.id, d.rel_path, COALESCE(d.title, ''), c.markdown
           FROM documents d
           JOIN content c ON c.mirror_hash = d.mirror_hash
           WHERE d.active = 1 AND d.mirror_hash IS NOT NULL`
        ).run();
        count =
          db.query<{ count: number }, []>("SELECT changes() AS count").get()
            ?.count ?? 0;
        db.exec(
          `UPDATE documents
           SET fts_mirror_hash = mirror_hash
           WHERE active = 1
             AND mirror_hash IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM content c WHERE c.mirror_hash = documents.mirror_hash
             )`
        );
      });

      transaction();
      return ok(count);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to rebuild documents FTS",
        cause
      );
    }
  }

  /**
   * @deprecated Use syncDocumentFts for document-level FTS.
   * Kept for backwards compat during migration.
   */
  async rebuildFtsForHash(
    mirrorHash: string,
    processedDocumentId?: number
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Get documents using this hash and sync their FTS
        interface DocInfo {
          id: number;
          rel_path: string;
          title: string | null;
        }

        // Always rewrite the processed owner. A sibling's marker alone cannot
        // prove its FTS row still exists or contains the current projection.
        const owners = `SELECT d.id, d.rel_path, d.title
          FROM documents d INDEXED BY idx_documents_mirror_hash
          WHERE d.mirror_hash = ? AND d.active = 1`;
        const docs =
          processedDocumentId === undefined
            ? db.query<DocInfo, [string]>(owners).all(mirrorHash)
            : db
                .query<DocInfo, [string, number, string]>(`${owners}
              AND (d.id = ? OR d.fts_mirror_hash IS NOT d.mirror_hash
                OR NOT EXISTS (
                  SELECT 1 FROM documents_fts f
                  WHERE f.rowid = d.id AND f.filepath = d.rel_path
                    AND f.title = COALESCE(d.title, '')
                    AND f.body = (SELECT markdown FROM content WHERE mirror_hash = ?)
                ))`)
                .all(mirrorHash, processedDocumentId, mirrorHash);

        // Get content
        const content = db
          .query<{ markdown: string }, [string]>(
            "SELECT markdown FROM content WHERE mirror_hash = ?"
          )
          .get(mirrorHash);

        if (!content) {
          return;
        }

        const deleteFts = db.query<unknown, [number]>(
          "DELETE FROM documents_fts WHERE rowid = ?"
        );
        const insertFts = db.query<unknown, [number, string, string, string]>(
          "INSERT INTO documents_fts (rowid, filepath, title, body) VALUES (?, ?, ?, ?)"
        );
        const markSynced = db.query<unknown, [string, number]>(
          "UPDATE documents SET fts_mirror_hash = ? WHERE id = ?"
        );

        // Update FTS for each document using this hash (single fts_mirror_hash update)
        for (const doc of docs) {
          deleteFts.run(doc.id);
          insertFts.run(
            doc.id,
            doc.rel_path,
            doc.title ?? "",
            content.markdown
          );
          markSynced.run(mirrorHash, doc.id);
        }
      });

      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to rebuild FTS",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Tags
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Set tags for a document.
   * Replaces tags from the given source (frontmatter or user).
   * User tags are never overwritten by frontmatter updates.
   */
  async setDocTags(
    documentId: number,
    tags: string[],
    source: TagSource
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Delete existing tags from this source
        db.query<unknown, [number, TagSource]>(
          "DELETE FROM doc_tags WHERE document_id = ? AND source = ?"
        ).run(documentId, source);

        // Insert new tags (skip duplicates from other source)
        if (tags.length > 0) {
          const stmt = db.prepare(`
            INSERT OR IGNORE INTO doc_tags (document_id, tag, source)
            VALUES (?, ?, ?)
          `);

          for (const tag of tags) {
            stmt.run(documentId, tag, source);
          }
        }
      });

      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to set document tags",
        cause
      );
    }
  }

  async setDocMemoryScopes(
    documentId: number,
    scopes: string[]
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();
      const transaction = db.transaction(() => {
        db.run("DELETE FROM doc_memory_scopes WHERE document_id = ?", [
          documentId,
        ]);
        if (scopes.length > 0) {
          const stmt = db.prepare(
            "INSERT OR IGNORE INTO doc_memory_scopes (document_id, scope) VALUES (?, ?)"
          );
          for (const scope of scopes) {
            stmt.run(documentId, scope);
          }
        }
      });
      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to set memory scopes",
        cause
      );
    }
  }

  async getDocMemoryScopes(documentId: number): Promise<StoreResult<string[]>> {
    try {
      const db = this.ensureOpen();
      const rows = db
        .query<{ scope: string }, [number]>(
          "SELECT scope FROM doc_memory_scopes WHERE document_id = ? ORDER BY scope"
        )
        .all(documentId);
      return ok(rows.map((row) => row.scope));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to read memory scopes",
        cause
      );
    }
  }

  async listMemoryEligibleDocuments(
    options: MemoryEligibleDocumentsOptions
  ): Promise<StoreResult<MemoryEligibleDocument[]>> {
    try {
      const db = this.ensureOpen();
      if (options.scopes.length === 0) {
        return ok([]);
      }
      const limit =
        options.limit !== undefined &&
        Number.isSafeInteger(options.limit) &&
        options.limit > 0
          ? options.limit
          : null;
      const rows =
        limit !== null
          ? db
              .query<
                { id: number; docid: string; uri: string; mirror_hash: string },
                [string, string, number]
              >(
                `
          SELECT d.id, d.docid, d.uri, d.mirror_hash
          FROM documents d
          WHERE d.active = 1
            AND d.collection = ?
            AND d.mirror_hash IS NOT NULL
            AND EXISTS (SELECT 1 FROM doc_memory_scopes ms WHERE ms.document_id = d.id AND ms.scope IN (SELECT value FROM json_each(?)))
            ${options.excludeSuperseded ? SUPERSEDED_EXCLUSION_SQL("d.id") : ""}
          ORDER BY d.id
          LIMIT ?
          `
              )
              .all(options.collection, JSON.stringify(options.scopes), limit)
          : db
              .query<
                { id: number; docid: string; uri: string; mirror_hash: string },
                [string, string]
              >(
                `
          SELECT d.id, d.docid, d.uri, d.mirror_hash
          FROM documents d
          WHERE d.active = 1
            AND d.collection = ?
            AND d.mirror_hash IS NOT NULL
            AND EXISTS (SELECT 1 FROM doc_memory_scopes ms WHERE ms.document_id = d.id AND ms.scope IN (SELECT value FROM json_each(?)))
            ${options.excludeSuperseded ? SUPERSEDED_EXCLUSION_SQL("d.id") : ""}
          ORDER BY d.id
          `
              )
              .all(options.collection, JSON.stringify(options.scopes));
      return ok(
        rows.map((row) => ({
          id: row.id,
          docid: row.docid,
          uri: row.uri,
          mirrorHash: row.mirror_hash,
        }))
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to list memory-eligible documents",
        cause
      );
    }
  }

  /**
   * Get all tags for a document.
   */
  async getTagsForDoc(documentId: number): Promise<StoreResult<TagRow[]>> {
    try {
      const db = this.ensureOpen();

      interface DbTagRow {
        tag: string;
        source: "frontmatter" | "user";
      }

      const rows = db
        .query<DbTagRow, [number]>(
          "SELECT tag, source FROM doc_tags WHERE document_id = ? ORDER BY tag"
        )
        .all(documentId);

      return ok(rows);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get tags for document",
        cause
      );
    }
  }

  /**
   * Get tags for multiple documents in a single query.
   * Returns a map of documentId -> TagRow[].
   */
  async getTagsBatch(
    documentIds: number[]
  ): Promise<StoreResult<Map<number, TagRow[]>>> {
    try {
      const db = this.ensureOpen();

      if (documentIds.length === 0) {
        return ok(new Map());
      }

      interface DbTagRow {
        document_id: number;
        tag: string;
        source: "frontmatter" | "user";
      }

      const rows = db
        .query<DbTagRow, [string]>(
          `SELECT document_id, tag, source FROM doc_tags
           WHERE document_id IN (SELECT value FROM json_each(?)) ORDER BY document_id, tag`
        )
        .all(JSON.stringify(documentIds));

      // Group by document_id
      const result = new Map<number, TagRow[]>();
      for (const row of rows) {
        const existing = result.get(row.document_id) ?? [];
        existing.push({ tag: row.tag, source: row.source });
        result.set(row.document_id, existing);
      }

      return ok(result);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get tags batch",
        cause
      );
    }
  }

  /**
   * Map each superseded memory fact's URI to the end of its supersession
   * chain. Input URIs may carry `?index=`; keys are the URIs as given and
   * successors are canonical (undecorated).
   */
  async getSupersedingUris(
    uris: string[]
  ): Promise<StoreResult<Map<string, string>>> {
    try {
      const db = this.ensureOpen();
      const successorOf = db.query<
        { uri: string; successor: string },
        [string]
      >(`
        SELECT p.uri AS uri, s.uri AS successor
        FROM documents p
        JOIN doc_edges e ON e.dst_doc_id = p.id AND e.edge_type = 'supersedes'
        JOIN documents s ON s.id = e.src_doc_id AND s.active = 1
        WHERE p.uri IN (SELECT value FROM json_each(?))
        ORDER BY s.id
      `);
      const canonical = new Map(uris.map((uri) => [uri, stripUriIndex(uri)]));
      const next = new Map<string, string>();
      const seen = new Set(canonical.values());
      let frontier = [...seen];
      while (frontier.length > 0) {
        const discovered: string[] = [];
        for (const row of successorOf.all(JSON.stringify(frontier))) {
          next.set(row.uri, row.successor);
          if (!seen.has(row.successor)) {
            seen.add(row.successor);
            discovered.push(row.successor);
          }
        }
        frontier = discovered;
      }
      const result = new Map<string, string>();
      for (const [input, uri] of canonical) {
        const visited = new Set([uri]);
        let current = next.get(uri);
        while (current && next.has(current) && !visited.has(current)) {
          visited.add(current);
          current = next.get(current);
        }
        if (current && current !== uri) result.set(input, current);
      }
      return ok(result);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to read supersession",
        cause
      );
    }
  }

  async getTypedMetadataDocuments(options?: {
    collection?: string;
  }): Promise<StoreResult<{ documents: number; metadata: string[] }>> {
    try {
      const db = this.ensureOpen();
      const scope = options?.collection ? " AND collection = ?" : "";
      const params = options?.collection ? [options.collection] : [];
      const documents = db
        .query<{ count: number }, string[]>(
          `SELECT count(*) AS count FROM documents WHERE active = 1${scope}`
        )
        .get(...params)!.count;
      const metadata = db
        .query<{ typed_metadata: string }, string[]>(
          `SELECT typed_metadata FROM documents WHERE active = 1 AND typed_metadata IS NOT NULL${scope}`
        )
        .all(...params)
        .map((row) => row.typed_metadata);
      return ok({ documents, metadata });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to read metadata",
        cause
      );
    }
  }

  async getTagCounts(options?: {
    collection?: string;
    prefix?: string;
  }): Promise<StoreResult<TagCount[]>> {
    try {
      const db = this.ensureOpen();

      const params: (string | number)[] = [];
      let sql = `
        SELECT dt.tag, COUNT(*) as count
        FROM doc_tags dt
        JOIN documents d ON d.id = dt.document_id AND d.active = 1
      `;

      const conditions: string[] = [];

      if (options?.collection) {
        conditions.push("d.collection = ?");
        params.push(options.collection);
      }

      if (options?.prefix) {
        // Normalize prefix: trim trailing slashes to avoid double-slash in LIKE pattern
        const normalizedPrefix = options.prefix.replace(/\/+$/, "");
        // Match tags starting with prefix (for hierarchical browsing)
        // Escape LIKE metacharacters (%, _, \) in prefix
        const escapedPrefix = normalizedPrefix.replace(/[%_\\]/g, "\\$&");
        conditions.push("(dt.tag = ? OR dt.tag LIKE ? ESCAPE '\\')");
        params.push(normalizedPrefix, `${escapedPrefix}/%`);
      }

      if (conditions.length > 0) {
        sql += ` WHERE ${conditions.join(" AND ")}`;
      }

      sql += " GROUP BY dt.tag ORDER BY count DESC, dt.tag ASC";

      interface DbTagCount {
        tag: string;
        count: number;
      }

      const rows = db
        .query<DbTagCount, (string | number)[]>(sql)
        .all(...params);

      return ok(rows);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get tag counts",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Links
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Set links for a document.
   * Replaces links from the given source (parsed, user, or suggested).
   */
  async setDocLinks(
    documentId: number,
    links: DocLinkInput[],
    source: DocLinkSource
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      const transaction = db.transaction(() => {
        // Link edits without a changed source identity cannot be located from
        // the prior document inventory, especially alongside unrelated changes.
        // Persist full-recovery authority in the same transaction as those edits.
        db.query<unknown, [number]>(
          `UPDATE graph_projection_state SET dirty = 1, in_progress = 1
          WHERE id = 1 AND EXISTS (
            SELECT 1 FROM graph_reference_documents r JOIN documents d ON d.id = r.document_id
            WHERE d.id = ? AND r.source_hash IS d.source_hash AND r.mirror_hash IS d.mirror_hash
          )`
        ).run(documentId);
        // Delete existing links from this source
        db.query<unknown, [number, DocLinkSource]>(
          "DELETE FROM doc_links WHERE source_doc_id = ? AND source = ?"
        ).run(documentId, source);

        // Insert new links
        if (links.length > 0) {
          const stmt = db.prepare(`
            INSERT INTO doc_links (
              source_doc_id, target_ref, target_ref_norm, target_anchor,
              target_collection, link_type, link_text,
              start_line, start_col, end_line, end_col, source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const link of links) {
            // Normalize empty string targetCollection to NULL for consistent semantics
            // NULL = "same collection as source doc"
            const normalizedTargetCollection = link.targetCollection?.trim()
              ? link.targetCollection.trim()
              : null;

            stmt.run(
              documentId,
              link.targetRef,
              link.targetRefNorm,
              link.targetAnchor ?? null,
              normalizedTargetCollection,
              link.linkType,
              link.linkText ?? null,
              link.startLine,
              link.startCol,
              link.endLine,
              link.endCol,
              source
            );
          }
        }
      });

      transaction();
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to set document links",
        cause
      );
    }
  }

  /**
   * Get all outgoing links for a document.
   */
  async getLinksForDoc(documentId: number): Promise<StoreResult<DocLinkRow[]>> {
    try {
      const db = this.ensureOpen();

      interface DbDocLinkRow {
        target_ref: string;
        target_ref_norm: string;
        target_anchor: string | null;
        target_collection: string | null;
        link_type: "wiki" | "markdown";
        link_text: string | null;
        start_line: number;
        start_col: number;
        end_line: number;
        end_col: number;
        source: "parsed" | "user" | "suggested";
      }

      const rows = db
        .query<DbDocLinkRow, [number]>(
          `SELECT target_ref, target_ref_norm, target_anchor, target_collection,
                  link_type, link_text, start_line, start_col, end_line, end_col, source
           FROM doc_links
           WHERE source_doc_id = ?
           ORDER BY start_line, start_col`
        )
        .all(documentId);

      return ok(
        rows.map((r) => ({
          targetRef: r.target_ref,
          targetRefNorm: r.target_ref_norm,
          targetAnchor: r.target_anchor,
          targetCollection: r.target_collection,
          linkType: r.link_type,
          linkText: r.link_text,
          startLine: r.start_line,
          startCol: r.start_col,
          endLine: r.end_line,
          endCol: r.end_col,
          source: r.source,
        }))
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get links for document",
        cause
      );
    }
  }

  /**
   * Get backlinks pointing to a document.
   * Collection-scoped links match target_ref_norm (wiki=normalized title with
   * path fallbacks, markdown=rel_path). Plain wiki links from a document in a
   * link workspace count only when the shared resolver lands them on this
   * document (tied links never count). `collection` / `collections` restrict
   * the SOURCE collections; unset means every collection.
   * Only returns links from active source documents.
   */
  async getBacklinksForDoc(
    documentId: number,
    options?: { collection?: string; collections?: string[] }
  ): Promise<StoreResult<BacklinkRow[]>> {
    try {
      const db = this.ensureOpen();

      // Get target document
      const target = db
        .query<
          { title: string | null; rel_path: string; collection: string },
          [number]
        >(
          "SELECT title, rel_path, collection FROM documents WHERE id = ? AND active = 1"
        )
        .get(documentId);

      if (!target) {
        return ok([]);
      }

      // Compute normalized wiki keys for fallback matching
      const keySet = new Set<string>();
      const addKey = (value: string): void => {
        if (value) {
          keySet.add(value);
        }
      };
      const addVariants = (value: string): void => {
        if (!value) return;
        const base = stripWikiMdExt(value);
        const md = `${base}.md`;
        addKey(value);
        addKey(base);
        addKey(md);
      };
      const addVariantsWithBasename = (value: string): void => {
        if (!value) return;
        addVariants(value);
        const basename = value.split("/").pop() ?? value;
        if (basename !== value) {
          addVariants(basename);
        }
      };

      const titleKey = normalizeWikiName(target.title ?? "");
      addVariants(titleKey);

      const relPathKey = normalizeWikiName(target.rel_path);
      addVariantsWithBasename(relPathKey);

      interface DbBacklinkRow {
        link_id: number;
        source_doc_id: number;
        docid: string;
        uri: string;
        title: string | null;
        source_collection: string;
        source_rel_path: string;
        target_ref_norm: string;
        target_collection: string | null;
        link_text: string | null;
        start_line: number;
        start_col: number;
      }

      const targetCollection = target.collection;
      const sourceAllowlist =
        options?.collections ??
        (options?.collection ? [options.collection] : undefined);
      const sourceScopeSql = sourceAllowlist
        ? sourceAllowlist.length === 0
          ? "AND 0"
          : "AND src.collection IN (SELECT value FROM json_each(?))"
        : "";
      const sourceScopeParams =
        sourceAllowlist && sourceAllowlist.length > 0
          ? [JSON.stringify(sourceAllowlist)]
          : [];
      const backlinkColumns = `dl.id AS link_id, dl.source_doc_id, src.docid,
        src.uri, src.title, src.collection AS source_collection,
        src.rel_path AS source_rel_path, dl.target_ref_norm,
        dl.target_collection, dl.link_text, dl.start_line, dl.start_col`;

      // Query wiki backlinks (link_type='wiki') with path-style fallbacks
      // NULL target_collection means "same collection as source" - enforce this in SQL
      const wikiConditions: string[] = [];
      const wikiParams: string[] = [];

      const addWikiExact = (value: string): void => {
        wikiConditions.push("dl.target_ref_norm = ?");
        wikiParams.push(value);
      };

      const addWikiSuffix = (value: string): void => {
        wikiConditions.push(
          `(substr(dl.target_ref_norm, -length(?)) = ?
            AND (length(dl.target_ref_norm) = length(?)
              OR substr(dl.target_ref_norm, -length(?) - 1, 1) = '/'))`
        );
        wikiParams.push(value, value, value, value);
      };

      for (const key of keySet) {
        addWikiExact(key);
        addWikiSuffix(key);
      }

      const wikiBacklinks =
        wikiConditions.length > 0
          ? db
              .query<DbBacklinkRow, string[]>(
                `SELECT ${backlinkColumns}
                 FROM doc_links dl
                 JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
                 WHERE dl.link_type = 'wiki'
                   AND (${wikiConditions.join(" OR ")})
                   AND (
                     (dl.target_collection IS NULL AND src.collection = ?)
                     OR dl.target_collection = ?
                   )
                   ${sourceScopeSql}
                 ORDER BY src.uri, dl.start_line, dl.start_col`
              )
              .all(
                ...wikiParams,
                targetCollection,
                targetCollection,
                ...sourceScopeParams
              )
          : [];

      // Workspace candidates: plain links from any member collection whose
      // last segment names this file. Resolution decides which count.
      const memberships = loadLinkWorkspaceMemberships(db);
      const targetWsKey = workspaceKeyForDocument(
        memberships,
        target.collection,
        target.rel_path
      );
      const workspaceBacklinks: DbBacklinkRow[] = [];
      if (targetWsKey !== null) {
        const members = workspaceMemberCollections(
          memberships,
          new Set([targetWsKey])
        );
        const base = stripWikiMdExt(
          normalizeWikiName(target.rel_path.split("/").pop() ?? target.rel_path)
        );
        const escapeLike = (value: string): string =>
          value
            .replaceAll("\\", "\\\\")
            .replaceAll("%", "\\%")
            .replaceAll("_", "\\_");
        if (members.length > 0) {
          workspaceBacklinks.push(
            ...db
              .query<DbBacklinkRow, string[]>(
                `SELECT ${backlinkColumns}
                 FROM doc_links dl
                 JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
                 WHERE dl.link_type = 'wiki'
                   AND dl.target_collection IS NULL
                   AND src.collection IN (SELECT value FROM json_each(?))
                   AND (dl.target_ref_norm IN (?, ?)
                     OR dl.target_ref_norm LIKE ? ESCAPE '\\'
                     OR dl.target_ref_norm LIKE ? ESCAPE '\\'
                     OR dl.target_ref_norm IN (SELECT value FROM json_each(?)))
                   ${sourceScopeSql}
                 ORDER BY src.uri, dl.start_line, dl.start_col`
              )
              .all(
                JSON.stringify(members),
                base,
                `${base}.md`,
                `%/${escapeLike(base)}`,
                `%/${escapeLike(`${base}.md`)}`,
                JSON.stringify([...keySet]),
                ...sourceScopeParams
              )
          );
        }
      }
      const candidates = new Map<number, DbBacklinkRow>();
      for (const row of [...wikiBacklinks, ...workspaceBacklinks]) {
        candidates.set(row.link_id, row);
      }
      const legacyLinkIds = new Set(wikiBacklinks.map((row) => row.link_id));
      const directWikiBacklinks: DbBacklinkRow[] = [];
      const workspaceCandidateRows: DbBacklinkRow[] = [];
      for (const row of candidates.values()) {
        const workspaceLink =
          !row.target_collection &&
          workspaceKeyForDocument(
            memberships,
            row.source_collection,
            row.source_rel_path
          ) !== null;
        if (workspaceLink) {
          workspaceCandidateRows.push(row);
        } else if (legacyLinkIds.has(row.link_id)) {
          directWikiBacklinks.push(row);
        }
      }
      const resolvedWorkspaceBacklinks: DbBacklinkRow[] = [];
      if (workspaceCandidateRows.length > 0) {
        const resolutions = resolveGraphLinkTargets(
          db,
          workspaceCandidateRows.map((row) => ({
            targetRefNorm: row.target_ref_norm,
            targetCollection: row.target_collection ?? row.source_collection,
            linkType: "wiki" as const,
            source: linkSourceIdentity(row),
          }))
        );
        for (let i = 0; i < workspaceCandidateRows.length; i++) {
          const resolution = resolutions[i];
          if (
            isTraversableResolution(resolution) &&
            resolution.targetId === documentId
          ) {
            resolvedWorkspaceBacklinks.push(workspaceCandidateRows[i]!);
          }
        }
      }
      const resolvedWikiBacklinks = [
        ...directWikiBacklinks,
        ...resolvedWorkspaceBacklinks,
      ].sort(
        (left, right) =>
          (left.uri < right.uri ? -1 : left.uri > right.uri ? 1 : 0) ||
          left.start_line - right.start_line ||
          left.start_col - right.start_col
      );

      // Query markdown backlinks (link_type='markdown')
      // NULL target_collection means "same collection as source" - enforce this in SQL
      const mdBacklinks = db
        .query<DbBacklinkRow, string[]>(
          `SELECT ${backlinkColumns}
           FROM doc_links dl
           JOIN documents src ON src.id = dl.source_doc_id AND src.active = 1
           WHERE dl.link_type = 'markdown'
             AND dl.target_ref_norm = ?
             AND (
               (dl.target_collection IS NULL AND src.collection = ?)
               OR dl.target_collection = ?
             )
             ${sourceScopeSql}
           ORDER BY src.uri, dl.start_line, dl.start_col`
        )
        .all(
          target.rel_path,
          targetCollection,
          targetCollection,
          ...sourceScopeParams
        );

      const allBacklinks = [...resolvedWikiBacklinks, ...mdBacklinks].map(
        (r) => ({
          sourceDocId: r.source_doc_id,
          sourceDocid: r.docid,
          sourceDocUri: r.uri,
          sourceDocTitle: r.title,
          sourceCollection: r.source_collection,
          linkText: r.link_text,
          startLine: r.start_line,
          startCol: r.start_col,
        })
      );

      return ok(allBacklinks);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get backlinks for document",
        cause
      );
    }
  }

  async resolveLinks(
    targets: Array<{
      targetRefNorm: string;
      targetCollection: string;
      linkType: "wiki" | "markdown";
      source?: GraphLinkSourceIdentity;
    }>
  ): Promise<
    StoreResult<
      Array<{
        docid: string;
        uri: string;
        title: string | null;
        collection: string;
      } | null>
    >
  > {
    try {
      const db = this.ensureOpen();
      const resolutions = resolveGraphLinkTargets(db, targets);
      const ids = [
        ...new Set(
          resolutions
            .filter(isTraversableResolution)
            .map((resolution) => resolution.targetId)
        ),
      ];
      const byId = new Map<
        number,
        { docid: string; uri: string; title: string | null; collection: string }
      >();
      if (ids.length > 0) {
        for (const row of db
          .query<
            {
              id: number;
              docid: string;
              uri: string;
              title: string | null;
              collection: string;
            },
            [string]
          >(
            "SELECT id, docid, uri, title, collection FROM documents WHERE id IN (SELECT value FROM json_each(?))"
          )
          .all(JSON.stringify(ids))) {
          byId.set(row.id, {
            docid: row.docid,
            uri: row.uri,
            title: row.title,
            collection: row.collection,
          });
        }
      }
      // Tied workspace links are ambiguous: reported unresolved, never guessed.
      return ok(
        resolutions.map((resolution) =>
          isTraversableResolution(resolution)
            ? (byId.get(resolution.targetId) ?? null)
            : null
        )
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to resolve links",
        cause
      );
    }
  }

  /**
   * Bounded read seam for reference-safe rename/move planning.
   * Loads catalog metadata plus content for indexed backlinks unioned with a
   * conservative SQL content prefilter (opaque embeds/HTML/code/malformed may
   * not appear in doc_links). Missing mirror content fails closed.
   */
  async getFileRefactorResolutionSnapshot(input: {
    sourceUri: string;
    maxCatalogDocuments?: number;
    maxReferrerDocuments?: number;
    maxContentCharsPerDocument?: number;
    maxTotalContentChars?: number;
  }): Promise<StoreResult<FileRefactorResolutionSnapshot>> {
    try {
      const db = this.ensureOpen();
      const maxCatalog = Math.max(
        1,
        Math.floor(input.maxCatalogDocuments ?? 5_000)
      );
      const maxReferrers = Math.max(
        1,
        Math.floor(input.maxReferrerDocuments ?? 5_000)
      );
      const maxChars = Math.max(
        1,
        Math.floor(input.maxContentCharsPerDocument ?? 1_000_000)
      );
      const maxTotalChars = Math.max(
        maxChars,
        Math.floor(input.maxTotalContentChars ?? 20_000_000)
      );
      const truncationReasons: string[] = [];

      const sourceRow = db
        .query<
          {
            id: number;
            uri: string;
            rel_path: string;
            collection: string;
            title: string | null;
            mirror_hash: string | null;
            source_ext: string;
            source_mime: string;
            record_key: string | null;
          },
          [string]
        >(
          `SELECT id, uri, rel_path, collection, title, mirror_hash,
                  source_ext, source_mime, record_key
           FROM documents
           WHERE uri = ? AND active = 1`
        )
        .get(input.sourceUri);

      if (!sourceRow) {
        return err("NOT_FOUND", `Document not found: ${input.sourceUri}`);
      }

      const sourceCaps = getDocumentCapabilities({
        sourceExt: sourceRow.source_ext,
        sourceMime: sourceRow.source_mime,
        contentAvailable: Boolean(sourceRow.mirror_hash),
        recordKey: sourceRow.record_key,
      });

      let sourceContent: string | null = null;
      let sourceContentTruncated = false;
      if (sourceRow.mirror_hash) {
        const contentRow = db
          .query<{ markdown: string }, [number, string]>(
            `SELECT substr(markdown, 1, ?) AS markdown
             FROM content WHERE mirror_hash = ?`
          )
          .get(maxChars + 1, sourceRow.mirror_hash);
        if (contentRow) {
          sourceContentTruncated = contentRow.markdown.length > maxChars;
          sourceContent = sourceContentTruncated
            ? contentRow.markdown.slice(0, maxChars)
            : contentRow.markdown;
          if (sourceContentTruncated) {
            truncationReasons.push("source_content_truncated");
          }
        } else {
          truncationReasons.push("source_content_missing");
        }
      } else {
        // Null mirror_hash means source bytes are unavailable — fail closed.
        truncationReasons.push("source_content_missing");
      }

      const catalogRows = db
        .query<
          {
            id: number;
            uri: string;
            rel_path: string;
            collection: string;
            title: string | null;
          },
          [string, number]
        >(
          `SELECT id, uri, rel_path, collection, title
           FROM documents
           WHERE active = 1 AND collection = ?
           ORDER BY id
           LIMIT ?`
        )
        .all(sourceRow.collection, maxCatalog + 1);

      if (catalogRows.length > maxCatalog) {
        truncationReasons.push("catalog_truncated");
      }
      const catalog = catalogRows.slice(0, maxCatalog).map((row) => ({
        id: row.id,
        uri: row.uri,
        relPath: row.rel_path,
        collection: row.collection,
        title: row.title,
      }));

      const occupiedRelPaths = catalog.map((doc) => doc.relPath);

      const backlinksResult = await this.getBacklinksForDoc(sourceRow.id, {
        collection: sourceRow.collection,
      });
      if (!backlinksResult.ok) {
        return backlinksResult;
      }

      const candidateIds = new Set<number>();
      for (const row of backlinksResult.value) {
        if (row.sourceDocId !== sourceRow.id) {
          candidateIds.add(row.sourceDocId);
        }
      }

      const needles = buildContentPrefilterNeedles({
        relPath: sourceRow.rel_path,
        title: sourceRow.title,
      });
      const escapeLike = (value: string): string =>
        value
          .replaceAll("\\", "\\\\")
          .replaceAll("%", "\\%")
          .replaceAll("_", "\\_");

      if (needles.length > 0) {
        const likeClauses = needles
          .map(() => `c.markdown LIKE '%' || ? || '%' ESCAPE '\\'`)
          .join(" OR ");
        const prefilterRows = db
          .query<{ id: number }, (string | number)[]>(
            `SELECT DISTINCT d.id AS id
             FROM documents d
             INNER JOIN content c ON c.mirror_hash = d.mirror_hash
             WHERE d.active = 1
               AND d.collection = ?
               AND d.id != ?
               AND (${likeClauses})
             ORDER BY d.id
             LIMIT ?`
          )
          .all(
            sourceRow.collection,
            sourceRow.id,
            ...needles.map(escapeLike),
            maxReferrers + 1
          );
        if (prefilterRows.length > maxReferrers) {
          truncationReasons.push("content_prefilter_truncated");
        }
        for (const row of prefilterRows.slice(0, maxReferrers + 1)) {
          candidateIds.add(row.id);
        }
      }

      // Completeness: union same-collection docs whose mirror content cannot be
      // loaded. Text-like docs (including read-only logical .md records) fail
      // closed; non-text binaries are omitted (they cannot hold markdown/wiki/
      // HTML refs). Preserve referrer caps via LIMIT + sorted slice below.
      const missingMirrorRows = db
        .query<
          {
            id: number;
            source_ext: string;
            source_mime: string;
          },
          [string, number, number]
        >(
          `SELECT d.id AS id,
                  d.source_ext AS source_ext,
                  d.source_mime AS source_mime
           FROM documents d
           WHERE d.active = 1
             AND d.collection = ?
             AND d.id != ?
             AND (
               d.mirror_hash IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM content c WHERE c.mirror_hash = d.mirror_hash
               )
             )
           ORDER BY d.id
           LIMIT ?`
        )
        .all(sourceRow.collection, sourceRow.id, maxReferrers + 1);
      if (missingMirrorRows.length > maxReferrers) {
        truncationReasons.push("missing_mirror_scan_truncated");
      }
      for (const row of missingMirrorRows) {
        if (!isTextLikeReferenceDocument(row.source_ext, row.source_mime)) {
          continue;
        }
        candidateIds.add(row.id);
      }

      const sortedCandidateIds = [...candidateIds].sort((a, b) => a - b);
      if (sortedCandidateIds.length > maxReferrers) {
        truncationReasons.push("referrers_truncated");
      }

      const referrers: FileRefactorResolutionReferrerDocument[] = [];
      let totalContentChars = sourceContent?.length ?? 0;
      const boundedCandidateIds = sortedCandidateIds.slice(0, maxReferrers);

      if (boundedCandidateIds.length > 0) {
        interface ReferrerJoinedRow {
          id: number;
          uri: string;
          rel_path: string;
          collection: string;
          title: string | null;
          mirror_hash: string | null;
          source_ext: string;
          source_mime: string;
          record_key: string | null;
          markdown: string | null;
          has_content: number;
        }
        const referrerStmt = db.prepare<ReferrerJoinedRow, [number, string]>(
          `SELECT d.id, d.uri, d.rel_path, d.collection, d.title, d.mirror_hash,
                  d.source_ext, d.source_mime, d.record_key,
                  substr(c.markdown, 1, ?) AS markdown,
                  CASE WHEN c.mirror_hash IS NOT NULL THEN 1 ELSE 0 END AS has_content
           FROM documents d
           LEFT JOIN content c ON c.mirror_hash = d.mirror_hash
           WHERE d.active = 1
             AND d.id IN (SELECT value FROM json_each(?))
           ORDER BY d.id ASC`
        );
        try {
          for (const referrerRow of referrerStmt.iterate(
            maxChars + 1,
            JSON.stringify(boundedCandidateIds)
          )) {
            const caps = getDocumentCapabilities({
              sourceExt: referrerRow.source_ext,
              sourceMime: referrerRow.source_mime,
              contentAvailable: Boolean(referrerRow.mirror_hash),
              recordKey: referrerRow.record_key,
            });
            const editableReason = caps.editable
              ? undefined
              : caps.reason
                ? ("read_only_document" as const)
                : ("capability_denied" as const);

            if (!referrerRow.mirror_hash || referrerRow.has_content !== 1) {
              truncationReasons.push("referrer_content_missing");
              referrers.push({
                id: referrerRow.id,
                uri: referrerRow.uri,
                relPath: referrerRow.rel_path,
                collection: referrerRow.collection,
                title: referrerRow.title,
                content: null,
                contentTruncated: false,
                contentMissing: true,
                editable: caps.editable,
                editableReason,
                sourceExt: referrerRow.source_ext,
                sourceMime: referrerRow.source_mime,
                recordKey: referrerRow.record_key,
              });
              continue;
            }

            const rawMarkdown = referrerRow.markdown ?? "";
            const contentTruncated = rawMarkdown.length > maxChars;
            if (contentTruncated) {
              truncationReasons.push("referrer_content_truncated");
            }
            const content = contentTruncated
              ? rawMarkdown.slice(0, maxChars)
              : rawMarkdown;
            totalContentChars += content.length;
            if (totalContentChars > maxTotalChars) {
              truncationReasons.push("total_content_truncated");
              referrers.push({
                id: referrerRow.id,
                uri: referrerRow.uri,
                relPath: referrerRow.rel_path,
                collection: referrerRow.collection,
                title: referrerRow.title,
                content: null,
                contentTruncated: false,
                contentMissing: true,
                editable: caps.editable,
                editableReason,
                sourceExt: referrerRow.source_ext,
                sourceMime: referrerRow.source_mime,
                recordKey: referrerRow.record_key,
              });
              continue;
            }

            referrers.push({
              id: referrerRow.id,
              uri: referrerRow.uri,
              relPath: referrerRow.rel_path,
              collection: referrerRow.collection,
              title: referrerRow.title,
              content,
              contentTruncated,
              contentMissing: false,
              editable: caps.editable,
              editableReason,
              sourceExt: referrerRow.source_ext,
              sourceMime: referrerRow.source_mime,
              recordKey: referrerRow.record_key,
            });
          }
        } finally {
          referrerStmt.finalize();
        }
      }

      const snapshot: FileRefactorResolutionSnapshot = {
        source: {
          id: sourceRow.id,
          uri: sourceRow.uri,
          relPath: sourceRow.rel_path,
          collection: sourceRow.collection,
          title: sourceRow.title,
          mirrorHash: sourceRow.mirror_hash,
          sourceExt: sourceRow.source_ext,
          sourceMime: sourceRow.source_mime,
          recordKey: sourceRow.record_key,
          content: sourceContent,
          contentTruncated: sourceContentTruncated,
          editable: sourceCaps.editable,
          editableReason: sourceCaps.editable
            ? undefined
            : sourceCaps.reason
              ? "read_only_document"
              : "capability_denied",
        },
        catalog,
        referrers,
        occupiedRelPaths,
        truncated: truncationReasons.length > 0,
        truncationReasons: [...new Set(truncationReasons)].sort(),
      };
      return ok(snapshot);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to load file refactor resolution snapshot",
        cause
      );
    }
  }

  /**
   * Set semantic edges for a document.
   * Replaces edges from the given source.
   */
  async setDocEdges(
    documentId: number,
    edges: DocEdgeInput[],
    source: DocEdgeSource
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      applyGraphEdges(
        db,
        edges.map((edge) => ({
          sourceId: documentId,
          targetId: edge.targetDocId,
          edgeType: normalizeDocEdgeType(edge.edgeType),
          confidence: edge.confidence,
          source,
        })),
        [source],
        [documentId]
      );
      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to set document edges",
        cause
      );
    }
  }

  async getEdgesForDoc(
    documentId: number,
    options?: { edgeType?: DocEdgeType }
  ): Promise<StoreResult<DocEdgeRow[]>> {
    try {
      const db = this.ensureOpen();
      const params: (number | string)[] = [documentId];
      const edgeTypeClause = options?.edgeType ? "AND e.edge_type = ?" : "";
      if (options?.edgeType) {
        params.push(normalizeDocEdgeType(options.edgeType));
      }

      const rows = db
        .query<DbDocEdgeRow, (number | string)[]>(
          `
          WITH ranked AS (
            SELECT
              e.src_doc_id,
              src.docid AS source_docid,
              src.uri AS source_uri,
              src.title AS source_title,
              e.dst_doc_id,
              dst.docid AS target_docid,
              dst.uri AS target_uri,
              dst.title AS target_title,
              e.edge_type,
              e.confidence,
              e.source,
              ROW_NUMBER() OVER (
                PARTITION BY e.src_doc_id, e.dst_doc_id, e.edge_type
                ORDER BY
                  CASE e.confidence
                    WHEN 'manual' THEN 1
                    WHEN 'configured' THEN 2
                    WHEN 'parsed' THEN 3
                    WHEN 'inferred' THEN 4
                    ELSE 5
                  END,
                  e.source ASC,
                  dst.docid ASC,
                  dst.uri ASC
              ) AS rn
            FROM doc_edges e
            JOIN documents src ON src.id = e.src_doc_id AND src.active = 1
            JOIN documents dst ON dst.id = e.dst_doc_id AND dst.active = 1
            WHERE e.src_doc_id = ?
              ${edgeTypeClause}
          )
          SELECT *
          FROM ranked
          WHERE rn = 1
          ORDER BY edge_type ASC, target_uri ASC, target_docid ASC
          `
        )
        .all(...params);

      return ok(rows.map(mapDocEdgeRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get edges for document",
        cause
      );
    }
  }

  async getEdgeBacklinksForDoc(
    documentId: number,
    options?: { collection?: string; edgeType?: DocEdgeType }
  ): Promise<StoreResult<DocEdgeRow[]>> {
    try {
      const db = this.ensureOpen();
      const params: (number | string)[] = [documentId];
      const conditions: string[] = ["e.dst_doc_id = ?"];
      if (options?.collection) {
        conditions.push("src.collection = ?");
        params.push(options.collection);
      }
      if (options?.edgeType) {
        conditions.push("e.edge_type = ?");
        params.push(normalizeDocEdgeType(options.edgeType));
      }

      const rows = db
        .query<DbDocEdgeRow, (number | string)[]>(
          `
          WITH ranked AS (
            SELECT
              e.src_doc_id,
              src.docid AS source_docid,
              src.uri AS source_uri,
              src.title AS source_title,
              e.dst_doc_id,
              dst.docid AS target_docid,
              dst.uri AS target_uri,
              dst.title AS target_title,
              e.edge_type,
              e.confidence,
              e.source,
              ROW_NUMBER() OVER (
                PARTITION BY e.src_doc_id, e.dst_doc_id, e.edge_type
                ORDER BY
                  CASE e.confidence
                    WHEN 'manual' THEN 1
                    WHEN 'configured' THEN 2
                    WHEN 'parsed' THEN 3
                    WHEN 'inferred' THEN 4
                    ELSE 5
                  END,
                  e.source ASC,
                  src.docid ASC,
                  src.uri ASC
              ) AS rn
            FROM doc_edges e
            JOIN documents src ON src.id = e.src_doc_id AND src.active = 1
            JOIN documents dst ON dst.id = e.dst_doc_id AND dst.active = 1
            WHERE ${conditions.join(" AND ")}
          )
          SELECT *
          FROM ranked
          WHERE rn = 1
          ORDER BY edge_type ASC, source_uri ASC, source_docid ASC
          `
        )
        .all(...params);

      return ok(rows.map(mapDocEdgeRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get edge backlinks for document",
        cause
      );
    }
  }

  async queryGraphTraversal(
    rootDocumentId: number,
    options: GraphQueryOptions = {}
  ): Promise<StoreResult<GraphQueryTraversalRows>> {
    try {
      const db = this.ensureOpen();
      const direction = options.direction ?? "both";
      const maxDepth = Math.max(1, Math.min(options.maxDepth ?? 2, 6));
      const maxNodes = Math.max(1, Math.min(options.maxNodes ?? 100, 1_000));
      const frontierLimit = Math.max(
        1,
        Math.min(options.frontierLimit ?? 100, 1_000)
      );
      const visitedLimit = Math.max(
        1,
        Math.min(options.visitedLimit ?? 500, 5_000)
      );
      const edgeType = options.edgeType
        ? normalizeDocEdgeType(options.edgeType)
        : undefined;

      // Collection allowlist: every visited node must be in scope, so a
      // forbidden collection can never act as a traversal bridge. Names are
      // validated collection identifiers, inlined as quoted literals.
      const scopeCollections = options.collections
        ? [...new Set(options.collections)].filter((name) =>
            COLLECTION_IDENTIFIER.test(name)
          )
        : undefined;
      const nextDocScope = scopeCollections
        ? scopeCollections.length === 0
          ? " AND 0"
          : ` AND next_doc.collection IN (${scopeCollections
              .map((name) => `'${name}'`)
              .join(",")})`
        : "";

      const nodeLimit = Math.min(maxNodes, visitedLimit);
      const edgeTypeFilter = edgeType ? "AND e.edge_type = ?" : "";
      const edgeTypeFilterFor = (alias: string): string =>
        edgeType ? `AND ${alias}.edge_type = ?` : "";
      const candidateEdgeLimit = Math.min(frontierLimit * 4, 4_000);
      // Each level runs as its own statement over the previous frontier and
      // the visited set, passed as JSON. One statement chaining every level
      // as CTEs re-expands each earlier level at every reference, which
      // grows exponentially with depth: SQLite 3.54 refuses it from depth 3
      // ("nested too deep") and older versions fail at depth 6.
      const visitedIds = "SELECT doc_id FROM visited";
      const frontierJoinClause =
        direction === "out"
          ? "e.src_doc_id = prev.doc_id"
          : direction === "in"
            ? "e.dst_doc_id = prev.doc_id"
            : "(e.src_doc_id = prev.doc_id OR e.dst_doc_id = prev.doc_id)";
      const boundedEdgePredicate = (): string => {
        if (direction === "out") {
          return `
            e.id IN (
              SELECT edge_id
              FROM (
                SELECT
                  edge_id,
                  edge_type,
                  next_doc_id
                FROM (
                  SELECT
                    e2.id AS edge_id,
                    e2.edge_type,
                    e2.dst_doc_id AS next_doc_id,
                    row_number() OVER (
                      PARTITION BY e2.dst_doc_id
                      ORDER BY e2.edge_type ASC, e2.id ASC
                    ) AS next_rank
                  FROM doc_edges e2
                  JOIN documents next_doc ON next_doc.id = e2.dst_doc_id AND next_doc.active = 1${nextDocScope}
                  WHERE e2.src_doc_id = prev.doc_id
                    ${edgeTypeFilterFor("e2")}
                    AND instr(prev.path, printf(',%d,', e2.dst_doc_id)) = 0
                    AND e2.dst_doc_id NOT IN (${visitedIds})
                )
                WHERE next_rank = 1
                ORDER BY edge_type ASC, next_doc_id ASC, edge_id ASC
                LIMIT ?
              )
            )`;
        }
        if (direction === "in") {
          return `
            e.id IN (
              SELECT edge_id
              FROM (
                SELECT
                  edge_id,
                  edge_type,
                  next_doc_id
                FROM (
                  SELECT
                    e2.id AS edge_id,
                    e2.edge_type,
                    e2.src_doc_id AS next_doc_id,
                    row_number() OVER (
                      PARTITION BY e2.src_doc_id
                      ORDER BY e2.edge_type ASC, e2.id ASC
                    ) AS next_rank
                  FROM doc_edges e2
                  JOIN documents next_doc ON next_doc.id = e2.src_doc_id AND next_doc.active = 1${nextDocScope}
                  WHERE e2.dst_doc_id = prev.doc_id
                    ${edgeTypeFilterFor("e2")}
                    AND instr(prev.path, printf(',%d,', e2.src_doc_id)) = 0
                    AND e2.src_doc_id NOT IN (${visitedIds})
                )
                WHERE next_rank = 1
                ORDER BY edge_type ASC, next_doc_id ASC, edge_id ASC
                LIMIT ?
              )
            )`;
        }
        return `
          (
            e.id IN (
              SELECT edge_id
              FROM (
                SELECT
                  edge_id,
                  edge_type,
                  next_doc_id
                FROM (
                  SELECT
                    e2.id AS edge_id,
                    e2.edge_type,
                    e2.dst_doc_id AS next_doc_id,
                    row_number() OVER (
                      PARTITION BY e2.dst_doc_id
                      ORDER BY e2.edge_type ASC, e2.id ASC
                    ) AS next_rank
                  FROM doc_edges e2
                  JOIN documents next_doc ON next_doc.id = e2.dst_doc_id AND next_doc.active = 1${nextDocScope}
                  WHERE e2.src_doc_id = prev.doc_id
                    ${edgeTypeFilterFor("e2")}
                    AND instr(prev.path, printf(',%d,', e2.dst_doc_id)) = 0
                    AND e2.dst_doc_id NOT IN (${visitedIds})
                )
                WHERE next_rank = 1
                ORDER BY edge_type ASC, next_doc_id ASC, edge_id ASC
                LIMIT ?
              )
            )
            OR e.id IN (
              SELECT edge_id
              FROM (
                SELECT
                  edge_id,
                  edge_type,
                  next_doc_id
                FROM (
                  SELECT
                    e3.id AS edge_id,
                    e3.edge_type,
                    e3.src_doc_id AS next_doc_id,
                    row_number() OVER (
                      PARTITION BY e3.src_doc_id
                      ORDER BY e3.edge_type ASC, e3.id ASC
                    ) AS next_rank
                  FROM doc_edges e3
                  JOIN documents next_doc ON next_doc.id = e3.src_doc_id AND next_doc.active = 1${nextDocScope}
                  WHERE e3.dst_doc_id = prev.doc_id
                    ${edgeTypeFilterFor("e3")}
                    AND instr(prev.path, printf(',%d,', e3.src_doc_id)) = 0
                    AND e3.src_doc_id NOT IN (${visitedIds})
                )
                WHERE next_rank = 1
                ORDER BY edge_type ASC, next_doc_id ASC, edge_id ASC
                LIMIT ?
              )
            )
          )`;
      };
      const nextExpr =
        "CASE WHEN e.src_doc_id = prev.doc_id THEN e.dst_doc_id ELSE e.src_doc_id END";
      const levelParams: (number | string)[] = [];
      if (direction === "both") {
        if (edgeType) {
          levelParams.push(edgeType);
        }
        levelParams.push(candidateEdgeLimit);
      }
      if (edgeType) {
        levelParams.push(edgeType);
      }
      levelParams.push(candidateEdgeLimit);
      if (edgeType) {
        levelParams.push(edgeType);
      }
      levelParams.push(
        frontierLimit,
        frontierLimit,
        visitedLimit,
        frontierLimit
      );

      const levelQuery = (depth: number) =>
        db.query<
          {
            candidate_count: number;
            has_candidates: number;
            expansion_overflow: number;
            doc_id: number | null;
            depth: number | null;
            path: string | null;
            sort_key: string | null;
          },
          (number | string)[]
        >(`
        WITH
        prev(doc_id, path) AS (
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
          FROM json_each(?)
        ),
        visited(doc_id) AS (
          SELECT value FROM json_each(?)
        ),
        raw AS (
          SELECT
            prev.doc_id AS from_doc_id,
            ${nextExpr} AS doc_id,
            ${depth} AS depth,
            prev.path || ${nextExpr} || ',' AS path,
            printf('%06d|%s|%012d', ${depth}, e.edge_type, ${nextExpr}) AS sort_key,
            e.src_doc_id,
            e.dst_doc_id,
            e.edge_type,
            row_number() OVER (
              PARTITION BY prev.doc_id, e.src_doc_id, e.dst_doc_id, e.edge_type
              ORDER BY
                CASE e.confidence
                  WHEN 'manual' THEN 1
                  WHEN 'configured' THEN 2
                  WHEN 'parsed' THEN 3
                  WHEN 'inferred' THEN 4
                  ELSE 5
                END,
                e.source ASC,
                src.docid ASC,
                dst.docid ASC
            ) AS dedup_rank
          FROM prev
          JOIN doc_edges e ON ${frontierJoinClause}
            AND ${boundedEdgePredicate()}
          JOIN documents src ON src.id = e.src_doc_id AND src.active = 1
          JOIN documents dst ON dst.id = e.dst_doc_id AND dst.active = 1
          WHERE 1 = 1
            ${edgeTypeFilter}
            AND instr(prev.path, printf(',%d,', ${nextExpr})) = 0
            AND ${nextExpr} NOT IN (${visitedIds})
        ),
        deduped AS (
          SELECT *
          FROM raw
          WHERE dedup_rank = 1
        ),
        node_deduped AS (
          SELECT
            from_doc_id,
            doc_id,
            depth,
            min(path) AS path,
            min(sort_key) AS sort_key
          FROM deduped
          GROUP BY from_doc_id, doc_id, depth
        ),
        ranked AS (
          SELECT
            *,
            row_number() OVER (
              PARTITION BY from_doc_id
              ORDER BY sort_key ASC, doc_id ASC
            ) AS expansion_rank
          FROM node_deduped
        ),
        candidates AS (
          SELECT doc_id, depth, min(path) AS path, min(sort_key) AS sort_key
          FROM ranked
          WHERE expansion_rank <= ?
          GROUP BY doc_id, depth
        ),
        frontier AS (
          SELECT doc_id, depth, path, sort_key
          FROM (
            SELECT
              doc_id,
              depth,
              path,
              sort_key,
              row_number() OVER (ORDER BY sort_key ASC, doc_id ASC) AS depth_rank
            FROM candidates
          )
          WHERE depth_rank <= ?
            AND depth_rank <= ? - (SELECT count(*) FROM visited)
        )
        SELECT
          stats.candidate_count,
          stats.has_candidates,
          stats.expansion_overflow,
          frontier.doc_id,
          frontier.depth,
          frontier.path,
          frontier.sort_key
        FROM (
          SELECT
            (SELECT count(*) FROM candidates) AS candidate_count,
            EXISTS (SELECT 1 FROM ranked) AS has_candidates,
            EXISTS (SELECT 1 FROM ranked WHERE expansion_rank > ?) AS expansion_overflow
        ) stats
        LEFT JOIN frontier ON 1
        ORDER BY frontier.sort_key ASC, frontier.doc_id ASC`);

      // Walk level by level; the extra level past maxDepth only reports
      // whether the depth cap cut anything off.
      type FrontierRow = {
        doc_id: number;
        depth: number;
        path: string;
        sort_key: string;
      };
      let previous: FrontierRow[] = [
        {
          doc_id: rootDocumentId,
          depth: 0,
          path: `,${rootDocumentId},`,
          sort_key: "",
        },
      ];
      const walked: FrontierRow[] = [...previous];
      const visited = new Set([rootDocumentId]);
      let visitedOverflow = false;
      let frontierOverflow = false;
      let depthOverflow = false;
      for (
        let depth = 1;
        previous.length > 0 && depth <= maxDepth + 1;
        depth += 1
      ) {
        const rows = levelQuery(depth).all(
          JSON.stringify(previous.map((row) => [row.doc_id, row.path])),
          JSON.stringify([...visited]),
          ...levelParams
        );
        const stats = rows[0];
        if (depth > maxDepth) {
          depthOverflow = Boolean(stats?.has_candidates);
          break;
        }
        const candidateCount = stats?.candidate_count ?? 0;
        if (
          candidateCount > 0 &&
          candidateCount > visitedLimit - visited.size
        ) {
          visitedOverflow = true;
        }
        if (
          (candidateCount > 0 && candidateCount > frontierLimit) ||
          stats?.expansion_overflow
        ) {
          frontierOverflow = true;
        }
        previous = rows.flatMap((row) =>
          row.doc_id === null
            ? []
            : [
                {
                  doc_id: row.doc_id,
                  depth: row.depth ?? depth,
                  path: row.path ?? "",
                  sort_key: row.sort_key ?? "",
                },
              ]
        );
        for (const row of previous) {
          visited.add(row.doc_id);
          walked.push(row);
        }
      }

      const returnedEdgeDirectionClause =
        direction === "out"
          ? "AND ns.depth < nt.depth"
          : direction === "in"
            ? "AND ns.depth > nt.depth"
            : "";
      const walkedJson = JSON.stringify(
        walked.map((row) => [row.doc_id, row.depth, row.sort_key])
      );
      const nodeDepthCte = `
        node_depth AS (
          SELECT
            json_extract(value, '$[0]') AS doc_id,
            min(json_extract(value, '$[1]')) AS depth,
            min(json_extract(value, '$[2]')) AS sort_key
          FROM json_each(?)
          GROUP BY 1
        )`;

      const nodeRows = db
        .query<
          DbDocumentRow & {
            depth: number;
            global_rank: number;
            total_count: number;
          },
          (number | string)[]
        >(
          `WITH ${nodeDepthCte},
           ranked_nodes AS (
             SELECT
               d.*,
               nd.depth,
               row_number() OVER (ORDER BY nd.depth ASC, nd.sort_key ASC, d.id ASC) AS global_rank,
               count(*) OVER () AS total_count
             FROM node_depth nd
             JOIN documents d ON d.id = nd.doc_id AND d.active = 1
           )
           SELECT *
           FROM ranked_nodes
           WHERE global_rank <= ?
           ORDER BY depth ASC, uri ASC, docid ASC
           LIMIT ?`
        )
        .all(walkedJson, nodeLimit + 1, nodeLimit + 1);

      const returnedNodeRows = nodeRows.slice(0, nodeLimit);
      const returnedIds = new Set(returnedNodeRows.map((row) => row.id));
      const totalNodes = nodeRows[0]?.total_count ?? 0;
      const warnings: string[] = [];
      let truncated = false;
      if (totalNodes > maxNodes) {
        truncated = true;
        warnings.push("maxNodes reached");
      }
      if (totalNodes > visitedLimit || visitedOverflow) {
        truncated = true;
        warnings.push("visitedLimit reached");
      }
      if (frontierOverflow) {
        truncated = true;
        warnings.push("frontierLimit reached");
      }

      const edgeRows = db
        .query<DbDocEdgeRow & { traversal_depth: number }, (number | string)[]>(
          `WITH ${nodeDepthCte},
           returned_edges AS (
           SELECT
             e.src_doc_id,
             src.docid AS source_docid,
             src.uri AS source_uri,
             src.title AS source_title,
             e.dst_doc_id,
             dst.docid AS target_docid,
             dst.uri AS target_uri,
             dst.title AS target_title,
             e.edge_type,
             e.confidence,
             e.source,
             CASE
               WHEN ns.depth >= nt.depth THEN ns.depth
               ELSE nt.depth
             END AS traversal_depth,
             row_number() OVER (
               PARTITION BY e.src_doc_id, e.dst_doc_id, e.edge_type
               ORDER BY
                 CASE e.confidence
                   WHEN 'manual' THEN 1
                   WHEN 'configured' THEN 2
                   WHEN 'parsed' THEN 3
                   WHEN 'inferred' THEN 4
                   ELSE 5
                 END,
                 e.source ASC,
                 src.docid ASC,
                 dst.docid ASC
             ) AS dedup_rank
           FROM doc_edges e
           JOIN node_depth ns ON ns.doc_id = e.src_doc_id
           JOIN node_depth nt ON nt.doc_id = e.dst_doc_id
           JOIN documents src ON src.id = e.src_doc_id AND src.active = 1
           JOIN documents dst ON dst.id = e.dst_doc_id AND dst.active = 1
           WHERE ns.doc_id IN (${[...returnedIds].map(() => "?").join(",")})
             AND nt.doc_id IN (${[...returnedIds].map(() => "?").join(",")})
             ${edgeTypeFilter}
             ${returnedEdgeDirectionClause}
           )
           SELECT *
           FROM returned_edges
           WHERE dedup_rank = 1
           ORDER BY traversal_depth ASC, edge_type ASC, source_docid ASC, target_docid ASC`
        )
        .all(
          walkedJson,
          ...returnedIds,
          ...returnedIds,
          ...(edgeType ? [edgeType] : [])
        );

      if (depthOverflow) {
        truncated = true;
        warnings.push("maxDepth reached");
      }

      return ok({
        nodes: returnedNodeRows.map((row) => ({
          doc: mapDocumentRow(row),
          depth: row.depth,
        })),
        edges: edgeRows.map((row) => ({
          edge: mapDocEdgeRow(row),
          depth: row.traversal_depth,
        })),
        truncated,
        warnings: [...new Set(warnings)],
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to run graph traversal",
        cause
      );
    }
  }

  async backfillDocEdges(
    sourceDocumentIds?: number[]
  ): Promise<StoreResult<{ inserted: number }>> {
    try {
      const db = this.ensureOpen();
      const sourceIds = sourceDocumentIds
        ? [...new Set(sourceDocumentIds)].filter((id) => id > 0)
        : undefined;
      if (sourceIds?.length === 0) {
        return ok({ inserted: 0 });
      }
      const sourceFilter = sourceIds
        ? "AND src.id IN (SELECT value FROM json_each(?))"
        : "";
      const params = sourceIds ? [JSON.stringify(sourceIds)] : [];
      const inserted = db.transaction(() => {
        // Wiki edges use the shared (workspace-aware) resolver in batches;
        // tied workspace links are audit-only and never become edges.
        const wikiRows = db
          .query<
            {
              source_id: number;
              source_collection: string;
              source_rel_path: string;
              target_ref_norm: string;
              target_collection: string | null;
            },
            string[]
          >(`
          SELECT src.id AS source_id, src.collection AS source_collection,
            src.rel_path AS source_rel_path, dl.target_ref_norm,
            dl.target_collection
          FROM documents src JOIN doc_links dl ON dl.source_doc_id = src.id
          WHERE src.active = 1 AND dl.link_type = 'wiki'
          ${sourceFilter}
          ORDER BY src.id, dl.id
        `)
          .all(...params);
        const wikiResolutions = resolveGraphLinkTargets(
          db,
          wikiRows.map((row) => ({
            targetRefNorm: row.target_ref_norm,
            targetCollection: row.target_collection ?? row.source_collection,
            linkType: "wiki" as const,
            source: linkSourceIdentity(row),
          }))
        );
        const wikiKeys = new Set<string>();
        const wiki: DesiredGraphEdge[] = [];
        for (const [index, row] of wikiRows.entries()) {
          const resolution = wikiResolutions[index];
          if (!isTraversableResolution(resolution)) continue;
          const key = `${row.source_id}:${resolution.targetId}`;
          if (wikiKeys.has(key)) continue;
          wikiKeys.add(key);
          wiki.push({
            sourceId: row.source_id,
            targetId: resolution.targetId,
            edgeType: "mentions",
            confidence: "parsed",
            source: "wikilink",
          });
        }
        const markdown = db
          .query<DesiredGraphEdge, string[]>(`
          SELECT DISTINCT src.id AS sourceId, tgt.id AS targetId,
            'related_to' AS edgeType, 'parsed' AS confidence, 'markdown-link' AS source
          FROM documents src JOIN doc_links dl ON dl.source_doc_id = src.id
          JOIN documents tgt ON tgt.active = 1
            AND tgt.collection = COALESCE(dl.target_collection, src.collection)
            AND tgt.rel_path = dl.target_ref_norm
          WHERE src.active = 1 AND dl.link_type = 'markdown' ${sourceFilter}
        `)
          .all(...params);
        return applyGraphEdges(
          db,
          [...wiki, ...markdown],
          ["wikilink", "markdown-link"],
          sourceIds
        );
      })();
      return ok({ inserted });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to backfill document edges",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Graph
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Seed-scoped one-hop neighbors for query-time graph expansion.
   * Does not rebuild the full collection graph or similarity edges.
   */
  async getGraphNeighborsForSeeds(
    options: GetGraphNeighborsOptions
  ): Promise<StoreResult<GraphNeighborsResult>> {
    try {
      const db = this.ensureOpen();
      return ok(queryGraphNeighborsForSeeds(db, options));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get seed graph neighbors",
        cause
      );
    }
  }

  async getGraph(options?: GetGraphOptions): Promise<StoreResult<GraphResult>> {
    try {
      const db = this.ensureOpen();

      // Apply defaults
      const collection = options?.collection ?? null;
      // Clamp all limits defensively (store is last line of defense)
      const limitNodes = Math.max(
        1,
        Math.min(5000, options?.limitNodes ?? 2000)
      );
      const limitEdges = Math.max(
        1,
        Math.min(50000, options?.limitEdges ?? 10000)
      );
      const includeSimilar = options?.includeSimilar ?? false;
      const threshold = Math.max(0, Math.min(1, options?.threshold ?? 0.7));
      const linkedOnly = options?.linkedOnly ?? true;
      const similarTopK = Math.max(1, Math.min(20, options?.similarTopK ?? 5));

      const warnings: string[] = [];

      // Always report sqlite-vec availability (not just when similarity
      // requested); this connection loads it on first use.
      let similarAvailable = hasSqliteVec(db);
      if (!similarAvailable && (await loadSqliteVec(db))) {
        similarAvailable = hasSqliteVec(db);
      }

      interface ResolvedEdgeRow {
        source_id: number;
        source_docid: string;
        target_id: number;
        target_docid: string;
        link_type: "wiki" | "markdown";
        match_rank: number | null;
        match_count: number | null;
        reason?: string;
      }

      interface GraphLinkResolutionRow {
        source_id: number;
        source_docid: string;
        source_collection: string;
        source_rel_path: string;
        target_ref_norm: string;
        target_collection: string | null;
        link_type: "wiki" | "markdown";
      }

      interface NodeMetaRow {
        id: number;
        docid: string;
        uri: string;
        title: string | null;
        collection: string;
        rel_path: string;
      }

      const linkParams: string[] = [];
      let sourceCollectionClause = "";
      if (collection) {
        sourceCollectionClause = "AND src.collection = ?";
        linkParams.push(collection);
      }

      const graphLinkRows = db
        .query<GraphLinkResolutionRow, string[]>(
          `
        SELECT
          src.id as source_id,
          src.docid as source_docid,
          src.collection as source_collection,
          src.rel_path as source_rel_path,
          dl.target_ref_norm,
          dl.target_collection,
          dl.link_type
        FROM documents src
        JOIN doc_links dl ON dl.source_doc_id = src.id
        WHERE src.active = 1
          ${sourceCollectionClause}
        ORDER BY src.id ASC, dl.id ASC
      `
        )
        .all(...linkParams);
      const resolutions = resolveGraphLinkTargets(
        db,
        graphLinkRows.map((row) => ({
          targetRefNorm: row.target_ref_norm,
          targetCollection: row.target_collection ?? row.source_collection,
          linkType: row.link_type,
          source: linkSourceIdentity(row),
        }))
      );
      const resolvedEdgeRows: ResolvedEdgeRow[] = [];
      const unresolvedByType: Record<"wiki" | "markdown", number> = {
        wiki: 0,
        markdown: 0,
      };
      for (const [index, row] of graphLinkRows.entries()) {
        const resolution = resolutions[index];
        if (!isTraversableResolution(resolution)) {
          unresolvedByType[row.link_type] += 1;
          continue;
        }
        // Scope uses the resolved target identity, not the declared prefix.
        const targetCollection =
          resolution.targetCollection ??
          row.target_collection ??
          row.source_collection;
        if (collection && targetCollection !== collection) continue;
        resolvedEdgeRows.push({
          source_id: row.source_id,
          source_docid: row.source_docid,
          target_id: resolution.targetId,
          target_docid: resolution.targetDocid,
          link_type: row.link_type,
          match_rank: resolution.matchRank,
          match_count: resolution.matchCount,
          reason: resolution.reason,
        });
      }
      resolvedEdgeRows.sort(
        (left, right) =>
          left.source_id - right.source_id ||
          left.target_id - right.target_id ||
          left.link_type.localeCompare(right.link_type)
      );
      const totalEdgesUnresolved =
        unresolvedByType.wiki + unresolvedByType.markdown;

      const outNeighbors = new Map<number, Set<number>>();
      const inNeighbors = new Map<number, Set<number>>();
      const connectedNodeIds = new Set<number>();

      for (const row of resolvedEdgeRows) {
        connectedNodeIds.add(row.source_id);
        connectedNodeIds.add(row.target_id);

        const sourceSet = outNeighbors.get(row.source_id) ?? new Set<number>();
        sourceSet.add(row.target_id);
        outNeighbors.set(row.source_id, sourceSet);

        const targetSet = inNeighbors.get(row.target_id) ?? new Set<number>();
        targetSet.add(row.source_id);
        inNeighbors.set(row.target_id, targetSet);
      }

      const connectedIdList = [...connectedNodeIds].sort((a, b) => a - b);
      const connectedIdsJson =
        connectedIdList.length > 0 ? JSON.stringify(connectedIdList) : null;
      const connectedMetaMap = new Map<number, NodeMetaRow>();
      if (connectedIdsJson) {
        const connectedRows = db
          .query<NodeMetaRow, [string]>(
            `SELECT id, docid, uri, title, collection, rel_path
             FROM documents
             WHERE id IN (SELECT value FROM json_each(?))`
          )
          .all(connectedIdsJson);
        for (const row of connectedRows) {
          connectedMetaMap.set(row.id, row);
        }
      }

      const connectedNodes = connectedIdList
        .map((id) => {
          const meta = connectedMetaMap.get(id);
          if (!meta) {
            return null;
          }
          return {
            ...meta,
            degree:
              (outNeighbors.get(id)?.size ?? 0) +
              (inNeighbors.get(id)?.size ?? 0),
          };
        })
        .filter((row): row is NodeMetaRow & { degree: number } => row !== null)
        .sort((a, b) => b.degree - a.degree || a.id - b.id);

      const toReportNode = (
        row: NodeMetaRow & { degree: number }
      ): GraphReportNode => ({
        id: row.docid,
        uri: row.uri,
        title: row.title,
        collection: row.collection,
        relPath: row.rel_path,
        degree: row.degree,
      });

      const isolatedBaseParams: (string | number)[] = [];
      const isolatedBaseConditions = ["active = 1"];
      if (collection) {
        isolatedBaseConditions.push("collection = ?");
        isolatedBaseParams.push(collection);
      }
      if (connectedIdsJson) {
        isolatedBaseConditions.push(
          "id NOT IN (SELECT value FROM json_each(?))"
        );
        isolatedBaseParams.push(connectedIdsJson);
      }
      const isolatedWhereClause = isolatedBaseConditions.join(" AND ");
      const isolatedCountRow = db
        .query<{ cnt: number }, (string | number)[]>(
          `SELECT COUNT(*) as cnt FROM documents WHERE ${isolatedWhereClause}`
        )
        .get(...isolatedBaseParams);
      const isolatedTotal = isolatedCountRow?.cnt ?? 0;
      const isolatedExampleRows = db
        .query<NodeMetaRow, (string | number)[]>(
          `SELECT id, docid, uri, title, collection, rel_path
           FROM documents
           WHERE ${isolatedWhereClause}
           ORDER BY id ASC
           LIMIT 10`
        )
        .all(...isolatedBaseParams)
        .map((row) => ({ ...row, degree: 0 }));

      let totalNodes = linkedOnly ? connectedNodes.length : 0;
      if (!linkedOnly) {
        const countParams: string[] = [];
        let countClause = "";
        if (collection) {
          countClause = "WHERE active = 1 AND collection = ?";
          countParams.push(collection);
        } else {
          countClause = "WHERE active = 1";
        }
        const countRow = db
          .query<{ cnt: number }, string[]>(
            `SELECT COUNT(*) as cnt FROM documents ${countClause}`
          )
          .get(...countParams);
        totalNodes = countRow?.cnt ?? connectedNodes.length;
      }

      const selectedNodeRows = [...connectedNodes];
      if (!linkedOnly && selectedNodeRows.length < limitNodes) {
        const remaining = limitNodes - selectedNodeRows.length;
        const excluded = selectedNodeRows.map((row) => row.id);
        const isolatedParams: (string | number)[] = [];
        const conditions = ["active = 1"];
        if (collection) {
          conditions.push("collection = ?");
          isolatedParams.push(collection);
        }
        if (excluded.length > 0) {
          conditions.push("id NOT IN (SELECT value FROM json_each(?))");
          isolatedParams.push(JSON.stringify(excluded));
        }
        isolatedParams.push(remaining);

        const isolatedRows = db
          .query<NodeMetaRow, (string | number)[]>(
            `SELECT id, docid, uri, title, collection, rel_path
             FROM documents
             WHERE ${conditions.join(" AND ")}
             ORDER BY id ASC
             LIMIT ?`
          )
          .all(...isolatedParams)
          .map((row) => ({ ...row, degree: 0 }));
        selectedNodeRows.push(...isolatedRows);
      }

      const nodes = selectedNodeRows.slice(0, limitNodes).map((row) => ({
        id: row.docid,
        uri: row.uri,
        title: row.title,
        collection: row.collection,
        relPath: row.rel_path,
        degree: row.degree,
      }));

      const truncatedNodes = totalNodes > nodes.length;
      const selectedDocids = new Set(nodes.map((node) => node.id));
      const nodeDocids = new Set(nodes.map((node) => node.id));

      const edgeMap = new Map<
        string,
        {
          type: GraphLinkType;
          weight: number;
          confidence: GraphEdgeConfidence;
          audit: GraphEdgeAudit;
        }
      >();
      for (const row of resolvedEdgeRows) {
        if (
          !selectedDocids.has(row.source_docid) ||
          !selectedDocids.has(row.target_docid)
        ) {
          continue;
        }
        const key = `${row.source_docid}:${row.target_docid}:${row.link_type}`;
        const { confidence, audit } = classifyResolvedGraphEdge(
          row.link_type,
          row.match_rank,
          row.match_count,
          row.reason
        );
        const existing = edgeMap.get(key);
        if (existing) {
          existing.weight += 1;
          mergeGraphEdgeAudit(existing, confidence, audit);
        } else {
          edgeMap.set(key, {
            type: row.link_type,
            weight: 1,
            confidence,
            audit,
          });
        }
      }

      // Phase 3: Similarity edges (if requested)
      let similarTruncatedByComputeBudget = false;

      if (includeSimilar && nodeDocids.size > 0 && similarAvailable) {
        // Cap similarity work to avoid blocking the server event loop
        const SIMILARITY_NODE_CAP = 200;
        const nodesForSimilarity = [...nodeDocids].slice(
          0,
          SIMILARITY_NODE_CAP
        );
        if (nodeDocids.size > SIMILARITY_NODE_CAP) {
          similarTruncatedByComputeBudget = true;
          warnings.push(
            `Similarity capped at ${SIMILARITY_NODE_CAP} nodes (requested ${nodeDocids.size})`
          );
        }

        const embedModel = options?.embedModel;
        if (embedModel) {
          const similarityEdges = storedSimilarityEdges(
            db,
            embedModel,
            nodesForSimilarity,
            threshold,
            similarTopK
          );
          if (similarityEdges === null) {
            warnings.push(
              "Similarity query failed; similarity edges are unavailable"
            );
          } else if (similarityEdges.embeddedNodes === 0) {
            warnings.push("Similarity unavailable: no embedded nodes in graph");
          } else {
            for (const edge of similarityEdges.edges) {
              // Canonicalize by lexicographic order (undirected edge)
              const [a, b] =
                edge.source < edge.target
                  ? [edge.source, edge.target]
                  : [edge.target, edge.source];
              const key = `${a}:${b}:similar`;

              // Keep max score
              const existing = edgeMap.get(key);
              if (!existing || edge.score > existing.weight) {
                edgeMap.set(key, {
                  type: "similar",
                  weight: edge.score,
                  confidence: "similarity",
                  audit: { resolution: "similarity", score: edge.score },
                });
              }
            }
          }
        } else {
          warnings.push(
            "Similarity unavailable: no embedding model configured"
          );
        }
      } else if (includeSimilar && !similarAvailable) {
        warnings.push("Similarity edges unavailable: sqlite-vec not loaded");
      }

      // Convert edge map to array, apply limit
      const allEdges = [...edgeMap.entries()].map(([key, val]) => {
        const parts = key.split(":");
        return {
          source: parts[0] ?? "",
          target: parts[1] ?? "",
          type: val.type,
          weight: val.weight,
          confidence: val.confidence,
          audit: val.audit,
        };
      });

      const edgeTypes: Record<GraphLinkType, number> = {
        wiki: 0,
        markdown: 0,
        similar: 0,
      };
      for (const edge of allEdges) {
        edgeTypes[edge.type] += 1;
      }
      const edgeConfidence: Record<GraphEdgeConfidence, number> = {
        explicit: 0,
        inferred: 0,
        ambiguous: 0,
        similarity: 0,
      };
      for (const edge of allEdges) {
        edgeConfidence[edge.confidence] += 1;
      }

      const communityAnalysis = analyzeGraphCommunities(nodes, allEdges);
      warnings.push(...communityAnalysis.warnings);
      const nodesWithCommunities = nodes.map((node) => {
        const communityId = communityAnalysis.assignments[node.id];
        return communityId ? { ...node, communityId } : node;
      });
      const communityByNodeId = new Map(
        Object.entries(communityAnalysis.assignments)
      );

      const truncatedEdges = allEdges.length > limitEdges;
      const links = allEdges.slice(0, limitEdges);

      // Add truncation warnings
      if (truncatedNodes) {
        warnings.push(`Nodes truncated: ${totalNodes} → ${limitNodes}`);
      }
      if (truncatedEdges) {
        warnings.push(`Edges truncated: ${allEdges.length} → ${limitEdges}`);
      }

      return ok({
        nodes: nodesWithCommunities,
        links,
        report: {
          hubs: connectedNodes.slice(0, 10).map((node) => ({
            ...toReportNode(node),
            communityId: communityByNodeId.get(node.docid),
          })),
          bridgeCandidates: connectedNodes
            .filter(
              (row) =>
                (inNeighbors.get(row.id)?.size ?? 0) > 0 &&
                (outNeighbors.get(row.id)?.size ?? 0) > 0
            )
            .slice(0, 10)
            .map((node) => ({
              ...toReportNode(node),
              communityId: communityByNodeId.get(node.docid),
            })),
          isolated: {
            total: isolatedTotal,
            examples: isolatedExampleRows.map((node) => ({
              ...toReportNode(node),
              communityId: communityByNodeId.get(node.docid),
            })),
          },
          unresolvedLinks: {
            total: totalEdgesUnresolved,
            byType: unresolvedByType,
          },
          edgeTypes,
          edgeConfidence,
          audit: {
            inferredEdges: edgeConfidence.inferred,
            ambiguousEdges: edgeConfidence.ambiguous,
            similarityEdges: edgeConfidence.similarity,
          },
          communities: {
            total: communityAnalysis.total,
            algorithm: communityAnalysis.algorithm,
            skipped: communityAnalysis.skipped,
            assignments: communityAnalysis.assignments,
            top: communityAnalysis.communities,
          },
        },
        meta: {
          collection,
          nodeLimit: limitNodes,
          edgeLimit: limitEdges,
          totalNodes,
          // totalEdges = collapsed edge count within selected nodes (matches allEdges)
          totalEdges: allEdges.length,
          totalEdgesUnresolved,
          returnedNodes: nodesWithCommunities.length,
          returnedEdges: links.length,
          truncated: truncatedNodes || truncatedEdges,
          linkedOnly,
          includedSimilar: includeSimilar && similarAvailable,
          similarAvailable,
          similarTopK,
          similarTruncatedByComputeBudget,
          warnings,
        },
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get graph",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Status
  // ─────────────────────────────────────────────────────────────────────────

  async getStatus(options?: {
    embedModel?: string;
    embedFingerprint?: string;
    chunking?: Partial<ChunkingParams>;
    configuredCollections?: readonly string[];
  }): Promise<StoreResult<IndexStatus>> {
    try {
      const db = this.ensureOpen();
      // JSON array of configured names, or null when the caller has no config
      // (every indexed collection is reported).
      const configuredJson = options?.configuredCollections
        ? JSON.stringify(options.configuredCollections)
        : null;
      const embedModel = options?.embedModel ?? null;
      const embedFingerprint =
        options?.embedFingerprint ??
        (embedModel ? getStoredEmbeddingFingerprint(db, embedModel) : null);

      const variantStatus = getVariantStatus(db, options);
      const vectorPartitions = listVectorPartitions(
        db,
        embedModel ?? undefined
      );

      // Get version
      const versionRow = db
        .query<{ value: string }, []>(
          "SELECT value FROM schema_meta WHERE key = 'version'"
        )
        .get();
      const version = versionRow?.value ?? "0";

      // Derive indexName from dbPath (basename without extension)
      const indexName = indexNameFromDbPath(this.dbPath) ?? "default";

      // Single pass over `documents` gathers per-collection counts, configured
      // totals, global lastUpdatedAt, and global typed-metadata coverage.
      interface DocumentAggregateRow {
        collection: string;
        total: number;
        active: number;
        errored: number;
        chunked: number;
        last_updated: string | null;
        meta_pending: number;
        meta_invalid: number;
      }
      const docAggregateRows = db
        .query<DocumentAggregateRow, []>(
          `
          SELECT
            collection,
            COUNT(*) AS total,
            SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN last_error_code IS NOT NULL THEN 1 ELSE 0 END) AS errored,
            SUM(CASE WHEN mirror_hash IS NOT NULL THEN 1 ELSE 0 END) AS chunked,
            strftime('%Y-%m-%dT%H:%M:%fZ', MAX(updated_at)) AS last_updated,
            SUM(CASE WHEN active = 1 AND mirror_hash IS NOT NULL AND (
              ingest_version IS NULL OR ingest_version < ${TYPED_METADATA_INGEST_VERSION}
              OR (typed_metadata IS NULL AND metadata_error IS NULL)
            ) THEN 1 ELSE 0 END) AS meta_pending,
            SUM(CASE WHEN active = 1 AND mirror_hash IS NOT NULL AND metadata_error IS NOT NULL
              THEN 1 ELSE 0 END) AS meta_invalid
          FROM documents
          GROUP BY collection
        `
        )
        .all();

      const configuredSet = options?.configuredCollections
        ? new Set(options.configuredCollections)
        : null;
      const docStatsByCollection = new Map<string, DocumentAggregateRow>();
      let totalDocuments = 0;
      let activeDocuments = 0;
      let lastUpdatedAt: string | null = null;
      let metaPending = 0;
      let metaInvalid = 0;
      for (const row of docAggregateRows) {
        docStatsByCollection.set(row.collection, row);
        if (!configuredSet || configuredSet.has(row.collection)) {
          totalDocuments += row.total;
          activeDocuments += row.active;
        }
        if (
          row.last_updated !== null &&
          (lastUpdatedAt === null || row.last_updated > lastUpdatedAt)
        ) {
          lastUpdatedAt = row.last_updated;
        }
        metaPending += row.meta_pending;
        metaInvalid += row.meta_invalid;
      }

      // Get collection metadata + chunk counts; skip legacy vector scans when
      // variantStatus is authoritative.
      interface CollectionStat {
        name: string;
        path: string;
        egress_policy: EgressPolicy;
        egress_policy_source: EgressPolicySource;
        workspace_root: string | null;
        workspace_source: LinkWorkspaceSource | null;
        chunk_count: number;
        embedded_count: number;
      }

      const collectionStats = variantStatus
        ? db
            .query<CollectionStat, [string | null, string | null]>(
              `
              WITH active_collection_mirrors AS (
                SELECT DISTINCT collection, mirror_hash
                FROM documents
                WHERE active = 1 AND mirror_hash IS NOT NULL
              ),
              collection_chunks AS (
                SELECT
                  acm.collection,
                  COUNT(*) AS chunk_count
                FROM active_collection_mirrors acm
                JOIN content_chunks cc ON cc.mirror_hash = acm.mirror_hash
                GROUP BY acm.collection
              )
              SELECT
                c.name,
                c.path,
                c.egress_policy,
                c.egress_policy_source,
                c.workspace_root,
                c.workspace_source,
                COALESCE(ch.chunk_count, 0) AS chunk_count,
                0 AS embedded_count
              FROM collections c
              LEFT JOIN collection_chunks ch ON ch.collection = c.name
              WHERE ? IS NULL OR c.name IN (SELECT value FROM json_each(?))
              ORDER BY c.name
            `
            )
            .all(configuredJson, configuredJson)
        : db
            .query<
              CollectionStat,
              [
                string | null,
                string | null,
                string | null,
                string | null,
                string | null,
              ]
            >(
              `
              WITH active_collection_mirrors AS (
                SELECT DISTINCT collection, mirror_hash
                FROM documents
                WHERE active = 1 AND mirror_hash IS NOT NULL
              ),
              matching_vectors AS (
                SELECT mirror_hash, seq, MAX(embedded_at) AS embedded_at
                FROM content_vectors
                WHERE (? IS NULL OR (
                  model = ? AND embed_fingerprint = ?
                ))
                GROUP BY mirror_hash, seq
              ),
              collection_chunks AS (
                SELECT
                  acm.collection,
                  COUNT(*) AS chunk_count,
                  SUM(CASE
                    WHEN mv.embedded_at >= cc.created_at THEN 1
                    ELSE 0
                  END) AS embedded_count
                FROM active_collection_mirrors acm
                JOIN content_chunks cc ON cc.mirror_hash = acm.mirror_hash
                LEFT JOIN matching_vectors mv
                  ON mv.mirror_hash = cc.mirror_hash AND mv.seq = cc.seq
                GROUP BY acm.collection
              )
              SELECT
                c.name,
                c.path,
                c.egress_policy,
                c.egress_policy_source,
                c.workspace_root,
                c.workspace_source,
                COALESCE(ch.chunk_count, 0) AS chunk_count,
                COALESCE(ch.embedded_count, 0) AS embedded_count
              FROM collections c
              LEFT JOIN collection_chunks ch ON ch.collection = c.name
              WHERE ? IS NULL OR c.name IN (SELECT value FROM json_each(?))
              ORDER BY c.name
            `
            )
            .all(
              embedModel,
              embedModel,
              embedFingerprint,
              configuredJson,
              configuredJson
            );

      // The legacy join yields one row per active canonical chunk, including
      // chunks with no fresh vector. Verified variants supply their own backlog.
      const { total: chunkCount, backlog: embeddingBacklog } = variantStatus
        ? {
            total:
              db
                .query<{ count: number }, [string | null, string | null]>(
                  `
                  SELECT COUNT(*) as count
                  FROM content_chunks
                  WHERE mirror_hash IN (
                    SELECT mirror_hash FROM documents
                    WHERE active = 1 AND mirror_hash IS NOT NULL
                      AND (? IS NULL OR collection IN (SELECT value FROM json_each(?)))
                  )
                `
                )
                .get(configuredJson, configuredJson)?.count ?? 0,
            backlog: variantStatus.backlog,
          }
        : (db
            .query<
              { total: number; backlog: number },
              [
                string | null,
                string | null,
                string | null,
                string | null,
                string | null,
              ]
            >(
              `
              WITH active_mirrors AS (
                SELECT DISTINCT mirror_hash
                FROM documents
                WHERE active = 1 AND mirror_hash IS NOT NULL
                  AND (? IS NULL OR collection IN (SELECT value FROM json_each(?)))
              ),
              matching_vectors AS (
                SELECT mirror_hash, seq, MAX(embedded_at) AS embedded_at
                FROM content_vectors
                WHERE (? IS NULL OR (
                  model = ? AND embed_fingerprint = ?
                ))
                GROUP BY mirror_hash, seq
              )
              SELECT COUNT(*) AS total,
                     COUNT(*) FILTER (WHERE mv.mirror_hash IS NULL) AS backlog
              FROM active_mirrors am
              JOIN content_chunks c ON c.mirror_hash = am.mirror_hash
              LEFT JOIN matching_vectors mv
                ON mv.mirror_hash = c.mirror_hash
                AND mv.seq = c.seq
                AND mv.embedded_at >= c.created_at
            `
            )
            .get(
              configuredJson,
              configuredJson,
              embedModel,
              embedModel,
              embedFingerprint
            ) ?? { total: 0, backlog: 0 });

      // Recent errors (last 24h)
      const recentErrorsRow = db
        .query<{ count: number }, []>(
          `
          SELECT COUNT(*) as count FROM ingest_errors
          WHERE occurred_at > datetime('now', '-1 day')
        `
        )
        .get();

      // Health check: no recent errors and DB is accessible
      const recentErrors = recentErrorsRow?.count ?? 0;
      const healthy = recentErrors === 0;

      return ok({
        typedMetadata: { pending: metaPending, invalid: metaInvalid },
        version,
        indexName,
        configPath: this.configPath,
        dbPath: this.dbPath,
        ftsTokenizer: this.ftsTokenizer,
        collections: collectionStats.map((s) => {
          const ds = docStatsByCollection.get(s.name);
          return {
            name: s.name,
            path: s.path,
            egressPolicy: s.egress_policy,
            egressPolicySource: s.egress_policy_source,
            workspaceRoot: s.workspace_root,
            workspaceSource: s.workspace_source ?? "none",
            totalDocuments: ds?.total ?? 0,
            activeDocuments: ds?.active ?? 0,
            errorDocuments: ds?.errored ?? 0,
            chunkedDocuments: ds?.chunked ?? 0,
            totalChunks: s.chunk_count,
            embeddedChunks: variantStatus
              ? (variantStatus.embeddedByCollection.get(s.name) ?? 0)
              : s.embedded_count,
          };
        }),
        ...(vectorPartitions.length
          ? {
              vectorPartitions,
              ...(embedModel
                ? { vectorRuntime: vectorRuntimeStatus(db, embedModel) }
                : {}),
            }
          : {}),
        totalDocuments,
        activeDocuments,
        totalChunks: chunkCount,
        embeddingBacklog,
        chunking: getChunkingStatus(db, options?.chunking),
        recentErrors,
        lastUpdatedAt,
        healthy,
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get status",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Errors
  // ─────────────────────────────────────────────────────────────────────────

  async recordError(error: IngestErrorInput): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();

      db.run(
        `INSERT INTO ingest_errors (collection, rel_path, code, message, details_json)
         VALUES (?, ?, ?, ?, ?)`,
        [
          error.collection,
          error.relPath,
          error.code,
          error.message,
          error.details ? JSON.stringify(error.details) : null,
        ]
      );

      return ok(undefined);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to record error",
        cause
      );
    }
  }

  async getRecentErrors(limit = 50): Promise<StoreResult<IngestErrorRow[]>> {
    try {
      const db = this.ensureOpen();

      const rows = db
        .query<DbIngestErrorRow, [number]>(
          "SELECT * FROM ingest_errors ORDER BY occurred_at DESC LIMIT ?"
        )
        .all(limit);

      return ok(rows.map(mapIngestErrorRow));
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to get recent errors",
        cause
      );
    }
  }

  async getRecentBudgetStops(
    codes: readonly string[],
    scanLimit = 100,
    maxStops = 10
  ): Promise<
    StoreResult<
      Array<{
        collection: string;
        relPath: string;
        code: string;
        message: string;
      }>
    >
  > {
    if (codes.length === 0 || scanLimit <= 0 || maxStops <= 0) {
      return ok([]);
    }
    try {
      const db = this.ensureOpen();
      const rows = db
        .query<
          {
            collection: string;
            rel_path: string;
            code: string;
            message: string;
          },
          [number, string, number]
        >(
          `WITH recent AS (
             SELECT
               collection,
               rel_path,
               occurred_at,
               code,
               message,
               ROW_NUMBER() OVER (
                 PARTITION BY collection, rel_path
                 ORDER BY occurred_at DESC, id DESC
               ) AS rn
             FROM (
               SELECT id, collection, rel_path, occurred_at, code, message
               FROM ingest_errors
               ORDER BY occurred_at DESC
               LIMIT ?
             )
           )
           SELECT r.collection, r.rel_path, r.code, r.message
           FROM recent r
           INNER JOIN documents d
             ON d.collection = r.collection
            AND d.rel_path = r.rel_path
           WHERE r.rn = 1
             AND r.code IN (SELECT value FROM json_each(?))
             AND d.active = 1
             AND d.last_error_code = r.code
           ORDER BY r.occurred_at DESC
           LIMIT ?`
        )
        .all(scanLimit, JSON.stringify(codes), maxStops);

      return ok(
        rows.map((row) => ({
          collection: row.collection,
          relPath: row.rel_path,
          code: row.code,
          message: row.message,
        }))
      );
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to get recent budget stops",
        cause
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────────────────────────────

  async cleanupOrphans(): Promise<StoreResult<CleanupStats>> {
    try {
      const db = this.ensureOpen();

      let orphanedContent = 0;
      let orphanedChunks = 0;
      let orphanedVectors = 0;
      let expiredCache = 0;

      const transaction = db.transaction(() => {
        // Delete content not referenced by any active document
        const contentResult = db.run(`
          DELETE FROM content WHERE mirror_hash NOT IN (
            SELECT DISTINCT mirror_hash FROM documents WHERE mirror_hash IS NOT NULL AND active = 1
          )
        `);
        orphanedContent = contentResult.changes;
        pruneChunkingMetadata(db);

        // Delete chunks for deleted content
        const chunksResult = db.run(`
          DELETE FROM content_chunks WHERE mirror_hash NOT IN (
            SELECT mirror_hash FROM content
          )
        `);
        orphanedChunks = chunksResult.changes;

        // Delete vectors for deleted chunks
        const vectorsResult = db.run(`
          DELETE FROM content_vectors WHERE (mirror_hash, seq) NOT IN (
            SELECT mirror_hash, seq FROM content_chunks
          )
        `);
        orphanedVectors = vectorsResult.changes;

        // Delete expired cache entries
        const cacheResult = db.run(`
          DELETE FROM llm_cache WHERE expires_at IS NOT NULL AND expires_at < datetime('now')
        `);
        expiredCache = cacheResult.changes;

        // Clean orphaned FTS entries (documents that no longer exist or are inactive)
        db.run(`
          DELETE FROM documents_fts WHERE rowid NOT IN (
            SELECT id FROM documents WHERE active = 1
          )
        `);
      });

      transaction();

      return ok({
        orphanedContent,
        orphanedChunks,
        orphanedVectors,
        expiredCache,
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to cleanup orphans",
        cause
      );
    }
  }

  async getLlmCache(key: string): Promise<StoreResult<string | null>> {
    try {
      const db = this.ensureOpen();
      const row = db
        .query<{ value: string }, [string]>(
          `SELECT value FROM llm_cache
           WHERE key = ? AND (expires_at IS NULL OR expires_at >= datetime('now'))`
        )
        .get(key);
      return ok(row?.value ?? null);
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to read LLM cache",
        cause
      );
    }
  }

  async setLlmCache(
    key: string,
    value: string,
    expiresAt?: string
  ): Promise<StoreResult<void>> {
    try {
      const db = this.ensureOpen();
      db.query<unknown, [string, string, string | null]>(
        `INSERT OR REPLACE INTO llm_cache (key, value, created_at, expires_at)
         VALUES (?, ?, datetime('now'), ?)`
      ).run(key, value, expiresAt ?? null);
      return ok(undefined);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      const rawCode =
        cause && typeof cause === "object" && "code" in cause
          ? (cause as { code?: unknown }).code
          : undefined;
      const code = typeof rawCode === "string" ? rawCode : "";
      if (
        code.includes("READONLY") ||
        code.includes("BUSY") ||
        code.includes("LOCKED") ||
        /readonly|locked|busy/i.test(message)
      ) {
        return ok(undefined);
      }
      return err(
        "QUERY_FAILED",
        cause instanceof Error ? cause.message : "Failed to write LLM cache",
        cause
      );
    }
  }

  async clearEmbeddingsForCollection(
    collection: string,
    options: { mode: "stale" | "all"; activeModel?: string }
  ): Promise<StoreResult<EmbeddingCleanupStats>> {
    try {
      const db = this.ensureOpen();
      const collectionName = collection.toLowerCase();

      if (options.mode === "stale" && !options.activeModel) {
        return err(
          "INVALID_INPUT",
          "activeModel is required for stale embedding cleanup"
        );
      }

      const filterSql = options.mode === "stale" ? "AND cv.model != ?" : "";
      const filterParams =
        options.mode === "stale" ? [options.activeModel ?? ""] : [];

      const deletableRows = db
        .query<{ mirror_hash: string; model: string; seq: number }, string[]>(
          `
          SELECT DISTINCT cv.mirror_hash, cv.seq, cv.model
          FROM content_vectors cv
          WHERE EXISTS (
            SELECT 1 FROM documents d
            WHERE d.collection = ?
              AND d.mirror_hash = cv.mirror_hash
          )
          ${filterSql}
          AND NOT EXISTS (
            SELECT 1 FROM documents d2
            WHERE d2.mirror_hash = cv.mirror_hash
              AND d2.collection != ?
              AND d2.active = 1
          )
        `
        )
        .all(collectionName, ...filterParams, collectionName);

      const protectedRow = db
        .query<{ count: number }, string[]>(
          `
          SELECT COUNT(*) as count
          FROM (
            SELECT DISTINCT cv.mirror_hash, cv.seq, cv.model
            FROM content_vectors cv
            WHERE EXISTS (
              SELECT 1 FROM documents d
              WHERE d.collection = ?
                AND d.mirror_hash = cv.mirror_hash
            )
            ${filterSql}
            AND EXISTS (
              SELECT 1 FROM documents d2
              WHERE d2.mirror_hash = cv.mirror_hash
                AND d2.collection != ?
                AND d2.active = 1
            )
          )
        `
        )
        .get(collectionName, ...filterParams, collectionName);

      const deletedModels = [...new Set(deletableRows.map((row) => row.model))];

      const transaction = db.transaction(() => {
        const deleteVectorStmt = db.prepare(
          `DELETE FROM content_vectors WHERE mirror_hash = ? AND seq = ? AND model = ?`
        );
        const vecDeleteStatements = new Map<
          string,
          ReturnType<typeof db.prepare> | null
        >();

        for (const row of deletableRows) {
          deleteVectorStmt.run(row.mirror_hash, row.seq, row.model);

          let deleteVecStmt = vecDeleteStatements.get(row.model);
          if (deleteVecStmt === undefined) {
            try {
              deleteVecStmt = db.prepare(
                `DELETE FROM ${modelTableName(row.model)} WHERE chunk_id = ?`
              );
            } catch {
              deleteVecStmt = null;
            }
            vecDeleteStatements.set(row.model, deleteVecStmt);
          }

          if (deleteVecStmt) {
            try {
              deleteVecStmt.run(`${row.mirror_hash}:${row.seq}`);
            } catch {
              // Best effort; a later vec sync/rebuild can recover.
            }
          }
        }
      });

      transaction();

      return ok({
        collection: collectionName,
        deletedVectors: deletableRows.length,
        deletedModels,
        mode: options.mode,
        protectedSharedVectors: protectedRow?.count ?? 0,
      });
    } catch (cause) {
      return err(
        "QUERY_FAILED",
        cause instanceof Error
          ? cause.message
          : "Failed to clear collection embeddings",
        cause
      );
    }
  }
}

/** Collection names as the config schema admits them (safe to inline). */
const COLLECTION_IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * Workspace columns on collection upsert. Nested vault prefixes are refreshed
 * by ingestion; they stay valid only while the collection's real root does.
 */
const COLLECTION_WORKSPACE_UPSERT_SET = `real_path = excluded.real_path,
  workspace_root = excluded.workspace_root,
  workspace_source = excluded.workspace_source,
  workspace_nested = CASE
    WHEN collections.real_path IS excluded.real_path
    THEN collections.workspace_nested
    ELSE NULL
  END,`;

// ─────────────────────────────────────────────────────────────────────────────
// DB Row Types (snake_case from SQLite)
// ─────────────────────────────────────────────────────────────────────────────

interface DbCollectionRow {
  name: string;
  path: string;
  pattern: string;
  include: string | null;
  exclude: string | null;
  update_cmd: string | null;
  language_hint: string | null;
  egress_policy: EgressPolicy;
  egress_policy_source: EgressPolicySource;
  real_path?: string | null;
  workspace_root?: string | null;
  workspace_source?: LinkWorkspaceSource | null;
  workspace_nested?: string | null;
  synced_at: string;
}

interface DbContextRow {
  scope_type: "global" | "collection" | "prefix";
  scope_key: string;
  text: string;
  synced_at: string;
}

interface DbDocumentRow {
  id: number;
  collection: string;
  rel_path: string;
  source_hash: string;
  source_mime: string;
  source_ext: string;
  source_size: number;
  source_mtime: string;
  source_ctime: string | null;
  docid: string;
  uri: string;
  title: string | null;
  mirror_hash: string | null;
  converter_id: string | null;
  converter_version: string | null;
  language_hint: string | null;
  content_type: string | null;
  content_type_source: string | null;
  categories: string | null;
  author: string | null;
  frontmatter_date: string | null;
  date_fields: string | null;
  typed_metadata: string | null;
  metadata_error: string | null;
  record_key: string | null;
  record_source_path: string | null;
  record_source_locator: string | null;
  record_metadata: string | null;
  record_anchors: string | null;
  record_adapter_fingerprint: string | null;
  content_type_rules_fingerprint: string | null;
  indexed_at: string | null;
  active: number;
  ingest_version: number | null;
  last_error_code: string | null;
  last_error_message: string | null;
  last_error_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DbDocEdgeRow {
  src_doc_id: number;
  source_docid: string;
  source_uri: string;
  source_title: string | null;
  dst_doc_id: number;
  target_docid: string;
  target_uri: string;
  target_title: string | null;
  edge_type: string;
  confidence: DocEdgeConfidence;
  source: DocEdgeSource;
}

interface DbChunkRow {
  mirror_hash: string;
  seq: number;
  pos: number;
  text: string;
  start_line: number;
  end_line: number;
  language: string | null;
  token_count: number | null;
  created_at: string;
}

interface DbIngestErrorRow {
  id: number;
  collection: string;
  rel_path: string;
  occurred_at: string;
  code: string;
  message: string;
  details_json: string | null;
}

// Row Mappers (snake_case -> camelCase)
// ─────────────────────────────────────────────────────────────────────────────

function parseWorkspaceNested(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function mapCollectionRow(row: DbCollectionRow): CollectionRow {
  return {
    name: row.name,
    path: row.path,
    pattern: row.pattern,
    include: row.include ? JSON.parse(row.include) : null,
    exclude: row.exclude ? JSON.parse(row.exclude) : null,
    updateCmd: row.update_cmd,
    languageHint: row.language_hint,
    egressPolicy: row.egress_policy,
    egressPolicySource: row.egress_policy_source,
    realPath: row.real_path ?? null,
    workspaceRoot: row.workspace_root ?? null,
    workspaceSource: row.workspace_source ?? "none",
    workspaceNested: parseWorkspaceNested(row.workspace_nested ?? null),
    syncedAt: row.synced_at,
  };
}

function mapContextRow(row: DbContextRow): ContextRow {
  return {
    scopeType: row.scope_type,
    scopeKey: row.scope_key,
    text: row.text,
    syncedAt: row.synced_at,
  };
}

function parseCategoriesJson(raw: string | null): string[] | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    return null;
  }
  return null;
}

function parseRecordMetadataJson(
  raw: string | null
): DocumentRow["recordMetadata"] {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as NonNullable<DocumentRow["recordMetadata"]>)
      : null;
  } catch {
    return null;
  }
}

function parseRecordAnchorsJson(
  raw: string | null
): DocumentRow["recordAnchors"] {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as NonNullable<DocumentRow["recordAnchors"]>)
      : null;
  } catch {
    return null;
  }
}

function mapDocumentRow(row: DbDocumentRow): DocumentRow {
  const categories = parseCategoriesJson(row.categories);
  let dateFields: Record<string, string> | null = null;
  if (row.date_fields) {
    try {
      const parsed = JSON.parse(row.date_fields);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const normalized: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === "string") {
            normalized[key] = value;
          }
        }
        if (Object.keys(normalized).length > 0) {
          dateFields = normalized;
        }
      }
    } catch {
      dateFields = null;
    }
  }

  return {
    id: row.id,
    collection: row.collection,
    relPath: row.rel_path,
    sourceHash: row.source_hash,
    sourceMime: row.source_mime,
    sourceExt: row.source_ext,
    sourceSize: row.source_size,
    sourceMtime: row.source_mtime,
    sourceCtime: row.source_ctime,
    docid: row.docid,
    uri: row.uri,
    title: row.title,
    mirrorHash: row.mirror_hash,
    converterId: row.converter_id,
    converterVersion: row.converter_version,
    languageHint: row.language_hint,
    contentType: row.content_type,
    contentTypeSource: row.content_type_source,
    categories,
    author: row.author,
    frontmatterDate: row.frontmatter_date,
    dateFields,
    typedMetadata: row.typed_metadata
      ? parseStoredTypedMetadata(row.typed_metadata)
      : null,
    metadataError: row.metadata_error,
    recordKey: row.record_key,
    recordSourcePath: row.record_source_path,
    recordSourceLocator: row.record_source_locator,
    recordMetadata: parseRecordMetadataJson(row.record_metadata),
    recordAnchors: parseRecordAnchorsJson(row.record_anchors),
    recordAdapterFingerprint: row.record_adapter_fingerprint,
    indexedAt: row.indexed_at,
    active: row.active === 1,
    ingestVersion: row.ingest_version,
    contentTypeRulesFingerprint: row.content_type_rules_fingerprint,
    lastErrorCode: row.last_error_code,
    lastErrorMessage: row.last_error_message,
    lastErrorAt: row.last_error_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocEdgeRow(row: DbDocEdgeRow): DocEdgeRow {
  return {
    sourceDocId: row.src_doc_id,
    sourceDocid: row.source_docid,
    sourceUri: row.source_uri,
    sourceTitle: row.source_title,
    targetDocId: row.dst_doc_id,
    targetDocid: row.target_docid,
    targetUri: row.target_uri,
    targetTitle: row.target_title,
    edgeType: row.edge_type,
    relationType: row.edge_type,
    confidence: row.confidence,
    edgeSource: row.source,
  };
}

function mapChunkRow(row: DbChunkRow): ChunkRow {
  return {
    mirrorHash: row.mirror_hash,
    seq: row.seq,
    pos: row.pos,
    text: row.text,
    startLine: row.start_line,
    endLine: row.end_line,
    language: row.language,
    tokenCount: row.token_count,
    createdAt: row.created_at,
  };
}

function mapIngestErrorRow(row: DbIngestErrorRow): IngestErrorRow {
  return {
    id: row.id,
    collection: row.collection,
    relPath: row.rel_path,
    occurredAt: row.occurred_at,
    code: row.code,
    message: row.message,
    detailsJson: row.details_json,
  };
}
