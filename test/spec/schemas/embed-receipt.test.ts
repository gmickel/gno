import { beforeAll, describe, expect, test } from "bun:test";

import { type EmbedResult, formatEmbed } from "../../../src/cli/commands/embed";
import { assertInvalid, assertValid, loadSchema } from "./validator";

const BASE = {
  success: true as const,
  errors: 0,
  contentionErrors: 0,
  duration: 1.25,
  model: "hf:org/model/model.gguf",
  searchAvailable: true,
  errorSamples: [],
};

/** The JSON the CLI prints for a result, parsed back. */
function receipt(result: EmbedResult, dryRun = false): unknown {
  return JSON.parse(formatEmbed(result, { json: true, dryRun }));
}

describe("embed-receipt schema", () => {
  let schema: object;

  beforeAll(async () => {
    schema = await loadSchema("embed-receipt");
  });

  test("accepts a run stopped at its limit", () => {
    const json = receipt({
      ...BASE,
      embedded: 8,
      remaining: 12,
      stopped: "limit",
    });
    expect(json).toMatchObject({ stopped: "limit", remaining: 12 });
    expect(assertValid(json, schema)).toBe(true);
  });

  test("carries an automatic vector GC failure as a warning", () => {
    const failed = {
      ...BASE,
      embedded: 0,
      remaining: 0,
      vectorGcError: "variant delete blocked",
    };
    const json = receipt(failed);
    expect(json).toMatchObject({ vectorGcError: "variant delete blocked" });
    expect(assertValid(json, schema)).toBe(true);
    expect(formatEmbed(failed, { json: false })).toContain(
      "Warning: automatic vector GC failed: variant delete blocked"
    );
  });

  test("lists each vector source, in JSON and as text", () => {
    const fetchedRun = {
      ...BASE,
      embedded: 1,
      remaining: 0,
      fetched: 12,
      sources: [
        {
          source: "laptop",
          requested: 12,
          received: 0,
          rejected: 0,
          error: "not reachable (ssh: connect timed out)",
        },
        { source: "desktop", requested: 12, received: 11, rejected: 0 },
      ],
    };
    const json = receipt(fetchedRun);
    expect(json).toMatchObject({
      embedded: 1,
      fetched: 12,
      sources: fetchedRun.sources,
    });
    expect(assertValid(json, schema)).toBe(true);
    expect(formatEmbed(fetchedRun, {}).split("\n")).toEqual([
      "laptop: not used, not reachable (ssh: connect timed out)",
      "desktop: 11 of 12 vectors received",
      "Fetched 12 chunks and embedded 1 here in 1.3s",
    ]);
    expect(assertInvalid({ ...(json as object), sources: [] }, schema)).toBe(
      true
    );
  });

  test("carries backend, speed and estimate of a measured run", () => {
    const json = receipt({
      ...BASE,
      embedded: 8,
      remaining: 12,
      speed: {
        backend: "CPU",
        chunksPerSecond: 0.4812,
        estimatedSeconds: 24.9,
      },
    });
    expect(json).toMatchObject({
      backend: "CPU",
      chunksPerSecond: 0.48,
      estimatedSeconds: 25,
    });
    expect(json).not.toHaveProperty("speed");
    expect(assertValid(json, schema)).toBe(true);
  });

  test("accepts a completed run", () => {
    const json = receipt({ ...BASE, embedded: 20, remaining: 0 });
    expect(json).not.toHaveProperty("stopped");
    expect(assertValid(json, schema)).toBe(true);
  });

  test("accepts a dry run, which carries no remaining count", () => {
    const json = receipt({ ...BASE, embedded: 20, duration: 0 }, true);
    expect(json).not.toHaveProperty("remaining");
    expect(assertValid(json, schema)).toBe(true);
  });

  test("accepts failures, a sync error and a runtime change", () => {
    const json = receipt({
      ...BASE,
      embedded: 3,
      errors: 2,
      contentionErrors: 1,
      errorSamples: ["HTTP 500"],
      suggestion: "Rerun `gno embed`.",
      syncError: "vec0 unavailable",
      searchAvailable: false,
      remaining: 3,
      incomplete: true,
    });
    expect(assertValid(json, schema)).toBe(true);
  });

  test("rejects unknown stop reasons, a stop without remaining and extra fields", () => {
    const completed = receipt({
      ...BASE,
      embedded: 20,
      remaining: 0,
    }) as Record<string, unknown>;
    expect(assertInvalid({ ...completed, stopped: "time" }, schema)).toBe(true);
    const { remaining: _remaining, ...noRemaining } = completed;
    expect(assertInvalid({ ...noRemaining, stopped: "limit" }, schema)).toBe(
      true
    );
    expect(assertInvalid({ ...completed, attempted: 4 }, schema)).toBe(true);
    expect(assertInvalid({ ...completed, remaining: -1 }, schema)).toBe(true);
    // A limit stop leaves work pending and is not a runtime change.
    expect(assertInvalid({ ...completed, stopped: "limit" }, schema)).toBe(
      true
    );
    expect(
      assertInvalid(
        { ...completed, remaining: 4, stopped: "limit", incomplete: true },
        schema
      )
    ).toBe(true);
  });
});
