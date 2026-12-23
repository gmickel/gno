/**
 * gno doctor command implementation.
 * Diagnose configuration and dependencies.
 *
 * @module src/cli/commands/doctor
 */

import { Database } from "bun:sqlite";
import { stat } from "node:fs/promises";
// node:os: arch/platform detection (no Bun equivalent)
import { arch, platform } from "node:os";

import type { Config } from "../../config/types";
import type { ActivationStatus } from "../../core/activation-status";
import type { ModelCacheEntry } from "../../llm/types";
import type {
  VectorPartitionStatus,
  VectorRuntimeStatus,
} from "../../store/vector/status";

import { getIndexDbPath, getModelsCachePath } from "../../app/constants";
import {
  DEFAULT_BUSY_TIMEOUT_MS,
  getConfigPaths,
  isInitialized,
  loadConfig,
} from "../../config";
import { isConnectorActivationComplete } from "../../core/activation-connector-health";
import {
  findingsRunStatePathForIndex,
  readFindingsRunStatus,
  resolveFindingsSchedule,
} from "../../core/findings-run-state";
import { formatVectorPartitionLines } from "../../core/vector-partition-status";
import { getEmbeddingFingerprint } from "../../embed/fingerprint";
import {
  backendSetting,
  fasterBackend,
  formatEstimate,
  formatRate,
} from "../../embed/rate-report";
import { backendOf, readEmbedRates } from "../../embed/rate-store";
import { getCodeChunkingStatus } from "../../ingestion/chunker";
import { checkCollectionRoots } from "../../ingestion/source-availability/root";
import { ModelCache } from "../../llm/cache";
import { isHttpModelUri } from "../../llm/httpEmbedding";
import { getActivePreset, resolveModelUri } from "../../llm/registry";
import { SqliteAdapter } from "../../store/sqlite/adapter";
import { loadFts5Snowball } from "../../store/sqlite/fts5-snowball";
import {
  getCustomSqlitePath,
  getExtensionLoadingMode,
  getLoadAttempts,
} from "../../store/sqlite/setup";
import { COARSE_ROUTER_DEFAULTS } from "../../store/vector/coarse-router";
import { getStoredEmbeddingFingerprint } from "../../store/vector/freshness";
import {
  currentOwnerCount,
  recordedRuntimeCaller,
} from "../../store/vector/runtime-compat";
import { storedVectorPartition } from "../../store/vector/status";
import {
  checkRegistrationRuntimes,
  checkResidentRuntimes,
  formatRuntimeIssue,
  type RuntimeIssue,
} from "../runtime-health";
import {
  buildDoctorActivation,
  checkConnectorActivation,
  checkRetrievalActivation,
} from "./doctor-activation";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** `info` reports a state that needs no repair, such as an empty collection. */
export type DoctorCheckStatus = "ok" | "info" | "warn" | "error";

export interface DoctorCheck {
  name: string;
  status: DoctorCheckStatus;
  message: string;
  /** Additional diagnostic details (shown in verbose/json output) */
  details?: string[];
  /** Embedding fingerprint diagnostics for machine consumers */
  embeddingFingerprint?: EmbeddingFingerprintHealth;
  /** Vector partitions; `retrieval` marks the one status and search use */
  vectorPartitions?: VectorPartitionStatus[];
  vectorRuntime?: VectorRuntimeStatus;
  /** Last measured embedding speed on this machine (embedding-rate check) */
  embeddingRate?: EmbeddingRateHealth;
}

export interface EmbeddingRateHealth {
  backend: string;
  chunksPerSecond: number;
  measuredAt: string;
  pendingChunks: number;
  /** Time to embed the pending chunks at this speed. */
  estimatedSeconds: number;
  /** Another backend measured on this machine, when clearly faster. */
  faster?: { backend: string; chunksPerSecond: number; setting: string };
}

export interface EmbeddingFingerprintGroup {
  model: string;
  fingerprint: string;
  count: number;
  current: boolean;
  legacy: boolean;
}

export interface EmbeddingFingerprintHealth {
  model: string;
  currentFingerprint: string;
  pendingChunks: number;
  legacyChunks: number;
  mixedGroups: number;
  groups: EmbeddingFingerprintGroup[];
}

