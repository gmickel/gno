import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";

import { RECENT_DOCS_STORAGE_KEY } from "../../../../src/serve/public/lib/navigation-state";
import { apiError, apiOk, renderWithUser } from "../../../helpers/dom";

type ApiResult = { data: unknown; error: string | null };
const apiFetch = mock((..._args: unknown[]): Promise<ApiResult> => apiOk({}));

void mock.module("../../../../src/serve/public/hooks/use-api", () => ({
  apiFetch,
}));

describe("QuickSwitcher DOM interactions", () => {
  beforeEach(() => {
    apiFetch.mockReset();
    localStorage.clear();
  });

  test("offers contextual note creation inside browse location", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (endpoint === "/api/search") {
        return apiOk({
          results: [],
        });
      }
      return apiOk({});
    });

    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const navigate = mock(() => undefined);
    const onCreateNote = mock(() => undefined);
    const onOpenChange = mock(() => undefined);
    const { user } = renderWithUser(
      <QuickSwitcher
        location="/browse?collection=notes&path=projects"
        navigate={navigate}
        onCreateNote={onCreateNote}
        onOpenChange={onOpenChange}
        open={true}
      />
    );

    await user.type(screen.getByRole("combobox"), "Project Plan");
    await user.click(await screen.findByText("New note in current location"));

    expect(onCreateNote).toHaveBeenCalledWith({
      defaultCollection: "notes",
      defaultFolderPath: "projects",
      draftTitle: "Project Plan",
    });
  });

  test("shows core actions even before typing", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (
        endpoint ===
        "/api/doc/by-uri/sections?uri=file%3A%2F%2F%2Ftmp%2Fnotes%2Falpha.md"
      ) {
        return apiOk({
          sections: [
            { anchor: "intro", level: 2, line: 4, title: "Intro" },
            { anchor: "details", level: 2, line: 10, title: "Details" },
          ],
        });
      }
      return apiOk({});
    });

    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const { user } = renderWithUser(
      <QuickSwitcher
        location="/doc?uri=file%3A%2F%2F%2Ftmp%2Fnotes%2Falpha.md"
        navigate={() => undefined}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open={true}
      />
    );

    expect(await screen.findByText("Create new note")).toBeTruthy();
    expect(screen.getByText("Rename current note")).toBeTruthy();
    expect(screen.getByText("Move current note")).toBeTruthy();
    expect(screen.getByText("Duplicate current note")).toBeTruthy();
    expect(screen.getByText("Project Note")).toBeTruthy();
    expect(screen.getByText("Intro")).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledTimes(1);

    await user.click(screen.getByText("Home"));
  });

  test("filters recent items when typing", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (endpoint === "/api/search") {
        return apiOk({
          results: [],
        });
      }
      return apiOk({});
    });

    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const navigate = mock(() => undefined);
    localStorage.setItem(
      RECENT_DOCS_STORAGE_KEY,
      JSON.stringify([
        {
          uri: "gno://notes/Autoresearch - Karpathy nanochat.md",
          href: "/doc?uri=gno%3A%2F%2Fnotes%2FAutoresearch%20-%20Karpathy%20nanochat.md",
          label: "Autoresearch - Karpathy nanochat.md",
        },
        {
          uri: "gno://notes/Infrastructure.md",
          href: "/doc?uri=gno%3A%2F%2Fnotes%2FInfrastructure.md",
          label: "Infrastructure.md",
        },
      ])
    );
    const { user } = renderWithUser(
      <QuickSwitcher
        location="/browse?collection=notes"
        navigate={navigate}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open={true}
      />
    );

    await user.type(screen.getByRole("combobox"), "Karpathy");

    expect(
      await screen.findByText("Autoresearch - Karpathy nanochat.md")
    ).toBeTruthy();
    expect(screen.queryByText("Infrastructure.md")).toBeNull();
  });

  test("arrow keys change the selected command item", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (endpoint === "/api/search") {
        return apiOk({
          results: [],
        });
      }
      return apiOk({});
    });

    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    localStorage.setItem(
      RECENT_DOCS_STORAGE_KEY,
      JSON.stringify([
        {
          uri: "gno://notes/One.md",
          href: "/doc?uri=gno%3A%2F%2Fnotes%2FOne.md",
          label: "One.md",
        },
        {
          uri: "gno://notes/Two.md",
          href: "/doc?uri=gno%3A%2F%2Fnotes%2FTwo.md",
          label: "Two.md",
        },
      ])
    );

    const { user } = renderWithUser(
      <QuickSwitcher
        location="/browse?collection=notes"
        navigate={() => undefined}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open={true}
      />
    );

    const input = screen.getByRole("combobox");
    await user.click(input);
    const before = document.querySelector('[cmdk-item][data-selected="true"]');
    expect(before?.textContent).toContain("One.md");
    await user.keyboard("{ArrowDown}");

    const firstSelected = document.querySelector(
      '[cmdk-item][data-selected="true"]'
    );
    expect(firstSelected?.textContent).toContain("Two.md");

    await user.keyboard("{ArrowDown}");
    const secondSelected = document.querySelector(
      '[cmdk-item][data-selected="true"]'
    );
    expect(secondSelected?.textContent).toContain("Create new note");
  });

  test("keeps visible section matches ahead of generic actions", async () => {
    apiFetch.mockImplementation(async (...args: unknown[]) => {
      const endpoint = typeof args[0] === "string" ? args[0] : "";
      if (
        endpoint ===
        "/api/doc/by-uri/sections?uri=file%3A%2F%2F%2Ftmp%2Fnotes%2Fweekly.md"
      ) {
        return apiOk({
          sections: [
            {
              anchor: "why-co-work",
              level: 2,
              line: 18,
              title: "Why Co-Work",
            },
            {
              anchor: "weekly-risks",
              level: 2,
              line: 24,
              title: "Weekly Risks",
            },
          ],
        });
      }
      if (endpoint === "/api/search") {
        return apiOk({
          results: [],
        });
      }
      return apiOk({});
    });

    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const { user } = renderWithUser(
      <QuickSwitcher
        location="/doc?uri=file%3A%2F%2F%2Ftmp%2Fnotes%2Fweekly.md"
        navigate={() => undefined}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open={true}
      />
    );

    await user.type(screen.getByRole("combobox"), "week");
    expect(await screen.findByText("Weekly Risks")).toBeTruthy();
    await user.keyboard("{ArrowDown}");

    const selected = document.querySelector(
      '[cmdk-item][data-selected="true"]'
    );
    expect(selected?.textContent).toContain("Weekly Risks");
  });

  test("uses the same URI for sections and jumps, without the page fragment", async () => {
    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const uri = encodeURIComponent(
      "gno://notes/Über%20%23%3F%26%2B.md?index=work"
    );
    apiFetch.mockImplementationOnce(() =>
      apiOk({
        sections: [
          { anchor: "setup", level: 2, line: 2, title: "Setup" },
          { anchor: "setup-2", level: 2, line: 6, title: "Setup" },
        ],
      })
    );
    const navigate = mock(() => undefined);
    const { user } = renderWithUser(
      <QuickSwitcher
        location={`/doc?view=source&uri=${uri}#setup`}
        navigate={navigate}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open
      />
    );
    const headings = await screen.findAllByText("Setup");
    expect(apiFetch.mock.calls).toEqual([
      [`/api/doc/by-uri/sections?uri=${uri}`],
    ]);
    await user.click(headings[1]!);
    expect(navigate).toHaveBeenCalledWith(
      `/doc?uri=${uri}&view=rendered#setup-2`
    );
  });

  test("ignores stale sections after navigation and reopening, and clears them on failure", async () => {
    const { QuickSwitcher } =
      await import("../../../../src/serve/public/components/QuickSwitcher");
    const palette = (uri: string, open = true) => (
      <QuickSwitcher
        location={`/doc?uri=${encodeURIComponent(uri)}`}
        navigate={() => undefined}
        onCreateNote={() => undefined}
        onOpenChange={() => undefined}
        open={open}
      />
    );
    const headings = (title: string) =>
      apiOk({ sections: [{ anchor: title, level: 1, line: 1, title }] });
    const first = Promise.withResolvers<ApiResult>();
    const second = Promise.withResolvers<ApiResult>();
    apiFetch
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => headings("Current"))
      .mockImplementationOnce(() => apiError("Collection policy changed"));

    const a = "gno://notes/a.md";
    const b = "gno://notes/b.md";
    const { rerender } = renderWithUser(palette("  "));
    expect(apiFetch).not.toHaveBeenCalled();
    rerender(palette(a));
    rerender(palette(b));
    rerender(palette(b, false));
    rerender(palette(b));
    expect(await screen.findByText("Current")).toBeTruthy();
    await act(async () => {
      first.resolve(await headings("Previous"));
      second.resolve(await headings("Closed"));
    });
    expect(screen.getByText("Current")).toBeTruthy();
    await act(async () => rerender(palette(a)));
    expect(screen.queryByText("Sections")).toBeNull();
    expect(apiFetch).toHaveBeenCalledTimes(4);
  });
});
