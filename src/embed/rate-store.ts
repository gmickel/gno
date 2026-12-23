/**
 * Measured embedding rates of this machine.
 *
 * Kept in the cache directory, not in the index: an index copied from another
 * machine must never supply that machine's rate. Entries also carry the host
 * name, because a home directory can be shared or copied. Advisory: a missing
 * or malformed file reads as "never measured".
 *
 * @module src/embed/rate-store
 */

// node:fs/promises: Bun has no atomic rename or mkdir API.
import { mkdir, rename } from "node:fs/promises";
// node:os: Bun has no hostname API.
import { hostname } from "node:os";
// node:path: Bun has no path utilities.
import { dirname } from "node:path";

import { getEmbedRatesPath } from "../app/constants";

/** One entry per model and runtime; older runtimes age out. */
const MAX_ENTRIES = 32;
/**
 * Weight of the previous rate, in chunks, when a new measurement is stored: a
 * background pass over one short note must not replace a rate measured over
 * thousands of chunks.
 */
const PREVIOUS_RATE_WEIGHT = 64;

export interface EmbedRate {
  host: string;
  model: string;
  runtime: string;
  /** Runtime provenance such as "CUDA, Bun 1.4.2". */
  label: string;
  msPerChunk: number;
  measuredAt: string;
}

function isEmbedRate(value: unknown): value is EmbedRate {
  const rate = value as Partial<EmbedRate> | null;
  return (
    !!rate &&
    typeof rate === "object" &&
    typeof rate.host === "string" &&
    typeof rate.model === "string" &&
    typeof rate.runtime === "string" &&
    typeof rate.label === "string" &&
    typeof rate.msPerChunk === "number" &&
    Number.isFinite(rate.msPerChunk) &&
    rate.msPerChunk > 0 &&
    typeof rate.measuredAt === "string"
  );
}

/** Backend part of a runtime label ("CUDA, Bun 1.4.2" is "CUDA"). */
export function backendOf(label: string): string {
  return label.split(",")[0]!.trim();
}

async function readAll(): Promise<EmbedRate[]> {
  try {
    const parsed: unknown = await Bun.file(getEmbedRatesPath()).json();
    return Array.isArray(parsed) ? parsed.filter(isEmbedRate) : [];
  } catch {
    return [];
  }
}

/** Rates measured on this machine for `model`, most recent first. */
export async function readEmbedRates(model: string): Promise<EmbedRate[]> {
  const host = hostname();
  return (await readAll())
    .filter((rate) => rate.host === host && rate.model === model)
    .sort((a, b) => b.measuredAt.localeCompare(a.measuredAt));
}

/** Blend a new measurement into the stored rate. Best effort, last write wins. */
export async function recordEmbedRate(measured: {
  model: string;
  runtime: string;
  label: string;
  chunks: number;
  ms: number;
}): Promise<void> {
  const host = hostname();
  const path = getEmbedRatesPath();
  const rates = await readAll();
  const isSame = (rate: EmbedRate): boolean =>
    rate.host === host &&
    rate.model === measured.model &&
    rate.runtime === measured.runtime;
  const previous = rates.find(isSame);
  const weight = previous ? PREVIOUS_RATE_WEIGHT : 0;
  const entry: EmbedRate = {
    host,
    model: measured.model,
    runtime: measured.runtime,
    label: measured.label,
    msPerChunk:
      ((previous?.msPerChunk ?? 0) * weight + measured.ms) /
      (weight + measured.chunks),
    measuredAt: new Date().toISOString(),
  };
  const next = [entry, ...rates.filter((rate) => !isSame(rate))]
    .sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))
    .slice(0, MAX_ENTRIES);
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(temporary, JSON.stringify(next, null, 2));
    await rename(temporary, path);
  } catch {
    // The next run starts with a small batch and measures again.
  }
}
