/**
 * Model cache resolver.
 * Handles hf: URI parsing and model cache management.
 *
 * @module src/llm/cache
 */

// node:crypto: createHash for safe lock filenames
import { createHash } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
} from "node:fs/promises";
// node:path: path construction and cross-platform path detection
import { basename, isAbsolute, join } from "node:path";
// node:url: fileURLToPath for proper file:// URL handling
import { fileURLToPath } from "node:url";

import type { LlmError } from "./errors";
import type { DownloadPolicy } from "./policy";
import type {
  DownloadProgress,
  LlmResult,
  ModelCacheEntry,
  ModelType,
  ProgressCallback,
} from "./types";

import { getModelsCachePath } from "../app/constants";
import {
  autoDownloadDisabledError,
  damagedDownloadError,
  downloadFailedError,
  invalidModelFileError,
  invalidUriError,
  lockFailedError,
  modelDownloadInterceptedError,
  modelNotCachedError,
  modelNotFoundError,
  unverifiedReplacementError,
} from "./errors";
import { getLockPath, getManifestLockPath, withLock } from "./lockfile";
import {
  fetchPublishedHashes,
  type HfModel,
  type PublishedHashes,
  splitGgufParts,
} from "./published-hash";

// ─────────────────────────────────────────────────────────────────────────────
// URI Parsing
// ─────────────────────────────────────────────────────────────────────────────

// Regex patterns for URI parsing (top-level for performance)
const HF_QUANT_PATTERN = /^([^/]+)\/([^/:]+):(\w+)$/;
const HF_PATH_PATTERN = /^([^/]+)\/([^/]+)\/(.+\.gguf)$/;
const GGUF_MAGIC = new Uint8Array([0x47, 0x47, 0x55, 0x46]);

type ModelFileOwner = "cache" | "user";
type ResolveModelFile = typeof import("node-llama-cpp").resolveModelFile;

type ValidatedCachedPath =
  | { ok: true; path: string }
  | { ok: false; kind: "missing" }
  | { ok: false; kind: "invalid"; error: LlmError };

/** Hashes of a downloaded or cached file compared with the published ones. */
interface FileCheck {
  /** SHA-256 of the file, for a split model over the hashes of its parts. */
  checksum: string;
  published: boolean;
  /** First file that differs from its published hash. */
  mismatch?: { expected: string; actual: string };
}

export interface ModelVerification {
  uri: string;
  type: ModelType;
  path: string;
  /**
   * `outdated`: unchanged since its verified download, while Hugging Face now
   * publishes another file. `unverified`: no published hash could be read.
   */
  status: "verified" | "outdated" | "damaged" | "unverified" | "missing";
  sha256?: string;
  /** Expected hash of a damaged file, when known. */
  expected?: string;
}

/** A damaged download is fetched once more. */
const DOWNLOAD_ATTEMPTS = 2;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;
const UTF8_LENIENT_DECODER = new TextDecoder("utf-8", { fatal: false });

function looksLikeHtml(bytes: Uint8Array): boolean {
  const text = UTF8_LENIENT_DECODER.decode(bytes).toLowerCase();
  return (
    text.includes("<!doctype") ||
    text.includes("<html") ||
    text.includes("<head") ||
    text.includes("<body") ||
    (text.includes("huggingface") && text.includes("<"))
  );
}

function hasGgufMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= GGUF_MAGIC.length &&
    GGUF_MAGIC.every((value, index) => bytes[index] === value)
  );
}

