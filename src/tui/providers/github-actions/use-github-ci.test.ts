import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot } from "solid-js";
import { closeProviderCaches } from "../../../adapters/cache/sha-sqlite-cache";
import { githubAdapters } from "../../../adapters/github/adapters";
import * as api from "../../../adapters/github/api";
import { GitHubCache } from "../../../adapters/github/cache";
import { GITHUB_BANNER } from "../../../core/github/banner";
import type { GitHubWorkflowRun } from "../../../core/github/types";
import * as monotonic from "../../../core/monotonic";
import { deferred, makeGitHubJob, makeGitHubRun, makeGraphChain } from "../../../testing/fixtures";
import { removeFolder } from "../../../testing/remove-folder";
import { settle, waitFor } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { useGitHubCI } from "./use-github-ci";

const SHA = "e".repeat(40);
const TOKEN_ENV = "CODEPULSE_TEST_GITHUB_TOKEN";
const run = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun =>
  makeGitHubRun({
    id: 11,
    name: "CI",
    status: "in_progress",
    conclusion: null,
    headSha: SHA,
    runNumber: 3,
    startedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:01:00Z",
    url: "https://github.com/o/r/actions/runs/11",
    ...overrides,
  });

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});
const until = async (check: () => boolean) => {
  await waitFor(check);
  await settle();
};
const withClockOffset = async (ms: number, fn: () => Promise<void>) => {
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + ms);
  try {
    await fn();
  } finally {
    clock.mockRestore();
  }
};

async function mountGitHub(
  options: {
    fetchDepth?: 10 | 20 | 50;
    older?: string[];
    seed?: (root: string) => Promise<void>;
    runs?: GitHubWorkflowRun[];
    view?: "git" | "github-actions";
  } = {},
) {
  const original = process.env[TOKEN_ENV];
  process.env[TOKEN_ENV] = "test-token";
  cleanup.push(() => {
    if (original === undefined) delete process.env[TOKEN_ENV];
    else process.env[TOKEN_ENV] = original;
  });
  const root = await mkdtemp(join(tmpdir(), "codepulse-github-hook-"));
  cleanup.push(() => removeFolder(root, () => closeProviderCaches()));
  await options.seed?.(root);
  const ci = spyOn(api, "fetchCIDataForSHAs").mockResolvedValue({ data: options.runs ?? [run()], error: null });
  cleanup.push(() => ci.mockRestore());
  for (const name of ["fetchOpenPullRequests", "fetchClosedPullRequests", "fetchUpdatedPullRequests"] as const) {
    const pulls = spyOn(api, name).mockResolvedValue({ data: [], complete: true, error: null });
    cleanup.push(() => pulls.mockRestore());
  }
  let mounted!: {
    state: ReturnType<typeof createAppState>["state"];
    actions: ReturnType<typeof createAppState>["actions"];
    github: ReturnType<typeof useGitHubCI>;
  };
  createRoot(dispose => {
    cleanup.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath("/repo/github-hook");
    actions.setRemoteUrl("https://github.com/o/r.git");
    actions.setActiveProviderView(options.view ?? "github-actions");
    actions.setGraphRows(makeGraphChain([SHA, ...(options.older ?? [])]));
    const github = useGitHubCI({
      state,
      actions,
      adapters: githubAdapters(root),
      config: {
        enabled: true,
        tokenEnvVar: TOKEN_ENV,
        autoRefreshSeconds: 0,
        ...(options.fetchDepth && { fetchDepth: options.fetchDepth }),
      },
    });
    mounted = { state, actions, github };
  });
  return { ...mounted, ci };
}

test("a failed refresh of running runs shows its error, like Jenkins, instead of only reaching Debug", async () => {
  const { github, state, actions, ci } = await mountGitHub();
  await github.refresh();
  await until(() => state.graphBadges().size > 0);
  expect(state.providerStatusFor("github-actions").kind).toBe("idle");
  ci.mockResolvedValue({ data: [], error: GITHUB_BANNER.fetchFailed });
  await withClockOffset(120_000, async () => {
    const calls = ci.mock.calls.length;
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("github-actions");
    await until(() => ci.mock.calls.length > calls);
    await until(() => state.providerStatusFor("github-actions").kind === "error");
    expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.fetchFailed });
  });
});

