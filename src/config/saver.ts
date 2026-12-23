/**
 * Config saving with atomic writes.
 * Writes config to temp file, then renames it over the target.
 *
 * @module src/config/saver
 */

import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expandPath, getConfigPaths } from "./paths";
import { type Config, ConfigSchema } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Result Types
// ─────────────────────────────────────────────────────────────────────────────

export type SaveResult =
  | { ok: true; path: string }
  | { ok: false; error: SaveError };

export type SaveError =
  | { code: "VALIDATION_ERROR"; message: string }
  | { code: "IO_ERROR"; message: string; cause: Error };

/** How long a save waits for readers of the current file on Windows. */
const REPLACE_TIMEOUT_MS = 2000;
const REPLACE_RETRY_MS = 10;
const REPLACE_BLOCKED_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);

let configWriteGeneration = 0;

/** Monotonic counter incremented whenever config/text is atomically saved. */
export function getConfigWriteGeneration(): number {
  return configWriteGeneration;
}

// ─────────────────────────────────────────────────────────────────────────────
// Saving Functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Move a finished temp file over the target, so the target always exists.
 * Windows refuses this while another process has the target open, so retry
 * there. Deleting the target first would leave a moment without a config.
 */
async function replaceFile(tempPath: string, filePath: string): Promise<void> {
  const deadline = Date.now() + REPLACE_TIMEOUT_MS;
  for (;;) {
    try {
      await rename(tempPath, filePath);
      return;
    } catch (cause) {
      const isBlocked =
        process.platform === "win32" &&
        cause instanceof Error &&
        "code" in cause &&
        REPLACE_BLOCKED_CODES.has(String(cause.code));
      if (!isBlocked || Date.now() >= deadline) throw cause;
      await Bun.sleep(REPLACE_RETRY_MS);
    }
  }
}

/**
 * Save config to default location or specified path.
 * Uses atomic write: temp file + rename.
 */
export function saveConfig(
  config: Config,
  configPath?: string
): Promise<SaveResult> {
  const paths = getConfigPaths();
  const targetPath = configPath ? expandPath(configPath) : paths.configFile;

  return saveConfigToPath(config, targetPath);
}

/**
 * Save config to a specific file path.
 * Creates parent directories if needed.
 * Uses atomic write pattern for safety.
 */
export async function saveConfigToPath(
  config: Config,
  filePath: string
): Promise<SaveResult> {
  // Validate config before saving
  const validation = ConfigSchema.safeParse(config);
  if (!validation.success) {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: `Invalid config: ${validation.error.issues[0]?.message ?? "unknown error"}`,
      },
    };
  }

  return saveTextToPath(Bun.YAML.stringify(config), filePath);
}

/**
 * Atomically save deterministic text outside the config schema.
 * Used for runtime receipts that need the same crash-safe write discipline as
 * the user config.
 */
export async function saveTextToPath(
  content: string,
  filePath: string
): Promise<SaveResult> {
  // Ensure parent directory exists
  const dir = dirname(filePath);
  try {
    await mkdir(dir, { recursive: true });
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: "IO_ERROR",
        message: `Failed to create config directory: ${dir}`,
        cause: cause instanceof Error ? cause : new Error(String(cause)),
      },
    };
  }

  // Write to temp file first (atomic write pattern)
  // Use timestamp + random suffix to avoid collision
  const tempPath = join(
    dir,
    `.index.yml.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  );

  try {
    await Bun.write(tempPath, content);
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: "IO_ERROR",
        message: `Failed to write temp config file: ${tempPath}`,
        cause: cause instanceof Error ? cause : new Error(String(cause)),
      },
    };
  }

  try {
    await replaceFile(tempPath, filePath);
  } catch (cause) {
    // Clean up temp file on rename failure
    try {
      await unlink(tempPath);
    } catch {
      // Ignore cleanup errors
    }

    return {
      ok: false,
      error: {
        code: "IO_ERROR",
        message: `Failed to save config file: ${filePath}`,
        cause: cause instanceof Error ? cause : new Error(String(cause)),
      },
    };
  }

  configWriteGeneration += 1;
  return { ok: true, path: filePath };
}

/**
 * Create directories for config, data, and cache.
 * Called during init to set up GNO storage locations.
 */
export async function ensureDirectories(): Promise<SaveResult> {
  const paths = getConfigPaths();

  try {
    await mkdir(paths.configDir, { recursive: true });
    await mkdir(paths.dataDir, { recursive: true });
    await mkdir(paths.cacheDir, { recursive: true });

    return { ok: true, path: paths.configDir };
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: "IO_ERROR",
        message: "Failed to create GNO directories",
        cause: cause instanceof Error ? cause : new Error(String(cause)),
      },
    };
  }
}
