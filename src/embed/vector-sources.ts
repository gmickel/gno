/**
 * Takes finished vectors from other machines instead of computing them here.
 *
 * A source is a host reached through the user's own SSH, or a file made with
 * `gno vec export`. It gets the hashes of the texts that still need vectors
 * and returns the vectors it has, so it never learns or sends any text. Vectors
 * are used only when both machines embed identically (same partition id) and a
 * sample recomputed here agrees.
 *
 * @module src/embed/vector-sources
 */

import type { Database } from "bun:sqlite";

import type { EmbedSourceConfig } from "../config/embed-sources";
import type { StoreResult } from "../store/types";
import type { VectorVariantStore } from "../store/vector/variants";
import type { EmbedBacklogDeps, EmbedBacklogResult } from "./backlog";

import { VECTOR_FILE_SUFFIX } from "../config/embed-sources";
import { toAbsolutePath } from "../config/paths";
import {
  assertInferenceActive,
  inferenceOptions,
  isBackgroundInference,
  withInferencePage,
} from "../llm/inference-scope";
import { ok } from "../store/types";
import {
  cosine,
  RUNTIME_MIN_COSINE,
  RUNTIME_SAMPLE_SIZE,
} from "../store/vector/runtime-compat";
import { getVectorStatsDatabase } from "../store/vector/stats";
import { embedTextsSized } from "./batch-sizing";
import { inWriteTurn } from "./retry";
import { embedVariantBacklog } from "./variant-backlog";
import { commitVariantBatch } from "./variant-retry";
import {
  encodeRequest,
  VECTOR_PAGE_SIZE,
  VectorExportReader,
  type VectorExportHeader,
} from "./vector-exchange";

const CONNECT_TIMEOUT_SECONDS = 5;
const STALL_TIMEOUT_MS = 30_000;
/** How long the background embedder leaves a failing source alone. */
const SOURCE_RETRY_MS = 15 * 60_000;
/** Larger fetches repeat the sample check of a source that passed before. */
const RECHECK_ABOVE = 1000;
/** Vectors stored per write turn in the background, so searches get through. */
const BACKGROUND_WRITE_SIZE = 64;
const MAX_REASON_LENGTH = 300;

export type VectorSource =
  | { kind: "ssh"; name: string; command?: string; index?: string }
  | { kind: "file"; name: string; path: string };

export interface VectorSourceReceipt {
  source: string;
  /** Distinct vectors this machine still needed when it asked. */
  requested: number;
  received: number;
  /** Received vectors that failed a check and were not stored. */
  rejected: number;
  /** Why the source was not used, or not to the end. */
  error?: string;
}

/** One line per source, such as `thor: 24,855 of 25,012 vectors received`. */
export function formatSourceReceipt(receipt: VectorSourceReceipt): string {
  const { source, requested, received, rejected, error } = receipt;
  const count = `${received.toLocaleString()} of ${requested.toLocaleString()} vectors received`;
  return [
    `${source}: ${error && !received ? "not used" : count}`,
    ...(rejected ? [`${rejected.toLocaleString()} rejected`] : []),
    ...(error ? [error] : []),
  ].join(", ");
}

export interface VectorSourceDeps {
  list: VectorSource[];
  /** Embed nothing here beyond the sample check. */
  fetchOnly?: boolean;
  /** Background callers: sources to leave alone until the given time. */
  retryAt?: Map<string, number>;
  /** `fetched` counts the chunks stored from all sources so far. */
  onProgress?: (receipt: VectorSourceReceipt, fetched: number) => void;
  onFinished?: (receipt: VectorSourceReceipt) => void;
}

