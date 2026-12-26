import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { buildBrowseTree } from "../../../../src/serve/browse-tree";
import { emitWorkspaceActionRequest } from "../../../../src/serve/public/lib/workspace-events";
import {
  apiError,
  apiOk,
  renderWithUser,
  setTestLocation,
} from "../../../helpers/dom";

const apiFetch =
  mock<
    (...args: unknown[]) => Promise<{ data: unknown; error: string | null }>
  >();

void mock.module("../../../../src/serve/public/hooks/use-api", () => ({
  apiFetch,
}));

void mock.module("../../../../src/serve/public/hooks/use-doc-events", () => ({
  useDocEvents: () => null,
}));

void mock.module("../../../../src/serve/public/hooks/useCaptureModal", () => ({
  useCaptureModal: () => ({
    openCapture: () => undefined,
    isOpen: false,
  }),
}));

describe("Browse page DOM interactions", () => {
  beforeEach(() => {
    apiFetch.mockReset();
    setTestLocation("/browse?collection=notes&path=projects");
  });

  async function renderFolder() {
    const collections = buildBrowseTree(
      [{ name: "notes" }],
      [],
      [{ collection: "notes", path: "projects/existing" }]
    );
    apiFetch.mockImplementation(async (url) =>
      url === "/api/browse/tree"
        ? apiOk({ collections, totalCollections: 1, totalDocuments: 0 })
        : apiOk({
            documents: [],
            total: 0,
            sortField: "modified",
            sortOrder: "desc",
          })
    );
    const { default: Browse } =
      await import("../../../../src/serve/public/pages/Browse");
    const navigate = mock(() => undefined);
    const { user } = renderWithUser(<Browse navigate={navigate} />);
    await screen.findByRole("button", { name: "Open folder" });
    const open = () =>
      user.click(screen.getByRole("button", { name: "New Folder" }));
    await open();
    return { user, navigate, open };
  }

  test("typing a folder name keeps focus without rendering the folder cards again", async () => {
    const cards =
      await import("../../../../src/serve/public/components/ui/card");
    const renderCard = spyOn(cards, "Card");
    try {
      const { user } = await renderFolder();
      expect(renderCard).toHaveBeenCalled();
      renderCard.mockClear();
      const input = screen.getByPlaceholderText("research");
      const create = screen.getByRole("button", { name: "Create Folder" });
      await user.keyboard("   ");
      expect(create.hasAttribute("disabled")).toBe(true);
      await user.keyboard("draft");
      expect(document.activeElement).toBe(input);
      expect(input).toHaveProperty("value", "   draft");
      expect(create.hasAttribute("disabled")).toBe(false);
      expect(renderCard).not.toHaveBeenCalled();
    } finally {
      renderCard.mockRestore();
    }
  });

  test("dismissal keeps a pending draft and only successful creation clears it", async () => {
    const { user, navigate, open } = await renderFolder();
    const draft = "  research A  ";
    await user.keyboard(draft);
    const pending = Promise.withResolvers<void>();
    apiFetch.mockImplementationOnce(async () => {
      await pending.promise;
      return apiError("Folder already exists");
    });
    const create = () =>
      user.click(screen.getByRole("button", { name: "Create Folder" }));
    await create();
    expect(apiFetch).toHaveBeenCalledWith("/api/folders", {
      method: "POST",
      body: JSON.stringify({
        collection: "notes",
        parentPath: "projects",
        name: "research A",
      }),
    });
    await user.keyboard("{Escape}");
    await open();
    expect(screen.getByPlaceholderText("research")).toHaveProperty(
      "value",
      draft
    );
    expect(
      screen
        .getByRole("button", { name: "Creating..." })
        .hasAttribute("disabled")
    ).toBe(true);
    pending.resolve();
    await screen.findByText("Folder already exists");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    act(() => emitWorkspaceActionRequest("create-folder-here"));
    expect(screen.queryByText("Folder already exists")).toBeNull();
    expect(screen.getByPlaceholderText("research")).toHaveProperty(
      "value",
      draft
    );
    apiFetch.mockImplementationOnce(() =>
      apiOk({ folderPath: "projects/Research A" })
    );
    await create();
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        "/browse?collection=notes&path=projects%2FResearch+A"
      )
    );
    expect(
      apiFetch.mock.calls.filter(([url]) => url === "/api/browse/tree")
    ).toHaveLength(2);
    await open();
    expect(screen.getByPlaceholderText("research")).toHaveProperty("value", "");
  });

  test("renders tree navigation, folder contents, and keyboard traversal", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (endpoint === "/api/browse/tree") {
        return apiOk({
          collections: [
            {
              id: "collection:notes",
              kind: "collection",
              collection: "notes",
              path: "",
              name: "notes",
              depth: 0,
              documentCount: 3,
              directDocumentCount: 0,
              children: [
                {
                  id: "folder:notes:projects",
                  kind: "folder",
                  collection: "notes",
                  path: "projects",
                  name: "projects",
                  depth: 1,
                  documentCount: 3,
                  directDocumentCount: 1,
                  children: [
                    {
                      id: "folder:notes:projects/gno",
                      kind: "folder",
                      collection: "notes",
                      path: "projects/gno",
                      name: "gno",
                      depth: 2,
                      documentCount: 2,
                      directDocumentCount: 2,
                      children: [],
                    },
                  ],
                },
              ],
            },
          ],
          totalCollections: 1,
          totalDocuments: 3,
        });
      }

      if (endpoint.startsWith("/api/docs?")) {
        return apiOk({
          documents: [
            {
              docid: "doc-1",
              uri: "file:///tmp/notes/projects/roadmap.md",
              title: "Roadmap",
              collection: "notes",
              relPath: "projects/roadmap.md",
              sourceExt: ".md",
            },
          ],
          total: 1,
          limit: 25,
          offset: 0,
          pathPrefix: "projects",
          directChildrenOnly: true,
          availableDateFields: [],
          sortField: "modified",
          sortOrder: "desc",
        });
      }

      return apiOk({});
    });

    const { default: Browse } =
      await import("../../../../src/serve/public/pages/Browse");
    const navigate = mock(() => undefined);
    const { user } = renderWithUser(<Browse navigate={navigate} />);

    expect(
      await screen.findByRole("tree", { name: "Browse tree" })
    ).toBeTruthy();
    expect(await screen.findByText("Roadmap")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open folder/i })).toBeTruthy();

    const projectsNode = screen.getByRole("treeitem", { name: /projects/i });
    const gnoNode = screen.getByRole("treeitem", { name: /gno/i });

    projectsNode.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(gnoNode);

    await user.click(gnoNode);
    expect(navigate).toHaveBeenCalledWith(
      "/browse?collection=notes&path=projects%2Fgno"
    );
  });
});
