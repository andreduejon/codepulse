import { expect, mock, test } from "bun:test";
import type { GitHubJob, GitHubWorkflowRun } from "../../../core/github/types";
import { LOG_UNREADABLE } from "../shared/log-excerpt";
import { githubRunJson } from "./run-json";

const RUN: GitHubWorkflowRun = {
  id: 814,
  name: "CI",
  url: "https://github.com/demo/shop/actions/runs/814",
  status: "completed",
  conclusion: "failure",
  headSha: "b".repeat(40),
  headBranch: "dev",
  event: "push",
  runNumber: 814,
  startedAt: "2026-12-10T10:00:00Z",
  updatedAt: "2026-12-10T10:05:00Z",
};

const step = (name: string, conclusion: string) => ({
  name,
  status: "completed",
  conclusion,
  number: 1,
  startedAt: null,
  completedAt: null,
});

const job = (id: number, name: string, conclusion: string, attempt = 2): GitHubJob => ({
  id,
  name,
  status: "completed",
  conclusion,
  startedAt: null,
  completedAt: "2026-12-10T10:04:00Z",
  steps: [step("Checkout", "success"), step("Run tests", conclusion)],
  runAttempt: attempt,
  ...(conclusion === "failure"
    ? { annotations: [{ level: "failure" as const, path: "src/cart.test.ts", line: 41, message: "Expected 90" }] }
    : {}),
});

/** A job log as GitHub gives it: timestamps, step groups, the failed step's error, then the clean-up steps. */
const LOG = [
  "﻿2026-12-10T10:01:00.0000000Z ##[group]Run bun test",
  "2026-12-10T10:01:00.1000000Z bun test",
  "2026-12-10T10:01:00.2000000Z ##[endgroup]",
  ...Array.from({ length: 50 }, (_, i) => `2026-12-10T10:01:01.0000000Z \u001b[32mline ${i + 1}\u001b[0m`),
  "2026-12-10T10:01:02.0000000Z (fail) cart > applies a discount code",
  "",
  "2026-12-10T10:01:03.0000000Z ##[error]Process completed with exit code 1.",
  "2026-12-10T10:01:04.0000000Z Post job cleanup.",
  "2026-12-10T10:01:05.0000000Z Cleaning up orphan processes",
].join("\n");

test("a failed run: its jobs with their steps and annotations, and where its failed step first went wrong", async () => {
  const readLog = mock(async (_jobId: number, _run: GitHubWorkflowRun, _signal?: AbortSignal) => LOG);
  const json = JSON.parse(
    await githubRunJson(
      RUN,
      [job(1, "test", "failure", 1), job(2, "build", "success"), job(3, "test", "failure")],
      readLog,
    ),
  );
  expect(json.run).toMatchObject({ name: "CI", number: 814, attempt: 2, commit: "b".repeat(40), branch: "dev" });
  expect(json.jobs.map((entry: { name: string; attempt: number }) => [entry.name, entry.attempt])).toEqual([
    ["test", 1],
    ["build", 2],
    ["test", 2],
  ]);
  expect(json.jobs[2].url).toBe(`${RUN.url}/job/3`);
  expect(json.jobs[2].annotations).toEqual([
    { level: "failure", path: "src/cart.test.ts", line: 41, message: "Expected 90" },
  ]);
  // Only the latest attempt's failed job is read.
  expect(readLog).toHaveBeenCalledTimes(1);
  expect(readLog.mock.calls[0]?.[0]).toBe(3);
  expect(json.logs).toHaveLength(1);
  const [log] = json.logs;
  expect(log.job).toBe("test");
  expect(log.step).toBe("Run tests");
  // The steps have no times here: the log up to its last error, one stretch from 10 lines before the first error.
  expect(log.firstError.line).toBe(54);
  expect(log.firstError.lines).toEqual([
    ...Array.from({ length: 10 }, (_, i) => `line ${41 + i}`),
    "(fail) cart > applies a discount code",
    "##[error]Process completed with exit code 1.",
  ]);
  expect(log.end).toEqual([]);
  expect(JSON.stringify(log)).not.toContain("Post job cleanup");
});

test("a log that can't be read is said so, and the rest is copied all the same", async () => {
  const json = JSON.parse(
    await githubRunJson(RUN, [job(3, "test", "failure")], async () => {
      throw new Error("403");
    }),
  );
  expect(json.logs).toEqual([{ job: "test", step: "Run tests", error: LOG_UNREADABLE }]);
  expect(json.jobs).toHaveLength(1);
});

test("a run that passed reads no log", async () => {
  const readLog = mock(async () => LOG);
  const json = JSON.parse(
    await githubRunJson({ ...RUN, conclusion: "success" }, [job(2, "build", "success")], readLog),
  );
  expect(json.logs).toEqual([]);
  expect(readLog).not.toHaveBeenCalled();
});

test("the failed step's lines are found by its time: an earlier step's errors stay out", async () => {
  const failing = job(3, "test", "failure");
  failing.steps = [
    {
      ...step("Install dependencies", "success"),
      startedAt: "2026-12-10T10:00:00Z",
      completedAt: "2026-12-10T10:00:59Z",
    },
    { ...step("Run tests", "failure"), startedAt: "2026-12-10T10:01:00Z", completedAt: "2026-12-10T10:01:03Z" },
  ];
  const log = `2026-12-10T10:00:30.0000000Z error: optional dependency failed to build\n${LOG.replace(/^\ufeff/, "")}`;
  const json = JSON.parse(await githubRunJson(RUN, [failing], async () => log));
  expect(json.logs[0].firstError.lines).toContain("(fail) cart > applies a discount code");
  expect(JSON.stringify(json.logs)).not.toContain("optional dependency");
  expect(JSON.stringify(json.logs)).not.toContain("Post job cleanup");
});