test("a failed first fetch in the background shows its error, like Jenkins, instead of looking not loaded yet", async () => {
  const { state, actions, ci } = await mountGitHub({ view: "git" });
  ci.mockResolvedValue({ data: [], error: GITHUB_BANNER.rateLimit });
  await until(() => ci.mock.calls.length > 0);
  expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.rateLimit });
  actions.setActiveProviderView("github-actions");
  await settle();
  expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.rateLimit });
});

test("entering the GitHub view before the remote is known fetches once the remote arrives, without a stale banner", async () => {
  const { state, actions, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0);
  const calls = ci.mock.calls.length;
  actions.setRemoteUrl("");
  actions.setRepoPath("/repo/github-hook-2");
  await settle();
  actions.setRemoteUrl("https://github.com/o/r2.git");
  await until(() => ci.mock.calls.length > calls);
  expect(ci.mock.calls.length).toBeGreaterThan(calls);
  await until(() => state.providerStatusFor("github-actions").kind !== "unavailable");
  expect(state.providerStatusFor("github-actions").kind).not.toBe("unavailable");
});

test("leaving the view while its first fetch runs does not leave GitHub loading forever", async () => {
  const gate = deferred();
  const { state, actions, ci } = await mountGitHub();
  ci.mockImplementation(async () => {
    await gate.promise;
    return { data: [run({ status: "completed", conclusion: "success" })], error: null };
  });
  await until(() => state.providerStatusFor("github-actions").kind === "loading");
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  actions.setActiveProviderView("git");
  gate.resolve();
  await settle();
  actions.setActiveProviderView("github-actions");
  await until(() => state.providerStatusFor("github-actions").kind !== "loading");
  expect(state.providerStatusFor("github-actions").kind).not.toBe("loading");
});

test("a Reload queued behind a running fetch still reloads its commit, even outside the graph window", async () => {
  const { github, state, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0 && state.providerStatusFor("github-actions").kind !== "loading");
  const gate = deferred();
  ci.mockImplementationOnce(async () => {
    await gate.promise;
    return { data: [run({ status: "completed", conclusion: "success" })], error: null };
  });
  const outside = "d".repeat(40);
  const running = github.refresh();
  await until(() => ci.mock.calls.length > 1);
  const queued = github.fetchCommitDataForSHA(outside, true);
  gate.resolve();
  await running;
  await queued;
  await until(() => ci.mock.calls.some(call => call[2].includes(outside)));
  expect(ci.mock.calls.some(call => call[2].includes(outside))).toBe(true);
});

test("jobs of a finished run are cached only once every job and step has finished", async () => {
  const { github } = await mountGitHub();
  const job = (stepStatus: string) =>
    makeGitHubJob({
      id: 5,
      name: "build",
      startedAt: null,
      completedAt: null,
      steps: [
        {
          name: "build",
          number: 1,
          status: stepStatus,
          conclusion: stepStatus === "completed" ? "success" : null,
          startedAt: null,
          completedAt: null,
        },
      ],
    });
  const jobs = spyOn(api, "fetchRunJobs")
    .mockResolvedValueOnce({ jobs: [job("in_progress")], error: null })
    .mockResolvedValue({ jobs: [job("completed")], error: null });
  cleanup.push(() => jobs.mockRestore());
  const finished = run({ status: "completed", conclusion: "success" });
  await github.fetchJobsForRun(finished);
  await github.fetchJobsForRun(finished);
  expect(jobs).toHaveBeenCalledTimes(2);
  await github.fetchJobsForRun(finished);
  expect(jobs).toHaveBeenCalledTimes(2);
});

test("a re-run keeps its run id but not its jobs: the cached jobs of the earlier attempt are not reused", async () => {
  const { github } = await mountGitHub();
  const job = (runAttempt: number, status: string, conclusion: string | null) =>
    makeGitHubJob({
      id: 5 + runAttempt,
      name: "test",
      status,
      conclusion,
      startedAt: null,
      completedAt: null,
      runAttempt,
    });
  const jobs = spyOn(api, "fetchRunJobs")
    .mockResolvedValueOnce({ jobs: [job(1, "completed", "failure")], error: null })
    .mockResolvedValueOnce({ jobs: [job(1, "completed", "failure"), job(2, "in_progress", null)], error: null })
    .mockResolvedValue({ jobs: [job(1, "completed", "failure"), job(2, "completed", "success")], error: null });
  const annotations = spyOn(api, "fetchJobAnnotations").mockResolvedValue([]);
  cleanup.push(() => {
    jobs.mockRestore();
    annotations.mockRestore();
  });
  await github.fetchJobsForRun(run({ status: "completed", conclusion: "failure" }));
  const rerunning = await github.fetchJobsForRun(run({ updatedAt: "2026-01-01T01:00:00Z" }));
  expect(rerunning.jobs.map(e => e.runAttempt)).toEqual([1, 2]);
  const rerun = run({ status: "completed", conclusion: "success", updatedAt: "2026-01-01T01:05:00Z" });
  expect((await github.fetchJobsForRun(rerun)).jobs.map(e => e.conclusion)).toEqual(["failure", "success"]);
  await github.fetchJobsForRun(rerun);
  expect(jobs).toHaveBeenCalledTimes(3);
});

