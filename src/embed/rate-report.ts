/**
 * What `gno embed` and `gno doctor` say about embedding speed.
 *
 * @module src/embed/rate-report
 */

import type { EmbedRate } from "./rate-store";

import { backendOf } from "./rate-store";

/** Another backend is worth switching to from this speed-up on. */
const FASTER_BACKEND_RATIO = 1.5;
/** An integrated GPU below this may be slower than the CPU. */
const SLOW_SHARED_GPU_CHUNKS_PER_SECOND = 2;

export function formatEstimate(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 90) return `about ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90
    ? `about ${minutes} min`
    : `about ${(minutes / 60).toFixed(1)} h`;
}

/** More decimals for slower machines: 0.48, 7.9, 20. */
export function formatRate(chunksPerSecond: number): string {
  let digits = 0;
  if (chunksPerSecond < 1) digits = 2;
  else if (chunksPerSecond < 10) digits = 1;
  return `${chunksPerSecond.toFixed(digits)} chunks/s`;
}

/** Environment setting that selects a measured backend. */
export function backendSetting(backend: string): string {
  return `GNO_LLAMA_GPU=${backend === "CPU" ? "false" : backend.toLowerCase()}`;
}

/** The fastest other backend measured on this machine, when clearly faster. */
export function fasterBackend(
  rates: readonly EmbedRate[],
  current: { backend: string; msPerChunk: number }
): { backend: string; msPerChunk: number } | undefined {
  // Rates are ordered most recent first: only each backend's latest counts.
  const latest = new Map<string, number>();
  for (const rate of rates) {
    const backend = backendOf(rate.label);
    if (backend !== current.backend && !latest.has(backend))
      latest.set(backend, rate.msPerChunk);
  }
  const [best] = [...latest].sort((a, b) => a[1] - b[1]);
  return best && current.msPerChunk >= best[1] * FASTER_BACKEND_RATIO
    ? { backend: best[0], msPerChunk: best[1] }
    : undefined;
}

/**
 * Suggests one comparison run when an integrated GPU embeds slowly and the
 * CPU was never measured here. GNO never switches the backend itself.
 */
export function sharedGpuSuggestion(
  rates: readonly EmbedRate[],
  chunksPerSecond: number
): string | undefined {
  if (
    chunksPerSecond >= SLOW_SHARED_GPU_CHUNKS_PER_SECOND ||
    rates.some((rate) => backendOf(rate.label) === "CPU")
  )
    return undefined;
  return `This GPU shares the system memory and embeds ${formatRate(chunksPerSecond)}; the CPU may be faster. Compare once with \`${backendSetting("CPU")} gno embed --max-chunks 32\`, then run \`gno doctor\`.`;
}

/** Progress line of a pass; the estimate appears with the first measurement. */
export function formatEmbedProgress(progress: {
  embedded: number;
  errors: number;
  total: number;
  backend?: string;
  chunksPerSecond?: number;
}): string {
  const { embedded, errors, total, backend, chunksPerSecond } = progress;
  const parts = [
    `Embedded ${embedded.toLocaleString()}/${total.toLocaleString()} chunks`,
  ];
  if (backend && chunksPerSecond) {
    const left = Math.max(0, total - embedded - errors);
    parts.push(backend, formatRate(chunksPerSecond));
    if (left)
      parts.push(
        `${left.toLocaleString()} left, ${formatEstimate((left / chunksPerSecond) * 1000)}`
      );
  }
  if (errors) parts.push(`${errors.toLocaleString()} errors`);
  return parts.join(" | ");
}
