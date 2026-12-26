import { describe, expect, test } from "bun:test";

import { checkResults, selectJobs } from "../../.github/scripts/ci";

const outputs = {
  core: "true",
  clipper: "true",
  windows: "true",
  latest: "false",
};
const green = () => ({
  changes: { result: "success", outputs: { ...outputs } },
  lint: { result: "success" },
  test: { result: "success" },
  "watcher-cross-platform": { result: "success" },
  "test-windows": { result: "success" },
  "clipper-e2e": { result: "success" },
});

describe("CI relevance", () => {
  test("unknown files and missing diffs retain full coverage", () => {
    for (const paths of [
      null,
      ["new-build.config"],
      ["package.json"],
      ["bun.lock"],
    ]) {
      expect(selectJobs(paths, "pull_request")).toEqual({
        core: true,
        clipper: true,
        windows: true,
        latest: false,
      });
    }
  });
  test("documentation skips runtime checks but labels still select Windows", () => {
    for (const event of ["pull_request", "push"]) {
      expect(
        selectJobs(
          [
            "README.md",
            "AGENTS.md",
            "docs/CLI.md",
            ".flow/specs/parked/spec.md",
            ".mergefoundry/memory/bug/ui/note.md",
          ],
          event
        )
      ).toEqual({ core: false, clipper: false, windows: false, latest: false });
      expect(selectJobs(["README.md"], event, ["test-windows"]).windows).toBe(
        true
      );
    }
  });
  test("runtime Markdown and extension changes cannot masquerade as documentation", () => {
    for (const path of [
      "assets/skill/SKILL.md",
      "browser-extension/README.md",
      "test/fixtures/sample.md",
      ".mergefoundry/config.json",
    ]) {
      expect(selectJobs([path], "pull_request").core).toBe(true);
    }
  });
  test("clipper relevant dependencies include capture, web, converters and packaging", () => {
    for (const path of [
      "src/core/capture.ts",
      "src/serve/routes/api.ts",
      "src/ingestion/sync.ts",
      "src/converters/pdf.ts",
      "scripts/package-smoke.ts",
      "browser-extension/src/main.ts",
    ]) {
      expect(selectJobs([path], "pull_request").clipper).toBe(true);
    }
    expect(selectJobs(["src/llm/adapter.ts"], "pull_request").clipper).toBe(
      false
    );
    expect(selectJobs(["src/llm/adapter.ts"], "pull_request").windows).toBe(
      true
    );
  });
  test("weekly/manual retain full coverage and runtime main pushes cover Windows", () => {
    for (const event of ["schedule", "workflow_dispatch"]) {
      expect(selectJobs([], event)).toEqual({
        core: true,
        clipper: true,
        windows: true,
        latest: true,
      });
    }
    expect(selectJobs([], "push").windows).toBe(false);
    expect(selectJobs(["src/serve/public/app.tsx"], "push").windows).toBe(true);
    expect(selectJobs(["README.md", "package.json"], "push")).toEqual({
      core: true,
      clipper: true,
      windows: true,
      latest: false,
    });
  });
});

describe("CI aggregate", () => {
  test("accepts documentation-only skips on PRs and main pushes", () => {
    for (const event of ["pull_request", "push"]) {
      const selection = selectJobs(["README.md"], event);
      const needs = green();
      needs.changes.outputs = {
        core: String(selection.core),
        clipper: String(selection.clipper),
        windows: String(selection.windows),
        latest: String(selection.latest),
      };
      needs.test.result = "skipped";
      needs["watcher-cross-platform"].result = "skipped";
      needs["test-windows"].result = "skipped";
      needs["clipper-e2e"].result = "skipped";
      expect(() => checkResults(needs)).not.toThrow();
      needs["test-windows"].result = "success";
      expect(() => checkResults(needs)).toThrow();
    }
  });
  test("accepts all and only selected successful jobs", () =>
    expect(() => checkResults(green())).not.toThrow());
  test("rejects failed/cancelled/skipped/missing selected jobs", () => {
    for (const result of ["failure", "cancelled", "skipped", ""]) {
      const needs = green();
      needs.test.result = result;
      expect(() => checkResults(needs)).toThrow();
    }
    expect(() => checkResults({})).toThrow();
  });
  test("classifier failures, absent outputs, and unexpectedly skipped lint fail closed", () => {
    const needs = green();
    needs.changes.result = "failure";
    expect(() => checkResults(needs)).toThrow();
    needs.changes.result = "success";
    needs.changes.outputs.core = "";
    expect(() => checkResults(needs)).toThrow();
    const missingLint = green();
    missingLint.lint.result = "skipped";
    expect(() => checkResults(missingLint)).toThrow();
  });
});

