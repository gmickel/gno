import { expect, test } from "bun:test";

// Tool modules and tools/index.ts import each other. A schema that one of them
// reads while loading breaks only for some entry modules, and another test file
// that loaded the index earlier hides it, so load each module in its own process.
const TOOLS = new URL("../../src/mcp/tools/", import.meta.url);

test("every MCP tool module loads as the first module", async () => {
  const modules = [
    ...new Bun.Glob("*.ts").scanSync(Bun.fileURLToPath(TOOLS)),
  ].sort();
  expect(modules).toContain("ask.ts");
  const failures: string[] = [];
  const queue = [...modules];
  const worker = async (): Promise<void> => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `await import(${JSON.stringify(new URL(name, TOOLS).href)})`,
        ],
        { stdin: "ignore", stdout: "ignore", stderr: "pipe" }
      );
      const [stderr, code] = await Promise.all([
        new Response(child.stderr).text(),
        child.exited,
      ]);
      if (code !== 0) failures.push(`${name}: ${stderr.trim()}`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  expect(failures).toEqual([]);
}, 60_000);
