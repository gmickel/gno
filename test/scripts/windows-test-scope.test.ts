import { expect, test } from "bun:test";
// Bun has no temporary-directory creation API or OS/path helpers.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { safeRm } from "../helpers/cleanup";

type Workflow = {
  jobs: Record<
    string,
    {
      strategy?: { matrix: { shard?: string[] } };
      steps: { name?: string; run?: string; shell?: string }[];
    }
  >;
};

for (const [workflowPath, job, step] of [
  [".github/workflows/ci.yml", "test-windows", "Test"],
  [".github/workflows/ci.yml", "test", "Test"],
  [".github/workflows/publish.yml", "test", "Test (Windows)"],
] as const) {
  test(`${workflowPath} ${job} runs numbered and unnumbered files exactly once`, async () => {
    const workflow = Bun.YAML.parse(
      await Bun.file(workflowPath).text()
    ) as Workflow;
    const suite = workflow.jobs[job]!;
    const command = suite.steps.find((item) => item.name === step)!;
    const shards = suite.strategy?.matrix.shard?.filter(
      (shard) => shard !== "package"
    ) ?? [""];
    const root = await mkdtemp(join(tmpdir(), "gno-test-scope-"));
    try {
      const timings = ".github/test-timings.json";
      await Bun.write(join(root, timings), Bun.file(timings));
      const files = [
        "number1.test.ts",
        "unnumbered.test.ts",
        "nested/extra.test.ts",
        "more.test.ts",
      ];
      for (const name of files) {
        await Bun.write(
          join(root, name),
          `import {test,expect} from "bun:test"; test("included",()=>{expect(true).toBe(true); console.log("included ${name}")});\n`
        );
      }
      const seen: string[] = [];
      for (const shard of shards) {
        const run = command.run!.trim().replace("${{ matrix.shard }}", shard);
        if (run.includes("|")) {
          expect(command.shell).toBe("bash");
          expect(run).toEndWith(" | cat");
        }
        const args = run.replace(/ \| cat$/, "").split(/\s+/);
        if (shard) {
          expect(args).toContain(`--shard=${shard}`);
          expect(args).toContain(`--timings=${timings}`);
        }
        if (args[1] === "scripts/test-tmp-check.ts") {
          args[1] = join(process.cwd(), args[1]);
        } else {
          expect(args.slice(0, 2)).toEqual(["bun", "test"]);
          expect(args).toContain("--max-concurrency=1");
        }
        const result = Bun.spawnSync([process.execPath, ...args.slice(1)], {
          cwd: root,
          env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(result.exitCode).toBe(0);
        const output = result.stdout.toString() + result.stderr.toString();
        for (const match of output.matchAll(/^included (.+)$/gm)) {
          seen.push(match[1]!);
        }
      }
      expect(seen.sort()).toEqual(files.sort());
    } finally {
      await safeRm(root);
    }
  });
}
