import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot } from "solid-js";
import { closeProviderCaches } from "../../../adapters/cache/sha-sqlite-cache";
import { githubAdapters } from "../../../adapters/github/adapters";
import * as api from "../../../adapters/github/api";
import { GitHubCache } from "../../../adapters/github/cache";
import { buildGraph } from "../../../core/git/graph";
import { GITHUB_BANNER } from "../../../core/github/banner";
import type { GitHubJob, GitHubWorkflowRun } from "../../../core/github/types";
import * as monotonic from "../../../core/monotonic";
import { removeFolder } from "../../../testing/remove-folder";
import { settle, waitFor } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { useGitHubCI } from "./use-github-ci";

const SHA = "e".repeat(40);
const TOKEN_ENV = "CODEPULSE_TEST_GITHUB_TOKEN";

const run = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun =>
  ({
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
  }) as GitHubWorkflowRun;

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

/** Until `check` holds, and what it let resolve has run (disk cache work is asynchronous). */
const until = async (check: () => boolean) => {
  await waitFor(check);
  await settle();
};

const commit = (hash: string, parent?: string) => ({
  hash,
  shortHash: hash.slice(0, 7),
  parents: parent ? [parent] : [],
  subject: "ci",
  body: "",
  author: "Author",
  authorEmail: "author@example.com",
  authorDate: "2026-01-01T00:00:00Z",
  committer: "Author",
  committerEmail: "author@example.com",
  commitDate: "2026-01-01T00:00:00Z",
  refs: [],
});

async function mountGitHub(
  options: {
    fetchDepth?: 10 | 20 | 50;
    older?: string[];
    seed?: (root: string) => Promise<void>;
    runs?: GitHubWorkflowRun[];
    jobs?: Map<number, GitHubJob[]>;
    /** The view the app starts in; GitHub's own by default. */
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
  cleanup.push(async () => {
    await removeFolder(root, () => closeProviderCaches());
  });
  await options.seed?.(root);
  const ci = spyOn(api, "fetchCIDataForSHAs").mockResolvedValue({
    data: options.runs ?? [run()],
    jobs: options.jobs ?? new Map(),
    error: null,
  });
  cleanup.push(() => ci.mockRestore());
  // The pull request lists: none, and no request leaves the machine.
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
    const hashes = [SHA, ...(options.older ?? [])];
    actions.setGraphRows(buildGraph(hashes.map((hash, index) => commit(hash, hashes[index + 1]))));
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
  ci.mockResolvedValue({ data: [], jobs: new Map(), error: GITHUB_BANNER.fetchFailed });
  // Re-enter the view after the stale threshold: the running SHA is refreshed automatically.
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + 120_000);
  try {
    const calls = ci.mock.calls.length;
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("github-actions");
    await until(() => ci.mock.calls.length > calls);
    await until(() => state.providerStatusFor("github-actions").kind === "error");
    expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.fetchFailed });
  } finally {
    clock.mockRestore();
  }
});

test("a failed first fetch in the background shows its error, like Jenkins, instead of looking not loaded yet", async () => {
  const { state, actions, ci } = await mountGitHub({ view: "git" });
  ci.mockResolvedValue({ data: [], jobs: new Map(), error: GITHUB_BANNER.rateLimit });
  await until(() => ci.mock.calls.length > 0);
  await settle();
  expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.rateLimit });
  // Entering the view keeps saying why, also without asking GitHub again.
  actions.setActiveProviderView("github-actions");
  await settle();
  expect(state.providerStatusFor("github-actions")).toEqual({ kind: "error", message: GITHUB_BANNER.rateLimit });
});

