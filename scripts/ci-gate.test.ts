import { expect, test } from "bun:test";
import { CI_CHECKS, CI_RUNNERS, ciVerdict, pushRunJobs, transientStatus } from "./ci-gate";

const run = (name: string, id: number, status: string, conclusion: string | null) => ({ id, name, status, conclusion });
const all = (conclusion: string) => CI_CHECKS.map((name, index) => run(name, index + 1, "completed", conclusion));

test("CI runs on every runner the release builds on: the ARM64 ones too", () => {
  expect(CI_RUNNERS).toEqual([
    "ubuntu-latest",
    "ubuntu-24.04-arm",
    "macos-15",
    "macos-15-intel",
    "windows-latest",
    "windows-11-arm",
  ]);
});

test("a commit passes once lint and types and every runner's tests passed", () => {
  expect(CI_CHECKS).toEqual(["Lint and types", ...CI_RUNNERS.map(runner => `Check ${runner}`)]);
  expect(ciVerdict(all("success"))).toEqual({ kind: "pass" });
});

test("a check still running, or one not started yet, is waited for", () => {
  const runs = all("success").map(each =>
    each.name === "Check windows-11-arm" ? { ...each, status: "in_progress", conclusion: null } : each,
  );
  expect(ciVerdict(runs)).toEqual({ kind: "wait", pending: ["Check windows-11-arm"] });
  expect(ciVerdict(all("success").slice(1))).toEqual({ kind: "wait", pending: ["Lint and types"] });
});

test("a failed check fails the release, named", () => {
  const runs = all("success").map(each =>
    each.name === "Check ubuntu-24.04-arm" ? { ...each, conclusion: "failure" } : each,
  );
  expect(ciVerdict(runs)).toEqual({ kind: "fail", failed: ["Check ubuntu-24.04-arm"] });
});

test("a check re-run counts by its latest attempt: a flake re-run green passes, a green run re-run red fails", () => {
  const rerunGreen = [...all("success"), run("Check windows-11-arm", 0, "completed", "failure")];
  expect(ciVerdict(rerunGreen)).toEqual({ kind: "pass" });
  const rerunRed = [...all("success"), run("Check windows-11-arm", 99, "completed", "failure")];
  expect(ciVerdict(rerunRed)).toEqual({ kind: "fail", failed: ["Check windows-11-arm"] });
});

test("other checks on the commit (another workflow's) don't count", () => {
  expect(ciVerdict([...all("success"), run("Build windows-arm64", 50, "completed", "failure")])).toEqual({
    kind: "pass",
  });
});

test("ci.yml tests and checks the installers on exactly these runners, and the release builds on exactly these", async () => {
  const workflow = (name: string) => Bun.file(`${import.meta.dir}/../.github/workflows/${name}`).text();
  const lists = [...(await workflow("ci.yml")).matchAll(/runner: \[(.*)\]/g)].map(match =>
    (match[1] as string).split(",").map(each => each.trim()),
  );
  expect(lists).toEqual([[...CI_RUNNERS], [...CI_RUNNERS]]);
  const ci = await workflow("ci.yml");
  expect(ci).toContain("name: Lint and types");
  expect(ci).toMatch(/name: Check \$\{\{ matrix\.runner \}\}/);
  const installers = (await workflow("publish.yml"))
    .match(/runner: \[(.*)\]/)?.[1]
    ?.split(",")
    .map(each => each.trim());
  expect(installers).toEqual([...CI_RUNNERS]);
  const release = [...(await workflow("publish.yml")).matchAll(/^ {12}runner: (\S+)$/gm)].map(match => match[1]);
  expect(release.sort()).toEqual([...CI_RUNNERS].sort());
});

test("every commit on main and develop keeps its CI run: there each has a concurrency group of its own", async () => {
  const ci = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../.github/workflows/ci.yml`).text()) as {
    concurrency: { group: string; "cancel-in-progress": string };
  };
  // GitHub replaces a pending run with a newer one of the same group, cancel-in-progress or not: the Release would
  // find the tagged commit's checks cancelled. Per commit on main and develop, per branch elsewhere.
  expect(ci.concurrency.group).toContain(
    "(github.ref == 'refs/heads/main' || github.ref == 'refs/heads/develop') && github.sha || github.ref",
  );
  expect(ci.concurrency["cancel-in-progress"]).toContain(
    "github.ref != 'refs/heads/main' && github.ref != 'refs/heads/develop'",
  );
});

test("the gate reads CI's runs for pushes of the commit only: a pull request's run tests a merge, not the commit", async () => {
  const asked: string[] = [];
  const get = async (path: string) => {
    asked.push(path);
    if (path.includes("/actions/workflows/ci.yml/runs"))
      // The commit pushed to develop and to main: two runs, both of it.
      return { workflow_runs: [{ id: 7 }, { id: 9 }] };
    if (path.endsWith("/actions/runs/7/jobs?per_page=100"))
      return { jobs: [job("Check ubuntu-latest", 70, "failure")] };
    if (path.endsWith("/actions/runs/9/jobs?per_page=100"))
      return { jobs: [job("Check ubuntu-latest", 90, "success")] };
    throw new Error(`unexpected ${path}`);
  };
  const jobs = await pushRunJobs("owner/repo", "a".repeat(40), get);
  expect(asked[0]).toBe(
    `/repos/owner/repo/actions/workflows/ci.yml/runs?head_sha=${"a".repeat(40)}&event=push&per_page=100`,
  );
  expect(jobs.map(each => [each.name, each.conclusion])).toEqual([
    ["Check ubuntu-latest", "failure"],
    ["Check ubuntu-latest", "success"],
  ]);
});

test("a rate limit or a server error is waited out, not a failed release; a refusal fails it at once", () => {
  for (const status of [429, 500, 502, 503]) expect(transientStatus(status)).toBe(true);
  for (const status of [401, 403, 404, 422]) expect(transientStatus(status)).toBe(false);
});

function job(name: string, id: number, conclusion: string) {
  return { id, name, status: "completed", conclusion };
}
