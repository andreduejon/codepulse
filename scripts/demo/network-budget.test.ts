/**
 * The providers' requests per stage, held to a budget: a change that asks a server more often fails here, and one that
 * asks less updates the numbers on purpose. The fake servers answer as the real ones do (github.com has no
 * WorkflowRun.jobs, Jenkins lists each branch job's last build), so the counts are the real ones.
 */
import { expect, test } from "bun:test";

import { join } from "node:path";
import { removeFolder } from "../../src/testing/remove-folder";
import { parseDemoOptions } from "./options";
import { FIXED_NOW } from "./scenario";
import { buildWorld } from "./world";

const here = import.meta.dir;

/** Requests per stage and provider (`scripts/demo/network-budget.ts`). */
const BUDGET = {
  // GitHub: the runs of the newest commits and both pull request lists. Jenkins: the branch jobs' listing and each
  // job's builds. Sonar: its branches, analyses, measures, gates and issues. OpenShift: each namespace's resources, and
  // once its whole Build list (builds with the commit only in their annotation, beside labelled ones).
  cold: { github: 3, jenkins: 26, sonar: 18, openshift: 12 },
  // GitHub asks only for the pull requests updated since it read them (one short list); a Jenkins job whose last build
  // hasn't changed isn't listed again (a job never built neither); Sonar asks only whether a branch has a newer
  // analysis.
  refresh: { github: 2, jenkins: 3, sonar: 2, openshift: 11 },
  // From the cache it wrote: Sonar reads only what it doesn't hold.
  "warm restart": { github: 3, jenkins: 26, sonar: 6, openshift: 11 },
  "warm refresh": { github: 2, jenkins: 3, sonar: 2, openshift: 11 },
};

test("each provider asks its server no more than its budget: on a cold start, a refresh, a warm restart and after", async () => {
  const world = buildWorld(parseDemoOptions(["--latency", "0"]), FIXED_NOW);
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        "--preload",
        join(here, "clock.ts"),
        "--preload",
        join(here, "fake-fetch.ts"),
        join(here, "network-budget.ts"),
      ],
      { cwd: join(here, "..", ".."), env: world.env, stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (code !== 0) throw new Error(`network-budget.ts exited with ${code}:\n${err}`);
    expect(JSON.parse(out)).toEqual(BUDGET);
  } finally {
    await removeFolder(world.root);
  }
  // As long as the demo's plays (`demo.test.ts`): building the world spawns git about thirty times, slow on Windows with
  // three other test files beside it, and the child runs four stages.
}, 120_000);