export interface DoctorOptions {
  /** Override config path */
  configPath?: string;
  /** Index name */
  indexName?: string;
  /** Output as JSON */
  json?: boolean;
  /** Output as Markdown */
  md?: boolean;
}

export interface DoctorResult {
  healthy: boolean;
  checks: DoctorCheck[];
  activation: ActivationStatus;
}

/** Whether doctor found a process-failing check (warnings remain exit-safe). */
export function hasCriticalDoctorErrors(
  checks: readonly DoctorCheck[]
): boolean {
  return checks.some(({ status }) => status === "error");
}

// ─────────────────────────────────────────────────────────────────────────────
// Checks
// ─────────────────────────────────────────────────────────────────────────────

async function checkConfig(configPath?: string): Promise<DoctorCheck> {
  const initialized = await isInitialized(configPath);
  if (!initialized) {
    return {
      name: "config",
      status: "error",
      message: "Config not found. Run: gno init",
    };
  }

  const configResult = await loadConfig(configPath);
  if (!configResult.ok) {
    return {
      name: "config",
      status: "error",
      message: `Config invalid: ${configResult.error.message}`,
    };
  }

  const paths = getConfigPaths();
  return {
    name: "config",
    status: "ok",
    message: `Config loaded: ${paths.configFile}`,
  };
}

async function checkDatabase(indexName?: string): Promise<DoctorCheck> {
  const dbPath = getIndexDbPath(indexName);

  try {
    await stat(dbPath);
    return {
      name: "database",
      status: "ok",
      message: `Database found: ${dbPath}`,
    };
  } catch {
    return {
      name: "database",
      status: "warn",
      message: "Database not found. Run: gno init",
    };
  }
}

/**
 * Report live SQLite PRAGMAs (`busy_timeout` and `mmap_size`) read back from
 * the open index connection, not config echoes or requested ceilings.
 */
async function checkSqlitePragmas(
  config: Config,
  indexName?: string
): Promise<DoctorCheck[]> {
  const dbPath = getIndexDbPath(indexName);

  try {
    await stat(dbPath);
  } catch {
    return [
      {
        name: "busy-timeout",
        status: "warn",
        message: "Database not found. Run: gno init",
      },
      {
        name: "sqlite-mmap",
        status: "warn",
        message: "Database not found. Run: gno init",
      },
    ];
  }

  const store = new SqliteAdapter();
  const paths = getConfigPaths();
  store.setConfigPath(paths.configFile);

  const openResult = await store.open(
    dbPath,
    config.ftsTokenizer,
    config.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS
  );
  if (!openResult.ok) {
    return [
      {
        name: "busy-timeout",
        status: "warn",
        message: `busy_timeout unavailable: ${openResult.error.message}`,
      },
      {
        name: "sqlite-mmap",
        status: "warn",
        message: `mmap_size unavailable: ${openResult.error.message}`,
      },
    ];
  }

  try {
    const db = store.getRawDb();
    const timeout = db
      .query<{ timeout: number }, []>("PRAGMA busy_timeout")
      .get()?.timeout;
    const busyCheck: DoctorCheck =
      timeout === undefined
        ? {
            name: "busy-timeout",
            status: "warn",
            message: "PRAGMA busy_timeout returned no value",
          }
        : {
            name: "busy-timeout",
            status: "ok",
            message: `busy_timeout ${timeout}ms`,
          };

    const mmapSize = db
      .query<{ mmap_size: number }, []>("PRAGMA mmap_size")
      .get()?.mmap_size;
    const mmapCheck: DoctorCheck =
      mmapSize === undefined
        ? {
            name: "sqlite-mmap",
            status: "warn",
            message: "PRAGMA mmap_size returned no value",
          }
        : {
            name: "sqlite-mmap",
            status: "ok",
            message:
              mmapSize > 0
                ? `mmap_size ${mmapSize} bytes (${Math.round(mmapSize / (1024 * 1024))} MiB)`
                : "mmap_size 0 bytes (disabled)",
          };

    return [busyCheck, mmapCheck];
  } finally {
    await store.close();
  }
}

