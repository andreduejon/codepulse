import { expect, mock, test } from "bun:test";
import type { JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import { LOG_UNREADABLE } from "../shared/log-excerpt";
import { jenkinsBuildJson } from "./run-json";

const RUN: JenkinsRun = {
  id: "main#41",
  name: "main",
  status: "completed",
  conclusion: "failure",
  headSha: "c".repeat(40),
  runNumber: 41,
  startedAt: "2026-12-10T10:00:00Z",
  updatedAt: "2026-12-10T10:05:00Z",
  url: "https://jenkins.example/job/shop/job/main/41/",
  jobLabel: "shop",
  jobUrl: "https://jenkins.example/job/shop/",
  branch: "main",
};

const stage = (name: string, conclusion: string) => ({
  id: name,
  name,
  status: "completed",
  conclusion,
  startedAt: null,
  completedAt: null,
});

const PIPELINE: JenkinsJob = {
  id: "main#41",
  name: "main",
  status: "completed",
  conclusion: "failure",
  startedAt: null,
  completedAt: null,
  steps: [stage("Build", "success"), stage("Unit tests", "failure")],
  tests: {
    passCount: 212,
    failCount: 1,
    skipCount: 0,
    failed: [{ className: "CartTest", name: "roundsDiscounts", details: "expected 90", stackTrace: "at CartTest" }],
  },
};

const CONSOLE = [
  "[Pipeline] { (Build)",
  "compiled",
  "[Pipeline] }",
  "[Pipeline] { (Unit tests)",
  "[2026-12-10T10:02:00.000Z] Tests run: 213, Failures: 1",
  "[Pipeline] }",
  "Finished: FAILURE",
].join("\n");

test("a failed build: its stages, the failed tests, and its failed stage's log", async () => {
  const json = JSON.parse(await jenkinsBuildJson(RUN, PIPELINE, async () => CONSOLE));
  expect(json.build).toMatchObject({ job: "shop", number: 41, commit: "c".repeat(40), branch: "main" });
  expect(json.stages.map((entry: { name: string }) => entry.name)).toEqual(["Build", "Unit tests"]);
  expect(json.tests).toMatchObject({ passed: 212, failed: 1, skipped: 0 });
  expect(json.tests.failures[0]).toMatchObject({ className: "CartTest", name: "roundsDiscounts" });
  // The stage's part of the console: no line in it reads as an error, so its last lines.
  expect(json.log).toEqual({
    stage: "Unit tests",
    firstError: null,
    end: ["[Pipeline] { (Unit tests)", "Tests run: 213, Failures: 1", "[Pipeline] }"],
  });
});

test("a build whose console can't be read is said so; one that passed reads none", async () => {
  const failed = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, async () => {
      throw new Error("401");
    }),
  );
  expect(failed.log).toEqual({ stage: "Unit tests", error: LOG_UNREADABLE });
  const readConsole = mock(async () => CONSOLE);
  const passed = JSON.parse(await jenkinsBuildJson({ ...RUN, conclusion: "success" }, null, readConsole));
  expect(passed.log).toBeNull();
  expect(passed.stages).toEqual([]);
  expect(passed.tests).toBeNull();
  expect(readConsole).not.toHaveBeenCalled();
});
