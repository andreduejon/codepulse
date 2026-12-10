import { expect, mock, test } from "bun:test";
import type { JenkinsFailedStep, JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import { ARTIFACTS_UNREADABLE } from "../shared/artifacts";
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
  const json = JSON.parse(await jenkinsBuildJson(RUN, PIPELINE, { readConsole: async () => CONSOLE }));
  expect(json.build).toMatchObject({ job: "shop", number: 41, commit: "c".repeat(40), branch: "main" });
  expect(json.stages.map((entry: { name: string }) => entry.name)).toEqual(["Build", "Unit tests"]);
  expect(json.tests).toMatchObject({ passed: 212, failed: 1, skipped: 0 });
  expect(json.tests.failures[0]).toMatchObject({ className: "CartTest", name: "roundsDiscounts" });
  // The stage's part of the console: no line in it reads as an error, so its last lines.
  expect(json.log).toEqual({
    stage: "Unit tests",
    source: "stage's part of the console",
    truncated: false,
    lineRelativeTo: "start of the stage's part of the console",
    firstErrorInExcerpt: null,
    end: ["[Pipeline] { (Unit tests)", "Tests run: 213, Failures: 1", "[Pipeline] }"],
  });
});

test("a build whose console can't be read is said so; one that passed reads none", async () => {
  const failed = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, {
      readConsole: async () => {
        throw new Error("401");
      },
    }),
  );
  expect(failed.log).toEqual({ stage: "Unit tests", error: LOG_UNREADABLE });
  const readConsole = mock(async () => CONSOLE);
  const passed = JSON.parse(await jenkinsBuildJson({ ...RUN, conclusion: "success" }, null, { readConsole }));
  expect(passed.log).toBeNull();
  expect(passed.stages).toEqual([]);
  expect(passed.tests).toBeNull();
  expect(readConsole).not.toHaveBeenCalled();
});

const STEP: JenkinsFailedStep = {
  name: "Shell Script",
  command: "npm run lint",
  error: "script returned exit code 1",
  log: ["+ npm run lint", "/src/a.ts", "  3:1  error  'x' is defined but never used", "1 problem"].join("\n"),
  cut: false,
};

test("the failed stage's failed step's own log comes first: what it ran, why, and its lines (a parallel stage too)", async () => {
  const readConsole = mock(async () => CONSOLE);
  const readFailedStep = mock(async (_run: JenkinsRun, _stageId: string) => STEP);
  const json = JSON.parse(await jenkinsBuildJson(RUN, PIPELINE, { readConsole, readFailedStep }));
  expect(readFailedStep.mock.calls[0]?.[1]).toBe("Unit tests");
  expect(json.log).toEqual({
    stage: "Unit tests",
    source: "step log",
    truncated: false,
    lineRelativeTo: "start of the step log",
    step: { name: "Shell Script", command: "npm run lint", error: "script returned exit code 1" },
    firstErrorInExcerpt: { line: 3, lines: STEP.log.split("\n") },
    end: [],
  });
  expect(readConsole).not.toHaveBeenCalled();
  // Jenkins gave only the log's end: said so, as the line numbers count from there.
  const cut = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, { readConsole, readFailedStep: async () => ({ ...STEP, cut: true }) }),
  );
  expect(cut.log).toMatchObject({
    source: "step log",
    truncated: true,
    selection: "last 10 KB",
    lineRelativeTo: "start of the last 10 KB",
  });
});

test("without a step's log, the console: the step named when Jenkins named it, nothing when it couldn't be asked", async () => {
  const noLog = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, {
      readConsole: async () => CONSOLE,
      readFailedStep: async () => ({ ...STEP, command: null, log: "" }),
    }),
  );
  expect(noLog.log).toMatchObject({
    source: "stage's part of the console",
    step: { name: "Shell Script", command: null, error: "script returned exit code 1" },
  });
  const refused = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, {
      readConsole: async () => CONSOLE,
      readFailedStep: async () => {
        throw new Error("404");
      },
    }),
  );
  expect(refused.log.source).toBe("stage's part of the console");
  expect(refused.log.step).toBeUndefined();
  // A stage the console has no part for (its block never opens): the whole console.
  const whole = JSON.parse(
    await jenkinsBuildJson(
      RUN,
      { ...PIPELINE, steps: [stage("Lint", "failure")] },
      { readConsole: async () => CONSOLE },
    ),
  );
  expect(whole.log).toMatchObject({ stage: "Lint", source: "whole console" });
});

test("a finished build lists the files it archived, Playwright's evidence first, behind Jenkins's login", async () => {
  const base = "https://jenkins.example/job/shop/job/main/41/artifact";
  const files = [
    "playwright-report/index.html",
    "test-results/cart-checkout/error-context.md",
    "test-results/cart-checkout/cart-diff.png",
  ].map(path => ({ path, url: `${base}/${path}` }));
  const json = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, { readConsole: async () => CONSOLE, readArtifacts: async () => files }),
  );
  expect(json.artifacts).toEqual({
    total: 3,
    access: "the URLs need a Jenkins login",
    files: [files[1], files[2], files[0]],
  });
  const failed = JSON.parse(
    await jenkinsBuildJson(RUN, PIPELINE, {
      readConsole: async () => CONSOLE,
      readArtifacts: async () => {
        throw new Error("403");
      },
    }),
  );
  expect(failed.artifacts).toEqual({ error: ARTIFACTS_UNREADABLE });
  // A build still running archives its files at its end: none yet, not asked.
  const readArtifacts = mock(async (_run: JenkinsRun) => files);
  const running = JSON.parse(
    await jenkinsBuildJson({ ...RUN, status: "running", conclusion: null }, PIPELINE, {
      readConsole: async () => CONSOLE,
      readArtifacts,
    }),
  );
  expect(running.artifacts).toBeNull();
  expect(readArtifacts).not.toHaveBeenCalled();
});
