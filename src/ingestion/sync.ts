// node:fs/promises for realpath/stat (no Bun equivalent for canonical paths or file stats)
import { realpath, stat } from "node:fs/promises";
/**
 * Sync service - orchestrates file ingestion.
 * Walks collections, converts files, chunks content, updates store.
 *
 * @module src/ingestion/sync
 */
// node:path for join (no Bun path utils)
import { isAbsolute, join, relative, sep } from "node:path";

import type { Collection } from "../config/types";
import type {
  DocumentInput,
  DocumentRow,
  IngestErrorInput,
  StorePort,
  StoreResult,
} from "../store/types";
import type {
  ChunkerPort,
  CollectionSyncResult,
  FileSyncResult,
  ProcessDecision,
  SyncOptions,
  SyncResult,
  WalkEntry,
  WalkerPort,
} from "./types";

import { fingerprintContentTypeMetadataRules } from "../config";
import { getDefaultMimeDetector, type MimeDetector } from "../converters/mime";
import { markdownConverter } from "../converters/native/markdown";
import {
  type ConversionPipeline,
  getDefaultPipeline,
} from "../converters/pipeline";
import { DEFAULT_LIMITS, type RecordAdapter } from "../converters/types";
import {
  diffDocumentStructure,
  type DocumentStructureSnapshot,
} from "../core/change-diff";
import { enforceCollectionEgress } from "../core/egress-enforcement";
import { tracePhase } from "../core/phase-trace";
import { defaultChunker } from "./chunker";
import { persistChunkLayout, prepareChunking } from "./chunking";
import {
  isCompiledContextPath,
  isCompiledContextContent,
} from "./compiled-context";
import { extractDocumentMetadata } from "./document-metadata";
import {
  defaultConversionMemoryMb,
  type FileBudgetLimits,
  type FileProcessorHooks,
  memoryFailure,
  prepareInProcessor,
  timeoutFailure,
} from "./file-processor";
import { projectGraph } from "./graph-reconciliation";
import {
  type PrepareFailure,
  prepareFile,
  type PrepareFileRequest,
  type PrepareOutcome,
  type PreparePhase,
  type PreviousRevision,
} from "./prepare-file";
import { processRecordContainer } from "./record-container";
import {
  executeRelocations,
  planRelocations,
  type RelocationRequest,
  type RelocationResult,
} from "./relocate";
import {
  createDirectoryAvailability,
  createSourceContentReader,
  findUnprovenAvailabilityPrefix,
  isSourceAvailabilitySkip,
  isUnprovenAbsenceCode,
  memoizeDirectoryAvailability,
  relPathUnderAnyPrefix,
  resolveSourceAvailability,
  type DirectoryAvailabilityPort,
  type SourceContentReaderPort,
  type SourceReadFailure,
} from "./source-availability";
import { unavailableRootMessage } from "./source-availability/root";
import { collectionToWalkConfig, DEFAULT_CHUNK_PARAMS } from "./types";
import { defaultWalker } from "./walker";

export { extractDocumentMetadata } from "./document-metadata";

/** Default concurrency for file processing */
const DEFAULT_CONCURRENCY = 1;

/** Batch size for grouping writes into single transaction (perf) */
export const TX_BATCH_SIZE = 250;

/**
 * Soft cap on estimated in-memory bytes of prepared artifacts and chunks held
 * across pending `persist` closures before flushing a transaction batch.
 * Prevents batches of multi-MB documents from accumulating toward `maxMemoryMb`.
 */
export const TX_BATCH_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Minimum age (in ms) between a file's mtime and both the document's
 * indexed timestamp and current wall clock before trusting (mtime, size)
 * without re-reading and hashing file bytes.
 *
 * Guards against "racily-clean" same-tick overwrites on coarse-granularity
 * filesystems (1s mtime / 2s FAT / coarse kernel timer ticks) as well as
 * SQLite's 1-second `datetime('now')` floor truncation.
 */
export const STAT_FASTPATH_RACY_MARGIN_MS = 2_000;

const SQLITE_UTC_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/** Max concurrency to prevent resource exhaustion */
const MAX_CONCURRENCY = 16;

interface FileBudget extends FileBudgetLimits {
  startedAt: number;
}

interface ConfiguredRecordAdapters {
  transcript?: RecordAdapter;
  jsonl?: RecordAdapter;
}

interface ProcessFileContext {
  configuredRecordAdapters?: ConfiguredRecordAdapters;
  preloaded?: {
    existing: DocumentRow | null;
    priorRecordDocuments: DocumentRow[];
  };
  preloadedStat?: {
    sourceSize: number;
    sourceMtime: string;
    sourceCtime: string;
  };
  /**
   * Whether the `(mtime, size)` fast-path may skip reading bytes.
   * Enabled for full-collection scans (`syncCollection`); disabled for targeted
   * `syncPaths` so explicit path reindex / watcher events stay content-hash authoritative.
   */
  allowStatFastPath?: boolean;
}

type PreparedFileSync =
  | { kind: "done"; result: FileSyncResult }
  | {
      kind: "write";
      persist: () => Promise<FileSyncResult>;
      estimatedBytes?: number;
    }
  | { kind: "record-container"; run: () => Promise<FileSyncResult> };

type PreparedPathOp =
  | { kind: "done"; result: FileSyncResult }
  | {
      kind: "record-error";
      relPath: string;
      errorRelPath: string;
      status: "skipped" | "error";
      code: string;
      message: string;
    }
  | {
      kind: "inactivate";
      relPath: string;
      existingDoc: DocumentRow | null;
      recordDocuments: DocumentRow[];
      overrideResult?: FileSyncResult;
    }
  | {
      kind: "write";
      relPath: string;
      persist: () => Promise<FileSyncResult>;
      estimatedBytes: number;
    }
  | {
      kind: "record-container-done";
      relPath: string;
      result: FileSyncResult;
    };

/** A file still being indexed this long (or half its budget) is reported. */
export const SLOW_CONVERSION_NOTICE_MS = 10_000;
const BYTES_PER_MB = 1_048_576;

/**
 * Current ingest schema version.
 * Increment when ingestion adds new derived data (tags, metadata, etc.)
 * or changes how it is parsed. Documents with ingestVersion < INGEST_VERSION
 * will be re-processed. Must stay >= TYPED_METADATA_INGEST_VERSION (tested).
 * 8: wiki links with a table-escaped alias (`[[Note\|Alias]]`) and Markdown
 * link text with square brackets parse the way Obsidian renders them.
 * 9: links are extracted from Markdown sources only, and never from code
 * spans or indented code blocks.
 * 10: Markdown links follow CommonMark: an escaped `[` opens no link, a
 * destination with an unescaped space is text unless wrapped in `<...>`, and
 * the destination ends before a link title.
 * 11: a memory record's `memory.createdAt` is its document date when its
 * frontmatter names no other date.
 */
export const INGEST_VERSION = 11;
const EMPTY_CONTENT_TYPE_RULES_FINGERPRINT =
  fingerprintContentTypeMetadataRules([]);
const NON_RETRYABLE_CONVERSION_ERROR_CODES = new Set([
  "CORRUPT",
  "PERMISSION",
  "TOO_LARGE",
  "UNSUPPORTED",
]);

/**
 * Parse an ISO-8601 or SQLite UTC `datetime('now')` string into UTC epoch ms.
 * SQLite stores `YYYY-MM-DD HH:MM:SS` in UTC without a timezone suffix; JS
 * `Date.parse` would treat that form as local time unless normalized to `...Z`.
 */
