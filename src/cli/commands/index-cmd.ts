/**
 * gno index command implementation.
 * Build or update the index end-to-end as two separable, resumable stages:
 * `lexical` (sync) then `embed`. Each stage reports its own receipt state and
 * counts; the run exits 0 only when every attempted stage completed (fn-132).
 *
 * @module src/cli/commands/indexCmd
 */

import type { VectorSourceReceipt } from "../../embed/vector-sources";

import { isInitialized } from "../../config";
import {
  parsePathsFromStdin,
  resolveReindexScope,
} from "../../core/reindex-paths";
import {
  type CliWriteLeaseOptions,
  type WriteLeaseContention,
  withCliWriteLease,
} from "../../core/write-lease";
import {
  clearIndexStage,
  findInterruptedStage,
  formatInterruptedStage,
  type IndexStageState,
  type InterruptedStage,
  markIndexStageFinished,
  markIndexStageRunning,
  readIndexStageState,
} from "../../embed/stage-state";
import {
  defaultSyncService,
  type SyncResult,
  withContentTypeRules,
} from "../../ingestion";
import { loadConfigCached } from "../config-cache";
import { CliError } from "../errors";
import {
  type EmbedResult,
  embedStageOutcome,
  formatEmbeddedChunks,
} from "./embed";
import {
  formatSyncResultLines,
  initStore,
  reportSlowConversion,
} from "./shared";

/**
 * Options for index command.
 */
export interface IndexOptions extends CliWriteLeaseOptions {
  /** Override config path */
  configPath?: string;
  /** Index name */
  indexName?: string;
  /** Scope to single collection */
  collection?: string;
  /** Reindex only these files of `collection` */
  paths?: string[];
  /** Read newline-delimited file paths for `collection` from stdin */
  pathsStdin?: boolean;
  /** Run ingestion only, skip embedding */
  noEmbed?: boolean;
  /**
   * Skip typed-edge graph projection. The graph state stays dirty, so the next
   * graph-enabled sync reconciles every change made meanwhile.
   */
  noGraph?: boolean;
  /** Download models if missing */
  modelsPull?: boolean;
  /** Run git pull in git repositories */
  gitPull?: boolean;
  /** Asked for vectors first, instead of `embedSources` */
  from?: string[];
  /** Accept defaults, no prompts */
  yes?: boolean;
  /** Verbose output */
  verbose?: boolean;
  /** Emit the complete structured index receipt. */
  json?: boolean;
}

/** Receipt for the lexical (sync) stage. */
export interface LexicalStageReceipt {
  state: IndexStageState;
  filesProcessed: number;
  filesAdded: number;
  filesUpdated: number;
  filesErrored: number;
  filesSkipped: number;
  durationMs: number;
  error?: string;
}

/** Receipt for the embed stage. */
export interface EmbedStageReceipt {
  state: IndexStageState;
  embedded: number;
  errors: number;
  contentionErrors: number;
  durationMs: number;
  /** Why the stage was skipped (`--no-embed`, lexical failure). */
  reason?: string;
  error?: string;
}

export interface IndexStageReceipts {
  lexical: LexicalStageReceipt;
  embed: EmbedStageReceipt;
}

export interface IndexEmbedSummary {
  embedded: number;
  errors: number;
  contentionErrors: number;
  duration: number;
  /** Chunks whose vector came from a source; not part of `embedded`. */
  fetched?: number;
  sources?: VectorSourceReceipt[];
}

/** Receipt fields shared by successful and failed runs that reached a stage. */
export interface IndexReceipt {
  stages: IndexStageReceipts;
  /** Stage a previous run left `running`; null when the run started clean. */
  resumedFrom: InterruptedStage | null;
  syncResult?: SyncResult;
  embedSkipped: boolean;
  embedResult?: IndexEmbedSummary;
}

/**
 * Result of index command. A failure that reached a stage carries the partial
 * receipt (`stages` present); a failure before any stage (init, lease) does not.
 */
export type IndexResult =
  | ({ success: true; syncResult: SyncResult } & IndexReceipt)
  | ({ success: false; error: string } & IndexReceipt)
  | {
      success: false;
      error: string;
      contention?: WriteLeaseContention;
      stages?: undefined;
    };

const EMPTY_LEXICAL_COUNTS = {
  filesProcessed: 0,
  filesAdded: 0,
  filesUpdated: 0,
  filesErrored: 0,
  filesSkipped: 0,
  durationMs: 0,
} as const;

const EMPTY_EMBED_COUNTS = {
  embedded: 0,
  errors: 0,
  contentionErrors: 0,
  durationMs: 0,
} as const;