test("cached jobs are final only for a finished run, even at the same update time", async () => {
  const { github } = await mountGitHub();
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [makeGitHubJob({ id: 5, name: "test", startedAt: null, completedAt: null, runAttempt: 1 })],
    error: null,
  });
  cleanup.push(() => jobs.mockRestore());
  await github.fetchJobsForRun(run({ status: "completed", conclusion: "success" }));
  await github.fetchJobsForRun(run({ status: "in_progress" }));
  expect(jobs).toHaveBeenCalledTimes(2);
});

test("a failed job gets its annotations once; a passing job asks for none", async () => {
  const { github } = await mountGitHub();
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [
      makeGitHubJob({ id: 5, name: "job-5", conclusion: "failure", startedAt: null, completedAt: null }),
      makeGitHubJob({ id: 6, name: "job-6", conclusion: "success", startedAt: null, completedAt: null }),
    ],
    error: null,
  });
  const annotation = { level: "failure" as const, path: "src/a.ts", line: 3, message: "boom" };
  const annotations = spyOn(api, "fetchJobAnnotations").mockResolvedValue([annotation]);
  cleanup.push(() => {
    jobs.mockRestore();
    annotations.mockRestore();
  });
  const finished = run({ status: "completed", conclusion: "failure" });
  expect((await github.fetchJobsForRun(finished)).jobs.map(e => e.annotations)).toEqual([[annotation], undefined]);
  expect(annotations.mock.calls.map(c => c[2])).toEqual([5]);
  expect((await github.fetchJobsForRun(finished)).jobs[0].annotations).toEqual([annotation]);
  expect(annotations).toHaveBeenCalledTimes(1);
});

test("annotations that could not be read are asked for again next time", async () => {
  const { github } = await mountGitHub();
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [makeGitHubJob({ id: 5, name: "test", conclusion: "failure", startedAt: null, completedAt: null })],
    error: null,
  });
  const annotations = spyOn(api, "fetchJobAnnotations")
    .mockResolvedValueOnce(null)
    .mockResolvedValue([{ level: "failure", path: "src/a.ts", line: 3, message: "boom" }]);
  cleanup.push(() => {
    jobs.mockRestore();
    annotations.mockRestore();
  });
  const finished = run({ status: "completed", conclusion: "failure" });
  expect((await github.fetchJobsForRun(finished)).jobs[0].annotations).toBeUndefined();
  expect((await github.fetchJobsForRun(finished)).jobs[0].annotations).toHaveLength(1);
});

test("cached jobs without attempt numbers (pre-v0.17) are asked of REST once, to learn about re-runs", async () => {
  const legacyJob = makeGitHubJob({ id: 7, name: "build", startedAt: null, completedAt: null });
  const finished = run({ status: "completed", conclusion: "success", event: "push" });
  const { github } = await mountGitHub({
    runs: [finished],
    seed: root =>
      new GitHubCache({ root }).write("/repo/github-hook", {
        sha: SHA,
        runs: [finished],
        jobs: { [String(finished.id)]: [legacyJob] },
      }),
  });
  const rest = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [
      { ...legacyJob, id: 6, runAttempt: 1 },
      { ...legacyJob, runAttempt: 2 },
    ],
    error: null,
  });
  cleanup.push(() => rest.mockRestore());
  await settle();
  expect((await github.fetchJobsForRun(finished)).jobs.map(j => j.runAttempt)).toEqual([1, 2]);
  await github.fetchJobsForRun(finished);
  expect(rest).toHaveBeenCalledTimes(1);
});

