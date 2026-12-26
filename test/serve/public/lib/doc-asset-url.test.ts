import { describe, expect, test } from "bun:test";

import {
  assetPathFromRelPath,
  buildDocAssetUrl,
  isExtractedTextAvailable,
  isPdfDocument,
} from "../../../../src/serve/public/lib/doc-asset-url";

describe("doc-asset-url (fn-112 task .5 N5)", () => {
  test("assetPathFromRelPath uses basename only", () => {
    expect(assetPathFromRelPath("nested/dir/report.pdf")).toBe("report.pdf");
    expect(assetPathFromRelPath("report.pdf")).toBe("report.pdf");
    expect(assetPathFromRelPath("container/source/docs/a.pdf")).toBe("a.pdf");
    expect(assetPathFromRelPath("win\\style\\path.pdf")).toBe("path.pdf");
  });

  test("buildDocAssetUrl encodes uri and basename path", () => {
    const url = buildDocAssetUrl(
      "gno://notes/nested/dir/report.pdf",
      "nested/dir/report.pdf"
    );
    expect(url.startsWith("/api/doc-asset?")).toBe(true);
    const u = new URL(url, "http://localhost");
    expect(u.searchParams.get("uri")).toBe("gno://notes/nested/dir/report.pdf");
    expect(u.searchParams.get("path")).toBe("report.pdf");
  });

  test("isPdfDocument is case-insensitive mime or ext", () => {
    expect(isPdfDocument({ mime: "application/pdf", ext: ".bin" })).toBe(true);
    expect(isPdfDocument({ mime: "Application/PDF", ext: "" })).toBe(true);
    expect(isPdfDocument({ mime: "text/plain", ext: ".pdf" })).toBe(true);
    expect(isPdfDocument({ mime: "text/plain", ext: ".PDF" })).toBe(true);
    expect(isPdfDocument({ mime: "text/markdown", ext: ".md" })).toBe(false);
  });

  test("isExtractedTextAvailable predicate table", () => {
    expect(
      isExtractedTextAvailable({ contentAvailable: false, content: "x" })
    ).toBe(false);
    expect(
      isExtractedTextAvailable({ contentAvailable: true, content: null })
    ).toBe(false);
    expect(
      isExtractedTextAvailable({ contentAvailable: true, content: "" })
    ).toBe(false);
    expect(
      isExtractedTextAvailable({ contentAvailable: true, content: "  \n\t" })
    ).toBe(false);
    expect(
      isExtractedTextAvailable({ contentAvailable: true, content: "body" })
    ).toBe(true);
  });
});
