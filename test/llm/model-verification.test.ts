/**
 * Downloads are compared with the SHA-256 Hugging Face publishes, and cached
 * models can be checked again later.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
// node:fs/promises: directory structure operations only
import { mkdtemp, readdir } from "node:fs/promises";
// node:os/node:path: no Bun equivalents
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import type { PublishedHashes } from "../../src/llm/published-hash";

import {
  formatModelsVerify,
  modelsVerify,
} from "../../src/cli/commands/models/verify";
import { ModelCache } from "../../src/llm/cache";
import {
  fetchPublishedHashes,
  splitGgufParts,
} from "../../src/llm/published-hash";
import { safeRm } from "../helpers/cleanup";
import { assertValid, loadSchema } from "../spec/schemas/validator";

const URI = "hf:org/repo/model.gguf";
const good = "GGUF good";
const damaged = "GGUF gap!";
const sha = (text: string): string =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");

let dir: string;
let warn: ReturnType<typeof spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gno-model-verify-"));
  warn = spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  warn.mockRestore();
  await safeRm(dir);
});

/** A cache whose downloads deliver `contents` in order; like the library, an existing file is returned as it is. */
function cacheWith(
  contents: string[],
  publishedHashes: PublishedHashes,
  file = "model.gguf"
): { cache: ModelCache; downloads: () => number } {
  let downloads = 0;
  const cache = new ModelCache(dir, {
    publishedHashes,
    resolveModelFile: (async (
      _uri: string,
      { directory }: { directory: string }
    ) => {
      const parts = splitGgufParts(join(directory, file));
      if (!(await Bun.file(parts[0]!).exists())) {
        const content = contents[downloads]!;
        downloads += 1;
        for (const [index, part] of parts.entries())
          await Bun.write(part, `${content}${index || ""}`);
      }
      return parts[0]!;
    }) as never,
  });
  return { cache, downloads: () => downloads };
}

const publishes =
  (...hashes: string[]): PublishedHashes =>
  async () =>
    hashes;
const unpublished: PublishedHashes = async () => undefined;

const pull = (cache: ModelCache, force = false) =>
  cache.download(URI, "embed", undefined, force);
const recorded = async (): Promise<string | undefined> =>
  (await new ModelCache(dir).list())[0]?.verification;
const stored = (): Promise<string> => Bun.file(join(dir, "model.gguf")).text();

describe("download", () => {
  test("records a matching file as verified", async () => {
    const { cache } = cacheWith([good], publishes(sha(good)));
    expect((await pull(cache)).ok).toBe(true);
    expect(await recorded()).toBe("verified");
    expect(warn).not.toHaveBeenCalled();
  });

  test("fetches a damaged file once more", async () => {
    const { cache, downloads } = cacheWith(
      [damaged, good],
      publishes(sha(good))
    );
    expect((await pull(cache)).ok).toBe(true);
    expect(downloads()).toBe(2);
    expect(await stored()).toBe(good);
  });

  test("fails with both hashes after a second damaged file and keeps neither", async () => {
    const { cache, downloads } = cacheWith(
      [damaged, damaged, good],
      publishes(sha(good))
    );
    const result = await pull(cache);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("MODEL_CORRUPTED");
    expect(result.error.message).toContain(sha(damaged));
    expect(result.error.message).toContain(sha(good));
    expect(downloads()).toBe(2);
    expect(await cache.isCached(URI)).toBe(false);
    expect(await readdir(dir)).toEqual([]);
  });

  test("keeps a file without a published hash, records it and says so", async () => {
    const { cache } = cacheWith([good], unpublished);
    expect((await pull(cache)).ok).toBe(true);
    expect(await recorded()).toBe("unverified");
    expect(String(warn.mock.calls[0]?.[0])).toContain("gno models verify");
  });

  test("a download cancelled during the check is not recorded", async () => {
    const controller = new AbortController();
    const { cache } = cacheWith([good], async () => {
      controller.abort();
      return undefined;
    });
    const result = await cache.download(
      URI,
      "embed",
      undefined,
      false,
      controller.signal
    );
    expect(result.ok).toBe(false);
    expect(await cache.isCached(URI)).toBe(false);
  });

  test("checks every part of a split model", async () => {
    const file = "model-00001-of-00002.gguf";
    const { cache } = cacheWith(
      [good, good],
      publishes(sha(good), sha("another part")),
      file
    );
    const result = await pull(cache);
    expect(result.ok ? "" : result.error.message).toContain(sha(`${good}1`));
    const intact = cacheWith(
      [good],
      publishes(sha(good), sha(`${good}1`)),
      file
    );
    expect((await pull(intact.cache)).ok).toBe(true);
    expect(await recorded()).toBe("verified");
  });
});