test("a fetch cancelled by a repository switch leaves the new repository's loading status alone", async () => {
  const oldGate = deferred();
  const newGate = deferred();
  const { state, actions, ci } = await mountGitHub();
  ci.mockImplementationOnce(async () => {
    await oldGate.promise;
    return { data: [run()], error: null };
  }).mockImplementationOnce(async () => {
    await newGate.promise;
    return { data: [run()], error: null };
  });
  await until(() => ci.mock.calls.length === 1);
  actions.setRepoPath("/repo/github-hook-2");
  await until(() => ci.mock.calls.length === 2);
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  oldGate.resolve();
  await settle();
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  newGate.resolve();
  await until(() => state.providerStatusFor("github-actions").kind !== "loading");
});

test("a Reload queued behind a fetch of the same commit waits until the Reload itself asks GitHub again", async () => {
  const gate = deferred();
  const { github, ci } = await mountGitHub();
  ci.mockImplementationOnce(async () => {
    await gate.promise;
    return { data: [run()], error: null };
  });
  await until(() => ci.mock.calls.length === 1);
  let done = false;
  const reload = github.fetchCommitDataForSHA(SHA, true).then(() => {
    done = true;
  });
  await settle();
  expect(done).toBe(false);
  gate.resolve();
  await reload;
  expect(ci.mock.calls.length).toBe(2);
  expect(ci.mock.calls[1]?.[2]).toContain(SHA);
});

test("a window refresh queued after a Reload keeps the Reload's commit outside the window", async () => {
  const { github, state, actions, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0 && state.providerStatusFor("github-actions").kind !== "loading");
  const gate = deferred();
  ci.mockImplementationOnce(async () => {
    await gate.promise;
    return { data: [], error: null };
  });
  const NEW = "a".repeat(40);
  actions.setGraphRows(makeGraphChain([NEW, SHA]));
  await until(() => ci.mock.calls.some(call => call[2].includes(NEW)));
  const calls = ci.mock.calls.length;
  const outside = "d".repeat(40);
  const reload = github.fetchCommitDataForSHA(outside, true);
  await settle();
  await withClockOffset(10 * 60_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("github-actions");
    gate.resolve();
    await reload;
    await until(() => ci.mock.calls.length > calls);
  });
  expect(ci.mock.calls.slice(calls).some(call => call[2].includes(outside))).toBe(true);
});

test("loading shows every cached commit, also below the fetch depth, and asks GitHub only for the depth", async () => {
  const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
  const older = "a".repeat(40);
  const { state, ci } = await mountGitHub({
    fetchDepth: 10,
    older: [...newer, older],
    seed: root =>
      new GitHubCache({ root, maxEntries: 200 }).write("/repo/github-hook", {
        sha: older,
        runs: [run({ id: 22, headSha: older, status: "completed", conclusion: "success", event: "push" })],
      }),
  });
  await until(() => state.graphBadges().has(older));
  expect(state.graphBadges().has(older)).toBe(true);
  expect(ci.mock.calls.length).toBeGreaterThan(0);
  expect(ci.mock.calls.some(call => call[2].includes(older))).toBe(false);
});

test("on the dashboard, the refresh asks GitHub about running runs again, as on the GitHub tab", async () => {
  const { github, state, actions, ci } = await mountGitHub();
  await github.refresh();
  await until(() => state.graphBadgesFor("github-actions").size > 0);
  expect(github.getCommitData(SHA)?.runs[0]?.status).toBe("in_progress");
  ci.mockResolvedValue({ data: [run({ status: "completed", conclusion: "success" })], error: null });
  await withClockOffset(120_000, async () => {
    const calls = ci.mock.calls.length;
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => ci.mock.calls.length > calls);
    expect(ci.mock.calls.at(-1)?.[2]).toEqual([SHA]);
  });
  await until(() => github.getCommitData(SHA)?.runs[0]?.status === "completed");
  expect(github.getCommitData(SHA)?.runs[0]).toMatchObject({ status: "completed", conclusion: "success" });
});

test("automatic refresh finds a run that started after the first fetch, for a commit already asked about", async () => {
  const { github, actions, ci } = await mountGitHub({ runs: [] });
  await github.refresh();
  await settle();
  expect(github.getCommitData(SHA)?.runs ?? []).toEqual([]);
  ci.mockResolvedValue({ data: [run()], error: null });
  const calls = ci.mock.calls.length;
  await withClockOffset(120_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => ci.mock.calls.length > calls);
  });
  await until(() => (github.getCommitData(SHA)?.runs.length ?? 0) > 0);
  expect(github.getCommitData(SHA)?.runs[0]?.status).toBe("in_progress");
});