function lexicalReceipt(syncResult: SyncResult): LexicalStageReceipt {
  return {
    state: "completed",
    filesProcessed: syncResult.totalFilesProcessed,
    filesAdded: syncResult.totalFilesAdded,
    filesUpdated: syncResult.totalFilesUpdated,
    filesErrored: syncResult.totalFilesErrored,
    filesSkipped: syncResult.totalFilesSkipped,
    durationMs: syncResult.totalDurationMs,
  };
}

function skippedEmbedReceipt(reason: string): EmbedStageReceipt {
  return { state: "skipped", ...EMPTY_EMBED_COUNTS, reason };
}

function embedReceipt(result: EmbedResult): EmbedStageReceipt {
  if (!result.success) {
    return { state: "failed", ...EMPTY_EMBED_COUNTS, error: result.error };
  }
  const state = embedStageOutcome(result);
  const error =
    state === "failed"
      ? (result.syncError ??
        result.errorSamples?.[0] ??
        `${result.errors} chunks failed to embed`)
      : undefined;
  return {
    state,
    embedded: result.embedded,
    errors: result.errors,
    contentionErrors: result.contentionErrors,
    durationMs: Math.round(result.duration * 1000),
    ...(error ? { error } : {}),
  };
}

/**
 * Execute gno index command.
 */