async function checkModels(config: Config): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const cache = new ModelCache(getModelsCachePath());
  const preset = getActivePreset(config);

  for (const type of ["embed", "rerank", "gen"] as const) {
    const uri = preset[type];
    const cached = await cache.isCached(uri);

    checks.push({
      name: `${type}-model`,
      status: cached ? "ok" : "warn",
      message: cached
        ? `${type} model cached`
        : `${type} model not cached. Run: gno models pull --${type}`,
    });
  }

  const integrity = await checkModelIntegrity(cache);
  if (integrity) checks.push(integrity);
  return checks;
}

/** Reports recorded verification results; hashes nothing and stays offline. */
async function checkModelIntegrity(
  cache: ModelCache
): Promise<DoctorCheck | undefined> {
  const name = "model-integrity";
  const models: ModelCacheEntry[] = [];
  for (const model of await cache.list())
    if (await Bun.file(model.path).exists()) models.push(model);
  if (!models.length) return undefined;
  const damaged = models.filter((m) => m.verification === "damaged");
  if (damaged.length)
    return {
      name,
      status: "warn",
      message: `${damaged.length} cached model(s) differ from the file Hugging Face publishes. Run: gno models verify`,
      details: damaged.map((m) => `${m.type}: ${m.uri}`),
    };
  const unverified = models.filter((m) => m.verification !== "verified");
  if (unverified.length)
    return {
      name,
      status: "info",
      message: `${unverified.length} cached model(s) never verified against the published SHA-256. Run: gno models verify`,
      details: unverified.map((m) => `${m.type}: ${m.uri}`),
    };
  return {
    name,
    status: "ok",
    message: `${models.length} cached model(s) verified`,
  };
}

function checkCodeChunking(): DoctorCheck {
  const status = getCodeChunkingStatus();
  return {
    name: "code-chunking",
    status: "ok",
    message: `${status.mode} structural chunking for ${status.supportedExtensions.join(", ")}`,
    details: [
      "Unsupported extensions fall back to the default markdown chunker.",
      "Chunking mode is automatic-only in the first pass.",
    ],
  };
}

const FINGERPRINT_DISPLAY_LENGTH = 12;
const LONG_BACKLOG_SECONDS = 3600;

/** Reads stored measurements only; never loads a model. */
async function checkEmbeddingRate(
  db: Database,
  model: string,
  pendingChunks: number
): Promise<DoctorCheck[]> {
  if (isHttpModelUri(model)) return [];
  const name = "embedding-rate";
  const rates = await readEmbedRates(model);
  const runtime = recordedRuntimeCaller(db, model)?.runtime;
  const current = rates.find((rate) => rate.runtime === runtime);
  if (!current)
    return [
      {
        name,
        status: "info",
        message:
          "embedding speed not measured on this machine yet; `gno embed` measures it",
      },
    ];
  const backend = backendOf(current.label);
  const chunksPerSecond = 1000 / current.msPerChunk;
  const estimatedSeconds = Math.ceil(
    (pendingChunks * current.msPerChunk) / 1000
  );
  const faster = fasterBackend(rates, {
    backend,
    msPerChunk: current.msPerChunk,
  });
  const details: string[] = [];
  if (estimatedSeconds > LONG_BACKLOG_SECONDS)
    details.push(
      "Embed in slices that release the index in between: gno embed --max-seconds 300"
    );
  if (faster)
    details.push(
      `${faster.backend} was measured at ${formatRate(1000 / faster.msPerChunk)} on this machine. Set ${backendSetting(faster.backend)} to use it.`
    );
  const backlog = pendingChunks
    ? `${pendingChunks.toLocaleString()} pending chunks need ${formatEstimate(estimatedSeconds * 1000)}`
    : "nothing pending";
  return [
    {
      name,
      status: details.length ? "warn" : "ok",
      message: `${backend}, ${formatRate(chunksPerSecond)}; ${backlog}`,
      details: details.length ? details : undefined,
      embeddingRate: {
        backend,
        chunksPerSecond: Number(chunksPerSecond.toFixed(2)),
        measuredAt: current.measuredAt,
        pendingChunks,
        estimatedSeconds,
        ...(faster
          ? {
              faster: {
                backend: faster.backend,
                chunksPerSecond: Number((1000 / faster.msPerChunk).toFixed(2)),
                setting: backendSetting(faster.backend),
              },
            }
          : {}),
      },
    },
  ];
}