describe("Bun version matrix", () => {
  interface Step {
    if?: string;
    run?: string;
    uses?: string;
    with?: Record<string, string>;
  }
  const readJobs = async () =>
    (
      Bun.YAML.parse(
        await Bun.file(
          new URL("../../.github/workflows/ci.yml", import.meta.url)
        ).text()
      ) as {
        jobs: Record<
          string,
          {
            strategy?: {
              "fail-fast": boolean;
              matrix: Record<string, unknown>;
            };
            steps: Step[];
          }
        >;
      }
    ).jobs;

  test("all shards and the package run on each selected runtime, including Linux Bun 1.5", async () => {
    const { test: suite, "test-windows": windows } = await readJobs();
    expect(suite?.strategy?.["fail-fast"]).toBe(false);
    expect(windows?.strategy?.["fail-fast"]).toBe(false);
    const matrix = suite?.strategy?.matrix;
    expect(matrix?.os).toEqual(["ubuntu-latest", "macos-latest"]);
    expect(matrix?.bun).toContain(`'["1.4.2","1.5.0"]'`);
    expect(matrix?.bun).toContain(`'["1.4.2","1.5.0","latest"]'`);
    expect(matrix?.exclude).toEqual([{ os: "macos-latest", bun: "1.5.0" }]);
    expect(matrix?.shard).toEqual(["1/3", "2/3", "3/3", "package"]);
    expect(windows?.strategy?.matrix.shard).toEqual([
      "1/4",
      "2/4",
      "3/4",
      "4/4",
    ]);
    const condition = (command: string) =>
      suite?.steps.find((step) => step.run === command)?.if;
    for (const command of [
      "bun scripts/package-smoke-model.ts",
      "bun scripts/package-smoke.ts",
    ]) {
      expect(condition(command)).toBe("matrix.shard == 'package'");
    }
    for (const command of [
      "bun run verify:clipper-package",
      "bun run test:package:clipper",
    ]) {
      expect(condition(command)).toBe(
        "matrix.shard == 'package' && matrix.os == 'ubuntu-latest' && matrix.bun == '1.4.2'"
      );
    }
    expect(
      suite?.steps.find((step) => step.run?.includes("test-tmp-check.ts"))?.if
    ).toBe("matrix.shard != 'package'");
  });
  test("steps on a selected Bun never go through a package script", async () => {
    // `bun run` puts node_modules/.bin first, so the script would silently use
    // the pinned Bun and the job would prove nothing about the selected one.
    const jobs = Object.entries(await readJobs()).filter(
      ([, job]) => job.strategy?.matrix.bun
    );
    expect(jobs.map(([name]) => name).sort()).toEqual([
      "test",
      "test-windows",
      "watcher-cross-platform",
    ]);
    for (const [, { steps }] of jobs) {
      const selected = steps.findIndex(
        (step) => step.with?.["bun-version"] === "${{ matrix.bun }}"
      );
      expect(selected).toBeGreaterThan(-1);
      const viaScript = steps
        .slice(selected + 1)
        .filter((step) => !step.if?.includes("matrix.bun == '1.4.2'"))
        .filter((step) => /\bbun(?:x| run)\b/.test(step.run ?? ""));
      expect(viaScript).toEqual([]);
    }
  });
});

describe("release and workflow safety", () => {
  test("desktop packaging excludes docs while retaining artifact inputs", async () => {
    const workflow = Bun.YAML.parse(
      await Bun.file(
        new URL(
          "../../.github/workflows/windows-packaging.yml",
          import.meta.url
        )
      ).text()
    ) as {
      on: { pull_request: { paths: string[] }; workflow_dispatch: unknown };
    };
    const matches = (path: string) =>
      workflow.on.pull_request.paths.some((pattern) =>
        new Bun.Glob(pattern).match(path)
      );
    for (const path of [
      "README.md",
      "AGENTS.md",
      "docs/INSTALLATION.md",
      "docs/WINDOWS.md",
      "docs/DESKTOP-BETA-ROLLOUT.md",
    ]) {
      expect(matches(path)).toBe(false);
    }
    for (const path of [
      ".github/workflows/windows-packaging.yml",
      "desktop/electrobun-shell/src/index.ts",
      "src/index.ts",
      "assets/skill/SKILL.md",
      "vendor/native.so",
      "package.json",
      "bun.lock",
      "bunfig.toml",
    ]) {
      expect(matches(path)).toBe(true);
    }
    expect(Object.hasOwn(workflow.on, "workflow_dispatch")).toBe(true);
  });
  test("publication depends on every coordinated artifact and consumes the tested archive", async () => {
    const workflow = Bun.YAML.parse(
      await Bun.file(
        new URL("../../.github/workflows/publish.yml", import.meta.url)
      ).text()
    ) as {
      concurrency: { "cancel-in-progress": boolean };
      jobs: Record<
        string,
        {
          needs?: string[];
          steps: {
            name?: string;
            run?: string;
            with?: Record<string, string>;
          }[];
        }
      >;
    };
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
    expect(workflow.jobs.publish?.needs).toEqual([
      "pack-test",
      "package-windows-desktop",
      "package-macos-desktop",
    ]);
    const publishing = workflow.jobs.publish?.steps
      .map((step) => step.run ?? "")
      .join("\n");
    expect(publishing).toContain("sha256sum --check package.tgz.sha256");
    expect(publishing).toContain("npm publish ./npm-artifact/package.tgz");
    expect(publishing).not.toMatch(/(?:bun|npm) (?:install|pack)|build:css/);
    expect(
      workflow.jobs["pack-test"]?.steps.find(
        (step) => step.with?.name === "npm-package"
      )?.with?.["if-no-files-found"]
    ).toBe("error");
    expect(
      workflow.jobs["package-macos-desktop"]?.steps.some(
        (step) => step.name === "Launch-test signed macOS desktop release"
      )
    ).toBe(true);
  });
});