export async function index(options: IndexOptions = {}): Promise<IndexResult> {
  let paths: string[] | null = null;
  if (options.paths !== undefined || options.pathsStdin) {
    // Validate path-scoped flags and resolve paths before waiting on stdin
    // (when flags already conflict), acquiring the write lease, or opening and
    // syncing the index database.
    if (!options.collection) {
      throw new CliError("VALIDATION", "paths require a collection");
    }
    if (options.gitPull) {
      throw new CliError(
        "VALIDATION",
        "paths cannot be combined with gitPull or an update command"
      );
    }
    const requestedPaths = options.pathsStdin
      ? [
          ...(options.paths ?? []),
          ...parsePathsFromStdin(await Bun.stdin.text()),
        ]
      : (options.paths ?? []);
    if (requestedPaths.length === 0) {
      throw new CliError("VALIDATION", "paths must list at least one path");
    }

    const initialized = await isInitialized(options.configPath);
    if (!initialized) {
      return { success: false, error: "GNO not initialized. Run: gno init" };
    }
    const configResult = await loadConfigCached(options.configPath);
    if (!configResult.ok) {
      return { success: false, error: configResult.error.message };
    }
    const targetCollection = configResult.value.collections.find(
      (c) => c.name === options.collection
    );
    if (!targetCollection) {
      return {
        success: false,
        error: `Collection not found: ${options.collection}`,
      };
    }
    try {
      paths = await resolveReindexScope(targetCollection, requestedPaths, {
        gitPull: options.gitPull,
        maxPaths: options.pathsStdin ? null : undefined,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      throw new CliError("VALIDATION", message.replace(/^[A-Z_]+: /, ""));
    }
  }

  return await withCliWriteLease(options, async () => {
    const initResult = await initStore({
      configPath: options.configPath,
      indexName: options.indexName,
      collection: options.collection,
    });
    if (!initResult.ok) {
      return { success: false, error: initResult.error };
    }

    const { store, collections, config } = initResult;
    const db = store.getRawDb();
    const embedSkipped = options.noEmbed ?? false;

    try {
      // Resume preamble (fn-132 R4): report a stage the previous run left
      // `running` before this run overwrites its marker.
      const resumedFrom = findInterruptedStage(readIndexStageState(db));
      if (resumedFrom && !options.json) {
        process.stderr.write(`${formatInterruptedStage(resumedFrom)}\n`);
      }

      // Lexical stage (sync). Per-file errors are counted, not fatal; only a
      // sync that cannot run at all fails the stage.
      markIndexStageRunning(db, "lexical", { collection: options.collection });
      let syncResult: SyncResult;
      try {
        const collection = collections[0];
        if (paths && collection) {
          const pathResult = await defaultSyncService.syncPaths(
            collection,
            store,
            paths,
            withContentTypeRules(
              {
                onSlowConversion: reportSlowConversion,
                ...(options.noGraph ? { projectTypedEdges: false } : {}),
              },
              config
            )
          );
          syncResult = {
            collections: [pathResult],
            totalDurationMs: pathResult.durationMs,
            totalFilesProcessed: pathResult.filesProcessed,
            totalFilesAdded: pathResult.filesAdded,
            totalFilesUpdated: pathResult.filesUpdated,
            totalFilesErrored: pathResult.filesErrored,
            totalFilesSkipped: pathResult.filesSkipped,
          };
        } else {
          syncResult = await defaultSyncService.syncAll(
            collections,
            store,
            withContentTypeRules(
              {
                gitPull: options.gitPull,
                runUpdateCmd: true,
                onSlowConversion: reportSlowConversion,
                ...(options.noGraph ? { projectTypedEdges: false } : {}),
              },
              config
            )
          );
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        markIndexStageFinished(db, "lexical", "failed");
        return {
          success: false,
          error: `Lexical sync failed: ${message}`,
          stages: {
            lexical: {
              state: "failed",
              ...EMPTY_LEXICAL_COUNTS,
              error: message,
            },
            embed: skippedEmbedReceipt("lexical stage failed"),
          },
          resumedFrom,
          embedSkipped,
        };
      }
      markIndexStageFinished(db, "lexical", "completed");
      const lexical = lexicalReceipt(syncResult);

      if (embedSkipped) {
        // A stale `embed: running` marker (killed embed run) was surfaced in
        // this run's preamble; settle it so the next run does not repeat it
        // or mask a real lexical interruption. Embed progress stays on disk.
        if (resumedFrom?.stage === "embed") {
          clearIndexStage(db, "embed");
        }
        return {
          success: true,
          syncResult,
          embedSkipped,
          stages: { lexical, embed: skippedEmbedReceipt("--no-embed") },
          resumedFrom,
        };
      }

      // Embed stage. embed() owns its own persisted marker.
      const { embed } = await import("./embed");
      const result = await embed({
        configPath: options.configPath,
        indexName: options.indexName,
        collection: options.collection,
        from: options.from,
        verbose: options.verbose,
        json: options.json,
        skipWriteLease: true,
        resumedFrom,
      });
      const embedStage = embedReceipt(result);
      const embedResult: IndexEmbedSummary | undefined = result.success
        ? {
            embedded: result.embedded,
            errors: result.errors,
            contentionErrors: result.contentionErrors,
            duration: result.duration,
            fetched: result.fetched,
            sources: result.sources,
          }
        : undefined;
      const receipt: IndexReceipt = {
        stages: { lexical, embed: embedStage },
        resumedFrom,
        syncResult,
        embedSkipped,
        ...(embedResult ? { embedResult } : {}),
      };

      if (embedStage.state !== "completed") {
        return {
          success: false,
          error: `Embed stage failed: ${embedStage.error ?? "unknown error"}`,
          ...receipt,
        };
      }
      return { success: true, syncResult, ...receipt };
    } finally {
      await store.close();
    }
  });
}

/**
 * Format index result for output.
 */
export function formatIndex(
  result: IndexResult,
  options: IndexOptions
): string {
  if (!result.success && !result.stages) {
    return `Error: ${result.error}`;
  }

  if (options.json) {
    return JSON.stringify(
      {
        success: result.success,
        ...(result.success ? {} : { error: result.error }),
        stages: result.stages,
        resumedFrom: result.resumedFrom,
        ...(result.syncResult ? { syncResult: result.syncResult } : {}),
        embedSkipped: result.embedSkipped,
        ...(result.embedResult ? { embedResult: result.embedResult } : {}),
      },
      null,
      2
    );
  }

  const { stages, embedSkipped } = result;
  const lines: string[] = [
    result.success ? "Indexing complete." : "Indexing failed.",
    "",
  ];

  if (result.syncResult) {
    lines.push(...formatSyncResultLines(result.syncResult, options));
  } else {
    lines.push(`Lexical stage ${stages.lexical.state}.`);
  }
  if (stages.lexical.error) {
    lines.push(`Lexical error: ${stages.lexical.error}`);
  }

  lines.push("");
  if (embedSkipped) {
    lines.push("Embedding skipped (--no-embed)");
  } else if (stages.embed.state === "skipped") {
    lines.push(`Embedding skipped (${stages.embed.reason ?? "not attempted"})`);
  } else if (result.embedResult) {
    const { errors, contentionErrors } = result.embedResult;
    lines.push(...formatEmbeddedChunks(result.embedResult));
    if (errors > 0) {
      lines.push(`${errors.toLocaleString()} chunks failed to embed.`);
    }
    if (contentionErrors > 0) {
      lines.push(
        `${contentionErrors.toLocaleString()} chunks deferred by index contention (SQLITE_BUSY) — not embedding failures. Rerun \`gno embed\` when the other writer finishes.`
      );
    }
  }
  if (stages.embed.state === "failed") {
    lines.push(
      `Embed stage failed: ${stages.embed.error ?? "unknown error"}. Lexical index is intact; rerun \`gno embed\` to resume from persisted progress.`
    );
  }

  return lines.join("\n");
}