export async function validateGgufFile(
  path: string,
  uri: string,
  owner: ModelFileOwner
): Promise<LlmResult<void>> {
  let bytes: Uint8Array;
  try {
    const fh = await open(path, "r");
    try {
      const buf = new Uint8Array(512);
      const { bytesRead } = await fh.read(buf, 0, 512, 0);
      bytes = bytesRead === 512 ? buf : buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    if (code === "ENOENT" || code === "ENOTDIR") {
      return {
        ok: false,
        error: modelNotFoundError(uri, `File not found: ${path}`),
      };
    }
    if (code === "EISDIR") {
      return {
        ok: false,
        error: invalidModelFileError(
          uri,
          path,
          error instanceof Error ? error.message : String(error)
        ),
      };
    }
    // Propagate transient/permission I/O errors (EACCES, EMFILE, EBUSY, EIO)
    // so callers never mistake a healthy cached model for a corrupt file.
    throw error;
  }

  if (hasGgufMagic(bytes)) {
    return { ok: true, value: undefined };
  }

  if (looksLikeHtml(bytes)) {
    return {
      ok: false,
      error: modelDownloadInterceptedError(uri, path, owner),
    };
  }

  return {
    ok: false,
    error: invalidModelFileError(
      uri,
      path,
      bytes.length === 0 ? "empty file" : "missing GGUF magic header"
    ),
  };
}

async function computeSha256(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  const buffer = new Uint8Array(HASH_CHUNK_BYTES);
  const fh = await open(path, "r");
  try {
    let position = 0;
    while (true) {
      const { bytesRead } = await fh.read(
        buffer,
        0,
        buffer.byteLength,
        position
      );
      if (bytesRead === 0) break;
      hasher.update(
        bytesRead === buffer.byteLength ? buffer : buffer.subarray(0, bytesRead)
      );
      position += bytesRead;
    }
  } finally {
    await fh.close();
  }

  return hasher.digest("hex");
}

export type ParsedModelUri =
  | {
      scheme: "hf";
      org: string;
      repo: string;
      file: string;
      quantization?: string;
    }
  | {
      scheme: "file";
      file: string;
    };

/**
 * Parse a model URI into components.
 *
 * Supported formats:
 * - hf:org/repo/file.gguf (explicit file)
 * - hf:org/repo:Q4_K_M (quantization shorthand - infers filename)
 * - file:///path/to/model.gguf (standard file URL)
 * - file:///C:/path/to/model.gguf (Windows file URL)
 * - file:/path/to/model.gguf (simplified file URI)
 * - /path/to/model.gguf (Unix absolute path)
 * - C:\path\to\model.gguf (Windows absolute path)
 * - \\server\share\model.gguf (UNC path)
 */
export function parseModelUri(
  uri: string
): { ok: true; value: ParsedModelUri } | { ok: false; error: string } {
  // Handle hf: scheme
  if (uri.startsWith("hf:")) {
    const rest = uri.slice(3);

    // Check for quantization shorthand: hf:org/repo:Q4_K_M
    const colonMatch = rest.match(HF_QUANT_PATTERN);
    if (colonMatch) {
      const [, org, repo, quant] = colonMatch;
      // Regex guarantees these are defined when match succeeds
      if (org && repo && quant) {
        return {
          ok: true,
          value: {
            scheme: "hf",
            org,
            repo,
            file: "", // Will be resolved by node-llama-cpp
            quantization: quant,
          },
        };
      }
    }

    // Full path: hf:org/repo/file.gguf
    const pathMatch = rest.match(HF_PATH_PATTERN);
    if (pathMatch) {
      const [, org, repo, file] = pathMatch;
      // Regex guarantees these are defined when match succeeds
      if (org && repo && file) {
        return {
          ok: true,
          value: {
            scheme: "hf",
            org,
            repo,
            file,
          },
        };
      }
    }

    return { ok: false, error: `Invalid hf: URI format: ${uri}` };
  }

  // Handle file:// URLs (proper file URLs like file:///C:/path or file:///path)
  if (uri.startsWith("file://")) {
    try {
      const filePath = fileURLToPath(new URL(uri));
      return {
        ok: true,
        value: { scheme: "file", file: filePath },
      };
    } catch {
      return { ok: false, error: `Invalid file URL: ${uri}` };
    }
  }

  // Handle simplified file: scheme (file:/path or file:C:\path)
  if (uri.startsWith("file:")) {
    const path = uri.slice(5);
    if (!path) {
      return { ok: false, error: "Empty file path" };
    }
    return {
      ok: true,
      value: { scheme: "file", file: path },
    };
  }

  // Treat as local file path if absolute (works on both Unix and Windows)
  if (isAbsolute(uri)) {
    return {
      ok: true,
      value: { scheme: "file", file: uri },
    };
  }

  return { ok: false, error: `Unknown URI scheme: ${uri}` };
}

/**
 * Convert parsed URI back to node-llama-cpp format.
 */
export function toNodeLlamaCppUri(parsed: ParsedModelUri): string {
  if (parsed.scheme === "file") {
    return parsed.file;
  }

  // hf: format for node-llama-cpp
  if (parsed.quantization) {
    return `hf:${parsed.org}/${parsed.repo}:${parsed.quantization}`;
  }
  return `hf:${parsed.org}/${parsed.repo}/${parsed.file}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Manifest
// ─────────────────────────────────────────────────────────────────────────────

interface Manifest {
  version: "1.0";
  models: ModelCacheEntry[];
}

const MANIFEST_VERSION = "1.0" as const;

// ─────────────────────────────────────────────────────────────────────────────
// ModelCache
// ─────────────────────────────────────────────────────────────────────────────

export class ModelCache {
  readonly dir: string;
  private readonly manifestPath: string;
  private readonly resolveModelFileFn?: ResolveModelFile;
  private readonly publishedHashes: PublishedHashes;
  private manifest: Manifest | null = null;
  private readOnlyManifestCache: {
    mtimeMs: number;
    size: number;
    manifest: Manifest;
  } | null = null;

  constructor(
    cacheDir?: string,
    deps?: {
      resolveModelFile?: ResolveModelFile;
      publishedHashes?: PublishedHashes;
    }
  ) {
    this.dir = cacheDir ?? getModelsCachePath();
    this.manifestPath = join(this.dir, "manifest.json");
    this.resolveModelFileFn = deps?.resolveModelFile;
    this.publishedHashes = deps?.publishedHashes ?? fetchPublishedHashes;
  }

  /**
   * Resolve a model URI to a local file path.
   * Returns error if not cached.
   */
  async resolve(uri: string, type: ModelType): Promise<LlmResult<string>> {
    const parsed = parseModelUri(uri);
    if (!parsed.ok) {
      return { ok: false, error: invalidUriError(uri, parsed.error) };
    }

    // Local files: open and validate directly (no redundant stat)
    if (parsed.value.scheme === "file") {
      const validation = await validateGgufFile(parsed.value.file, uri, "user");
      if (!validation.ok) {
        return validation;
      }
      return { ok: true, value: parsed.value.file };
    }

    // HF models: check cache
    const cached = await this.getValidatedCachedPath(uri);
    if (cached.ok) {
      return { ok: true, value: cached.path };
    }
    if (cached.kind === "invalid") {
      return { ok: false, error: cached.error };
    }

    return { ok: false, error: modelNotCachedError(uri, type) };
  }

  /**
   * Download a model to the cache and compare it with the SHA-256 that
   * Hugging Face publishes. A file that differs is deleted and fetched once
   * more. `force` replaces a cached model only after the new file was checked.
   * Uses node-llama-cpp's resolveModelFile for HF models.
   */
  async download(
    uri: string,
    type: ModelType,
    onProgress?: ProgressCallback,
    force?: boolean,
    signal?: AbortSignal
  ): Promise<LlmResult<string>> {
    const parsed = parseModelUri(uri);
    if (!parsed.ok) {
      return { ok: false, error: invalidUriError(uri, parsed.error) };
    }

    // Local files: open and validate directly (no redundant stat)
    if (parsed.value.scheme === "file") {
      const validation = await validateGgufFile(parsed.value.file, uri, "user");
      if (!validation.ok) {
        return validation;
      }
      return { ok: true, value: parsed.value.file };
    }

    // Ensure cache dir exists
    await mkdir(this.dir, { recursive: true });

    const previous =
      force && (await this.isCached(uri))
        ? (await this.list()).find((model) => model.uri === uri)
        : undefined;
    // A replacement stays apart from the file in use until it is checked.
    const directory = force
      ? join(
          this.dir,
          `.replace-${createHash("sha256").update(uri).digest("hex").slice(0, 16)}`
        )
      : this.dir;

    try {
      await mkdir(directory, { recursive: true });
      const resolveModelFile =
        this.resolveModelFileFn ??
        (await import("node-llama-cpp")).resolveModelFile;

      // Convert to node-llama-cpp format (handles quantization shorthand)
      // node-llama-cpp needs hf: prefix to identify HuggingFace models
      const hfUri = toNodeLlamaCppUri(parsed.value);

      const resolveOptions = {
        directory,
        onProgress: onProgress
          ? (status: unknown) => {
              // Type-safe check for download progress status
              if (
                status &&
                typeof status === "object" &&
                "type" in status &&
                status.type === "download" &&
                "downloadedSize" in status &&
                "totalSize" in status
              ) {
                const s = status as {
                  downloadedSize: number;
                  totalSize: number;
                };
                const progress: DownloadProgress = {
                  downloadedBytes: s.downloadedSize,
                  totalBytes: s.totalSize,
                  percent:
                    s.totalSize > 0
                      ? (s.downloadedSize / s.totalSize) * 100
                      : 0,
                };
                onProgress(progress);
              }
            }
          : undefined,
        signal,
      };

      for (let attempt = 1; ; attempt += 1) {
        const downloaded = await resolveModelFile(hfUri, resolveOptions);
        const validation = await validateGgufFile(downloaded, uri, "cache");
        if (!validation.ok) {
          await this.removeFiles(splitGgufParts(downloaded));
          return validation;
        }

        const check = await this.checkFiles(parsed.value, downloaded, signal);
        // A cancelled check has no result: the next download repeats it.
        signal?.throwIfAborted();
        if (check.mismatch) {
          await this.removeFiles(splitGgufParts(downloaded));
          if (attempt < DOWNLOAD_ATTEMPTS) continue;
          const { expected, actual } = check.mismatch;
          return {
            ok: false,
            error: damagedDownloadError(uri, expected, actual),
          };
        }

        const replacesVerified = previous?.verification === "verified";
        const verified =
          check.published ||
          (replacesVerified && previous.checksum === check.checksum);
        if (!verified && replacesVerified) {
          await this.removeFiles(splitGgufParts(downloaded));
          return { ok: false, error: unverifiedReplacementError(uri) };
        }

        const path = force
          ? await this.moveIntoCache(downloaded, previous?.path)
          : downloaded;
        await this.addToManifest(uri, type, path, {
          checksum: check.checksum,
          verification: verified ? "verified" : "unverified",
        });
        if (!verified)
          console.warn(
            `\n[models] Not verified: no published SHA-256 could be read for ${uri}. Check it later with: gno models verify`
          );
        return { ok: true, value: path };
      }
    } catch (e) {
      return { ok: false, error: downloadFailedError(uri, e) };
    } finally {
      // Keeps a partial download, which the next attempt continues.
      if (force)
        await rmdir(directory).catch(() => {
          // Not empty or already gone
        });
    }
  }

  /**
   * Hash every cached Hugging Face model again, compare it with the published
   * hash and record the result. Offline, a model verified earlier is compared
   * with the hash it had then.
   */
  async verify(options: { offline: boolean }): Promise<ModelVerification[]> {
    const { models } = await this.readManifestFromDisk();
    const checked: {
      entry: ModelCacheEntry;
      checksum: string;
      result: ModelVerification;
    }[] = [];
    for (const entry of models) {
      const parsed = parseModelUri(entry.uri);
      if (!parsed.ok || parsed.value.scheme !== "hf") continue;
      const outcome = await this.verifyEntry(
        entry,
        parsed.value,
        options.offline
      );
      checked.push({ entry, ...outcome });
    }
    await this.updateManifest((current) => {
      for (const { entry, checksum, result } of checked) {
        // Skips a model that was downloaded again in the meantime.
        const stored = current.models.find(
          ({ uri, cachedAt }) =>
            uri === entry.uri && cachedAt === entry.cachedAt
        );
        if (!stored || !checksum) continue;
        stored.checksum = checksum;
        stored.verification =
          result.status === "damaged" || result.status === "unverified"
            ? result.status
            : "verified";
      }
    });
    return checked.map(({ result }) => result);
  }

  /**
   * Ensure a model is available, downloading if necessary.
   * Uses double-check locking pattern for concurrent safety.
   *
   * @param uri - Model URI (hf: or file:)
   * @param type - Model type for manifest
   * @param policy - Download policy (offline, allowDownload)
   * @param onProgress - Optional progress callback
   */
  async ensureModel(
    uri: string,
    type: ModelType,
    policy: DownloadPolicy,
    onProgress?: ProgressCallback
  ): Promise<LlmResult<string>> {
    // Parse URI first so file: URIs never touch manifest.json.
    const parsed = parseModelUri(uri);
    if (!parsed.ok) {
      return { ok: false, error: invalidUriError(uri, parsed.error) };
    }

    // Local files: validate directly (no manifest read, no double stat)
    if (parsed.value.scheme === "file") {
      const validation = await validateGgufFile(parsed.value.file, uri, "user");
      if (!validation.ok) {
        return validation;
      }
      return { ok: true, value: parsed.value.file };
    }

    // Fast path: check if HF model is already cached
    const cached = await this.getValidatedCachedPath(uri);
    if (cached.ok) {
      return { ok: true, value: cached.path };
    }
    if (cached.kind === "invalid") {
      return { ok: false, error: cached.error };
    }

    // HF models: check policy
    if (policy.offline) {
      return { ok: false, error: modelNotCachedError(uri, type) };
    }

    if (!policy.allowDownload) {
      return { ok: false, error: autoDownloadDisabledError(uri) };
    }

    // Acquire lock for download (prevents concurrent downloads of same model)
    // Use hash for lock filename to avoid collisions and path issues
    await mkdir(this.dir, { recursive: true });
    const lockName = createHash("sha256")
      .update(uri)
      .digest("hex")
      .slice(0, 32);
    const lockPath = getLockPath(join(this.dir, lockName));

    const result = await withLock(lockPath, async () => {
      // Double-check: another process may have downloaded while we waited
      const cachedNow = await this.getValidatedCachedPath(uri);
      if (cachedNow.ok) {
        return { ok: true as const, value: cachedNow.path };
      }
      if (cachedNow.kind === "invalid") {
        return { ok: false as const, error: cachedNow.error };
      }

      // Download with progress
      return this.download(uri, type, onProgress);
    });

    // withLock returns null if lock acquisition failed
    if (result === null) {
      return { ok: false, error: lockFailedError(uri) };
    }

    return result;
  }

  /**
   * Check if a model is cached/available.
   * For file: URIs, checks if file exists on disk.
   * For hf: URIs, checks the manifest.
   */
  async isCached(uri: string): Promise<boolean> {
    const cached = await this.getCachedPath(uri);
    return cached !== null;
  }

  /**
   * Read-only availability probe for inspection commands.
   *
   * Unlike isCached(), this never repairs manifest entries or removes invalid
   * files. It is safe for commands whose contract forbids local mutation.
   */
  async isCachedReadOnly(uri: string): Promise<boolean> {
    const parsed = parseModelUri(uri);
    if (!parsed.ok) return false;
    if (parsed.value.scheme === "file") {
      const validation = await validateGgufFile(parsed.value.file, uri, "user");
      return validation.ok;
    }

    const manifest = await this.readManifestStatCached();
    const entry = manifest.models.find((model) => model.uri === uri);
    if (!entry) return false;
    const validation = await validateGgufFile(entry.path, uri, "cache");
    return validation.ok;
  }

  /**
   * Get cached/available path for a URI.
   * For file: URIs, returns path if file exists.
   * For hf: URIs, checks the manifest.
   */
  async getCachedPath(uri: string): Promise<string | null> {
    // Handle file: URIs directly (check filesystem, not manifest)
    const parsed = parseModelUri(uri);
    if (parsed.ok && parsed.value.scheme === "file") {
      const validation = await validateGgufFile(parsed.value.file, uri, "user");
      return validation.ok ? parsed.value.file : null;
    }

    const cached = await this.getValidatedCachedPath(uri);
    return cached.ok ? cached.path : null;
  }

  /**
   * List all cached models.
   */
  async list(): Promise<ModelCacheEntry[]> {
    const manifest = await this.loadManifest();
    return manifest.models;
  }

  /**
   * Get total size of all cached models.
   */
  async totalSize(): Promise<number> {
    const manifest = await this.loadManifest();
    return manifest.models.reduce((sum, m) => sum + (m.size || 0), 0);
  }

  /**
   * Clear cached models.
   * If types provided, only clears models of those types.
   */
  async clear(types?: ModelType[]): Promise<void> {
    // First, read manifest to get paths to delete (outside lock for IO)
    const manifest = await this.loadManifest();

    const toRemove = types
      ? manifest.models.filter((m) => types.includes(m.type))
      : manifest.models;

    for (const entry of toRemove) {
      try {
        await rm(entry.path, { force: true });
      } catch {
        // Ignore deletion errors
      }
    }

    // Update manifest under lock
    await this.updateManifest((m) => {
      if (types) {
        m.models = m.models.filter((model) => !types.includes(model.type));
      } else {
        m.models = [];
      }
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Private
  // ───────────────────────────────────────────────────────────────────────────

  private async verifyEntry(
    entry: ModelCacheEntry,
    model: HfModel,
    offline: boolean
  ): Promise<{ checksum: string; result: ModelVerification }> {
    const { uri, type, path } = entry;
    const parts = await Promise.all(
      splitGgufParts(path).map((part) => Bun.file(part).exists())
    );
    if (!parts.every(Boolean))
      return { checksum: "", result: { uri, type, path, status: "missing" } };

    const { checksum, published, mismatch } = await this.checkFiles(
      model,
      path,
      undefined,
      offline
    );
    const unchanged = checksum === entry.checksum;
    const wasVerified = entry.verification === "verified";
    let status: ModelVerification["status"] = "unverified";
    let expected: string | undefined;
    if (wasVerified && unchanged) status = mismatch ? "outdated" : "verified";
    else if (published && !mismatch) status = "verified";
    else if (
      mismatch ||
      wasVerified ||
      !checksum ||
      (entry.verification === "damaged" && unchanged)
    ) {
      status = "damaged";
      expected =
        mismatch?.expected ?? (wasVerified ? entry.checksum : undefined);
    }
    return {
      checksum,
      result: {
        uri,
        type,
        path,
        status,
        sha256: mismatch?.actual ?? (checksum || undefined),
        expected,
      },
    };
  }

  /** `published` is false when there is no hash to compare with. */
  private async checkFiles(
    model: HfModel,
    path: string,
    signal?: AbortSignal,
    offline = false
  ): Promise<FileCheck> {
    const [published, actual] = await Promise.all([
      offline ? undefined : this.publishedHashes(model, signal),
      (async () => {
        const hashes: string[] = [];
        for (const part of splitGgufParts(path))
          hashes.push(await computeSha256(part).catch(() => ""));
        return hashes;
      })(),
    ]);
    if (actual.includes("")) return { checksum: "", published: false };
    const checksum =
      actual.length === 1
        ? actual[0]!
        : new Bun.CryptoHasher("sha256")
            .update(actual.join("\n"))
            .digest("hex");
    if (published?.length !== actual.length)
      return { checksum, published: false };
    const index = actual.findIndex((hash, part) => hash !== published[part]);
    return {
      checksum,
      published: true,
      mismatch:
        index < 0
          ? undefined
          : { expected: published[index]!, actual: actual[index]! },
    };
  }

  /** Replace a cached model with checked files; returns the new path. */
  private async moveIntoCache(
    downloaded: string,
    previousPath: string | undefined
  ): Promise<string> {
    const moved = splitGgufParts(downloaded).map((from) => ({
      from,
      to: join(this.dir, basename(from)),
    }));
    for (const { from, to } of moved) await rename(from, to);
    if (previousPath)
      await this.removeFiles(
        splitGgufParts(previousPath).filter(
          (path) => !moved.some(({ to }) => to === path)
        )
      );
    return join(this.dir, basename(downloaded));
  }

  private async removeFiles(paths: string[]): Promise<void> {
    for (const path of paths)
      await rm(path, { force: true }).catch(() => {
        // Ignore deletion errors
      });
  }

  private async getValidatedCachedPath(
    uri: string
  ): Promise<ValidatedCachedPath> {
    const manifest = await this.loadManifest();
    const entry = manifest.models.find((m) => m.uri === uri);
    if (!entry) {
      return { ok: false, kind: "missing" };
    }

    const validation = await validateGgufFile(entry.path, uri, "cache");
    if (validation.ok) {
      return { ok: true, path: entry.path };
    }

    if (validation.error.code === "MODEL_NOT_FOUND") {
      await this.removeFromManifest(uri);
      return { ok: false, kind: "missing" };
    }

    await rm(entry.path, { force: true }).catch(() => {
      // Ignore deletion errors
    });
    await this.removeFromManifest(uri);
    return { ok: false, kind: "invalid", error: validation.error };
  }

  private async loadManifest(): Promise<Manifest> {
    if (this.manifest) {
      return this.manifest;
    }

    this.manifest = await this.readManifestStatCached();
    return this.manifest;
  }

  /**
   * Read manifest from disk via a single open file descriptor, reusing the
   * parsed manifest when (mtimeMs, size) on that descriptor is unchanged.
   */
  private async readManifestStatCached(): Promise<Manifest> {
    try {
      const fh = await open(this.manifestPath, "r");
      try {
        const st = await fh.stat();
        const cached = this.readOnlyManifestCache;
        if (
          cached &&
          cached.mtimeMs === st.mtimeMs &&
          cached.size === st.size
        ) {
          return cached.manifest;
        }
        const content = await fh.readFile("utf-8");
        const manifest = JSON.parse(content) as Manifest;
        this.readOnlyManifestCache = {
          mtimeMs: st.mtimeMs,
          size: st.size,
          manifest,
        };
        return manifest;
      } finally {
        await fh.close();
      }
    } catch {
      this.readOnlyManifestCache = null;
      return { version: MANIFEST_VERSION, models: [] };
    }
  }

  /**
   * Read manifest from disk without cache (for use under lock).
   */
  private async readManifestFromDisk(): Promise<Manifest> {
    try {
      const content = await readFile(this.manifestPath, "utf-8");
      return JSON.parse(content) as Manifest;
    } catch {
      // No manifest or invalid - create empty
      return { version: MANIFEST_VERSION, models: [] };
    }
  }

  /**
   * Atomically update manifest under lock.
   * Uses read-modify-write pattern with cross-process locking to prevent lost updates.
   */
  private async updateManifest(
    mutator: (manifest: Manifest) => void
  ): Promise<void> {
    await mkdir(this.dir, { recursive: true });

    const lockPath = getManifestLockPath(this.dir);
    const result = await withLock(lockPath, async () => {
      // Read current manifest from disk (not cache) under lock
      const manifest = await this.readManifestFromDisk();

      // Apply mutation
      mutator(manifest);

      // Write atomically
      await this.writeManifestAtomically(manifest);

      // Update caches
      this.manifest = manifest;
      try {
        const st = await stat(this.manifestPath);
        this.readOnlyManifestCache = {
          mtimeMs: st.mtimeMs,
          size: st.size,
          manifest,
        };
      } catch {
        this.readOnlyManifestCache = null;
      }
      return true;
    });

    if (result === null) {
      throw new Error("Failed to acquire manifest lock");
    }
  }

  /**
   * Atomically write manifest with fsync for durability.
   * Uses write-to-temp + fsync + rename pattern.
   * Must be called under manifest lock.
   */
  private async writeManifestAtomically(manifest: Manifest): Promise<void> {
    const tmpPath = `${this.manifestPath}.${process.pid}.tmp`;
    const content = JSON.stringify(manifest, null, 2);

    // Write to temp file with fsync
    const fh = await open(tmpPath, "w");
    try {
      await fh.writeFile(content);
      await fh.sync();
    } finally {
      await fh.close();
    }

    // Atomic rename
    await rename(tmpPath, this.manifestPath);

    // Fsync parent directory for rename durability (best-effort, not supported on Windows)
    if (process.platform !== "win32") {
      try {
        const dirFh = await open(this.dir, "r");
        try {
          await dirFh.sync();
        } finally {
          await dirFh.close();
        }
      } catch {
        // Best-effort durability
      }
    }
  }

  private async addToManifest(
    uri: string,
    type: ModelType,
    modelPath: string,
    check?: Required<Pick<ModelCacheEntry, "checksum" | "verification">>
  ): Promise<void> {
    // Get file size outside lock (IO-bound, doesn't need protection)
    let size = 0;
    let checksum = check?.checksum ?? "";
    try {
      const stats = await stat(modelPath);
      size = stats.size;
    } catch {
      // Ignore
    }

    try {
      checksum ||= await computeSha256(modelPath);
    } catch {
      // Best-effort metadata only
    }

    await this.updateManifest((manifest) => {
      // Remove existing entry if present
      manifest.models = manifest.models.filter((m) => m.uri !== uri);

      // Add new entry
      manifest.models.push({
        uri,
        type,
        path: modelPath,
        size,
        checksum,
        cachedAt: new Date().toISOString(),
        ...(check ? { verification: check.verification } : {}),
      });
    });
  }

  private async removeFromManifest(uri: string): Promise<void> {
    await this.updateManifest((manifest) => {
      manifest.models = manifest.models.filter((m) => m.uri !== uri);
    });
  }
}
