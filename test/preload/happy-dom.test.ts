import { expect, test } from "bun:test";
// Bun has no temporary directory creation/removal or OS/path utilities.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("browser globals are opt-in and DOM cleanup reaches later files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gno-dom-"));
  try {
    const lean = join(dir, "lean.test.ts");
    await Bun.write(
      lean,
      `
      import { expect, test } from "bun:test";
      test("no browser", () => {
        expect(typeof window).toBe("undefined");
        expect(typeof document).toBe("undefined");
      });
    `
    );
    const root = join(import.meta.dir, "../..");
    const leanRun = await Bun.$`${process.execPath} test ${lean}`
      .cwd(root)
      .quiet()
      .nothrow();
    expect(leanRun.exitCode, leanRun.stderr.toString()).toBe(0);

    const helper = JSON.stringify(import.meta.resolve("../helpers/dom"));
    // Exercise both files identically, regardless of Bun's discovery order.
    const files = ["one", "two"].map((name) => join(dir, `${name}.test.ts`));
    for (const file of files) {
      await Bun.write(
        file,
        `
        import { expect, test } from "bun:test";
        import { render, screen } from ${helper};
        let container;
        for (let i = 0; i < 2; i++) {
          test("clean render " + i, () => {
            if (container) expect(container.textContent).toBe("");
            expect(screen.queryByText("marker")).toBeNull();
            expect(document.head.childElementCount).toBe(0);
            expect(location.pathname).toBe("/");
            expect(localStorage.length).toBe(0);
            expect(sessionStorage.length).toBe(0);
            container = render("marker").container;
            expect(screen.getByText("marker")).toBe(container);
            document.head.append(document.createElement("style"));
            history.replaceState({}, "", "/previous");
            localStorage.setItem("marker", "yes");
            sessionStorage.setItem("marker", "yes");
          });
        }
      `
      );
    }
    const domRun = await Bun.$`${process.execPath} test ${files}`
      .cwd(root)
      .quiet()
      .nothrow();
    expect(domRun.exitCode, domRun.stderr.toString()).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
