import { expect, spyOn, test } from "bun:test";

import {
  type DocumentStructureSnapshot,
  extractDocumentStructure,
} from "../../src/core/change-diff";
import { defaultChunker } from "../../src/ingestion/chunker";
import { convertForPreparation } from "../../src/ingestion/prepare-convert";
import {
  PREPARE_PHASES,
  prepareFile,
  projectRelocatedPath,
} from "../../src/ingestion/prepare-file";
import * as strip from "../../src/ingestion/strip";
import { DEFAULT_CHUNK_PARAMS } from "../../src/ingestion/types";

const relPath = "notes/source.md";
const plain = [
  "---",
  "date: 2026-01-02",
  "relations:",
  "  depends_on:",
  "    - Guide",
  "---",
  "# Plan",
  "",
  "| value |",
  "| --- |",
  "| `#hidden` |",
  "",
  "#task",
  "",
].join("\n");
const block = "🌍 {{ EMBED ((id)) }} `{{embed ((hidden))}}`\n";
const table = [
  "| a | b |",
  "| - | - |",
  "| `a | [[visible]]` |",
  "| `a \\| [[hidden]]` |",
  "",
  "🌍 [guide](./guide.md) <!-- [[comment]] -->",
  "{{embed [[Page]]}} [alias]([[Another]])",
  "``multi ` line",
  "[[code]]``",
  "",
].join("\r\n");

async function prepare(previous: string, markdown: string) {
  let prior: DocumentStructureSnapshot | undefined;
  const checked: string[] = [];
  const result = await prepareFile(
    {
      input: {
        sourcePath: `/${relPath}`,
        relativePath: relPath,
        collection: "docs",
        bytes: new TextEncoder().encode(markdown),
        mime: "text/markdown",
        ext: ".md",
        limits: { maxBytes: 100_000, timeoutMs: 60_000 },
      },
      metadataExt: ".md",
      contentTypeRules: [],
      chunkParams: DEFAULT_CHUNK_PARAMS,
      memoryManaged: false,
      markdownSource: true,
      previous: {
        markdown: previous,
        relPath,
        dateFields: null,
        converterId: "native/markdown",
      },
    },
    {
      convert: convertForPreparation,
      chunker: defaultChunker,
      onPrevious: (structure) => {
        prior = structure;
      },
      onPhase: () => undefined,
      check: (phase) => {
        checked.push(phase);
        return null;
      },
    }
  );
  if (!result.ok) throw new Error(result.error.message);
  expect(checked).toEqual([...PREPARE_PHASES]);
  return { prior, ...result.value };
}

async function verifyEdit(previous: string, markdown: string) {
  const result = await prepare(previous, markdown);
  // Compare both snapshots with the full parser, including on link removal.
  const { artifact, metadata, nextStructure, prior } = result;
  expect(prior).toEqual(
    extractDocumentStructure(previous, relPath, null, { markdownSource: true })
  );
  expect(nextStructure).toEqual(
    extractDocumentStructure(artifact.markdown, relPath, metadata.dateFields, {
      markdownSource: true,
    })
  );
  return result;
}

test("adding and removing a Logseq block embed needs no square brackets", async () => {
  const added = await verifyEdit(plain, block);
  expect(added.linkInputs).toMatchObject([
    { linkType: "wiki", targetRef: "id", startCol: 4 },
  ]);
  expect(added.nextStructure.links).toEqual(["wiki:id"]);
  const removed = await verifyEdit(block, plain);
  expect(removed.linkInputs).toEqual([]);
  expect(removed.nextStructure).toEqual({
    headings: ["# Plan"],
    links: [],
    typedEdges: ["depends_on:guide"],
    dates: { date: "2026-01-02T00:00:00.000Z" },
  });
  expect(removed.tags).toEqual(["task"]);
  expect(removed.chunkInputs.map((chunk) => chunk.text).join("")).toContain(
    "| `#hidden` |"
  );
});

test("table cell boundaries, comments and Unicode positions survive re-ingest", async () => {
  const added = await verifyEdit(plain, table);
  expect(added.linkInputs.map((link) => link.targetRef)).toEqual([
    "visible",
    "./guide.md",
    "Page",
    "Another",
  ]);
  expect(added.linkInputs[1]).toMatchObject({
    startLine: 6,
    startCol: 4,
    endLine: 6,
    endCol: 23,
  });
  const mirror = added.artifact.markdown;
  const unchanged = await verifyEdit(mirror, mirror);
  expect(unchanged.linkInputs).toEqual(added.linkInputs);
  expect(unchanged.chunkInputs).toEqual(added.chunkInputs);
  await verifyEdit(mirror, plain);
});

test.each([
  ["link-free table", plain],
  ["Logseq block", block],
  ["linked table", table],
])("relocating a %s matches a fresh parse at both paths", (_, markdown) => {
  const previousRelPath = "archive/source.md";
  const moved = projectRelocatedPath({
    markdown,
    previousRelPath,
    relPath,
    metadataExt: ".md",
    contentTypeRules: [],
    markdownSource: true,
    previousDateFields: null,
  });
  expect(moved.previousStructure).toEqual(
    extractDocumentStructure(markdown, previousRelPath, null, {
      markdownSource: true,
    })
  );
  expect(moved.nextStructure).toEqual(
    extractDocumentStructure(markdown, relPath, moved.metadata.dateFields, {
      markdownSource: true,
    })
  );
  if (markdown === table) {
    expect(moved.linkInputs[1]).toMatchObject({
      targetRefNorm: "notes/guide.md",
      startLine: 6,
      startCol: 4,
    });
  }
});

test("only revisions with possible links need exclusions, once for identical content", async () => {
  const ranges = spyOn(strip, "getExcludedRanges");
  try {
    await prepare(plain, plain);
    expect(ranges).not.toHaveBeenCalled();
    const link = "[Guide](guide.md)\n";
    const added = await prepare(plain, link);
    expect(added.nextStructure.links).toEqual(["markdown:notes/guide.md"]);
    await prepare(link, link);
    await prepare(link, plain);
    expect(ranges.mock.calls).toEqual([[link], [link], [link]]);
  } finally {
    ranges.mockRestore();
  }
});
