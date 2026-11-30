import { expect, test } from "bun:test";
import { CI_RUNNERS, ciVerdict } from "./ci-gate";

const run = (name: string, id: number, status: string, conclusion: string | null) => ({ id, name, status, conclusion });
const all = (conclusion: string) =>
  CI_RUNNERS.map((runner, index) => run(`Check ${runner}`, index + 1, "completed", conclusion));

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

test("a commit passes once every runner's check passed", () => {
  expect(ciVerdict(all("success"))).toEqual({ kind: "pass" });
});

test("a check still running, or one not started yet, is waited for", () => {
  const runs = all("success").map(each =>
    each.name === "Check windows-11-arm" ? { ...each, status: "in_progress", conclusion: null } : each,
  );
  expect(ciVerdict(runs)).toEqual({ kind: "wait", pending: ["Check windows-11-arm"] });
  expect(ciVerdict(all("success").slice(1))).toEqual({ kind: "wait", pending: ["Check ubuntu-latest"] });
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

test("ci.yml checks on exactly these runners, and the release builds on exactly these", async () => {
  const workflow = (name: string) => Bun.file(`${import.meta.dir}/../.github/workflows/${name}`).text();
  const ci = (await workflow("ci.yml"))
    .match(/runner: \[(.*)\]/)?.[1]
    ?.split(",")
    .map(each => each.trim());
  expect(ci).toEqual([...CI_RUNNERS]);
  const release = [...(await workflow("publish.yml")).matchAll(/^ {12}runner: (\S+)$/gm)].map(match => match[1]);
  expect(release.sort()).toEqual([...CI_RUNNERS].sort());
});
