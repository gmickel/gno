import { expect, test } from "bun:test";

import { DEFAULT_LIMITS } from "../../src/converters/types";
import { defaultChunker } from "../../src/ingestion/chunker";
import {
  prepareInProcessor,
  useFileProcessorBackend,
} from "../../src/ingestion/file-processor";
import { convertForPreparation } from "../../src/ingestion/prepare-convert";
import { prepareFile } from "../../src/ingestion/prepare-file";

const markdown = "# Café\n\n- `helper` [manual](api.md) and [[Notes]]\n";
const request = () => ({
  convertOnly: true as const,
  input: {
    sourcePath: "/virtual/manual.md",
    relativePath: "manual.md",
    collection: "",
    bytes: new TextEncoder().encode(markdown.replaceAll("\n", "\r\n")),
    mime: "text/markdown",
    ext: ".md",
    limits: { ...DEFAULT_LIMITS },
  },
});

test("standalone conversion stops after the conversion budget checkpoint", async () => {
  const steps: string[] = [];
  const hooks = {
    convert: convertForPreparation,
    chunker: defaultChunker,
    onPrevious: () => steps.push("previous"),
    onPhase: (phase: string) => steps.push(phase),
    check: (phase: string) => {
      steps.push(`checked ${phase}`);
      return null;
    },
  };
  const result = await prepareFile(request(), hooks);
  expect(result).toMatchObject({ ok: true, value: { artifact: { markdown } } });
  expect(steps).toEqual(["conversion", "checked conversion"]);

  const error = { code: "TIMEOUT", message: "conversion stopped" };
  expect(
    await prepareFile(request(), { ...hooks, check: () => error })
  ).toEqual({
    ok: false,
    error,
  });
});

test.each(["worker", "child"] as const)(
  "%s enforces the memory budget and returns just the mirror on retry",
  async (backend) => {
    useFileProcessorBackend(backend);
    try {
      const hooks = { onPrevious: () => undefined, transferInputBytes: true };
      const budget = { timeoutMs: DEFAULT_LIMITS.timeoutMs, maxMemoryBytes: 1 };
      expect(await prepareInProcessor(request(), budget, hooks)).toMatchObject({
        ok: false,
        error: { code: "MEMORY_LIMIT", details: { phase: "startup" } },
      });

      const job = request();
      const result = await prepareInProcessor(
        job,
        { ...budget, maxMemoryBytes: 64 * 1024 ** 3 },
        hooks
      );
      if (!result.ok) throw new Error(result.error.message);
      expect(Object.keys(result.value)).toEqual(["artifact"]);
      expect(result.value.artifact).toMatchObject({
        markdown,
        title: "Café",
        mirrorHash: new Bun.CryptoHasher("sha256")
          .update(markdown)
          .digest("hex"),
      });
      if (backend === "worker") expect(job.input.bytes.byteLength).toBe(0);
    } finally {
      useFileProcessorBackend(null);
    }
  },
  30_000
);