describe("forced download", () => {
  test("replaces the cached file after the check", async () => {
    await pull(cacheWith([damaged], unpublished).cache);
    const { cache, downloads } = cacheWith([good], publishes(sha(good)));
    const result = await pull(cache, true);
    expect(result.ok && basename(result.value)).toBe("model.gguf");
    expect(downloads()).toBe(1);
    expect(await stored()).toBe(good);
    expect(await recorded()).toBe("verified");
    expect((await readdir(dir)).sort()).toEqual([
      "manifest.json",
      "model.gguf",
    ]);
  });

  test("keeps the cached file when the new one is damaged", async () => {
    await pull(cacheWith([good], publishes(sha(good))).cache);
    const { cache } = cacheWith([damaged, damaged], publishes(sha(good)));
    expect((await pull(cache, true)).ok).toBe(false);
    expect(await stored()).toBe(good);
    expect(await recorded()).toBe("verified");
  });

  test("an unverifiable file never replaces a verified one", async () => {
    await pull(cacheWith([good], publishes(sha(good))).cache);
    const { cache } = cacheWith([damaged], unpublished);
    const result = await pull(cache, true);
    expect(result.ok ? "" : result.error.message).toContain(
      "Kept the verified copy"
    );
    expect(await stored()).toBe(good);
    // The same content needs no published hash.
    expect((await pull(cacheWith([good], unpublished).cache, true)).ok).toBe(
      true
    );
    expect(await recorded()).toBe("verified");
  });
});

describe("gno models verify", () => {
  const status = async (
    hashes: PublishedHashes,
    offline = false
  ): Promise<string | undefined> =>
    (await cacheWith([], hashes).cache.verify({ offline }))[0]?.status;

  test("verifies a model an earlier version downloaded", async () => {
    await pull(cacheWith([good], unpublished).cache);
    expect(await status(publishes(sha(good)))).toBe("verified");
    expect(await recorded()).toBe("verified");
  });

  test("reports a damaged embedding model with its repair and a valid receipt", async () => {
    await pull(cacheWith([damaged], unpublished).cache);
    const { cache } = cacheWith([], publishes(sha(good)));
    const result = await modelsVerify(
      { configPath: join(dir, "none.yml") },
      { cache }
    );
    expect(result.damaged).toBe(1);
    expect(result.models[0]).toMatchObject({
      status: "damaged",
      sha256: sha(damaged),
      expected: sha(good),
    });
    expect(result.models[0]?.repair?.at(-1)).toBe("gno embed --new-partition");
    const text = formatModelsVerify(result);
    expect(text).toContain("DAMAGED");
    expect(text).toContain("gno embed --new-partition");
    const schema = await loadSchema("models-verify");
    expect(
      assertValid(
        JSON.parse(formatModelsVerify(result, { json: true })),
        schema
      )
    ).toBe(true);
    // Known damage stays reported while the hash cannot be fetched.
    expect(await status(unpublished)).toBe("damaged");
  });

  test("compares a verified model with its recorded hash offline, without a request", async () => {
    await pull(cacheWith([good], publishes(sha(good))).cache);
    let requests = 0;
    const counting: PublishedHashes = async () => {
      requests += 1;
      return undefined;
    };
    expect(await status(counting, true)).toBe("verified");
    await Bun.write(join(dir, "model.gguf"), damaged);
    expect(await status(counting, true)).toBe("damaged");
    expect(requests).toBe(0);
  });

  test("a newer published file is not damage, and a missing file is named", async () => {
    await pull(cacheWith([good], publishes(sha(good))).cache);
    expect(await status(publishes(sha("GGUF v2")))).toBe("outdated");
    expect(await recorded()).toBe("verified");
    await Bun.file(join(dir, "model.gguf")).delete();
    expect(await status(publishes(sha(good)))).toBe("missing");
  });
});

describe("published hashes", () => {
  test("come from the configured endpoint, for files, renamed repositories and quantizations", async () => {
    const tokens: (string | null)[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/v2/org/repo/manifests/Q8_0")
          return Response.json({ ggufFile: { rfilename: "dir/a b.gguf" } });
        if (pathname.startsWith("/old/"))
          return new Response(null, {
            status: 307,
            headers: { location: pathname.replace("/old/", "/org/") },
          });
        if (pathname.startsWith("/gated/")) {
          const token = request.headers.get("authorization");
          tokens.push(token);
          if (!token) return new Response(null, { status: 401 });
        }
        if (pathname.endsWith("/plain.gguf")) return new Response("small");
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://storage.invalid/x",
            "x-linked-etag": `"${sha(decodeURIComponent(pathname.split("/resolve/main/")[1]!))}"`,
          },
        });
      },
    });
    const saved = { ...process.env };
    Object.assign(process.env, {
      HF_ENDPOINT: server.url.href,
      HF_TOKEN: "test-token",
    });
    delete process.env.MODEL_ENDPOINT;
    try {
      const hashes = (org: string, file: string, quantization?: string) =>
        fetchPublishedHashes({
          scheme: "hf",
          org,
          repo: "repo",
          file,
          quantization,
        });
      expect(await hashes("org", "model.gguf")).toEqual([sha("model.gguf")]);
      expect(await hashes("old", "model.gguf")).toEqual([sha("model.gguf")]);
      expect(await hashes("org", "", "Q8_0")).toEqual([sha("dir/a b.gguf")]);
      expect(await hashes("org", "m-00001-of-00002.gguf")).toEqual([
        sha("m-00001-of-00002.gguf"),
        sha("m-00002-of-00002.gguf"),
      ]);
      expect(await hashes("gated", "model.gguf")).toEqual([sha("model.gguf")]);
      expect(tokens).toEqual([null, "Bearer test-token"]);
      expect(await hashes("org", "plain.gguf")).toBeUndefined();
    } finally {
      for (const key of ["HF_ENDPOINT", "HF_TOKEN", "MODEL_ENDPOINT"])
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
  });
});
