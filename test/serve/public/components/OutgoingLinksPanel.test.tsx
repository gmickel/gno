import { describe, expect, test } from "bun:test";

import type { OutgoingLink } from "../../../../src/serve/public/components/OutgoingLinksPanel";

describe("OutgoingLinksPanel types", () => {
  test("OutgoingLink interface matches API response shape", () => {
    // Validate the interface structure against expected API response
    const link: OutgoingLink = {
      targetRef: "Test Note",
      targetRefNorm: "test note",
      linkType: "wiki",
      startLine: 5,
      startCol: 1,
      endLine: 5,
      endCol: 20,
      source: "parsed",
    };

    expect(link.targetRef).toBe("Test Note");
    expect(link.targetRefNorm).toBe("test note");
    expect(link.linkType).toBe("wiki");
    expect(link.startLine).toBe(5);
    expect(link.startCol).toBe(1);
    expect(link.endLine).toBe(5);
    expect(link.endCol).toBe(20);
    expect(link.source).toBe("parsed");
  });

  test("OutgoingLink supports optional fields", () => {
    const linkWithOptionals: OutgoingLink = {
      targetRef: "Other Doc",
      targetRefNorm: "other doc",
      targetAnchor: "section-heading",
      targetCollection: "notes",
      linkType: "markdown",
      linkText: "display text",
      startLine: 10,
      startCol: 1,
      endLine: 10,
      endCol: 30,
      source: "parsed",
      resolved: true,
    };

    expect(linkWithOptionals.targetAnchor).toBe("section-heading");
    expect(linkWithOptionals.targetCollection).toBe("notes");
    expect(linkWithOptionals.linkText).toBe("display text");
    expect(linkWithOptionals.resolved).toBe(true);
  });

  test("OutgoingLink resolved=false indicates broken link", () => {
    const brokenLink: OutgoingLink = {
      targetRef: "Missing Note",
      targetRefNorm: "missing note",
      linkType: "wiki",
      startLine: 1,
      startCol: 1,
      endLine: 1,
      endCol: 15,
      source: "parsed",
      resolved: false,
    };

    expect(brokenLink.resolved).toBe(false);
  });
});