/** `from` (the `--from` list) replaces the configured sources; "none" clears them. */
export function resolveVectorSources(
  from: string[] | undefined,
  configured: EmbedSourceConfig[] = []
): VectorSource[] {
  if (from?.includes("none")) return [];
  const settings = configured.map((entry) =>
    typeof entry === "string" ? { host: entry } : entry
  );
  const wanted = from
    ? from.map(
        (host) => settings.find((entry) => entry.host === host) ?? { host }
      )
    : settings;
  return wanted.map(({ host, ...options }): VectorSource => {
    if (host.endsWith(VECTOR_FILE_SUFFIX))
      return { kind: "file", name: host, path: toAbsolutePath(host) };
    return { kind: "ssh", name: host, ...options };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Opening a source
// ─────────────────────────────────────────────────────────────────────────────

interface OpenSource {
  reader: VectorExportReader;
  /** Explains a stream that ended before its header, or later. */
  failure: (when: "unanswered" | "cut") => Promise<string>;
  close: () => Promise<void>;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * `ssh host command` runs a non-interactive shell, where `gno` is often not on
 * PATH: take PATH from the interactive shell then. That shell gets no input,
 * and whatever it prints is discarded.
 */
function remoteCommand(source: VectorSource & { kind: "ssh" }): string {
  const index = source.index ? ` --index ${shellQuote(source.index)}` : "";
  const args = `${index} vec export --hashes-stdin`;
  const script = source.command
    ? `${source.command}${args}`
    : [
        `if ! command -v gno >/dev/null 2>&1; then`,
        `PATH="$("\${SHELL:-/bin/sh}" -lic 'printf "\\n__GNO_PATH__%s\\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^__GNO_PATH__//p')";`,
        `export PATH;`,
        `fi;`,
        `exec gno${args}`,
      ].join(" ");
  return `sh -c ${shellQuote(script)}`;
}

/** Last line of a program's error output, safe to print. */
function lastLine(text: string): string {
  const line = text
    .split("\n")
    .map((part) => part.replace(/\p{Cc}/gu, "").trim())
    .filter(Boolean)
    .at(-1);
  return (line ?? "").slice(0, MAX_REASON_LENGTH);
}

function sshFailure(exitCode: number, stderr: string): string {
  const message = lastLine(stderr);
  if (exitCode === 255) return `not reachable (${message || "ssh failed"})`;
  if (exitCode === 127 || exitCode === 126)
    return `GNO could not be started there (${message || "not found"}); set \`command\` for this source in \`embedSources\``;
  if (/unknown (?:command|option)/i.test(stderr))
    return "its GNO is too old to share vectors; update it";
  return message || "it sent no answer";
}

function openSsh(
  source: VectorSource & { kind: "ssh" },
  request: Uint8Array
): OpenSource {
  if (process.platform === "win32")
    throw new Error(
      `SSH sources work on macOS and Linux; use a ${VECTOR_FILE_SUFFIX} file on Windows`
    );
  // BatchMode never prompts. Forwardings from the user's SSH configuration
  // are for their own sessions, not for this one.
  const child = Bun.spawn(
    [
      "ssh",
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      `ConnectTimeout=${CONNECT_TIMEOUT_SECONDS}`,
      "-o",
      "ClearAllForwardings=yes",
      "--",
      source.name,
      remoteCommand(source),
    ],
    {
      stdin: request,
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
      signal: inferenceOptions().signal,
    }
  );
  const stderr = new Response(child.stderr).text().catch(() => "");
  const reader = new VectorExportReader(child.stdout, STALL_TIMEOUT_MS);
  return {
    reader,
    failure: async (when) => {
      if (when === "cut") return "the transfer broke off";
      const exitCode = await child.exited;
      // A shared SSH connection in the background can keep this output open.
      const output = await Promise.race([
        stderr,
        Bun.sleep(1000).then(() => ""),
      ]);
      return sshFailure(exitCode, output);
    },
    close: async () => {
      child.kill();
      await reader.close();
      await child.exited;
    },
  };
}

async function openFile(
  source: VectorSource & { kind: "file" }
): Promise<OpenSource> {
  const file = Bun.file(source.path);
  if (!(await file.exists())) throw new Error("file not found");
  const reader = new VectorExportReader(file.stream(), STALL_TIMEOUT_MS);
  return {
    reader,
    failure: () => Promise.resolve("the file is incomplete"),
    close: () => reader.close(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Checks
// ─────────────────────────────────────────────────────────────────────────────

/** Why vectors from this header cannot be used here; undefined when they can. */
function identityMismatch(
  header: VectorExportHeader,
  store: VectorVariantStore,
  modelSha256: string | undefined
): string | undefined {
  const { partition } = header;
  if (!partition) return "has no embeddings yet";
  const local = store.identity;
  if (partition.id === store.partitionId)
    return partition.dimensions === local.dimensions
      ? undefined
      : "the vector header is malformed";
  if (partition.model !== local.model)
    return `uses another embedding model (${partition.model} there, ${local.model} here)`;
  if (partition.dimensions !== local.dimensions)
    return `uses other vector dimensions (${partition.dimensions} there, ${local.dimensions} here)`;
  if (header.modelSha256 && modelSha256 && header.modelSha256 !== modelSha256)
    return `has a different model file (SHA-256 ${header.modelSha256.slice(0, 12)} there, ${modelSha256.slice(0, 12)} here); run \`gno models verify\` on both machines`;
  return "embeds with other settings or another GNO version (context size, truncation or text format)";
}

function isUsable(vector: Float32Array): boolean {
  let squares = 0;
  for (const value of vector) squares += value * value;
  return Number.isFinite(squares) && squares > 0;
}

const checkedKey = (partitionId: string, source: string): string =>
  `vector_source_checked:${partitionId}:${source}`;

function pickSample(hashes: string[]): string[] {
  const rest = [...hashes];
  const sample: string[] = [];
  while (rest.length && sample.length < RUNTIME_SAMPLE_SIZE)
    sample.push(...rest.splice(Math.floor(Math.random() * rest.length), 1));
  return sample;
}

// ─────────────────────────────────────────────────────────────────────────────
// Fetching
// ─────────────────────────────────────────────────────────────────────────────

type OwnerKey = { documentId: number; seq: number };

interface FetchState {
  deps: EmbedBacklogDeps;
  store: VectorVariantStore;
  db: Database;
  /** Hashes without a vector here, with the chunks that need each. */
  wanted: Map<string, OwnerKey[]>;
  fetched: number;
  /** Chunks embedded here for the sample check. */
  checked: number;
  deferred: boolean;
  /** End of a run limited by `--max-seconds`, on the `performance.now` clock. */
  endAt: number;
}

/** Pages of chunks without a vector, with the hashes stored already. */
async function* pendingPages(
  deps: EmbedBacklogDeps,
  store: VectorVariantStore
) {
  let after: OwnerKey | undefined;
  for (;;) {
    assertInferenceActive();
    const page = store.pending({
      limit: VECTOR_PAGE_SIZE,
      after,
      collection: deps.collection || undefined,
    });
    const last = page.at(-1);
    if (!last) return;
    after = { documentId: last.documentId, seq: last.seq };
    yield store.findReusableHashes(page);
    await Bun.sleep(0);
  }
}

/** Input hashes in scope that no stored vector covers. */
async function collectWanted(
  deps: EmbedBacklogDeps,
  store: VectorVariantStore
): Promise<Map<string, OwnerKey[]>> {
  const wanted = new Map<string, OwnerKey[]>();
  for await (const { current, reusableHashes } of pendingPages(deps, store)) {
    for (const { inputHash, documentId, seq } of current) {
      if (reusableHashes.has(inputHash)) continue;
      const owners = wanted.get(inputHash) ?? [];
      owners.push({ documentId, seq });
      wanted.set(inputHash, owners);
    }
  }
  return wanted;
}

/** Give chunks the vectors stored for the same text, as embedding would. */
async function bindStored(
  deps: EmbedBacklogDeps,
  store: VectorVariantStore
): Promise<number> {
  let bound = 0;
  for await (const { current, reusableHashes } of pendingPages(deps, store)) {
    const outcome = await commitVariantBatch({
      store,
      owners: current.filter(({ inputHash }) => reusableHashes.has(inputHash)),
      reusable: reusableHashes,
      vectors: new Map(),
      identityStillCurrent: () => deps.identityStillCurrent?.() ?? true,
      acquireWriteTurn: deps.acquireWriteTurn,
    });
    bound += outcome.embedded;
  }
  return bound;
}

/** Current chunks that still produce this input; edited ones drop out. */
function currentOwners(state: FetchState, hash: string) {
  return (state.wanted.get(hash) ?? []).flatMap(({ documentId, seq }) => {
    const owner = state.store.current(documentId, seq);
    return owner?.inputHash === hash ? [owner] : [];
  });
}

/** Recompute a random sample here; throws when it does not agree. */
async function checkSample(
  state: FetchState,
  vectors: ReadonlyMap<string, Float32Array>
): Promise<void> {
  const sample = pickSample([...vectors.keys()]).flatMap((hash) => {
    const [owner] = currentOwners(state, hash);
    return owner ? [owner] : [];
  });
  if (!sample.length) throw new Error("its vectors could not be checked");
  const { deps } = state;
  const result = await withInferencePage(() =>
    embedTextsSized(
      deps.embedPort,
      sample.map((owner) => owner.formattedInput),
      deps.sizer,
      {
        requireAll: true,
        onSubmit: (texts) => {
          state.checked += texts;
        },
      }
    )
  );
  const local = result?.ok ? result.value.vectors : [];
  let lowest = 1;
  for (const [index, owner] of sample.entries()) {
    const vector = local[index];
    if (!vector)
      throw new Error(
        "its vectors could not be checked, because embedding the sample failed here"
      );
    lowest = Math.min(lowest, cosine(vector, vectors.get(owner.inputHash)!));
  }
  if (lowest < RUNTIME_MIN_COSINE)
    throw new Error(
      `its vectors do not match this machine's (cosine ${lowest.toFixed(3)}, at least ${RUNTIME_MIN_COSINE} needed)`
    );
}

/** Store vectors and bind their chunks; false when another writer is active. */
async function storeVectors(
  state: FetchState,
  vectors: ReadonlyMap<string, Float32Array>
): Promise<boolean> {
  const { deps, store } = state;
  const hashes = [...vectors.keys()];
  const size = isBackgroundInference()
    ? BACKGROUND_WRITE_SIZE
    : VECTOR_PAGE_SIZE;
  for (let start = 0; start < hashes.length; start += size) {
    assertInferenceActive();
    if (deps.identityStillCurrent?.() === false)
      throw new Error("the embedding model changed during the transfer");
    const page = hashes.slice(start, start + size);
    const outcome = await commitVariantBatch({
      store,
      owners: page.flatMap((hash) => currentOwners(state, hash)),
      reusable: new Set(),
      vectors,
      identityStillCurrent: () => deps.identityStillCurrent?.() ?? true,
      acquireWriteTurn: deps.acquireWriteTurn,
    });
    if (outcome.deferred) return false;
    state.fetched += outcome.embedded;
    // What was not stored stays wanted, for the next source or this machine.
    if (outcome.errors || outcome.contentionErrors)
      throw new Error("its vectors could not be stored in this index");
    // Chunks that were edited meanwhile are embedded here.
    for (const hash of page) state.wanted.delete(hash);
    await Bun.sleep(0);
  }
  return true;
}

async function fetchFrom(
  state: FetchState,
  source: VectorSource,
  receipt: VectorSourceReceipt
): Promise<void> {
  const { deps, store, db, wanted } = state;
  const hashes = [...wanted.keys()].sort();
  const key = checkedKey(store.partitionId, source.name);
  // A file can be replaced under the same name, so it never stays trusted.
  let trusted =
    source.kind === "ssh" &&
    hashes.length <= RECHECK_ABOVE &&
    db.query("SELECT 1 FROM schema_meta WHERE key = ?").get(key) !== null;
  const open =
    source.kind === "file"
      ? await openFile(source)
      : openSsh(
          source,
          encodeRequest({
            partition: store.partitionId,
            model: store.identity.model,
            hashes,
          })
        );
  try {
    const header = await open.reader.header();
    if (!header) throw new Error(await open.failure("unanswered"));
    const mismatch = identityMismatch(
      header,
      store,
      deps.embedPort.getIdentity?.()?.modelFingerprint
    );
    if (mismatch) throw new Error(mismatch);

    // Records come in hash order, which is random with respect to the text:
    // the first page is a fair sample of everything the source sends.
    const held = new Map<string, Float32Array>();
    const settle = async (): Promise<boolean> => {
      if (!held.size) return true;
      if (!trusted) {
        try {
          await checkSample(state, held);
        } catch (cause) {
          receipt.rejected += held.size;
          throw cause;
        }
        trusted = true;
        const marked = await inWriteTurn(deps.acquireWriteTurn, () =>
          Promise.resolve(
            db.run(
              "INSERT OR REPLACE INTO schema_meta (key, value, updated_at) VALUES (?, ?, datetime('now'))",
              [key, new Date().toISOString()]
            )
          )
        );
        if (marked.deferred) return false;
      }
      const stored = await storeVectors(state, held);
      held.clear();
      deps.sources?.onProgress?.(receipt, state.fetched);
      return stored;
    };

    let cutOff: string | undefined;
    for (;;) {
      let record: Awaited<ReturnType<VectorExportReader["next"]>>;
      try {
        record = await open.reader.next();
      } catch (cause) {
        cutOff = cause instanceof Error ? cause.message : String(cause);
        break;
      }
      if (record === "end") break;
      if (!record) {
        cutOff = await open.failure("cut");
        break;
      }
      const { hash, vector } = record;
      const known = wanted.has(hash) && !held.has(hash);
      // A file holds whole collections; only what is needed here counts.
      if (!known && source.kind === "file") continue;
      receipt.received += 1;
      if (known && isUsable(vector)) held.set(hash, vector);
      else receipt.rejected += 1;
      if (held.size >= VECTOR_PAGE_SIZE && !(await settle())) {
        state.deferred = true;
        return;
      }
      if (performance.now() >= state.endAt) break;
    }
    assertInferenceActive();
    // A transfer that broke off keeps what arrived before.
    if (!(await settle())) state.deferred = true;
    if (cutOff) throw new Error(cutOff);
  } finally {
    await open.close();
  }
}

/** Fetch what the sources have, then embed the rest here. */
export async function embedWithSources(
  deps: EmbedBacklogDeps,
  store: VectorVariantStore
): Promise<StoreResult<EmbedBacklogResult>> {
  const { sources, limits } = deps;
  const db = getVectorStatsDatabase(deps.statsPort);
  if (!sources || !db) return embedVariantBacklog(deps, store);
  const startedAt = performance.now();
  const maxSeconds = limits?.maxSeconds;
  const state: FetchState = {
    deps,
    store,
    db,
    wanted: await collectWanted(deps, store),
    fetched: 0,
    checked: 0,
    deferred: false,
    endAt: maxSeconds === undefined ? Infinity : startedAt + maxSeconds * 1000,
  };
  const receipts: VectorSourceReceipt[] = [];
  for (const source of sources.list) {
    if (!state.wanted.size || state.deferred) break;
    if (performance.now() >= state.endAt) break;
    if ((sources.retryAt?.get(source.name) ?? 0) > Date.now()) continue;
    const receipt: VectorSourceReceipt = {
      source: source.name,
      requested: state.wanted.size,
      received: 0,
      rejected: 0,
    };
    receipts.push(receipt);
    sources.onProgress?.(receipt, state.fetched);
    try {
      await fetchFrom(state, source, receipt);
      sources.retryAt?.delete(source.name);
    } catch (cause) {
      // A cancelled pass ends here; a failing source never does.
      assertInferenceActive();
      receipt.error = cause instanceof Error ? cause.message : String(cause);
      sources.retryAt?.set(source.name, Date.now() + SOURCE_RETRY_MS);
    }
    sources.onFinished?.(receipt);
  }
  const fields = receipts.length
    ? { fetched: state.fetched, sources: receipts }
    : {};
  const unfinished = { errors: 0, contentionErrors: 0, ...fields };
  if (state.deferred) return ok({ embedded: 0, deferred: true, ...unfinished });
  if (sources.fetchOnly) {
    const embedded = await bindStored(deps, store);
    // With nothing left, the pass below only activates the finished index.
    if (store.hasPending({ collection: deps.collection }))
      return ok({ embedded, ...unfinished });
  }
  const result = await embedVariantBacklog(
    limits
      ? {
          ...deps,
          limits: {
            ...limits,
            spent: (limits.spent ?? 0) + state.checked,
            ...(limits.pendingAtStart !== undefined
              ? { pendingAtStart: limits.pendingAtStart - state.fetched }
              : {}),
            ...(maxSeconds !== undefined
              ? {
                  maxSeconds: Math.max(
                    0,
                    (state.endAt - performance.now()) / 1000
                  ),
                }
              : {}),
          },
        }
      : deps,
    store
  );
  return result.ok ? ok({ ...result.value, ...fields }) : result;
}