function shortFingerprint(fingerprint: string): string {
  return fingerprint.slice(0, FINGERPRINT_DISPLAY_LENGTH);
}

function describeFingerprintGroup(group: EmbeddingFingerprintGroup): string {
  if (group.current) {
    return "current";
  }
  if (group.legacy) {
    return "legacy";
  }
  return "stale";
}

async function checkEmbeddingFingerprints(
  config: Config,
  indexName?: string
): Promise<DoctorCheck[]> {
  const dbPath = getIndexDbPath(indexName);
  try {
    await stat(dbPath);
  } catch {
    return [
      {
        name: "embedding-fingerprint",
        status: "warn",
        message: "Database not found. Run: gno init",
      },
    ];
  }

  const store = new SqliteAdapter();
  const paths = getConfigPaths();
  store.setConfigPath(paths.configFile);

  const openResult = await store.open(
    dbPath,
    config.ftsTokenizer,
    config.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS
  );
  if (!openResult.ok) {
    return [
      {
        name: "embedding-fingerprint",
        status: "warn",
        message: `Fingerprint health unavailable: ${openResult.error.message}`,
        details: ["Run: gno doctor --json", "Then run: gno embed"],
      },
    ];
  }

  try {
    const db = store.getRawDb();
    const model = resolveModelUri(config, "embed");
    const currentFingerprint = getStoredEmbeddingFingerprint(db, model);
    const statusResult = await store.getStatus({ embedModel: model });
    if (!statusResult.ok) {
      return [
        {
          name: "embedding-fingerprint",
          status: "warn",
          message: `Fingerprint health unavailable: ${statusResult.error.message}`,
          details: ["Run: gno embed"],
        },
      ];
    }

    // An index embedded since 2.7 keeps its vectors in the active partition;
    // legacy `content_vectors` count only before any partition activates.
    const partition = storedVectorPartition(db, model);
    const legacyChunks = partition
      ? 0
      : (db
          .query<{ count: number }, [string]>(
            `
          SELECT COUNT(*) as count
          FROM content_vectors v
          JOIN content_chunks c
            ON c.mirror_hash = v.mirror_hash
           AND c.seq = v.seq
          WHERE v.model = ?
            AND v.embed_fingerprint = ''
            AND EXISTS (
              SELECT 1 FROM documents d
              WHERE d.mirror_hash = c.mirror_hash
                AND d.active = 1
            )
        `
          )
          .get(model)?.count ?? 0);

    const groups = partition
      ? [
          {
            model,
            fingerprint: getEmbeddingFingerprint({
              modelUri: model,
              dimensions: partition.dimensions,
            }),
            count: currentOwnerCount(db, partition.partitionId),
          },
        ]
      : db
          .query<{ model: string; fingerprint: string; count: number }, []>(
            `
        SELECT
          v.model as model,
          v.embed_fingerprint as fingerprint,
          COUNT(*) as count
        FROM content_vectors v
        JOIN content_chunks c
          ON c.mirror_hash = v.mirror_hash
         AND c.seq = v.seq
        WHERE EXISTS (
          SELECT 1 FROM documents d
          WHERE d.mirror_hash = c.mirror_hash
            AND d.active = 1
        )
        GROUP BY v.model, v.embed_fingerprint
        ORDER BY count DESC, v.model ASC, v.embed_fingerprint ASC
      `
          )
          .all();
    const fingerprintGroups = groups.map((group) => ({
      model: group.model,
      fingerprint: group.fingerprint,
      count: group.count,
      current:
        group.model === model && group.fingerprint === currentFingerprint,
      legacy: group.fingerprint === "",
    }));

    const mixedGroups = fingerprintGroups.length;
    const pendingChunks = statusResult.value.embeddingBacklog;
    const hasWarnings =
      pendingChunks > 0 || legacyChunks > 0 || mixedGroups > 1;

    const health: EmbeddingFingerprintHealth = {
      model,
      currentFingerprint,
      pendingChunks,
      legacyChunks,
      mixedGroups,
      groups: fingerprintGroups,
    };

    const message =
      `current ${shortFingerprint(currentFingerprint)}, ` +
      `${pendingChunks} pending/stale, ${legacyChunks} legacy, ` +
      `${mixedGroups} group${mixedGroups === 1 ? "" : "s"}`;
    const details: string[] = [];

    if (hasWarnings) {
      details.push("Run: gno embed");
      details.push("If vectors still look stale, run: gno embed --force");
      for (const group of fingerprintGroups) {
        const label = describeFingerprintGroup(group);
        const fingerprint = group.legacy
          ? "(empty)"
          : shortFingerprint(group.fingerprint);
        details.push(
          `${label}: ${group.count} chunks model=${group.model} fingerprint=${fingerprint}`
        );
      }
    }

    const fingerprintCheck: DoctorCheck = {
      name: "embedding-fingerprint",
      status: hasWarnings ? "warn" : "ok",
      message,
      details: details.length > 0 ? details : undefined,
      embeddingFingerprint: health,
    };
    const rateChecks = await checkEmbeddingRate(db, model, pendingChunks);
    const partitions = statusResult.value.vectorPartitions;
    if (!partitions) return [fingerprintCheck, ...rateChecks];
    const runtime = statusResult.value.vectorRuntime;
    const partitionLines = formatVectorPartitionLines(partitions, runtime);
    const retrieval = partitions.find((p) => p.retrieval);
    const activeTarget =
      retrieval ?? partitions.find((p) => p.state === "active");
    const coarse = activeTarget?.coarseMirror;
    const coarseChecks: DoctorCheck[] = [];
    if (activeTarget && coarse) {
      const enabled =
        config.coarseVectorSearch ?? COARSE_ROUTER_DEFAULTS.enabledByDefault;
      let coarseStatus: DoctorCheckStatus = "ok";
      let coarseMsg: string;
      const coarseDetails: string[] = [];
      if (coarse.state === "unsupported") {
        coarseMsg = `unsupported (dimensions=${activeTarget.dimensions} not divisible by 8; stays exact)`;
      } else if (coarse.state === "missing" || coarse.state === "dirty") {
        coarseStatus = enabled ? "warn" : "info";
        coarseMsg = `${coarse.state} (stays exact; run: gno vec sync)`;
        coarseDetails.push("Run: gno vec sync");
      } else if (coarse.belowFloor && coarse.checkRecall !== null) {
        coarseStatus = enabled ? "warn" : "info";
        coarseMsg = `clean, recall@10=${(coarse.checkRecall * 100).toFixed(1)}% below 95% floor (stays exact)`;
        coarseDetails.push(
          "Two-stage coarse routing stays disabled for this partition because self-check recall is below the 95% floor."
        );
      } else if (coarse.checkRecall !== null) {
        coarseMsg = `clean, recall@10=${(coarse.checkRecall * 100).toFixed(1)}% (${coarse.checkQueries ?? 0}q, coarseK=${coarse.checkCoarseK ?? 200}); routing ${enabled ? "enabled" : "disabled in config"}`;
      } else {
        coarseMsg = `clean, self-check not run (partition within exact budget or unchecked; stays exact); routing ${enabled ? "enabled" : "disabled in config"}`;
      }
      coarseChecks.push({
        name: "coarse-mirror",
        status: coarseStatus,
        message: coarseMsg,
        ...(coarseDetails.length > 0 ? { details: coarseDetails } : {}),
      });
    }
    return [
      fingerprintCheck,
      ...rateChecks,
      {
        name: "vector-partitions",
        status: partitionLines.length ? "warn" : "ok",
        message: retrieval
          ? `this runtime's retrieval uses ${retrieval.id.slice(0, 12)} (${retrieval.state}, ${retrieval.owners} chunks, ${retrieval.provenance}); ${partitions.length - 1} other partition(s)`
          : runtime?.state === "unavailable"
            ? `this runtime uses lexical retrieval only: ${runtime.reason}`
            : `this runtime has not resolved a partition yet; ${partitions.length} partition(s)`,
        details: partitionLines.length ? partitionLines.slice(1) : undefined,
        vectorPartitions: partitions,
        vectorRuntime: runtime,
      },
      ...coarseChecks,
    ];
  } finally {
    await store.close();
  }
}

