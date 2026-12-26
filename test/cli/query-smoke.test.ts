import { describe, expect, test } from "bun:test";
import { resolve } from "node:path"; // Bun has no path resolution helper.

import type { SearchResults } from "../../src/pipeline/types";

import { formatQuery } from "../../src/cli/commands/query";

// Helper to create a minimal valid search result
function createSearchResult(
  overrides: Partial<SearchResults> = {}
): SearchResults {
  return {
    results: [
      {
        docid: "#a1b2c3d4",
        score: 0.85,
        uri: "gno://work/doc.md",
        title: "Test Document",
        snippet: "This is test content for the document.",
        snippetRange: { startLine: 1, endLine: 10 },
        source: {
          relPath: "doc.md",
          mime: "text/markdown",
          ext: ".md",
        },
      },
    ],
    meta: {
      query: "test query",
      mode: "hybrid",
      expanded: true,
      reranked: true,
      vectorsUsed: true,
      totalResults: 1,
    },
    ...overrides,
  };
}

describe("query command", () => {
  describe("formatQuery", () => {
    test("formats JSON output correctly", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "json" });

      const parsed = JSON.parse(output);
      expect(parsed.results).toHaveLength(1);
      expect(parsed.results[0].docid).toBe("#a1b2c3d4");
      expect(parsed.meta.query).toBe("test query");
    });

    test("formats terminal output with docid and score", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "terminal" });

      expect(output).toContain("#a1b2c3d4");
      expect(output).toContain("0.85");
      expect(output).toContain("gno://work/doc.md");
    });

    test("formats terminal output with hyperlink policy when tty enabled", () => {
      const seeded = createSearchResult();
      const first = seeded.results[0];
      expect(first).toBeDefined();
      const result = {
        success: true as const,
        data: createSearchResult({
          results: [
            {
              ...first!,
              source: {
                relPath: "doc.md",
                absPath: "/tmp/work/doc.md",
                mime: "text/markdown",
                ext: ".md",
              },
            },
          ],
        }),
      };
      const output = formatQuery(result, {
        format: "terminal",
        terminalLinks: { isTTY: true, editorUriTemplate: null },
      });

      expect(output).toContain(
        `\u001B]8;;${Bun.pathToFileURL(resolve("/tmp/work/doc.md")).href}\u0007`
      );
      expect(output).toContain("gno://work/doc.md");
    });

    test("formats markdown output with headers", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "md" });

      expect(output).toContain("# ");
      expect(output).toContain("Test Document");
      expect(output).toContain("`gno://work/doc.md`");
    });

    test("formats CSV with header row", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "csv" });

      const lines = output.split("\n");
      expect(lines[0]).toContain("docid");
      expect(lines[0]).toContain("score");
      expect(lines[0]).toContain("uri");
    });

    test("formats XML with proper tags", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "xml" });

      expect(output).toContain('<?xml version="1.0"');
      expect(output).toContain("<searchResults>");
      expect(output).toContain("<docid>#a1b2c3d4</docid>");
    });

    test("formats files output with paths", () => {
      const result = { success: true as const, data: createSearchResult() };
      const output = formatQuery(result, { format: "files" });

      // Should contain docid, score, and uri
      expect(output).toContain("#a1b2c3d4");
      expect(output).toContain("gno://work/doc.md");
    });

    test("handles empty results gracefully", () => {
      const result = {
        success: true as const,
        data: createSearchResult({
          results: [],
          meta: { query: "empty", mode: "hybrid", totalResults: 0 },
        }),
      };

      const terminal = formatQuery(result, { format: "terminal" });
      expect(terminal).toContain("No results found");

      const json = formatQuery(result, { format: "json" });
      const parsed = JSON.parse(json);
      expect(parsed.results).toHaveLength(0);
    });

    test("formats error correctly in JSON", () => {
      const result = { success: false as const, error: "Test error message" };
      const output = formatQuery(result, { format: "json" });

      const parsed = JSON.parse(output);
      expect(parsed.error.code).toBe("QUERY_FAILED");
      expect(parsed.error.message).toBe("Test error message");
    });

    test("formats error correctly in terminal", () => {
      const result = { success: false as const, error: "Test error message" };
      const output = formatQuery(result, { format: "terminal" });

      expect(output).toContain("Error:");
      expect(output).toContain("Test error message");
    });
  });
});
