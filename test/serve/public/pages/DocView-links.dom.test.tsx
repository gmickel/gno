import { beforeEach, expect, mock, test } from "bun:test";

import type { LinkResponse } from "../../../../src/serve/routes/links";

import { handleDocLinks } from "../../../../src/serve/routes/links";
import { openLinkWorkspaceFixture } from "../../../fixtures/link-workspace/fixture";
import { setTestLocation } from "../../../helpers/dom";

// Other DocView suites globally replace the panel and apiFetch. Exercise both
// real modules together, including JSON errors from the resident boundary.
if (process.env.GNO_DOC_LINKS_CHILD !== "1") {
  test("DocView link lifecycle with the real panel and HTTP client", () => {
    const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
      env: { ...process.env, GNO_DOC_LINKS_CHILD: "1" },
      timeout: 30_000,
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
  }, 35_000);
} else {
  // The DOM helper must install document before screen binds to it.
  const { act, fireEvent, render, screen, waitFor } =
    await import("@testing-library/react");
  const uri = "gno://ai/Agents/Planner.md";
  const path = "/api/doc/%23source/links";
  const wikiPath = `${path}?type=wiki`;
  const dest = "gno://work/Roadmap.md";
  const href = `/doc?uri=${encodeURIComponent(dest)}`;
  const wiki = {
    targetRef: "Roadmap",
    targetCollection: "work",
    targetAnchor: "next",
    linkType: "wiki",
    resolved: true,
    resolvedUri: dest,
    startLine: 1,
  };
  const wikiOnly = () =>
    Response.json({ links: [wiki], meta: { resolutionAvailable: true } });
  const mixed = (url: string) =>
    url === wikiPath
      ? wikiOnly()
      : Response.json({
          links: [
            wiki,
            { ...wiki, startLine: 2 },
            {
              ...wiki,
              linkType: "markdown",
              resolvedUri: "gno://ai/Wrong.md",
              startLine: 3,
            },
          ],
          meta: { resolutionAvailable: true },
        });
  const broken = () =>
    Response.json({
      links: [{ ...wiki, resolvedUri: undefined, resolved: false }],
      meta: { resolutionAvailable: true },
    });
  const failed = (status: number, code = "RUNTIME") =>
    Response.json({ error: { code, message: "Unavailable" } }, { status });
  const transient = [
    [409, "EGRESS_POLICY_CHANGED"],
    [429, "RATE_LIMITED"],
  ] as const;
  const calls: string[] = [];
  let respond: (endpoint: string) => Response | Promise<Response>;
  let changed = false;
  void mock.module("../../../../src/serve/public/hooks/use-doc-events", () => ({
    useDocEvents: () => (changed ? { uri, changedAt: "later" } : null),
  }));
  const { default: DocView } =
    await import("../../../../src/serve/public/pages/DocView");
  const { OutgoingLinksPanel } =
    await import("../../../../src/serve/public/components/OutgoingLinksPanel");

  beforeEach(() => {
    calls.length = 0;
    changed = false;
    setTestLocation(`/doc?uri=${encodeURIComponent(uri)}`);
    const fetchDoc = async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/links")) {
        calls.push(url);
        return await respond(url);
      }
      if (url.startsWith("/api/doc?uri="))
        return Response.json({
          docid: "#source",
          uri,
          title: "Planner",
          relPath: "Agents/Planner.md",
          collection: "ai",
          tags: [],
          contentAvailable: true,
          content: "[[work:Roadmap#next|Plan]] [[work:Roadmap#next|Again]]",
          source: { mime: "text/markdown", ext: ".md" },
          capabilities: { editable: true },
        });
      if (url.includes("/backlinks"))
        return Response.json({ backlinks: [], meta: { totalBacklinks: 0 } });
      if (url.includes("/similar")) return Response.json({ similar: [] });
      return Response.json({ localClient: false });
    };
    globalThis.fetch = Object.assign(fetchDoc, {
      preconnect: globalThis.fetch.preconnect,
    });
  });

  const preview = () =>
    screen.getByRole("link", { name: "Plan" }).getAttribute("href");
  const page = <DocView navigate={() => undefined} />;

  test("only wiki rows feed preview, preserving duplicates and the independent panel", async () => {
    respond = mixed;
    const navigate = mock(() => undefined);
    render(<DocView navigate={navigate} />);
    await waitFor(() => expect(preview()).toBe(href));
    expect(
      screen.getByRole("link", { name: "Again" }).getAttribute("href")
    ).toBe(href);
    const items = screen.getAllByRole("button", { name: "Link to Roadmap" });
    expect(items).toHaveLength(3);
    fireEvent.click(items[2]!);
    expect(navigate).toHaveBeenCalledWith("/doc?uri=gno%3A%2F%2Fai%2FWrong.md");
    fireEvent.click(screen.getByText("Source"));
    fireEvent.click(screen.getByText("Rendered"));
    expect(preview()).toBe(href);
    expect(calls).toEqual([path]);
  });

  test("mixed resolution unavailable leaves the panel intact and falls back to wiki", async () => {
    respond = (url) =>
      url === path
        ? Response.json({
            links: [{ targetRef: "Other", linkType: "markdown" }],
            meta: { resolutionAvailable: false },
          })
        : wikiOnly();
    render(page);
    await waitFor(() => expect(preview()).toBe(href));
    expect(screen.getByRole("button", { name: "Link to Other" })).toBeTruthy();
    expect(calls).toEqual([path, wikiPath]);
  });

  test("500 and panel Retry do not replace the independent preview", async () => {
    respond = (url) => (url === path ? failed(500) : wikiOnly());
    render(page);
    await waitFor(() => expect(preview()).toBe(href));
    respond = broken;
    fireEvent.click(screen.getByText("Retry"));
    await screen.findByRole("button", { name: "Link to Roadmap (broken)" });
    expect(preview()).toBe(href);
    expect(calls).toEqual([path, wikiPath, path]);
  });

  test.each(transient)(
    "a fresh wiki read can succeed after %i %s",
    async (status, code) => {
      respond = (url) => (url === path ? failed(status, code) : wikiOnly());
      render(page);
      await waitFor(() => expect(preview()).toBe(href));
      expect(screen.getByText("Retry")).toBeTruthy();
      expect(calls).toEqual([path, wikiPath]);
    }
  );

  test.each(transient)(
    "a second %i %s leaves the preview unresolved without another read",
    async (status, code) => {
      respond = () => failed(status, code);
      render(page);
      await screen.findByText("Retry");
      expect(preview()).toBe("/search?query=Roadmap");
      expect(calls).toEqual([path, wikiPath]);
    }
  );

  test.each([
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [409, "STALE_COLLECTIONS"],
    [429, "RUNTIME"],
  ] as const)(
    "does not retry a definitive rejection (%i %s)",
    async (status, code) => {
      respond = () => failed(status, code);
      render(page);
      await screen.findByText("Retry");
      expect(preview()).toBe("/search?query=Roadmap");
      expect(calls).toEqual([path]);
    }
  );

  test("a non-JSON 403 still stops the read", async () => {
    respond = () => new Response("Forbidden", { status: 403 });
    render(page);
    await screen.findByText("Retry");
    expect(preview()).toBe("/search?query=Roadmap");
    expect(calls).toEqual([path]);
  });

  test("a rejected wiki fallback cannot reuse the previous load's success", async () => {
    respond = mixed;
    const view = render(page);
    await waitFor(() => expect(preview()).toBe(href));
    changed = true;
    view.rerender(<DocView navigate={() => undefined} />);
    respond = (url) =>
      url === path ? failed(500) : failed(409, "EGRESS_POLICY_CHANGED");
    fireEvent.click(await screen.findByText("Reload"));
    await screen.findByText("Retry");
    expect(calls).toEqual([path, path, wikiPath]);
    expect(preview()).toBe("/search?query=Roadmap");
  });

  test.each([path, wikiPath])(
    "a late %s cannot restore links across a same-id reload",
    async (pending) => {
      const delayed = Promise.withResolvers<Response>();
      respond = (url) => (url === pending ? delayed.promise : failed(500));
      const view = render(page);
      await waitFor(() => expect(calls).toContain(pending));
      changed = true;
      view.rerender(<DocView navigate={() => undefined} />);
      respond = broken;
      fireEvent.click(await screen.findByText("Reload"));
      await screen.findByRole("button", { name: "Link to Roadmap (broken)" });
      await act(async () => {
        delayed.resolve(wikiOnly());
      });
      expect(preview()).toBe("/search?query=Roadmap");
      expect(
        screen.getByRole("button", { name: "Link to Roadmap (broken)" })
      ).toBeTruthy();
      expect(calls.filter((url) => url === path)).toHaveLength(2);
    }
  );

  test("unmount on navigation prevents a late failure starting a fallback", async () => {
    const delayed = Promise.withResolvers<Response>();
    respond = () => delayed.promise;
    const view = render(page);
    await waitFor(() => expect(calls).toContain(path));
    view.unmount();
    await act(async () => {
      delayed.resolve(failed(500));
    });
    expect(calls).toEqual([path]);
  });

  test("standalone collapsed panel loads once without a preview request", async () => {
    respond = mixed;
    render(<OutgoingLinksPanel defaultOpen={false} docId="#source" />);
    await screen.findByText("3");
    expect(
      screen.queryByRole("button", { name: "Link to Roadmap" })
    ).toBeNull();
    fireEvent.click(screen.getByText("Outgoing Links"));
    expect(
      screen.getAllByRole("button", { name: "Link to Roadmap" })
    ).toHaveLength(3);
    expect(calls).toEqual([path]);
  });

  test("wiki subset agrees across 128 and 129 unique scoped targets and workspace ties", async () => {
    const fixture = await openLinkWorkspaceFixture();
    try {
      for (const count of [128, 129]) {
        const markdown = Array.from(
          { length: count - 1 },
          (_, i) => `[note](m${i}.md)`
        );
        await fixture.write(
          "ai",
          "Agents/Planner.md",
          [
            "[[work:Roadmap#next|Plan]]",
            "[[work:Roadmap#next|Again]]",
            "[[Shared]]",
            ...markdown,
          ].join("\n")
        );
        await fixture.sync();
        const doc = await fixture.store.getDocumentByUri(uri);
        if (!doc.ok || !doc.value) throw new Error("Missing source");
        const read = async (url: string) => {
          const response = await handleDocLinks(
            fixture.store,
            doc.value!.docid,
            new URL(url, "http://localhost")
          );
          expect(response.status).toBe(200);
          return (await response.json()) as LinkResponse;
        };
        const all = await read(path);
        const filtered = await read(wikiPath);
        expect(all.meta.totalLinks).toBe(count + 2);
        expect(all.meta.resolutionAvailable).toBe(true);
        expect(all.links.filter((link) => link.linkType === "wiki")).toEqual(
          filtered.links
        );
        expect(filtered.links.map((link) => link.resolvedUri)).toEqual([
          dest,
          dest,
          undefined,
        ]);
        expect(filtered.links[0]?.targetAnchor).toBe("next");
      }
    } finally {
      await fixture.close();
    }
  });
}