function checkNodeLlamaCpp(): DoctorCheck {
  try {
    import.meta.resolve("node-llama-cpp");
    return {
      name: "node-llama-cpp",
      status: "ok",
      message: "node-llama-cpp package available (runtime not initialized)",
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      name: "node-llama-cpp",
      status: "error",
      message: `node-llama-cpp failed: ${message}`,
    };
  }
}

/**
 * Check SQLite extension support (FTS5, sqlite-vec).
 * Uses runtime capability probes instead of compile_options strings.
 */
// oxlint-disable-next-line max-lines-per-function -- diagnostic checks with platform-specific handling
async function checkSqliteExtensions(): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const plat = platform();
  const archName = arch();
  const mode = getExtensionLoadingMode();
  const customPath = getCustomSqlitePath();
  const attempts = getLoadAttempts();

  // Platform/mode info
  let modeDesc = "unavailable";
  if (mode === "native") {
    modeDesc = "native (bundled SQLite supports extensions)";
  } else if (mode === "custom") {
    modeDesc = `custom (${customPath})`;
  }

  const details: string[] = [
    `Platform: ${plat}-${archName}`,
    `Mode: ${modeDesc}`,
  ];

  // Add load attempt details if there were failures
  if (attempts.length > 0) {
    details.push("Load attempts:");
    for (const attempt of attempts) {
      details.push(`  ${attempt.path}: ${attempt.error}`);
    }
  }

  // Create in-memory DB for probes
  const db = new Database(":memory:");
  let version = "unknown";

  try {
    const row = db.query("SELECT sqlite_version() as v").get() as { v: string };
    version = row.v;
    details.push(`SQLite version: ${version}`);
  } catch {
    // Continue with unknown version
  }

  // Probe FTS5 capability
  let fts5Available = false;
  try {
    db.exec("CREATE VIRTUAL TABLE _fts5_probe USING fts5(x)");
    db.exec("DROP TABLE _fts5_probe");
    fts5Available = true;
  } catch {
    // FTS5 not available
  }

  checks.push({
    name: "sqlite-fts5",
    status: fts5Available ? "ok" : "error",
    message: fts5Available ? "FTS5 available" : "FTS5 not available (required)",
    details: fts5Available
      ? undefined
      : ["Full-text search requires FTS5 support"],
  });

  // Probe JSON capability
  let jsonAvailable = false;
  try {
    db.query("SELECT json_valid('{}')").get();
    jsonAvailable = true;
  } catch {
    // JSON not available
  }

  checks.push({
    name: "sqlite-json",
    status: jsonAvailable ? "ok" : "warn",
    message: jsonAvailable ? "JSON1 available" : "JSON1 not available",
  });

  // Probe vendored fts5-snowball extension
  const snowballResult = loadFts5Snowball(db);
  checks.push({
    name: "fts5-snowball",
    status: snowballResult.loaded ? "ok" : "error",
    message: snowballResult.loaded
      ? "fts5-snowball loaded"
      : (snowballResult.error ?? "fts5-snowball failed to load"),
    details: snowballResult.path ? [`Path: ${snowballResult.path}`] : undefined,
  });

  // Probe sqlite-vec extension
  let sqliteVecAvailable = false;
  let sqliteVecVersion = "";
  let sqliteVecError = "";
  try {
    const sqliteVec = await import("sqlite-vec");
    sqliteVec.load(db);
    sqliteVecAvailable = true;
    // Try to get version
    try {
      const vrow = db.query("SELECT vec_version() as v").get() as { v: string };
      sqliteVecVersion = vrow.v;
    } catch {
      // No version available
    }
  } catch (e) {
    sqliteVecError = e instanceof Error ? e.message : String(e);
  }

  let vecMessage: string;
  if (sqliteVecAvailable) {
    const formattedVersion = sqliteVecVersion.startsWith("v")
      ? sqliteVecVersion
      : `v${sqliteVecVersion}`;
    vecMessage = sqliteVecVersion
      ? `sqlite-vec loaded (${formattedVersion})`
      : "sqlite-vec loaded";
  } else if (mode === "unavailable") {
    vecMessage =
      "sqlite-vec unavailable (no extension support on macOS without Homebrew)";
  } else {
    vecMessage = sqliteVecError
      ? `sqlite-vec failed: ${sqliteVecError}`
      : "sqlite-vec failed to load";
  }

  const vecDetails = [...details];
  if (!sqliteVecAvailable && plat === "darwin" && mode === "unavailable") {
    vecDetails.push("Install Homebrew SQLite: brew install sqlite3");
  }
  if (sqliteVecError) {
    vecDetails.push(`Load error: ${sqliteVecError}`);
  }

  checks.push({
    name: "sqlite-vec",
    status: sqliteVecAvailable ? "ok" : "warn",
    message: vecMessage,
    details: vecDetails,
  });

  db.close();
  return checks;
}

