import { expect, mock, test } from "bun:test";
import { ARTIFACTS_LISTED, ARTIFACTS_UNREADABLE } from "../ci/artifacts";
import { LOG_UNREADABLE } from "../ci/log-excerpt";
import { githubRunJson } from "./run-json";
import type { GitHubJob, GitHubWorkflowRun } from "./types";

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
    await githubRunJson(RUN, [job(1, "test", "failure", 1), job(2, "build", "success"), job(3, "test", "failure")], {
      readLog,
    }),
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
  // Not read for a job that passed: null, not none.
  expect(json.jobs[1].annotations).toBeNull();
  // Only the latest attempt's failed job is read.
  expect(readLog).toHaveBeenCalledTimes(1);
  expect(readLog.mock.calls[0]?.[0]).toBe(3);
  expect(json.logs).toHaveLength(1);
  const [log] = json.logs;
  expect(log.job).toBe("test");
  expect(log.step).toEqual({ name: "Run tests" });
  // GitHub gives the whole job log: not truncated, numbered from its start.
  expect(log).toMatchObject({ source: "job log", truncated: false, lineRelativeTo: "start of the job log" });
  // The steps have no times here: the log up to its last error, one stretch from 10 lines before the first error.
  expect(log.firstErrorInExcerpt.line).toBe(54);
  expect(log.firstErrorInExcerpt.lines).toEqual([
    ...Array.from({ length: 10 }, (_, i) => `line ${41 + i}`),
    "(fail) cart > applies a discount code",
    "##[error]Process completed with exit code 1.",
  ]);
  expect(log.end).toEqual([]);
  expect(JSON.stringify(log)).not.toContain("Post job cleanup");
});

test("a log that can't be read is said so, and the rest is copied all the same", async () => {
  const json = JSON.parse(
    await githubRunJson(RUN, [job(3, "test", "failure")], {
      readLog: async () => {
        throw new Error("403");
      },
    }),
  );
  expect(json.logs).toEqual([{ job: "test", step: { name: "Run tests" }, error: LOG_UNREADABLE }]);
  expect(json.jobs).toHaveLength(1);
});

test("jobs that are only some of the run's, a later page unread, are said so in the copy", async () => {
  const readLog = async () => LOG;
  const all = JSON.parse(await githubRunJson(RUN, [job(2, "build", "success")], { readLog }));
  expect(all.jobsIncomplete).toBeUndefined();
  const some = JSON.parse(
    await githubRunJson(RUN, [job(2, "build", "success")], { readLog }, undefined, "Jobs could not be read"),
  );
  expect(some.jobsIncomplete).toBe("Jobs could not be read");
});

test("a run that passed reads no log", async () => {
  const readLog = mock(async () => LOG);
  const json = JSON.parse(
    await githubRunJson({ ...RUN, conclusion: "success" }, [job(2, "build", "success")], { readLog }),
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
  const json = JSON.parse(await githubRunJson(RUN, [failing], { readLog: async () => log }));
  expect(json.logs[0].firstErrorInExcerpt.lines).toContain("(fail) cart > applies a discount code");
  expect(JSON.stringify(json.logs)).not.toContain("optional dependency");
  expect(JSON.stringify(json.logs)).not.toContain("Post job cleanup");
});

test("a finished run lists its artifacts, failure evidence first, each with its page behind GitHub's login", async () => {
  const artifacts = [
    { id: 7, name: "coverage", sizeBytes: 2048, expired: false },
    { id: 8, name: "playwright-report", sizeBytes: 9_000_000, expired: true },
    { id: 9, name: "checkout-actual.png", sizeBytes: 5000, expired: false },
  ];
  const readArtifacts = mock(async (_runId: number) => ({ total: 3, artifacts }));
  const readLog = async () => LOG;
  const json = JSON.parse(
    await githubRunJson({ ...RUN, url: `${RUN.url}/attempts/2` }, [job(3, "test", "failure")], {
      readLog,
      readArtifacts,
    }),
  );
  expect(readArtifacts.mock.calls[0]?.[0]).toBe(814);
  // A job's page is under the run's, not its attempt's.
  expect(json.jobs[0].url).toBe(`${RUN.url}/job/3`);
  expect(json.artifacts).toEqual({
    total: 3,
    access: "the URLs need a GitHub login",
    items: [
      { name: "checkout-actual.png", sizeBytes: 5000, expired: false, url: `${RUN.url}/artifacts/9` },
      { name: "coverage", sizeBytes: 2048, expired: false, url: `${RUN.url}/artifacts/7` },
      { name: "playwright-report", sizeBytes: 9_000_000, expired: true, url: `${RUN.url}/artifacts/8` },
    ],
  });
  // At most 50 listed: the total says how many there are.
  const many = Array.from({ length: 60 }, (_, i) => ({ id: i, name: `shard-${i}`, sizeBytes: 1, expired: false }));
  const listed = JSON.parse(
    await githubRunJson(RUN, [], { readLog, readArtifacts: async () => ({ total: 60, artifacts: many }) }),
  );
  expect(listed.artifacts.total).toBe(60);
  expect(listed.artifacts.items).toHaveLength(ARTIFACTS_LISTED);
  // Unreadable: said so. A run still going: none yet, not asked.
  const failed = JSON.parse(
    await githubRunJson(RUN, [], {
      readLog,
      readArtifacts: async () => {
        throw new Error("500");
      },
    }),
  );
  expect(failed.artifacts).toEqual({ error: ARTIFACTS_UNREADABLE });
  const running = mock(async (_runId: number) => ({ total: 0, artifacts: [] }));
  const live = JSON.parse(
    await githubRunJson({ ...RUN, status: "in_progress", conclusion: null }, [], { readLog, readArtifacts: running }),
  );
  expect(live.artifacts).toBeNull();
  expect(running).not.toHaveBeenCalled();
});