test("entering the GitHub view before the remote is known fetches once the remote arrives, without a stale banner", async () => {
  const { state, actions, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0);
  const calls = ci.mock.calls.length;
  // Like a repository switch while in the GitHub view: no remote yet, then the loader sets it.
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
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  const { state, actions, ci } = await mountGitHub();
  // The view-entry fetch reaches the API only after reading the disk cache, so this replaces it in time.
  ci.mockImplementation(async () => {
    await gate;
    return { data: [run({ status: "completed", conclusion: "success" })], jobs: new Map(), error: null };
  });
  await until(() => state.providerStatusFor("github-actions").kind === "loading");
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  actions.setActiveProviderView("git");
  release();
  await settle();
  actions.setActiveProviderView("github-actions");
  await until(() => state.providerStatusFor("github-actions").kind !== "loading");
  expect(state.providerStatusFor("github-actions").kind).not.toBe("loading");
});

test("a Reload queued behind a running fetch still reloads its commit, even outside the graph window", async () => {
  const { github, state, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0 && state.providerStatusFor("github-actions").kind !== "loading");
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  ci.mockImplementationOnce(async () => {
    await gate;
    return { data: [run({ status: "completed", conclusion: "success" })], jobs: new Map(), error: null };
  });
  const outside = "d".repeat(40);
  const running = github.refresh();
  await until(() => ci.mock.calls.length > 1);
  const queued = github.fetchCommitDataForSHA(outside, true);
  release();
  await running;
  await queued;
  await until(() => ci.mock.calls.some(call => call[2].includes(outside)));
  expect(ci.mock.calls.some(call => call[2].includes(outside))).toBe(true);
});