/**
 * Report the daemon's scheduled findings pass from its persisted state so a
 * misconfigured, starved, or failing scheduler is visible without the daemon.
 */
const SEVERITY_RANK: Record<RuntimeIssue["severity"], number> = {
  info: 0,
  warn: 1,
  error: 2,
};

function runtimeCheck(
  name: string,
  issues: RuntimeIssue[],
  okMessage: string
): DoctorCheck {
  if (issues.length === 0) {
    return { name, status: "ok", message: okMessage };
  }
  const worst = issues.reduce((current, issue) =>
    SEVERITY_RANK[issue.severity] > SEVERITY_RANK[current.severity]
      ? issue
      : current
  );
  return {
    name,
    status: worst.severity,
    message:
      issues.length === 1
        ? `${worst.subject}: ${worst.message}`
        : `${issues.length} need attention; first: ${worst.subject}: ${worst.message}`,
    details: issues.map(formatRuntimeIssue),
  };
}

/** Bun used by MCP registrations and by running residents. */
export async function checkRuntimes(
  overrides: { cwd?: string; homeDir?: string } = {}
): Promise<DoctorCheck[]> {
  const [registrations, residents] = await Promise.all([
    checkRegistrationRuntimes(overrides),
    checkResidentRuntimes(),
  ]);
  return [
    runtimeCheck(
      "mcp-runtime",
      registrations,
      "MCP registrations launch an existing, supported Bun"
    ),
    runtimeCheck(
      "resident-runtime",
      residents,
      "No running resident is on an older Bun"
    ),
  ];
}