export function parseTimestampMs(
  value: string | null | undefined
): number | null {
  if (!value) return null;
  const normalized = SQLITE_UTC_DATETIME_RE.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function contentTypeRulesMatch(
  existing: DocumentRow,
  contentTypeRulesFingerprint: string
): boolean {
  const hasLegacyEmptyRulesFingerprint =
    existing.contentTypeRulesFingerprint === null &&
    contentTypeRulesFingerprint === EMPTY_CONTENT_TYPE_RULES_FINGERPRINT;
  return (
    existing.contentTypeRulesFingerprint === contentTypeRulesFingerprint ||
    hasLegacyEmptyRulesFingerprint
  );
}

/**
 * Determine whether an existing indexed document can safely skip reading and
 * SHA-256 hashing its source bytes based on matching `(mtime, size)` stat metadata.
 */
export function canSkipByStatFastPath(input: {
  existing: DocumentRow | null;
  sourceSize: number;
  sourceMtime: string;
  sourceCtime?: string;
  contentTypeRulesFingerprint: string;
  hasActivePriorRecords: boolean;
  availabilityMode: "any" | "local";
  nowMs?: number;
}): boolean {
  const {
    existing,
    sourceSize,
    sourceMtime,
    sourceCtime,
    contentTypeRulesFingerprint,
    hasActivePriorRecords,
    availabilityMode,
  } = input;

  // Local availability mode must perform its guarded content-boundary read
  // (e.g. cloud placeholders retain logical stat size and mtime on disk).
  if (availabilityMode === "local") return false;

  if (!existing || !existing.active) return false;
  if (!existing.mirrorHash || existing.lastErrorCode) return false;
  if (hasActivePriorRecords) return false;
  if (
    existing.ingestVersion === null ||
    existing.ingestVersion < INGEST_VERSION
  ) {
    return false;
  }
  if (!contentTypeRulesMatch(existing, contentTypeRulesFingerprint)) {
    return false;
  }

  if (
    typeof existing.sourceSize !== "number" ||
    existing.sourceSize !== sourceSize ||
    !existing.sourceMtime ||
    existing.sourceMtime !== sourceMtime
  ) {
    return false;
  }

  // Catch atomic-rename replacements that preserve mtime and size when
  // creation/change time (sourceCtime) is stored on the existing row.
  if (
    existing.sourceCtime &&
    sourceCtime &&
    existing.sourceCtime !== sourceCtime
  ) {
    return false;
  }

  const sourceMtimeMs = parseTimestampMs(sourceMtime);
  const indexedAtMs = parseTimestampMs(
    existing.indexedAt ?? existing.updatedAt
  );
  const nowMs = input.nowMs ?? Date.now();
  if (sourceMtimeMs === null || indexedAtMs === null) return false;
  if (indexedAtMs - sourceMtimeMs < STAT_FASTPATH_RACY_MARGIN_MS) return false;
  if (nowMs - sourceMtimeMs < STAT_FASTPATH_RACY_MARGIN_MS) return false;

  return true;
}

/**
 * Decide whether to process a file or skip it.
 * Handles repair cases where sourceHash matches but content is incomplete.
 * Also triggers re-processing for documents with outdated ingest version.
 */
function decideAction(
  existing: DocumentRow | null,
  sourceHash: string,
  contentTypeRulesFingerprint: string
): ProcessDecision {
  // No existing doc - must process
  if (!existing) {
    return { kind: "process", reason: "new file" };
  }
  // Identical bytes can reappear after deletion; restore through the normal
  // conversion/upsert path so identity, derived data and journal agree.
  if (!existing.active) {
    return { kind: "repair", reason: "source restored" };
  }

  // Source hash changed - must process
  if (existing.sourceHash !== sourceHash) {
    return { kind: "process", reason: "content changed" };
  }

  // Source unchanged, but check for repair cases:

  // Preserve non-retryable conversion failures until the source or ingest
  // version changes. Re-running an unchanged corrupt/protected file on every
  // sync only repeats expensive work and noisy diagnostics.
  if (
    existing.lastErrorCode &&
    NON_RETRYABLE_CONVERSION_ERROR_CODES.has(existing.lastErrorCode) &&
    existing.ingestVersion === INGEST_VERSION
  ) {
    return {
      kind: "skip",
      reason: "unchanged non-retryable conversion failure",
    };
  }

  // 1. Previous conversion failed (mirrorHash is null)
  if (!existing.mirrorHash) {
    return { kind: "repair", reason: "previous conversion failed" };
  }

  // 2. Document has error recorded
  if (existing.lastErrorCode) {
    return { kind: "repair", reason: "previous error recorded" };
  }

  // 3. Ingest version is outdated (new derived data available)
  if (
    existing.ingestVersion === null ||
    existing.ingestVersion < INGEST_VERSION
  ) {
    return { kind: "repair", reason: "ingest version outdated" };
  }

  if (!contentTypeRulesMatch(existing, contentTypeRulesFingerprint)) {
    return { kind: "repair", reason: "content type rules changed" };
  }

  // All good - skip
  return { kind: "skip", reason: "unchanged" };
}

/**
 * Check if path is a git repository (supports worktrees and submodules).
 * Uses git rev-parse which handles all git directory layouts.
 */
async function isGitRepo(path: string): Promise<boolean> {
  try {
    const result = await Bun.$`git -C ${path} rev-parse --is-inside-work-tree`
      .quiet()
      .nothrow();
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

/**
 * Run git pull in directory (best effort).
 */
async function gitPull(path: string): Promise<void> {
  try {
    await Bun.$`git -C ${path} pull`.quiet().nothrow();
  } catch {
    // Ignore git pull failures
  }
}

/**
 * Run collection update command (best effort).
 */
/** Default cap on a collection's updateCmd; `updateCmdTimeoutMs` overrides it. */
export const UPDATE_CMD_TIMEOUT_MS = 10 * 60_000;
/**
 * POSIX wrapper run as `sh -c WRAPPER sh <updateCmd>` in a new process group
 * (detached spawn). It runs the command with stdin from /dev/null and blocks
 * a subshell on gno's stdin pipe: when gno exits or is killed, by any signal
 * including SIGKILL, the pipe closes and the subshell stops the whole group,
 * so no part of the command (a hung `git` or `rsync`) outlives gno; anything
 * still running 5 s after SIGTERM gets SIGKILL. The pipe goes through fd 3
 * because an asynchronous list's stdin is /dev/null.
 */
const UPDATE_CMD_WRAPPER = [
  "exec 3<&0",
  '"$0" -c "$1" </dev/null 3<&- &',
  "cmd=$!",
  // The watcher ignores the TERM it sends, gives the command up to 5 s to
  // exit, then SIGKILLs whatever is left of the group (itself included).
  [
    "( trap '' TERM; read -r _ <&3; kill -TERM 0",
    'i=0; while kill -0 "$cmd" 2>/dev/null && [ "$i" -lt 10 ]; do sleep 0.5; i=$((i + 1)); done',
    "kill -KILL 0 ) &",
  ].join("; "),
  "exec 3<&-",
  'wait "$cmd"',
].join("\n");

async function runUpdateCmd(
  path: string,
  cmd: string,
  timeoutMs = UPDATE_CMD_TIMEOUT_MS
): Promise<void> {
  const posix = process.platform !== "win32";
  let child: Bun.Subprocess<"pipe", "ignore", "ignore">;
  try {
    child = Bun.spawn({
      cmd: posix
        ? ["sh", "-c", UPDATE_CMD_WRAPPER, "sh", cmd]
        : ["sh", "-c", cmd],
      cwd: path,
      stdin: "pipe",
      stdout: "ignore",
      stderr: "ignore",
      detached: posix,
    });
  } catch {
    // Ignore update command failures (no shell, bad cwd).
    return;
  }
  const signalAll = (signal: NodeJS.Signals): void => {
    try {
      if (posix) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      // already gone
    }
  };
  // On timeout, TERM the group. POSIX: that ends the wrapper, the finally
  // below closes the lifeline, and the wrapper's watcher escalates whatever
  // ignores TERM to SIGKILL. On Windows SIGTERM already terminates.
  const timer = setTimeout(() => signalAll("SIGTERM"), timeoutMs);
  try {
    // Ignore update command failures (non-zero exit, timeout).
    await child.exited;
  } finally {
    clearTimeout(timer);
    // Closing the lifeline also reaps anything the command left running.
    await Promise.resolve(child.stdin.end()).catch(() => undefined);
  }
}

/**
 * Helper to unwrap Result and throw on error.
 * Provides consistent error handling for store operations.
 */
function mustOk<T>(
  result: StoreResult<T>,
  operation: string,
  context: Record<string, unknown>
): T {
  if (!result.ok) {
    const error = new Error(
      `Store operation failed: ${operation} - ${result.error.message}`
    );
    (error as Error & { context: unknown }).context = context;
    throw error;
  }
  return result.value;
}

const preserveDocumentWithError = (
  existing: DocumentRow,
  code: string,
  message: string
): DocumentInput => ({
  collection: existing.collection,
  relPath: existing.relPath,
  sourceHash: existing.sourceHash,
  sourceMime: existing.sourceMime,
  sourceExt: existing.sourceExt,
  sourceSize: existing.sourceSize,
  sourceMtime: existing.sourceMtime,
  sourceCtime: existing.sourceCtime ?? existing.sourceMtime,
  title: existing.title ?? undefined,
  mirrorHash: existing.mirrorHash ?? undefined,
  converterId: existing.converterId ?? undefined,
  converterVersion: existing.converterVersion ?? undefined,
  languageHint: existing.languageHint ?? undefined,
  contentType: existing.contentType ?? undefined,
  contentTypeSource: existing.contentTypeSource ?? undefined,
  categories: existing.categories ?? undefined,
  author: existing.author ?? undefined,
  frontmatterDate: existing.frontmatterDate ?? undefined,
  dateFields: existing.dateFields ?? undefined,
  typedMetadata: existing.typedMetadata ?? undefined,
  metadataError: existing.metadataError ?? undefined,
  recordKey: existing.recordKey ?? undefined,
  recordSourcePath: existing.recordSourcePath ?? undefined,
  recordSourceLocator: existing.recordSourceLocator ?? undefined,
  recordMetadata: existing.recordMetadata ?? undefined,
  recordAnchors: existing.recordAnchors ?? undefined,
  recordAdapterFingerprint: existing.recordAdapterFingerprint ?? undefined,
  lastErrorCode: code,
  lastErrorMessage: message,
  ingestVersion: existing.ingestVersion ?? undefined,
  contentTypeRulesFingerprint:
    existing.contentTypeRulesFingerprint ?? undefined,
  indexedAt: existing.indexedAt ?? undefined,
  changeJournal: false,
});

/**
 * Simple semaphore for bounded concurrency.
 */
class Semaphore {
  private permits: number;
  private readonly waiting: Array<() => void> = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits -= 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
  }

  release(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
    } else {
      this.permits += 1;
    }
  }
}

function summarizePathResults(
  collection: string,
  results: FileSyncResult[],
  markedInactive: number,
  startedAt: number,
  errors: CollectionSyncResult["errors"]
): CollectionSyncResult {
  return {
    collection,
    filesProcessed: results.length,
    filesAdded: results.filter((result) => result.status === "added").length,
    filesUpdated: results.filter((result) => result.status === "updated")
      .length,
    filesUnchanged: results.filter((result) => result.status === "unchanged")
      .length,
    filesErrored: results.filter((result) => result.status === "error").length,
    filesSkipped: results.filter((result) => result.status === "skipped")
      .length,
    filesMarkedInactive: markedInactive,
    durationMs: Date.now() - startedAt,
    files: results,
    errors,
  };
}

/**
 * Sync service implementation.
 */
export class SyncService {
  private readonly walker: WalkerPort;
  private readonly chunker: ChunkerPort;
  private readonly mimeDetector: MimeDetector;
  private readonly pipeline: ConversionPipeline;
  /** Default pipeline and chunker: files can be prepared in the worker. */
  private readonly defaultPreparation: boolean;
  private readonly sourceReaderFactory: (
    mode: "any" | "local"
  ) => SourceContentReaderPort;
  private readonly directoryAvailabilityFactory: (
    mode: "any" | "local"
  ) => DirectoryAvailabilityPort;

  constructor(
    walker?: WalkerPort,
    chunker?: ChunkerPort,
    mimeDetector?: MimeDetector,
    pipeline?: ConversionPipeline,
    sourceReaderFactory?: (mode: "any" | "local") => SourceContentReaderPort,
    directoryAvailabilityFactory?: (
      mode: "any" | "local"
    ) => DirectoryAvailabilityPort
  ) {
    this.walker = walker ?? defaultWalker;
    this.chunker = chunker ?? defaultChunker;
    this.mimeDetector = mimeDetector ?? getDefaultMimeDetector();
    this.pipeline = pipeline ?? getDefaultPipeline();
    this.defaultPreparation = pipeline === undefined && chunker === undefined;
    this.sourceReaderFactory =
      sourceReaderFactory ?? ((mode) => createSourceContentReader(mode));
    this.directoryAvailabilityFactory =
      directoryAvailabilityFactory ??
      ((mode) => createDirectoryAvailability(mode));
  }

  private async resolveConfiguredRecordAdapters(
    collection: Collection
  ): Promise<ConfiguredRecordAdapters> {
    const transcriptConfig = collection.recordAdapters?.transcript;
    const jsonlConfig = collection.recordAdapters?.jsonl;
    if (!transcriptConfig && !jsonlConfig) return {};
    const resolved: ConfiguredRecordAdapters = {};
    if (transcriptConfig) {
      const { createTranscriptAdapter } =
        await import("../converters/adapters/transcript/adapter");
      resolved.transcript = createTranscriptAdapter(transcriptConfig);
    }
    if (jsonlConfig) {
      const { createJsonlAdapter } =
        await import("../converters/adapters/jsonl/adapter");
      resolved.jsonl = createJsonlAdapter(jsonlConfig.fieldMapping);
    }
    return resolved;
  }

  private async selectRecordAdapter(
    collection: Collection,
    mime: string,
    ext: string,
    configured?: ConfiguredRecordAdapters
  ): Promise<RecordAdapter | undefined> {
    const adapters =
      configured ?? (await this.resolveConfiguredRecordAdapters(collection));
    if (adapters.transcript?.canHandle(mime, ext)) return adapters.transcript;
    if (adapters.jsonl?.canHandle(mime, ext)) return adapters.jsonl;
    const selectDefault = (
      this.pipeline as ConversionPipeline & {
        selectRecordAdapter?: ConversionPipeline["selectRecordAdapter"];
      }
    ).selectRecordAdapter;
    if (!selectDefault) return undefined;
    return selectDefault.call(this.pipeline, mime, ext);
  }

  private async recordUnexpectedFileError(
    collection: Collection,
    entry: WalkEntry,
    store: StorePort,
    error: unknown
  ): Promise<FileSyncResult> {
    const message = error instanceof Error ? error.message : "Unknown error";
    // Distinguish store errors from other internal errors
    const isStoreError =
      message.startsWith("Store operation failed:") ||
      (error instanceof Error &&
        (error as Error & { context?: unknown }).context !== undefined);
    const code = isStoreError ? "STORE_ERROR" : "INTERNAL";

    // Record internal error to store (best-effort)
    try {
      await store.recordError({
        collection: collection.name,
        relPath: entry.relPath,
        code,
        message,
        details: {
          stack: error instanceof Error ? error.stack : undefined,
        },
      });

      // Also update document with error info if it exists
      const existingResult = await store.getDocument(
        collection.name,
        entry.relPath
      );
      if (existingResult.ok && existingResult.value?.active) {
        await store.upsertDocument(
          preserveDocumentWithError(existingResult.value, code, message)
        );
      }
    } catch {
      // Best-effort error recording
    }

    return {
      relPath: entry.relPath,
      status: "error",
      errorCode: code,
      errorMessage: message,
    };
  }

  /**
   * Prepare a single file outside any SQLite write transaction, returning either
   * a completed no-write result or a `persist` closure that writes to the store.
   * Record containers manage their own streaming + single transaction and return
   * `kind: "done"` once committed.
   */
  // oxlint-disable-next-line max-lines-per-function -- file processing with multiple extraction paths
  private async prepareFileForSync(
    collection: Collection,
    entry: WalkEntry,
    store: StorePort,
    options: SyncOptions,
    context?: ProcessFileContext
  ): Promise<PreparedFileSync> {
    const generatedResult: FileSyncResult = {
      relPath: entry.relPath,
      status: "skipped",
      errorCode: "GENERATED_CONTEXT",
      errorMessage:
        "Compiled context is derived material; index original sources instead",
    };
    if (isCompiledContextPath(entry.relPath)) {
      return { kind: "done", result: generatedResult };
    }
    tracePhase(`sync: file ${entry.relPath}`);
    const limits = {
      maxBytes: options.limits?.maxBytes ?? DEFAULT_LIMITS.maxBytes,
      timeoutMs: options.limits?.timeoutMs ?? DEFAULT_LIMITS.timeoutMs,
      maxOutputChars:
        options.limits?.maxOutputChars ?? DEFAULT_LIMITS.maxOutputChars,
    };
    let slowNotice: ReturnType<typeof setTimeout> | undefined;

    try {
      // 1. Re-stat before read to enforce maxBytes on current file size
      //    unless syncPaths just statted the canonical path.
      let sourceSize = entry.size;
      let sourceMtime = entry.mtime;
      let sourceCtime = entry.ctime;
      if (context?.preloadedStat) {
        sourceSize = context.preloadedStat.sourceSize;
        sourceMtime = context.preloadedStat.sourceMtime;
        sourceCtime = context.preloadedStat.sourceCtime;
      } else {
        try {
          const sourceStat = await stat(entry.absPath);
          if (!sourceStat.isFile()) {
            return {
              kind: "done",
              result: {
                relPath: entry.relPath,
                status: "error",
                errorCode: "NOT_FILE",
                errorMessage: "Path is not a file",
              },
            };
          }
          sourceSize = sourceStat.size;
          sourceMtime = sourceStat.mtime.toISOString();
          sourceCtime = (
            sourceStat.birthtime ??
            sourceStat.ctime ??
            sourceStat.mtime
          ).toISOString();
        } catch {
          return {
            kind: "done",
            result: {
              relPath: entry.relPath,
              status: "error",
              errorCode: "NOT_FOUND",
              errorMessage: "File not found",
            },
          };
        }
      }

      if (sourceSize > limits.maxBytes) {
        const message = `File size ${sourceSize} exceeds limit ${limits.maxBytes}`;
        return {
          kind: "write",
          persist: async () => {
            await store
              .recordError({
                collection: collection.name,
                relPath: entry.relPath,
                code: "TOO_LARGE",
                message,
              })
              .catch(() => undefined);
            return {
              relPath: entry.relPath,
              status: "skipped",
              errorCode: "TOO_LARGE",
              errorMessage: message,
            };
          },
        };
      }

      const extensionMime = this.mimeDetector.detect(
        entry.relPath,
        new Uint8Array()
      );
      const recordAdapter = await this.selectRecordAdapter(
        collection,
        extensionMime.mime,
        extensionMime.ext,
        context?.configuredRecordAdapters
      );
      tracePhase("sync: record adapter selected");
      const contentTypeRules = options.contentTypeRules ?? [];
      const contentTypeRulesFingerprint =
        options.contentTypeRulesFingerprint ??
        fingerprintContentTypeMetadataRules(contentTypeRules);

      // 2. Local mode performs one guarded content-boundary read. In `any` mode,
      //    record containers keep streaming reads (4 KiB prefix slice + stream),
      //    while regular files perform a single full read and slice views from it.
      const availabilityMode = resolveSourceAvailability(collection, options);
      let readStartedAt = new Date().toISOString();
      let guardedBytes: Uint8Array | undefined;
      if (availabilityMode === "local") {
        const sourceRead = await this.sourceReaderFactory("local").readAll(
          entry.absPath,
          sourceSize
        );
        if (!sourceRead.ok) {
          return {
            kind: "write",
            persist: () =>
              this.finishSourceAvailabilityFailure(
                collection,
                entry,
                store,
                sourceRead
              ),
          };
        }
        guardedBytes = sourceRead.bytes;
      }

      if (recordAdapter) {
        const generatedPrefix =
          guardedBytes?.subarray(0, 4096) ??
          new Uint8Array(
            await Bun.file(entry.absPath).slice(0, 4096).arrayBuffer()
          );
        if (isCompiledContextContent(generatedPrefix)) {
          return { kind: "done", result: generatedResult };
        }
        return {
          kind: "record-container",
          run: async () => {
            try {
              return await processRecordContainer({
                adapter: recordAdapter,
                chunker: this.chunker,
                collection,
                contentTypeRules,
                contentTypeRulesFingerprint,
                entry,
                ext: extensionMime.ext,
                extractMetadata: extractDocumentMetadata,
                ingestVersion: INGEST_VERSION,
                mime: extensionMime.mime,
                options,
                sourceCtime,
                sourceMtime,
                sourceSize,
                sourceBytes: guardedBytes,
                preloadedPriorDocuments:
                  context?.preloaded?.priorRecordDocuments,
                preloadedSourceDocument: context?.preloaded?.existing,
                store,
              });
            } catch (error) {
              return await this.recordUnexpectedFileError(
                collection,
                entry,
                store,
                error
              );
            }
          },
        };
      }

      // Resolve existing doc before reading bytes so unchanged files can take
      // the safe (mtime, size) fast-path without reading or hashing file data.
      let resolvedExisting: DocumentRow | null;
      if (context?.preloaded !== undefined) {
        resolvedExisting = context.preloaded.existing;
      } else {
        const existingResult = await store.getDocument(
          collection.name,
          entry.relPath
        );
        resolvedExisting = existingResult.ok ? existingResult.value : null;
      }

      let preloadedPriorRecords = context?.preloaded?.priorRecordDocuments;
      if (
        context?.allowStatFastPath !== false &&
        options.skipStatFastPath !== true &&
        canSkipByStatFastPath({
          existing: resolvedExisting,
          sourceSize,
          sourceMtime,
          sourceCtime,
          contentTypeRulesFingerprint,
          hasActivePriorRecords: false,
          availabilityMode,
        })
      ) {
        if (preloadedPriorRecords === undefined) {
          preloadedPriorRecords = mustOk(
            await store.listRecordDocuments(collection.name, entry.relPath),
            "listRecordDocuments",
            { collection: collection.name, relPath: entry.relPath }
          );
        }
        const hasActivePriorRecords = preloadedPriorRecords.some(
          (document) => document.active
        );
        if (!hasActivePriorRecords) {
          return {
            kind: "done",
            result: { relPath: entry.relPath, status: "unchanged" },
          };
        }
      }

      if (guardedBytes === undefined) {
        // Capture pre-read wall clock so batch commit latency cannot inflate
        // `indexed_at - source_mtime` past the racily-clean safety margin.
        readStartedAt = new Date().toISOString();
      }
      const bytes = guardedBytes ?? (await Bun.file(entry.absPath).bytes());
      const generatedPrefix = bytes.subarray(0, 4096);
      if (isCompiledContextContent(generatedPrefix)) {
        return { kind: "done", result: generatedResult };
      }

      const sniffBytes = generatedPrefix.subarray(0, 512);
      const mime = this.mimeDetector.detect(entry.relPath, sniffBytes);

      const priorRecordDocuments =
        preloadedPriorRecords ??
        mustOk(
          await store.listRecordDocuments(collection.name, entry.relPath),
          "listRecordDocuments",
          { collection: collection.name, relPath: entry.relPath }
        );

      // 3. Compute sourceHash from source bytes. Local mode cannot reopen.
      const hasher = new Bun.CryptoHasher("sha256");
      hasher.update(bytes);
      const sourceHash = hasher.digest("hex");

      // 4. Check existing doc for skip/repair decision
      const decision = decideAction(
        resolvedExisting,
        sourceHash,
        contentTypeRulesFingerprint
      );

      if (decision.kind === "skip") {
        const activeRecordPaths = priorRecordDocuments
          .filter((document) => document.active)
          .map((document) => document.relPath);
        if (activeRecordPaths.length > 0) {
          return {
            kind: "write",
            persist: async () => {
              try {
                mustOk(
                  await store.markInactive(collection.name, activeRecordPaths),
                  "markInactive",
                  { collection: collection.name, relPath: entry.relPath }
                );
                return { relPath: entry.relPath, status: "updated" };
              } catch (error) {
                return await this.recordUnexpectedFileError(
                  collection,
                  entry,
                  store,
                  error
                );
              }
            },
          };
        }
        return {
          kind: "done",
          result: { relPath: entry.relPath, status: "unchanged" },
        };
      }

      // 6. Prepare the file (convert, then everything CPU-bound before the
      // database write) under one per-file time and memory budget. The file
      // processor is stopped mid-step at the budget; in-process preparation
      // (injected test doubles only) checks it between steps.
      const budget = this.fileBudget(options, limits.timeoutMs);
      const recordFailure = async (
        failure: PrepareFailure,
        previousStructure: DocumentStructureSnapshot | null | undefined
      ): Promise<FileSyncResult> => {
        try {
          // Record error (checked)
          const errorInput: IngestErrorInput = {
            collection: collection.name,
            relPath: entry.relPath,
            code: failure.code,
            message: failure.message,
            details: failure.details,
          };
          const recordResult = await store.recordError(errorInput);
          if (!recordResult.ok) {
            // Log but continue - error recording is best-effort
          }

          const hadRetrievableEvidence = Boolean(resolvedExisting?.mirrorHash);
          const structureDelta = hadRetrievableEvidence
            ? diffDocumentStructure(previousStructure, {
                headings: [],
                links: [],
                typedEdges: [],
                dates: {},
              }).delta
            : undefined;

          // Upsert document with error info, explicitly clear mirrorHash. This
          // transition is journaled only when retrievable evidence previously
          // existed; initial/repeated error placeholders are not evidence
          // creates. Real evidence disappearance stays in the same transaction
          // so saved Capsule freshness checks cannot miss it.
          const upsertResult = await store.upsertDocument({
            collection: collection.name,
            relPath: entry.relPath,
            sourceHash,
            sourceMime: mime.mime,
            sourceExt: mime.ext,
            sourceSize,
            sourceMtime,
            sourceCtime,
            lastErrorCode: failure.code,
            lastErrorMessage: failure.message,
            ingestVersion: INGEST_VERSION,
            contentTypeRulesFingerprint,
            indexedAt: readStartedAt,
            changeJournal: structureDelta ? { structureDelta } : false,
            // mirrorHash intentionally omitted (will be null)
          });

          if (!upsertResult.ok) {
            return {
              relPath: entry.relPath,
              status: "error",
              errorCode: "STORE_ERROR",
              errorMessage: upsertResult.error.message,
            };
          }

          return {
            relPath: entry.relPath,
            status: "error",
            errorCode: failure.code,
            errorMessage: failure.message,
          };
        } catch (error) {
          return await this.recordUnexpectedFileError(
            collection,
            entry,
            store,
            error
          );
        }
      };

      // No previous revision: null (a new document). A previous revision whose
      // structure was not computed before a stop: undefined (history
      // unavailable), as for a missing mirror.
      let previousStructure: DocumentStructureSnapshot | null | undefined =
        resolvedExisting ? undefined : null;
      const previous = await this.readPreviousRevision(store, resolvedExisting);
      tracePhase("sync: preparing file");
      const prepared = await this.prepare(
        {
          input: {
            sourcePath: entry.absPath,
            relativePath: entry.relPath,
            collection: collection.name,
            bytes,
            mime: mime.mime,
            ext: mime.ext,
            limits,
          },
          metadataExt: mime.ext,
          contentTypeRules,
          chunkParams: options.chunkingToken?.params ?? DEFAULT_CHUNK_PARAMS,
          collectionLanguageHint: collection.languageHint,
          memoryManaged: collection.memoryManaged === true,
          // The default registry tries the Markdown converter first.
          markdownSource: markdownConverter.canHandle(mime.mime, mime.ext),
          previous,
        },
        budget,
        {
          onPrevious: (structure) => {
            previousStructure = structure;
          },
          // The file's clock and slow-file notice start when processing does.
          onStarted: () => {
            budget.startedAt = performance.now();
            slowNotice = this.scheduleSlowNotice(
              collection,
              entry,
              options,
              budget
            );
          },
          // Sync never reads `bytes` again after hashing above.
          transferInputBytes: true,
        }
      );
      if (!prepared.ok) {
        return {
          kind: "write",
          persist: () => recordFailure(prepared.error, previousStructure),
        };
      }
      const {
        artifact,
        metadata: extractedMetadata,
        nextStructure,
        chunkInputs,
        linkInputs,
        tags: extractedTags,
        memoryScopes,
      } = prepared.value;
      const structureDelta = diffDocumentStructure(
        previousStructure,
        nextStructure
      ).delta;

      const persistSuccessfulFile = async (): Promise<FileSyncResult> => {
        // 7. Upsert document - EXPLICITLY clear error fields on success
        const docidResult = await store.upsertDocument({
          collection: collection.name,
          relPath: entry.relPath,
          sourceHash,
          sourceMime: mime.mime,
          sourceExt: mime.ext,
          sourceSize,
          sourceMtime,
          sourceCtime,
          title: artifact.title,
          mirrorHash: artifact.mirrorHash,
          converterId: artifact.meta.converterId,
          converterVersion: artifact.meta.converterVersion,
          languageHint: artifact.languageHint ?? collection.languageHint,
          contentType: extractedMetadata.contentType,
          contentTypeSource: extractedMetadata.contentTypeSource,
          categories: extractedMetadata.categories,
          author: extractedMetadata.author,
          frontmatterDate: extractedMetadata.frontmatterDate,
          dateFields: extractedMetadata.dateFields,
          typedMetadata: extractedMetadata.typedMetadata,
          metadataError: extractedMetadata.metadataError,
          contentTypeRulesFingerprint,
          // Clear error fields on success (requires store to handle undefined → null)
          lastErrorCode: undefined,
          lastErrorMessage: undefined,
          ingestVersion: INGEST_VERSION,
          indexedAt: readStartedAt,
          changeJournal: { structureDelta },
        });

        const { id: docId, docid } = mustOk(docidResult, "upsertDocument", {
          collection: collection.name,
          relPath: entry.relPath,
        });

        // 8. Upsert content (content-addressed dedupe) - CHECKED
        const contentResult = await store.upsertContent(
          artifact.mirrorHash,
          artifact.markdown
        );
        mustOk(contentResult, "upsertContent", {
          mirrorHash: artifact.mirrorHash,
        });

        // 11-12. Apply chunks and lexical projection under the policy token.
        await persistChunkLayout(
          store,
          artifact.mirrorHash,
          chunkInputs,
          options.chunkingToken,
          entry.relPath,
          artifact.languageHint ?? collection.languageHint
        );

        // 13. Store tags from frontmatter and body hashtags. Always call
        // setDocTags to clear removed tags on re-sync.
        const tagsResult = await store.setDocTags(
          docId,
          extractedTags,
          "frontmatter"
        );
        mustOk(tagsResult, "setDocTags", {
          docId,
          tagCount: extractedTags.length,
        });

        // 13b. Index managed-memory scopes, memory-managed collections only.
        // A record that passes the memory validator gets scope rows; a
        // malformed file clears them and therefore drops out of managed
        // recall while staying searchable.
        if (memoryScopes) {
          const scopesResult = await store.setDocMemoryScopes(
            docId,
            memoryScopes
          );
          mustOk(scopesResult, "setDocMemoryScopes", {
            docId,
            scopeCount: memoryScopes.length,
          });
        }

        // 14. Store links.
        const linksResult = await store.setDocLinks(
          docId,
          linkInputs,
          "parsed"
        );
        mustOk(linksResult, "setDocLinks", {
          docId,
          linkCount: linkInputs.length,
        });

        const activeRecordPaths = priorRecordDocuments
          .filter((document) => document.active)
          .map((document) => document.relPath);
        if (activeRecordPaths.length > 0) {
          mustOk(
            await store.markInactive(collection.name, activeRecordPaths),
            "markInactive",
            { collection: collection.name, relPath: entry.relPath }
          );
        }

        const status =
          resolvedExisting || priorRecordDocuments.length > 0
            ? "updated"
            : "added";
        return {
          relPath: entry.relPath,
          status,
          docid,
          mirrorHash: artifact.mirrorHash,
          contentType: extractedMetadata.contentType,
          contentTypeSource: extractedMetadata.contentTypeSource,
        };
      };

      let chunkChars = 0;
      for (const chunk of chunkInputs) {
        chunkChars += chunk.text.length;
      }
      // UTF-16 JS strings hold ~2 bytes per code unit for both mirror and chunks.
      const estimatedBytes = (artifact.markdown.length + chunkChars) * 2;

      return {
        kind: "write",
        estimatedBytes,
        persist: async () => {
          try {
            if (!store.withTransaction) {
              return await persistSuccessfulFile();
            }
            // Per-file transaction/savepoint rolls back partial document/journal
            // writes atomically if a downstream write (content/chunks/tags/links) fails.
            const persisted = await store.withTransaction(
              persistSuccessfulFile
            );
            return mustOk(persisted, "persistSuccessfulFile", {
              collection: collection.name,
              relPath: entry.relPath,
            });
          } catch (error) {
            return await this.recordUnexpectedFileError(
              collection,
              entry,
              store,
              error
            );
          }
        },
      };
    } catch (error) {
      return {
        kind: "write",
        persist: () =>
          this.recordUnexpectedFileError(collection, entry, store, error),
      };
    } finally {
      clearTimeout(slowNotice);
    }
  }

  /**
   * Process a single file through the ingestion pipeline.
   */
  private async processFile(
    collection: Collection,
    entry: WalkEntry,
    store: StorePort,
    options: SyncOptions,
    context?: ProcessFileContext
  ): Promise<FileSyncResult> {
    const prepared = await this.prepareFileForSync(
      collection,
      entry,
      store,
      options,
      context
    );
    if (prepared.kind === "done") return prepared.result;
    if (prepared.kind === "record-container") return await prepared.run();
    return await prepared.persist();
  }

  /**
   * Translate guarded-read failures into skip (cloud placeholder/partial) or
   * fail-closed error outcomes. Never surfaces materialization refusal as a
   * conversion error.
   */
  private async finishSourceAvailabilityFailure(
    collection: Collection,
    entry: WalkEntry,
    store: StorePort,
    failure: SourceReadFailure
  ): Promise<FileSyncResult> {
    const status = isSourceAvailabilitySkip(failure.code) ? "skipped" : "error";
    await store
      .recordError({
        collection: collection.name,
        relPath: entry.relPath,
        code: failure.code,
        message: failure.message,
        details:
          failure.errno === undefined || failure.errno === null
            ? undefined
            : { errno: failure.errno },
      })
      .catch(() => undefined);
    return {
      relPath: entry.relPath,
      status,
      errorCode: failure.code,
      errorMessage: failure.message,
    };
  }

  /** The per-file budget, from the sync limits and config. */
  private fileBudget(options: SyncOptions, timeoutMs: number): FileBudget {
    return {
      timeoutMs,
      maxMemoryBytes:
        (options.limits?.maxMemoryMb ?? defaultConversionMemoryMb()) *
        BYTES_PER_MB,
      startedAt: performance.now(),
    };
  }

  /**
   * Report a file still being indexed after `SLOW_CONVERSION_NOTICE_MS` (or
   * half its budget), so an operator can see which file a run is stuck on.
   * Preparation runs in the file worker, so the timer fires even while a
   * step is still running.
   */
  private scheduleSlowNotice(
    collection: Collection,
    entry: WalkEntry,
    options: SyncOptions,
    budget: FileBudget
  ): ReturnType<typeof setTimeout> | undefined {
    const report = options.onSlowConversion;
    if (!report) return undefined;
    return setTimeout(
      () => {
        report({
          collection: collection.name,
          relPath: entry.relPath,
          elapsedMs: Math.round(performance.now() - budget.startedAt),
          budgetMs: budget.timeoutMs,
        });
      },
      Math.min(SLOW_CONVERSION_NOTICE_MS, budget.timeoutMs / 2)
    );
  }

  /**
   * Prepare one file. With the default pipeline and chunker it runs in the
   * terminable file processor (worker, or a child process for compiled
   * executables), which fails closed if it cannot start. A service built
   * with injected test doubles prepares in-process, checking the budget
   * between steps.
   */
  private prepare(
    request: PrepareFileRequest,
    budget: FileBudget,
    hooks: FileProcessorHooks & {
      onPrevious: NonNullable<FileProcessorHooks["onPrevious"]>;
      onStarted: NonNullable<FileProcessorHooks["onStarted"]>;
    }
  ): Promise<PrepareOutcome> {
    if (this.defaultPreparation) {
      return prepareInProcessor(request, budget, hooks);
    }
    hooks.onStarted();
    let phase: PreparePhase = "previous revision";
    return prepareFile(request, {
      convert: (input) => this.pipeline.convert(input),
      chunker: this.chunker,
      onPrevious: hooks.onPrevious,
      onPhase: (next) => {
        phase = next;
      },
      check: () => {
        const elapsedMs = performance.now() - budget.startedAt;
        if (elapsedMs > budget.timeoutMs) {
          return timeoutFailure(phase, elapsedMs, budget.timeoutMs);
        }
        const rss = process.memoryUsage.rss();
        return rss > budget.maxMemoryBytes
          ? memoryFailure(phase, rss, budget.maxMemoryBytes)
          : null;
      },
    });
  }

  /** The previously indexed revision's content, when its mirror exists. */
  private async readPreviousRevision(
    store: StorePort,
    existing: DocumentRow | null
  ): Promise<PreviousRevision | null> {
    if (!existing?.mirrorHash) return null;
    const content = await store.getContent(existing.mirrorHash);
    if (!content.ok) {
      throw new Error(`Store operation failed: ${content.error.message}`, {
        cause: content.error,
      });
    }
    if (content.value === null) return null;
    return {
      markdown: content.value,
      relPath: existing.relPath,
      dateFields: existing.dateFields ?? null,
      converterId: existing.converterId,
    };
  }

  /**
   * Sync a specific set of files within a collection.
   */
  async syncFiles(
    collection: Collection,
    store: StorePort,
    relPaths: string[],
    options: SyncOptions = {}
  ): Promise<FileSyncResult[]> {
    const result = await this.syncPaths(collection, store, relPaths, options);
    return result.files ?? [];
  }

  /**
   * Inactivate proven-absent index sources without requiring disk absence.
   * Used when classification proves a path is no longer an eligible file
   * source even if a directory/FIFO/device now occupies the path.
   * Preserves record-container fan-out and typed-edge projection.
   */
  async inactivateAbsentSources(
    collection: Collection,
    store: StorePort,
    relPaths: string[],
    options: SyncOptions = {}
  ): Promise<CollectionSyncResult> {
    const startedAt = Date.now();
    const syncOptions: SyncOptions = {
      ...options,
      contentTypeRules: options.contentTypeRules ?? [],
      contentTypeRulesFingerprint:
        options.contentTypeRulesFingerprint ??
        fingerprintContentTypeMetadataRules(options.contentTypeRules ?? []),
    };
    const results: FileSyncResult[] = [];
    const projectionSourceIds = new Set<number>();
    let markedInactive = 0;

    for (const relPath of relPaths) {
      const outcome = await this.inactivateOneAbsentSource(
        collection,
        store,
        relPath,
        projectionSourceIds
      );
      results.push(outcome.result);
      markedInactive += outcome.markedInactive;
    }

    const errors =
      syncOptions.projectTypedEdges === false
        ? []
        : await this.projectTypedEdges(store, syncOptions, projectionSourceIds);
    return summarizePathResults(
      collection.name,
      results,
      markedInactive,
      startedAt,
      errors
    );
  }

  private async collectPostWriteProjectionIds(
    collection: Collection,
    store: StorePort,
    relPath: string,
    projectionSourceIds: Set<number>
  ): Promise<FileSyncResult | null> {
    const currentResult = await store.getDocument(collection.name, relPath);
    if (!currentResult.ok) {
      return {
        relPath,
        status: "error",
        errorCode: currentResult.error.code,
        errorMessage: currentResult.error.message,
      };
    }
    const currentDoc = currentResult.value;
    if (currentDoc?.active) {
      const collectError = await this.collectProjectionSourceIds(
        store,
        currentDoc.id,
        projectionSourceIds
      );
      if (collectError) {
        return {
          relPath,
          status: "error",
          errorCode: collectError.code,
          errorMessage: collectError.message,
        };
      }
    }
    const currentDocuments = await store.listRecordDocuments(
      collection.name,
      relPath
    );
    if (!currentDocuments.ok) {
      return {
        relPath,
        status: "error",
        errorCode: currentDocuments.error.code,
        errorMessage: currentDocuments.error.message,
      };
    }
    for (const recordDocument of currentDocuments.value) {
      if (!recordDocument.active) {
        continue;
      }
      const collectError = await this.collectProjectionSourceIds(
        store,
        recordDocument.id,
        projectionSourceIds
      );
      if (collectError) {
        return {
          relPath,
          status: "error",
          errorCode: collectError.code,
          errorMessage: collectError.message,
        };
      }
    }
    return null;
  }

  // oxlint-disable-next-line max-lines-per-function -- targeted path sync with batched transactions
  async syncPaths(
    collection: Collection,
    store: StorePort,
    relPaths: string[],
    options: SyncOptions = {}
  ): Promise<CollectionSyncResult> {
    const startedAt = Date.now();
    const prepared = await prepareChunking(store, this.chunker, options);
    const syncOptions: SyncOptions = {
      ...prepared.options,
      contentTypeRules: options.contentTypeRules ?? [],
      contentTypeRulesFingerprint:
        options.contentTypeRulesFingerprint ??
        fingerprintContentTypeMetadataRules(options.contentTypeRules ?? []),
    };
    const results: FileSyncResult[] = [];
    const projectionSourceIds = new Set<number>();
    let markedInactive = 0;
    const availabilityMode = resolveSourceAvailability(collection, syncOptions);
    const directoryAvailability = memoizeDirectoryAvailability(
      this.directoryAvailabilityFactory(availabilityMode)
    );
    const configuredRecordAdapters =
      await this.resolveConfiguredRecordAdapters(collection);
    let cachedCollectionRoot: string | undefined;
    let rootUnavailable: string | null = null;

    const collectPreWriteSources = async (
      relPath: string,
      existingDoc: DocumentRow | null,
      recordDocuments: DocumentRow[]
    ): Promise<FileSyncResult | null> => {
      if (existingDoc) {
        const collectError = await this.collectProjectionSourceIds(
          store,
          existingDoc.id,
          projectionSourceIds
        );
        if (collectError) {
          return {
            relPath,
            status: "error",
            errorCode: collectError.code,
            errorMessage: collectError.message,
          };
        }
      }
      for (const recordDocument of recordDocuments) {
        const collectError = await this.collectProjectionSourceIds(
          store,
          recordDocument.id,
          projectionSourceIds
        );
        if (collectError) {
          return {
            relPath,
            status: "error",
            errorCode: collectError.code,
            errorMessage: collectError.message,
          };
        }
      }
      return null;
    };

    const prepareOnePath = async (relPath: string): Promise<PreparedPathOp> => {
      const recordDocumentsResult = await store.listRecordDocuments(
        collection.name,
        relPath
      );
      if (!recordDocumentsResult.ok) {
        return {
          kind: "done",
          result: {
            relPath,
            status: "error",
            errorCode: recordDocumentsResult.error.code,
            errorMessage: recordDocumentsResult.error.message,
          },
        };
      }
      const recordDocuments = recordDocumentsResult.value;
      const existingResult = await store.getDocument(collection.name, relPath);
      if (!existingResult.ok) {
        return {
          kind: "done",
          result: {
            relPath,
            status: "error",
            errorCode: existingResult.error.code,
            errorMessage: existingResult.error.message,
          },
        };
      }
      const existingDoc = existingResult.value;

      // Direct syncPaths must not bypass directory-availability guards.
      const unprovenPrefix = await findUnprovenAvailabilityPrefix(
        collection.path,
        relPath,
        directoryAvailability
      );
      if (unprovenPrefix) {
        const status = isSourceAvailabilitySkip(unprovenPrefix.code)
          ? "skipped"
          : "error";
        return {
          kind: "record-error",
          relPath,
          errorRelPath: unprovenPrefix.relPath || relPath,
          status,
          code: unprovenPrefix.code,
          message: unprovenPrefix.message,
        };
      }

      const absPath = join(collection.path, relPath);
      let stats: Awaited<ReturnType<typeof stat>>;
      try {
        stats = await stat(absPath);
      } catch (error) {
        const errorCode =
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : undefined;
        if (errorCode !== "ENOENT") {
          return {
            kind: "done",
            result: {
              relPath,
              status: "error",
              errorCode: "STAT_FAILED",
              errorMessage:
                error instanceof Error ? error.message : "Failed to stat file",
            },
          };
        }
        // A file is only proven deleted while its collection root can be
        // listed. Checked per absence: the root can vanish mid-batch.
        const rootError = await unavailableRootMessage(collection.path);
        if (rootError) {
          rootUnavailable = rootError;
          return {
            kind: "done",
            result: {
              relPath,
              status: "error",
              errorCode: "SOURCE_AVAILABILITY_UNKNOWN",
              errorMessage: rootError,
            },
          };
        }
        const preCollectFailed = await collectPreWriteSources(
          relPath,
          existingDoc,
          recordDocuments
        );
        if (preCollectFailed) {
          return { kind: "done", result: preCollectFailed };
        }
        const hasActiveToInactivate =
          Boolean(existingDoc?.active) ||
          recordDocuments.some((document) => document.active);
        if (!hasActiveToInactivate) {
          return {
            kind: "done",
            result: {
              relPath,
              status: existingDoc ? "unchanged" : "skipped",
              docid: existingDoc?.docid,
            },
          };
        }
        return {
          kind: "inactivate",
          relPath,
          existingDoc,
          recordDocuments,
        };
      }

      if (!stats.isFile()) {
        return {
          kind: "done",
          result: {
            relPath,
            status: "error",
            errorCode: "NOT_FILE",
            errorMessage: "Path is not a file",
          },
        };
      }

      let canonicalSourcePath: string;
      try {
        if (cachedCollectionRoot === undefined) {
          cachedCollectionRoot = await realpath(collection.path);
        }
        const sourcePath = await realpath(absPath);
        const sourceRelative = relative(cachedCollectionRoot, sourcePath);
        if (
          sourceRelative === ".." ||
          sourceRelative.startsWith(`..${sep}`) ||
          isAbsolute(sourceRelative)
        ) {
          return {
            kind: "done",
            result: {
              relPath,
              status: "error",
              errorCode: "PATH_OUTSIDE_COLLECTION",
              errorMessage: "Source path resolves outside the collection root.",
            },
          };
        }
        canonicalSourcePath = sourcePath;
      } catch {
        return {
          kind: "done",
          result: {
            relPath,
            status: "error",
            errorCode: "PATH_UNRESOLVED",
            errorMessage: "Source path could not be resolved safely.",
          },
        };
      }

      const sourceMtime = stats.mtime.toISOString();
      const sourceCtime = (
        stats.birthtime ??
        stats.ctime ??
        stats.mtime
      ).toISOString();
      const entry: WalkEntry = {
        absPath: canonicalSourcePath,
        relPath,
        size: stats.size,
        mtime: sourceMtime,
        ctime: sourceCtime,
      };

      const preparedFile = await this.prepareFileForSync(
        collection,
        entry,
        store,
        syncOptions,
        {
          configuredRecordAdapters,
          preloaded: {
            existing: existingDoc,
            priorRecordDocuments: recordDocuments,
          },
          preloadedStat: {
            sourceSize: stats.size,
            sourceMtime,
            sourceCtime,
          },
          // Targeted path sync (including watcher & explicit CLI reindex) stays
          // content-hash authoritative so retargeted symlinks and same-size
          // backdated replacements are always verified.
          allowStatFastPath: false,
        }
      );
      if (preparedFile.kind === "done") {
        const result = preparedFile.result;
        if (result.errorCode === "GENERATED_CONTEXT") {
          const preCollectFailed = await collectPreWriteSources(
            relPath,
            existingDoc,
            recordDocuments
          );
          if (preCollectFailed) {
            return { kind: "done", result: preCollectFailed };
          }
          const hasActiveToInactivate =
            Boolean(existingDoc?.active) ||
            recordDocuments.some((document) => document.active);
          if (!hasActiveToInactivate) {
            return { kind: "done", result };
          }
          return {
            kind: "inactivate",
            relPath,
            existingDoc,
            recordDocuments,
            overrideResult: result,
          };
        }
        // Unchanged (or read-only NOT_FILE/NOT_FOUND): skip backlink & post-write queries.
        return { kind: "done", result };
      }

      // Collect pre-write projection sources BEFORE persisting any change so a
      // backlink lookup failure never leaves a committed partial update.
      const preCollectFailed = await collectPreWriteSources(
        relPath,
        existingDoc,
        recordDocuments
      );
      if (preCollectFailed) {
        return { kind: "done", result: preCollectFailed };
      }

      if (preparedFile.kind === "record-container") {
        // Record containers manage their own streaming + single transaction
        // outside the batch BEGIN IMMEDIATE so they never hold a write lock while parsing.
        const result = await preparedFile.run();
        return { kind: "record-container-done", relPath, result };
      }

      return {
        kind: "write",
        relPath,
        persist: preparedFile.persist,
        estimatedBytes: preparedFile.estimatedBytes ?? 0,
      };
    };

    type BatchPathOutcome = {
      relPath: string;
      result: FileSyncResult;
      markedInactive: number;
      needsPostWriteProjection: boolean;
    };

    const needsProjection = (status: FileSyncResult["status"]): boolean =>
      status !== "unchanged" && status !== "error" && status !== "skipped";

    // Prepare each batch outside SQLite write transactions, flushing when the
    // batch reaches TX_BATCH_SIZE, TX_BATCH_MAX_BYTES of pending prepared data,
    // or a duplicate relPath (so repeated paths see prior writes).
    let cursor = 0;
    while (cursor < relPaths.length) {
      const preparedOps: PreparedPathOp[] = [];
      const batchSeen = new Set<string>();
      let pendingBytes = 0;
      while (cursor < relPaths.length && preparedOps.length < TX_BATCH_SIZE) {
        const relPath = relPaths[cursor];
        if (relPath === undefined || batchSeen.has(relPath)) {
          break;
        }
        batchSeen.add(relPath);
        cursor += 1;
        const op = await prepareOnePath(relPath);
        preparedOps.push(op);
        if (op.kind === "write") {
          pendingBytes += op.estimatedBytes;
          if (pendingBytes >= TX_BATCH_MAX_BYTES) {
            break;
          }
        }
      }

      let hasWrites = false;
      for (const op of preparedOps) {
        if (
          op.kind === "write" ||
          op.kind === "inactivate" ||
          op.kind === "record-error"
        ) {
          hasWrites = true;
          break;
        }
      }

      const commitBatch = async (): Promise<BatchPathOutcome[]> => {
        const outcomes: BatchPathOutcome[] = [];
        for (const op of preparedOps) {
          if (op.kind === "done") {
            outcomes.push({
              relPath: op.result.relPath,
              result: op.result,
              markedInactive: 0,
              needsPostWriteProjection: false,
            });
            continue;
          }
          if (op.kind === "record-container-done") {
            outcomes.push({
              relPath: op.relPath,
              result: op.result,
              markedInactive: 0,
              needsPostWriteProjection: needsProjection(op.result.status),
            });
            continue;
          }
          if (op.kind === "record-error") {
            await store
              .recordError({
                collection: collection.name,
                relPath: op.errorRelPath,
                code: op.code,
                message: op.message,
              })
              .catch(() => undefined);
            outcomes.push({
              relPath: op.relPath,
              result: {
                relPath: op.relPath,
                status: op.status,
                errorCode: op.code,
                errorMessage: op.message,
              },
              markedInactive: 0,
              needsPostWriteProjection: false,
            });
            continue;
          }
          if (op.kind === "inactivate") {
            const inactive = await this.inactivateOneAbsentSource(
              collection,
              store,
              op.relPath,
              projectionSourceIds,
              {
                existingDoc: op.existingDoc,
                recordDocuments: op.recordDocuments,
              }
            );
            const result =
              op.overrideResult && inactive.result.status !== "error"
                ? op.overrideResult
                : inactive.result;
            outcomes.push({
              relPath: op.relPath,
              result,
              markedInactive: inactive.markedInactive,
              needsPostWriteProjection: false,
            });
            continue;
          }
          const result = await op.persist();
          outcomes.push({
            relPath: op.relPath,
            result,
            markedInactive: 0,
            needsPostWriteProjection: needsProjection(result.status),
          });
        }
        return outcomes;
      };

      let batchOutcomes: BatchPathOutcome[];
      if (!hasWrites) {
        batchOutcomes = await commitBatch();
      } else if (store.withTransaction) {
        const txResult = await store.withTransaction(commitBatch);
        if (txResult.ok) {
          batchOutcomes = txResult.value;
        } else {
          batchOutcomes = preparedOps.map((op) => {
            if (op.kind === "done") {
              return {
                relPath: op.result.relPath,
                result: op.result,
                markedInactive: 0,
                needsPostWriteProjection: false,
              };
            }
            if (op.kind === "record-container-done") {
              return {
                relPath: op.relPath,
                result: op.result,
                markedInactive: 0,
                needsPostWriteProjection: needsProjection(op.result.status),
              };
            }
            return {
              relPath: op.relPath,
              result: {
                relPath: op.relPath,
                status: "error",
                errorCode: txResult.error.code,
                errorMessage: txResult.error.message,
              },
              markedInactive: 0,
              needsPostWriteProjection: false,
            };
          });
        }
      } else {
        batchOutcomes = await commitBatch();
      }

      for (const outcome of batchOutcomes) {
        markedInactive += outcome.markedInactive;
        const resultIdx = results.length;
        results.push(outcome.result);
        if (!outcome.needsPostWriteProjection) {
          continue;
        }
        // Post-write projection identity must succeed so typed-edge cleanup can run.
        const postError = await this.collectPostWriteProjectionIds(
          collection,
          store,
          outcome.relPath,
          projectionSourceIds
        );
        if (postError) {
          results[resultIdx] = postError;
        }
      }
    }

    const errors =
      syncOptions.projectTypedEdges === false
        ? []
        : await this.projectTypedEdges(store, syncOptions, projectionSourceIds);
    if (rootUnavailable) {
      // Collection-level, as a full sync reports it, so status, summaries and
      // the watcher's error path all carry the root and the original error.
      errors.unshift({
        relPath: "",
        code: "SOURCE_AVAILABILITY_UNKNOWN",
        message: rootUnavailable,
      });
      await store
        .recordError({
          collection: collection.name,
          relPath: "",
          code: "SOURCE_AVAILABILITY_UNKNOWN",
          message: rootUnavailable,
        })
        .catch(() => undefined);
    }
    return {
      ...summarizePathResults(
        collection.name,
        results,
        markedInactive,
        startedAt,
        errors
      ),
      ...(prepared.rechunkedMirrors
        ? { rechunkedMirrors: prepared.rechunkedMirrors }
        : {}),
    };
  }

  /**
   * Soft-delete active docs/record-container children for a proven-absent source.
   * Does not inspect disk — callers prove absence of an indexable file source.
   * Store lookup / backlink / mark failures surface as per-file errors (never
   * silent null/skip) so callers cannot advance snapshot authority.
   */
  private async inactivateOneAbsentSource(
    collection: Collection,
    store: StorePort,
    relPath: string,
    projectionSourceIds: Set<number>,
    preloaded?: {
      existingDoc: { id: number; active: boolean; docid?: string } | null;
      recordDocuments: Array<{ id: number; active: boolean; relPath: string }>;
    }
  ): Promise<{ result: FileSyncResult; markedInactive: number }> {
    let existingDoc = preloaded?.existingDoc ?? null;
    let recordDocuments = preloaded?.recordDocuments;

    if (!preloaded) {
      const recordDocumentsResult = await store.listRecordDocuments(
        collection.name,
        relPath
      );
      if (!recordDocumentsResult.ok) {
        return {
          result: {
            relPath,
            status: "error",
            errorCode: recordDocumentsResult.error.code,
            errorMessage: recordDocumentsResult.error.message,
          },
          markedInactive: 0,
        };
      }
      recordDocuments = recordDocumentsResult.value;
      const existingResult = await store.getDocument(collection.name, relPath);
      if (!existingResult.ok) {
        // ok:false is a hard per-file error — never treat as missing/skip.
        return {
          result: {
            relPath,
            status: "error",
            errorCode: existingResult.error.code,
            errorMessage: existingResult.error.message,
          },
          markedInactive: 0,
        };
      }
      existingDoc = existingResult.value;
      if (existingDoc) {
        const collectError = await this.collectProjectionSourceIds(
          store,
          existingDoc.id,
          projectionSourceIds
        );
        if (collectError) {
          return {
            result: {
              relPath,
              status: "error",
              errorCode: collectError.code,
              errorMessage: collectError.message,
            },
            markedInactive: 0,
          };
        }
      }
      for (const recordDocument of recordDocuments) {
        const collectError = await this.collectProjectionSourceIds(
          store,
          recordDocument.id,
          projectionSourceIds
        );
        if (collectError) {
          return {
            result: {
              relPath,
              status: "error",
              errorCode: collectError.code,
              errorMessage: collectError.message,
            },
            markedInactive: 0,
          };
        }
      }
    }

    const docs = recordDocuments ?? [];
    // Physical source path may own multiple logical docs (record containers).
    // Deduplicate while preserving the primary source path first.
    const activePathSet = new Set<string>();
    if (existingDoc?.active) {
      activePathSet.add(relPath);
    }
    for (const document of docs) {
      if (document.active) {
        activePathSet.add(document.relPath);
      }
    }
    const activePaths = [...activePathSet];
    if (activePaths.length > 0) {
      const inactiveResult = await store.markInactive(
        collection.name,
        activePaths
      );
      if (!inactiveResult.ok) {
        return {
          result: {
            relPath,
            status: "error",
            errorCode: inactiveResult.error.code,
            errorMessage: inactiveResult.error.message,
          },
          markedInactive: 0,
        };
      }
      return {
        result: {
          relPath,
          status: "updated",
          docid: existingDoc?.docid,
        },
        markedInactive: inactiveResult.value,
      };
    }
    return {
      result: {
        relPath,
        status: existingDoc ? "unchanged" : "skipped",
        docid: existingDoc?.docid,
      },
      markedInactive: 0,
    };
  }

  /**
   * Collect source doc ids that need typed-edge re-projection after a change.
   * Backlink lookup failures are fatal for the caller (not silently ignored).
   */
  private async collectProjectionSourceIds(
    store: StorePort,
    documentId: number,
    sourceIds: Set<number>
  ): Promise<{ code: string; message: string } | null> {
    sourceIds.add(documentId);
    const [linkBacklinks, edgeBacklinks] = await Promise.all([
      store.getBacklinksForDoc(documentId),
      store.getEdgeBacklinksForDoc(documentId),
    ]);
    if (!linkBacklinks.ok) {
      return {
        code: linkBacklinks.error.code,
        message: linkBacklinks.error.message,
      };
    }
    if (!edgeBacklinks.ok) {
      return {
        code: edgeBacklinks.error.code,
        message: edgeBacklinks.error.message,
      };
    }
    for (const backlink of linkBacklinks.value) {
      sourceIds.add(backlink.sourceDocId);
    }
    for (const backlink of edgeBacklinks.value) {
      sourceIds.add(backlink.sourceDocId);
    }
    return null;
  }

  private projectTypedEdges(
    store: StorePort,
    options: SyncOptions,
    sourceDocumentIds?: Set<number>
  ): Promise<Array<{ relPath: string; code: string; message: string }>> {
    return projectGraph(store, options, sourceDocumentIds);
  }

  /**
   * Explicitly relocate indexed documents to another collection and/or path,
   * keeping their identity and derived data (see `./relocate`). Refused items
   * are left untouched for `gno update`.
   */
  async relocateDocuments(
    collections: readonly Collection[],
    store: StorePort,
    requests: readonly RelocationRequest[],
    options: SyncOptions & { dryRun?: boolean } = {}
  ): Promise<RelocationResult> {
    const syncOptions = {
      ...options,
      contentTypeRules: options.contentTypeRules ?? [],
      contentTypeRulesFingerprint:
        options.contentTypeRulesFingerprint ??
        fingerprintContentTypeMetadataRules(options.contentTypeRules ?? []),
    };
    const plan = await planRelocations(store, collections, requests);
    return executeRelocations(
      {
        ingestVersion: INGEST_VERSION,
        detectMime: (relPath, sniff) =>
          this.mimeDetector.detect(relPath, sniff),
        reader: (mode) => this.sourceReaderFactory(mode),
        directoryAvailability: (mode) =>
          memoizeDirectoryAvailability(this.directoryAvailabilityFactory(mode)),
        hasRecordAdapter: async (collection, mime, ext) =>
          (await this.selectRecordAdapter(collection, mime, ext)) !== undefined,
        prepare: (request) => {
          const budget = this.fileBudget(
            syncOptions,
            request.input.limits?.timeoutMs ?? DEFAULT_LIMITS.timeoutMs
          );
          return this.prepare(request, budget, {
            onPrevious: () => undefined,
            onStarted: () => {
              budget.startedAt = performance.now();
            },
            transferInputBytes: true,
          });
        },
        collectProjectionSources: (documentId, into) =>
          this.collectProjectionSourceIds(store, documentId, into),
        projectGraph: (sources) =>
          syncOptions.projectTypedEdges === false
            ? Promise.resolve([])
            : this.projectTypedEdges(store, syncOptions, sources),
      },
      store,
      collections,
      plan,
      syncOptions
    );
  }

  /** Run an exact global typed-edge reconciliation with cooperative yields. */
  reconcileTypedEdges(
    store: StorePort,
    options: SyncOptions = {}
  ): Promise<Array<{ relPath: string; code: string; message: string }>> {
    return projectGraph(store, options, undefined, true);
  }

  /**
   * Sync a single collection.
   */
  // oxlint-disable-next-line max-lines-per-function -- sync orchestration with git and progress
  async syncCollection(
    collection: Collection,
    store: StorePort,
    options: SyncOptions = {}
  ): Promise<CollectionSyncResult> {
    const startTime = Date.now();
    const prepared = await prepareChunking(store, this.chunker, options);
    const syncOptions: SyncOptions = {
      ...prepared.options,
      contentTypeRules: options.contentTypeRules ?? [],
      contentTypeRulesFingerprint:
        options.contentTypeRulesFingerprint ??
        fingerprintContentTypeMetadataRules(options.contentTypeRules ?? []),
    };
    const errors: Array<{ relPath: string; code: string; message: string }> =
      [];

    // 1. Run preflight commands
    if (options.runUpdateCmd !== false && collection.updateCmd) {
      enforceCollectionEgress({
        collections: [collection],
        action: "export",
        destinationZone: "remote",
        caller: { authenticated: true, operationAuthorized: true },
        contentClass: "source",
      });
      await runUpdateCmd(
        collection.path,
        collection.updateCmd,
        collection.updateCmdTimeoutMs
      );
    }

    if (options.gitPull && (await isGitRepo(collection.path))) {
      enforceCollectionEgress({
        collections: [collection],
        action: "export",
        destinationZone: "remote",
        caller: { authenticated: true, operationAuthorized: true },
        contentClass: "metadata",
      });
      await gitPull(collection.path);
    }

    // 2. Walk collection (local mode refuses dataless/unproven directory descent)
    const maxBytes = options.limits?.maxBytes ?? DEFAULT_LIMITS.maxBytes;
    const availabilityMode = resolveSourceAvailability(collection, syncOptions);
    const directoryAvailability = memoizeDirectoryAvailability(
      this.directoryAvailabilityFactory(availabilityMode)
    );
    const walkConfig = {
      ...collectionToWalkConfig(collection, maxBytes, syncOptions),
      sourceAvailability: availabilityMode,
      directoryAvailability,
    };
    tracePhase(`sync: walking ${collection.name}`);
    const { entries, skipped } = await this.walker.walk(walkConfig);
    tracePhase(`sync: walked ${entries.length} entries`);

    // Track seen paths for marking inactive
    // Only include TOO_LARGE files (they exist but are unprocessable)
    // EXCLUDED files should NOT be in seenPaths - if config changes to exclude
    // a previously-included file, that doc SHOULD be marked inactive
    // Unproven prefixes (dataless / availability-unknown dirs) preserve
    // previously indexed descendants — never treat them as proven deletions.
    const seenPaths = new Set<string>();
    const unprovenPrefixes: string[] = [];
    for (const skip of skipped) {
      if (skip.reason === "TOO_LARGE") {
        seenPaths.add(skip.relPath);
      }
      if (skip.unprovenPrefix || isUnprovenAbsenceCode(skip.reason)) {
        unprovenPrefixes.push(skip.relPath);
      }
    }

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    let errored = 0;
    let dynamicSkipped = 0;
    const fileResults: FileSyncResult[] = [];

    // 3. Record TOO_LARGE / availability-prefix outcomes for receipts
    for (const skip of skipped) {
      if (skip.reason === "TOO_LARGE") {
        const recordResult = await store.recordError({
          collection: collection.name,
          relPath: skip.relPath,
          code: "TOO_LARGE",
          message: `File size ${skip.size} exceeds limit ${maxBytes}`,
        });
        // Log failure but continue
        if (!recordResult.ok) {
          errors.push({
            relPath: skip.relPath,
            code: "STORE_ERROR",
            message: `Failed to record error: ${recordResult.error.message}`,
          });
        }
        errors.push({
          relPath: skip.relPath,
          code: "TOO_LARGE",
          message: `File size ${skip.size} exceeds limit ${maxBytes}`,
        });
        continue;
      }
      if (skip.unprovenPrefix || isUnprovenAbsenceCode(skip.reason)) {
        const message =
          skip.message ??
          `Directory availability refused descent (${skip.reason})`;
        await store
          .recordError({
            collection: collection.name,
            relPath: skip.relPath,
            code: skip.reason,
            message,
          })
          .catch(() => undefined);
        errors.push({
          relPath: skip.relPath,
          code: skip.reason,
          message,
        });
        const isSkip = isSourceAvailabilitySkip(skip.reason);
        fileResults.push({
          relPath: skip.relPath === "" ? "." : skip.relPath,
          status: isSkip ? "skipped" : "error",
          errorCode: skip.reason,
          errorMessage: message,
        });
        if (!isSkip) {
          errored += 1;
        }
      }
    }

    // 4. Preload collection documents once (eliminates 2N per-file lookups) and
    //    decouple CPU/IO preparation from batched SQLite commit transactions.
    const configuredRecordAdapters =
      await this.resolveConfiguredRecordAdapters(collection);
    const existingDocsResult = await store.listDocuments(collection.name);
    let docByRelPath: Map<string, DocumentRow> | undefined;
    let recordsBySourcePath: Map<string, DocumentRow[]> | undefined;
    if (existingDocsResult.ok) {
      docByRelPath = new Map<string, DocumentRow>();
      recordsBySourcePath = new Map<string, DocumentRow[]>();
      for (const document of existingDocsResult.value) {
        docByRelPath.set(document.relPath, document);
        if (document.recordSourcePath) {
          let list = recordsBySourcePath.get(document.recordSourcePath);
          if (!list) {
            list = [];
            recordsBySourcePath.set(document.recordSourcePath, list);
          }
          list.push(document);
        }
      }
    }

    const recordFileResult = (
      entry: WalkEntry,
      result: FileSyncResult
    ): void => {
      if (result.errorCode === "GENERATED_CONTEXT") {
        seenPaths.delete(entry.relPath);
      }
      fileResults.push(result);
      switch (result.status) {
        case "added":
          added += 1;
          break;
        case "updated":
          updated += 1;
          break;
        case "unchanged":
          unchanged += 1;
          break;
        case "error":
          errored += 1;
          if (result.errorCode && result.errorMessage) {
            errors.push({
              relPath: result.relPath,
              code: result.errorCode,
              message: result.errorMessage,
            });
          }
          break;
        case "skipped":
          dynamicSkipped += 1;
          if (result.errorCode && result.errorMessage) {
            errors.push({
              relPath: result.relPath,
              code: result.errorCode,
              message: result.errorMessage,
            });
          }
          break;
      }
    };

    const buildContext = (entry: WalkEntry): ProcessFileContext => ({
      configuredRecordAdapters,
      ...(docByRelPath && recordsBySourcePath
        ? {
            preloaded: {
              existing: docByRelPath.get(entry.relPath) ?? null,
              priorRecordDocuments:
                recordsBySourcePath.get(entry.relPath) ?? [],
            },
          }
        : {}),
    });

    const concurrency = Math.max(
      1,
      Math.min(MAX_CONCURRENCY, options.concurrency ?? DEFAULT_CONCURRENCY)
    );
    const semaphore = concurrency > 1 ? new Semaphore(concurrency) : undefined;

    const prepareBatchEntry = async (
      entry: WalkEntry
    ): Promise<PreparedFileSync> => {
      const item = await this.prepareFileForSync(
        collection,
        entry,
        store,
        syncOptions,
        buildContext(entry)
      );
      if (item.kind === "record-container") {
        return { kind: "done", result: await item.run() };
      }
      return item;
    };

    let entryCursor = 0;
    while (entryCursor < entries.length) {
      const batch: WalkEntry[] = [];
      let preparedBatch: PreparedFileSync[];

      // Prepare batch outside any SQLite write transaction (sequentially or
      // with bounded concurrency), preserving deterministic `batch` order and
      // bounding pending prepared bytes by TX_BATCH_MAX_BYTES so multi-MB files
      // flush and release memory before preparing subsequent entries.
      if (!semaphore) {
        preparedBatch = [];
        let pendingBytes = 0;
        while (entryCursor < entries.length && batch.length < TX_BATCH_SIZE) {
          const entry = entries[entryCursor];
          if (!entry) break;
          entryCursor += 1;
          seenPaths.add(entry.relPath);
          batch.push(entry);
          const item = await prepareBatchEntry(entry);
          preparedBatch.push(item);
          if (item.kind === "write") {
            pendingBytes += item.estimatedBytes ?? 0;
            if (pendingBytes >= TX_BATCH_MAX_BYTES) {
              break;
            }
          }
        }
      } else {
        let batchSourceBytes = 0;
        const maxSourceBytes = TX_BATCH_MAX_BYTES / 2;
        while (entryCursor < entries.length && batch.length < TX_BATCH_SIZE) {
          const entry = entries[entryCursor];
          if (!entry) break;
          if (
            batch.length > 0 &&
            batchSourceBytes + entry.size > maxSourceBytes
          ) {
            break;
          }
          entryCursor += 1;
          seenPaths.add(entry.relPath);
          batch.push(entry);
          batchSourceBytes += entry.size;
        }
        preparedBatch = await Promise.all(
          batch.map(async (entry) => {
            await semaphore.acquire();
            try {
              return await prepareBatchEntry(entry);
            } finally {
              semaphore.release();
            }
          })
        );
      }

      let hasWrites = false;
      for (const item of preparedBatch) {
        if (item.kind === "write") {
          hasWrites = true;
          break;
        }
      }

      if (!hasWrites) {
        for (let idx = 0; idx < batch.length; idx += 1) {
          const item = preparedBatch[idx];
          const entry = batch[idx];
          if (item && item.kind === "done" && entry) {
            recordFileResult(entry, item.result);
          }
        }
        continue;
      }

      const commitBatch = async (): Promise<FileSyncResult[]> => {
        const batchResults: FileSyncResult[] = [];
        for (let idx = 0; idx < batch.length; idx += 1) {
          const item = preparedBatch[idx];
          if (!item) continue;
          const result =
            item.kind === "done"
              ? item.result
              : item.kind === "record-container"
                ? await item.run()
                : await item.persist();
          batchResults.push(result);
        }
        return batchResults;
      };

      if (store.withTransaction) {
        const txResult = await store.withTransaction(commitBatch);
        if (!txResult.ok) {
          errors.push({
            relPath: "(transaction batch)",
            code: txResult.error.code,
            message: txResult.error.message,
          });
          break; // Abort on transaction failure
        }
        for (let idx = 0; idx < batch.length; idx += 1) {
          const entry = batch[idx];
          const result = txResult.value[idx];
          if (entry && result) recordFileResult(entry, result);
        }
      } else {
        const batchResults = await commitBatch();
        for (let idx = 0; idx < batch.length; idx += 1) {
          const entry = batch[idx];
          const result = batchResults[idx];
          if (entry && result) recordFileResult(entry, result);
        }
      }
    }

    // 5. Mark missing files as inactive (inventory failures are hard errors).
    //    Reuses the preloaded collection inventory from step 4 (every file
    //    added/updated in step 4 has its sourcePath in seenPaths unless it was
    //    a compiled-context path that must be inactivated).
    let markedInactive = 0;
    let inventoryErrored = 0;
    if (!existingDocsResult.ok) {
      inventoryErrored += 1;
      errors.push({
        relPath: "",
        code: existingDocsResult.error.code,
        message: existingDocsResult.error.message,
      });
    } else {
      const missingPaths = existingDocsResult.value
        .filter((document) => {
          if (!document.active) {
            return false;
          }
          const sourcePath = document.recordSourcePath ?? document.relPath;
          if (seenPaths.has(sourcePath)) {
            return false;
          }
          // Absence under an unenumerated/unproven prefix is not proven deletion.
          if (relPathUnderAnyPrefix(sourcePath, unprovenPrefixes)) {
            return false;
          }
          return true;
        })
        .map((d) => d.relPath);

      if (missingPaths.length > 0) {
        const markResult = await store.markInactive(
          collection.name,
          missingPaths
        );
        if (markResult.ok) {
          markedInactive = markResult.value;
        } else {
          inventoryErrored += missingPaths.length;
          errors.push({
            relPath: missingPaths[0] ?? "",
            code: markResult.error.code,
            message: markResult.error.message,
          });
          for (const missingPath of missingPaths) {
            fileResults.push({
              relPath: missingPath,
              status: "error",
              errorCode: markResult.error.code,
              errorMessage: markResult.error.message,
            });
          }
        }
      }
    }

    // Nested vaults (their own `.obsidian/`) are discovered from the synced
    // document directories; a change re-fingerprints the graph projection.
    const nestedRefresh = await store.refreshCollectionNestedWorkspaces?.(
      collection.name
    );
    if (nestedRefresh && !nestedRefresh.ok) {
      errors.push({
        relPath: "(link workspace)",
        code: nestedRefresh.error.code,
        message: nestedRefresh.error.message,
      });
    }

    if (syncOptions.projectTypedEdges !== false) {
      errors.push(...(await this.projectTypedEdges(store, syncOptions)));
    }

    const walkerSkippedCount = skipped.filter(
      (skip) =>
        skip.reason === "TOO_LARGE" ||
        skip.reason === "EXCLUDED" ||
        isSourceAvailabilitySkip(skip.reason)
    ).length;

    return {
      collection: collection.name,
      ...(prepared.rechunkedMirrors
        ? { rechunkedMirrors: prepared.rechunkedMirrors }
        : {}),
      filesProcessed: entries.length + inventoryErrored,
      filesAdded: added,
      filesUpdated: updated,
      filesUnchanged: unchanged,
      filesErrored: errored + inventoryErrored,
      filesSkipped: walkerSkippedCount + dynamicSkipped,
      filesMarkedInactive: markedInactive,
      durationMs: Date.now() - startTime,
      files: fileResults,
      errors,
    };
  }

  /**
   * Sync all collections.
   */
  async syncAll(
    collections: Collection[],
    store: StorePort,
    options: SyncOptions = {}
  ): Promise<SyncResult> {
    const startTime = Date.now();
    tracePhase("sync: preparing chunking");
    const prepared = await prepareChunking(store, this.chunker, options);
    tracePhase("sync: chunking prepared");
    const results: CollectionSyncResult[] = [];
    const deferredProjectionOptions: SyncOptions = {
      ...prepared.options,
      projectTypedEdges: false,
    };

    for (const collection of collections) {
      const result = await this.syncCollection(
        collection,
        store,
        deferredProjectionOptions
      );
      results.push(result);
    }

    tracePhase("sync: collections done");
    let graphRebuild: SyncResult["graphRebuild"];
    if (results.length > 0) {
      const projectionErrors = await this.projectTypedEdges(store, {
        ...options,
        onGraphRebuild: (reason) => {
          graphRebuild = reason;
          options.onGraphRebuild?.(reason);
        },
      });
      results.at(-1)?.errors.push(...projectionErrors);
    }

    tracePhase("sync: typed edges projected");
    // Aggregate totals
    const totals = results.reduce(
      (acc, r) => ({
        processed: acc.processed + r.filesProcessed,
        added: acc.added + r.filesAdded,
        updated: acc.updated + r.filesUpdated,
        errored: acc.errored + r.filesErrored,
        skipped: acc.skipped + r.filesSkipped,
      }),
      { processed: 0, added: 0, updated: 0, errored: 0, skipped: 0 }
    );

    return {
      collections: results,
      ...(prepared.rechunkedMirrors
        ? { rechunkedMirrors: prepared.rechunkedMirrors }
        : {}),
      ...(graphRebuild ? { graphRebuild } : {}),
      totalDurationMs: Date.now() - startTime,
      totalFilesProcessed: totals.processed,
      totalFilesAdded: totals.added,
      totalFilesUpdated: totals.updated,
      totalFilesErrored: totals.errored,
      totalFilesSkipped: totals.skipped,
    };
  }
}

/**
 * Default sync service instance.
 */
export const defaultSyncService = new SyncService();
