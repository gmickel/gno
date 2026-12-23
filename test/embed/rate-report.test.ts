import { describe, expect, test } from "bun:test";

import type { EmbedRate } from "../../src/embed/rate-store";

import {
  fasterBackend,
  formatEmbedProgress,
  sharedGpuSuggestion,
} from "../../src/embed/rate-report";

const rate = (backend: string, msPerChunk: number): EmbedRate => ({
  host: "here",
  model: "hf:org/repo/model.gguf",
  runtime: backend,
  label: `${backend}, Bun 1.4.2`,
  msPerChunk,
  measuredAt: "2026-12-23T00:00:00.000Z",
});

describe("embedding speed reports", () => {
  test("progress names backend, speed, chunks left and time once measured", () => {
    expect(formatEmbedProgress({ embedded: 0, errors: 0, total: 1200 })).toBe(
      "Embedded 0/1,200 chunks"
    );
    expect(
      formatEmbedProgress({
        embedded: 190,
        errors: 10,
        total: 1200,
        backend: "CPU",
        chunksPerSecond: 0.5,
      })
    ).toBe(
      "Embedded 190/1,200 chunks | CPU | 0.50 chunks/s | 1,000 left, about 33 min | 10 errors"
    );
  });

  test("another backend counts from 1.5 times faster, by its latest rate", () => {
    const current = { backend: "Vulkan", msPerChunk: 900 };
    expect(fasterBackend([rate("CPU", 600)], current)?.backend).toBe("CPU");
    expect(fasterBackend([rate("CPU", 601)], current)).toBeUndefined();
    expect(
      fasterBackend([rate("CPU", 800), rate("CPU", 100)], current)
    ).toBeUndefined();
    expect(fasterBackend([rate("Vulkan", 100)], current)).toBeUndefined();
  });

  test("a slow shared-memory GPU suggests one CPU run until the CPU was measured", () => {
    expect(sharedGpuSuggestion([], 1.9)).toContain(
      "GNO_LLAMA_GPU=false gno embed --max-chunks 32"
    );
    expect(sharedGpuSuggestion([], 2)).toBeUndefined();
    expect(sharedGpuSuggestion([rate("CPU", 400)], 1.9)).toBeUndefined();
  });
});