export async function checkFindingsPass(
  config: Config,
  indexName?: string
): Promise<DoctorCheck> {
  const name = "findings-pass";
  const resolution = resolveFindingsSchedule(config);
  if (!resolution.ok) {
    return {
      name,
      status: "error",
      message: "misconfigured",
      details: [resolution.error],
    };
  }
  if (!resolution.enabled) {
    return {
      name,
      status: "ok",
      message: "disabled (opt-in via findings.enabled)",
    };
  }
  const status = await readFindingsRunStatus(
    findingsRunStatePathForIndex(indexName)
  );
  const schedule = `every ${resolution.schedule.cadence} into "${resolution.schedule.collection.name}"`;
  if (!status) {
    return {
      name,
      status: "warn",
      message: `enabled (${schedule}) but no run state recorded`,
      details: ["Start gno daemon; the pass only runs inside the daemon."],
    };
  }
  const details = [
    `last run: ${status.lastRunAt ?? "never"}`,
    `last success: ${status.lastSuccessAt ?? "never"}`,
    `next due: ${status.nextDueAt}`,
  ];
  if (status.counts) {
    details.push(
      `counts: ${status.counts.open} open, ${status.counts.written} new, ${status.counts.resolved} resolved`
    );
  }
  if (status.error) details.push(`error: ${status.error}`);
  const statusOf: Record<typeof status.state, DoctorCheckStatus> = {
    pending: "ok",
    success: "ok",
    skipped_lease: "warn",
    overdue: "warn",
    failed: "error",
  };
  return {
    name,
    status: statusOf[status.state],
    message: `${status.state} (${schedule})`,
    details,
  };
}