test("jobs of a finished run are cached only once every job and step has finished", async () => {
  const { github } = await mountGitHub();
  const step = (status: string) => ({
    name: "build",
    number: 1,
    status,
    conclusion: status === "completed" ? "success" : null,
    startedAt: null,
    completedAt: null,
  });
  const job = (stepStatus: string) => ({
    id: 5,
    name: "build",
    status: "completed",
    conclusion: "success",
    startedAt: null,
    completedAt: null,
    steps: [step(stepStatus)],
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
  const job = (attempt: number, status: string, conclusion: string | null) => ({
    id: 5 + attempt,
    name: "test",
    status,
    conclusion,
    startedAt: null,
    completedAt: null,
    steps: [],
    runAttempt: attempt,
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
  expect(rerunning.jobs.map(entry => entry.runAttempt)).toEqual([1, 2]);
  const rerun = run({ status: "completed", conclusion: "success", updatedAt: "2026-01-01T01:05:00Z" });
  expect((await github.fetchJobsForRun(rerun)).jobs.map(entry => entry.conclusion)).toEqual(["failure", "success"]);
  await github.fetchJobsForRun(rerun);
  expect(jobs).toHaveBeenCalledTimes(3);
});

test("cached jobs are final only for a finished run, even at the same update time", async () => {
  const { github } = await mountGitHub();
  const job = {
    id: 5,
    name: "test",
    status: "completed",
    conclusion: "success",
    startedAt: null,
    completedAt: null,
    steps: [],
    runAttempt: 1,
  };
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({ jobs: [job], error: null });
  cleanup.push(() => jobs.mockRestore());
  await github.fetchJobsForRun(run({ status: "completed", conclusion: "success" }));
  await github.fetchJobsForRun(run({ status: "in_progress" }));
  expect(jobs).toHaveBeenCalledTimes(2);
});

test("a failed job gets its annotations once; a passing job asks for none", async () => {
  const { github } = await mountGitHub();
  const job = (id: number, conclusion: string) => ({
    id,
    name: `job-${id}`,
    status: "completed",
    conclusion,
    startedAt: null,
    completedAt: null,
    steps: [],
  });
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [job(5, "failure"), job(6, "success")],
    error: null,
  });
  const annotation = { level: "failure" as const, path: "src/a.ts", line: 3, message: "boom" };
  const annotations = spyOn(api, "fetchJobAnnotations").mockResolvedValue([annotation]);
  cleanup.push(() => {
    jobs.mockRestore();
    annotations.mockRestore();
  });
  const finished = run({ status: "completed", conclusion: "failure" });
  const first = await github.fetchJobsForRun(finished);
  expect(first.jobs.map(entry => entry.annotations)).toEqual([[annotation], undefined]);
  expect(annotations.mock.calls.map(call => call[2])).toEqual([5]);
  const again = await github.fetchJobsForRun(finished);
  expect(again.jobs[0].annotations).toEqual([annotation]);
  expect(annotations).toHaveBeenCalledTimes(1);
});

test("annotations that could not be read are asked for again next time", async () => {
  const { github } = await mountGitHub();
  const failed = {
    id: 5,
    name: "test",
    status: "completed",
    conclusion: "failure",
    startedAt: null,
    completedAt: null,
    steps: [],
  };
  const jobs = spyOn(api, "fetchRunJobs").mockResolvedValue({ jobs: [failed], error: null });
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

test("jobs from GraphQL (no attempt numbers) are asked of REST once, to learn about re-runs", async () => {
  const graphqlJob: GitHubJob = {
    id: 7,
    name: "build",
    status: "completed",
    conclusion: "success",
    startedAt: null,
    completedAt: null,
    steps: [],
  };
  const finished = run({ status: "completed", conclusion: "success", event: "push" });
  const { github } = await mountGitHub({ runs: [finished], jobs: new Map([[finished.id, [graphqlJob]]]) });
  const rest = spyOn(api, "fetchRunJobs").mockResolvedValue({
    jobs: [
      { ...graphqlJob, id: 6, runAttempt: 1 },
      { ...graphqlJob, runAttempt: 2 },
    ],
    error: null,
  });
  cleanup.push(() => rest.mockRestore());
  await settle();
  const first = await github.fetchJobsForRun(finished);
  expect(first.jobs.map(job => job.runAttempt)).toEqual([1, 2]);
  await github.fetchJobsForRun(finished);
  expect(rest).toHaveBeenCalledTimes(1);
});

test("a fetch cancelled by a repository switch leaves the new repository's loading status alone", async () => {
  let releaseOld!: () => void;
  const oldGate = new Promise<void>(resolve => (releaseOld = resolve));
  let releaseNew!: () => void;
  const newGate = new Promise<void>(resolve => (releaseNew = resolve));
  const { state, actions, ci } = await mountGitHub();
  ci.mockImplementationOnce(async () => {
    await oldGate;
    return { data: [run()], jobs: new Map(), error: null };
  }).mockImplementationOnce(async () => {
    await newGate;
    return { data: [run()], jobs: new Map(), error: null };
  });
  await until(() => ci.mock.calls.length === 1);
  // A repository switch resets the provider and starts the new repository's view-entry fetch.
  actions.setRepoPath("/repo/github-hook-2");
  await until(() => ci.mock.calls.length === 2);
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  // The old repository's request answers late; its cancelled fetch must not settle the new one's status.
  releaseOld();
  await settle();
  expect(state.providerStatusFor("github-actions").kind).toBe("loading");
  releaseNew();
  await until(() => state.providerStatusFor("github-actions").kind !== "loading");
});

test("a Reload queued behind a fetch of the same commit still asks GitHub again", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  const { github, ci } = await mountGitHub();
  ci.mockImplementationOnce(async () => {
    await gate;
    return { data: [run()], jobs: new Map(), error: null };
  });
  await until(() => ci.mock.calls.length === 1);
  // The view-entry fetch covers SHA; Reload of SHA waits behind it.
  const reload = github.fetchCommitDataForSHA(SHA, true);
  // Let the Reload read its disk cache and queue behind the running fetch before that fetch answers.
  await settle();
  release();
  await reload;
  await until(() => ci.mock.calls.length > 1);
  expect(ci.mock.calls.length).toBe(2);
  expect(ci.mock.calls[1]?.[2]).toContain(SHA);
});

test("awaiting a Reload queued behind a fetch waits until the Reload itself has run", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  const { github, ci } = await mountGitHub();
  ci.mockImplementationOnce(async () => {
    await gate;
    return { data: [run()], jobs: new Map(), error: null };
  });
  await until(() => ci.mock.calls.length === 1);
  let done = false;
  const reload = github.fetchCommitDataForSHA(SHA, true).then(() => (done = true));
  await settle();
  // Still waiting behind the running fetch: the Reload has not asked GitHub yet.
  expect(done).toBe(false);
  release();
  await reload;
  expect(ci.mock.calls.length).toBe(2);
});

test("a window refresh queued after a Reload keeps the Reload's commit outside the window", async () => {
  const { github, state, actions, ci } = await mountGitHub();
  await until(() => ci.mock.calls.length > 0 && state.providerStatusFor("github-actions").kind !== "loading");
  // A background catch-up fetch for a new commit is running (leaving the view does not cancel it).
  let release!: () => void;
  const gate = new Promise<void>(resolve => (release = resolve));
  ci.mockImplementationOnce(async () => {
    await gate;
    return { data: [], jobs: new Map(), error: null };
  });
  const NEW = "a".repeat(40);
  const commit = (hash: string, parents: string[]) => ({
    hash,
    shortHash: hash.slice(0, 7),
    parents,
    subject: hash.slice(0, 1),
    body: "",
    author: "Author",
    authorEmail: "author@example.com",
    authorDate: "2026-01-01T00:00:00Z",
    committer: "Author",
    committerEmail: "author@example.com",
    commitDate: "2026-01-01T00:00:00Z",
    refs: [],
  });
  actions.setGraphRows(buildGraph([commit(NEW, [SHA]), commit(SHA, [])]));
  await until(() => ci.mock.calls.some(call => call[2].includes(NEW)));
  const calls = ci.mock.calls.length;
  const outside = "d".repeat(40);
  const reload = github.fetchCommitDataForSHA(outside, true);
  await settle();
  // Coming back to the view after a while queues a refresh of the whole window behind it.
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + 10 * 60_000);
  try {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("github-actions");
    release();
    await reload;
    await until(() => ci.mock.calls.length > calls);
  } finally {
    clock.mockRestore();
  }
  expect(ci.mock.calls.slice(calls).some(call => call[2].includes(outside))).toBe(true);
});

test("loading shows every cached commit, also below the fetch depth, and asks GitHub only for the depth", async () => {
  // Ten newer commits fill the fetch depth of 10; the cached one sits below it.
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
  ci.mockResolvedValue({ data: [run({ status: "completed", conclusion: "success" })], jobs: new Map(), error: null });
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + 120_000);
  try {
    const calls = ci.mock.calls.length;
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => ci.mock.calls.length > calls);
    expect(ci.mock.calls.at(-1)?.[2]).toEqual([SHA]);
  } finally {
    clock.mockRestore();
  }
  await until(() => github.getCommitData(SHA)?.runs[0]?.status === "completed");
  expect(github.getCommitData(SHA)?.runs[0]).toMatchObject({ status: "completed", conclusion: "success" });
});

test("automatic refresh finds a run that started after the first fetch, for a commit already asked about", async () => {
  const { github, actions, ci } = await mountGitHub({ runs: [] });
  await github.refresh();
  await settle();
  expect(github.getCommitData(SHA)?.runs ?? []).toEqual([]);
  // A workflow starts on that commit later (a deploy, a re-run).
  ci.mockResolvedValue({ data: [run()], jobs: new Map(), error: null });
  const calls = ci.mock.calls.length;
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + 120_000);
  try {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => ci.mock.calls.length > calls);
  } finally {
    clock.mockRestore();
  }
  await until(() => (github.getCommitData(SHA)?.runs.length ?? 0) > 0);
  expect(github.getCommitData(SHA)?.runs[0]?.status).toBe("in_progress");
});
