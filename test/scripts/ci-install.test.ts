import { expect, test } from "bun:test";

interface Step {
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string>;
}

test("CI test jobs install from the lockfile without transferring Bun packages", async () => {
  const { jobs } = Bun.YAML.parse(
    await Bun.file(".github/workflows/ci.yml").text()
  ) as { jobs: Record<"test" | "test-windows", { steps: Step[] }> };
  for (const { steps } of [jobs.test, jobs["test-windows"]]) {
    const install = steps.find(
      (step) => step.run === "bun install --frozen-lockfile"
    );
    expect(install).toBeDefined();
    expect(install?.if).toBeUndefined();
    expect(steps.map((step) => step.with?.path)).not.toContainEqual(
      expect.stringContaining(".bun/install/cache")
    );
  }

  expect(jobs.test.steps).toContainEqual(
    expect.objectContaining({
      uses: expect.stringMatching(/^actions\/cache@/),
      with: expect.objectContaining({ path: "~/.cache/gno/package-smoke" }),
    })
  );
});