/** Configured collection roots that are missing or unreadable right now. */
export async function checkCollectionRootAccess(
  config: Config
): Promise<DoctorCheck> {
  const name = "collection-roots";
  const errors = await checkCollectionRoots(config.collections);
  const unavailable = config.collections.flatMap((collection) => {
    const error = errors[collection.name];
    return error ? [{ collection, error }] : [];
  });
  if (unavailable.length === 0) {
    return {
      name,
      status: "ok",
      message: `${config.collections.length} collection root(s) available`,
    };
  }
  return {
    name,
    status: "warn",
    message: `${unavailable.length} collection root(s) missing or unreadable: ${unavailable.map(({ collection }) => collection.name).join(", ")}`,
    details: [
      ...unavailable.map(
        ({ collection, error }) =>
          `${collection.name}: ${collection.path} [${error.code}] ${error.message}`
      ),
      "Reconnect the drive or restore the folder; if it moved, change the collection's path in the config, then run: gno update",
    ],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Implementation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Execute gno doctor command.
 */
export async function doctor(
  options: DoctorOptions = {}
): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];

  // Config check
  checks.push(await checkConfig(options.configPath));

  // Database check
  checks.push(await checkDatabase(options.indexName));

  // Load config for model checks (if available)
  const { createDefaultConfig } = await import("../../config");
  const configResult = await loadConfig(options.configPath);
  const config = configResult.ok ? configResult.value : createDefaultConfig();

  // Model checks
  const modelChecks = await checkModels(config);
  checks.push(...modelChecks);

  // node-llama-cpp check
  checks.push(checkNodeLlamaCpp());

  // SQLite extension checks
  const sqliteChecks = await checkSqliteExtensions();
  checks.push(...sqliteChecks);

  // Live busy_timeout and mmap_size from the open index (not config echoes)
  checks.push(...(await checkSqlitePragmas(config, options.indexName)));

  // Code chunking capability
  checks.push(checkCodeChunking());

  // Collection roots, checked now (documents stay indexed while one is away)
  const rootsCheck = await checkCollectionRootAccess(config);
  checks.push(rootsCheck);

  // Embedding fingerprint freshness
  checks.push(...(await checkEmbeddingFingerprints(config, options.indexName)));

  // Scheduled findings pass (daemon-only, opt-in)
  checks.push(await checkFindingsPass(config, options.indexName));

  // Which Bun client registrations and running residents use (fn-213)
  checks.push(...(await checkRuntimes()));

  const activation = await buildDoctorActivation(config, options);
  checks.push(checkRetrievalActivation(activation));
  const connectorActivation = checkConnectorActivation(activation);
  if (connectorActivation) {
    checks.push(connectorActivation);
  }

  // Determine overall health
  const hasErrors = hasCriticalDoctorErrors(checks);

  return {
    healthy:
      !hasErrors &&
      rootsCheck.status === "ok" &&
      activation.healthy &&
      isConnectorActivationComplete(activation),
    checks,
    activation,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

function statusIcon(status: DoctorCheckStatus): string {
  switch (status) {
    case "ok":
      return "✓";
    case "info":
      return "i";
    case "warn":
      return "!";
    case "error":
      return "✗";
    default:
      return "?";
  }
}

function formatTerminal(result: DoctorResult): string {
  const lines: string[] = [];

  lines.push("GNO Health Check");
  lines.push("");

  for (const check of result.checks) {
    lines.push(`  ${statusIcon(check.status)} ${check.name}: ${check.message}`);
    // Show details for non-ok checks
    if (check.details && check.status !== "ok") {
      for (const detail of check.details) {
        lines.push(`      ${detail}`);
      }
    }
  }

  lines.push("");
  lines.push(`Overall: ${result.healthy ? "HEALTHY" : "UNHEALTHY"}`);

  return lines.join("\n");
}

function formatMarkdown(result: DoctorResult): string {
  const lines: string[] = [];

  lines.push("# GNO Health Check");
  lines.push("");
  lines.push(`**Status**: ${result.healthy ? "✓ Healthy" : "✗ Unhealthy"}`);
  lines.push("");
  lines.push("## Checks");
  lines.push("");
  lines.push("| Check | Status | Message |");
  lines.push("|-------|--------|---------|");

  for (const check of result.checks) {
    lines.push(
      `| ${check.name} | ${statusIcon(check.status)} | ${check.message} |`
    );
  }

  return lines.join("\n");
}

/**
 * Format doctor result for output.
 */
export function formatDoctor(
  result: DoctorResult,
  options: DoctorOptions
): string {
  if (options.json) {
    return JSON.stringify(result, null, 2);
  }

  if (options.md) {
    return formatMarkdown(result);
  }

  return formatTerminal(result);
}
