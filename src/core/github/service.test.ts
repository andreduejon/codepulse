import { expect, mock, test } from "bun:test";
import { deferred, makeGitHubJob, makeGitHubRun, makeServiceHarness } from "../../testing/fixtures";
import { fixedTokens } from "../../testing/tokens";
import { settle, waitFor } from "../../testing/wait";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import type { ProviderFailure } from "../provider-failure";
import { ProviderAuthError } from "../provider-failure";
import { GITHUB_BANNER } from "./banner";
import { GQL_BATCH_SIZE } from "./commit-data";
import type { GitHubCacheEntry } from "./merge";
import { createGitHubService, type GitHubApiPort, type GitHubCachePort, PULLS_FULL_EVERY_MS } from "./service";
import type { GitHubJobFetchResult, GitHubPullRequest, GitHubRepo, GitHubWorkflowRun } from "./types";
import { DEFAULT_GITHUB_CONFIG } from "./types";

const SHA = "a".repeat(40);
const REPO: GitHubRepo = { owner: "o", repo: "r", hostname: "github.com" } as GitHubRepo;
const run = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun =>
  makeGitHubRun({
    id: 7,
    name: "CI",
    headSha: SHA,
    runNumber: 12,
    startedAt: "2026-03-02T09:00:00Z",
    updatedAt: "2026-03-02T09:05:00Z",
    url: "https://github.com/o/r/actions/runs/7",
    ...overrides,
  });
const job = makeGitHubJob({
  id: 70,
  name: "build",
  startedAt: "2026-03-02T09:00:00Z",
  completedAt: "2026-03-02T09:04:00Z",
  runAttempt: 1,
});
const pull = (overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({
  number: 123,
  state: "open",
  createdAt: "2026-03-01T09:00:00Z",
  closedAt: null,
  title: "feat(payments): retry failed payments",
  url: "https://github.com/o/r/pull/123",
  draft: false,
  author: "demo-dev",
  headSha: SHA,
  headRef: "feature/payments-retry",
  baseRef: "main",
  baseSha: "c".repeat(40),
  updatedAt: "2026-03-02T09:00:00Z",
  ...overrides,
});

function harness(tokens = fixedTokens()) {
  const { app, saved, appPort, lifecycleHost, cacheBase } = makeServiceHarness<GitHubCacheEntry>("github-actions", [
    { commit: { hash: SHA, refs: [] } } as unknown as GraphRow,
  ]);
  const cache: GitHubCachePort = { ...cacheBase, readLog: async () => null, writeLog: async () => {} };
  let answer: { data: GitHubWorkflowRun[]; error: string | null; failure?: ProviderFailure; incomplete?: string[] } = {
    data: [run()],
    error: null,
  };
  type PrRes = { data: GitHubPullRequest[]; error: string | null; failure?: ProviderFailure };
  type UpdRes = PrRes & { complete: boolean };
  const api = {
    fetchCIDataForSHAs: mock(async () => ({ ...answer })),
    fetchRunJobs: mock(async (): Promise<GitHubJobFetchResult> => ({ jobs: [job], error: null })),
    fetchJobAnnotations: mock(async () => []),
    fetchJobLog: mock(async () => "log"),
    fetchOpenPullRequests: mock(
      async (_r?: GitHubRepo, _t?: string, _s?: AbortSignal): Promise<PrRes> => ({ data: [], error: null }),
    ),
    fetchClosedPullRequests: mock(async (): Promise<PrRes> => ({ data: [], error: null })),
    fetchUpdatedPullRequests: mock(
      async (_r?: GitHubRepo, _t?: string, _since?: string, _s?: AbortSignal): Promise<UpdRes> => ({
        data: [],
        error: null,
        complete: true,
      }),
    ),
  };
  const clock = { now: 0 };
  let lifecycle!: FetchLifecycle;
  const service = createGitHubService({
    app: appPort,
    api: api as unknown as GitHubApiPort,
    cache: () => cache,
    config: () => ({ ...DEFAULT_GITHUB_CONFIG, enabled: true }),
    repo: () => REPO,
    parsedRepo: () => REPO,
    token: tokens,
    lifecycle: () => lifecycle,
    onDataChange: () => {},
    now: () => clock.now,
  });
  lifecycle = new FetchLifecycle(lifecycleHost, {
    providerId: "github-actions",
    isBackgroundReady: () => true,
    skipShaBackground: true,
    ...service,
  });
  return {
    app,
    saved,
    api,
    service,
    lifecycle,
    clock,
    tokens,
    answer: (next: typeof answer) => {
      answer = next;
    },
  };
}

test("a first fetch asks GitHub about the graph's commits, shows their runs and badges, and saves the finished ones", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(1);
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.id)).toEqual([7]);
  expect(h.app.badges.get(SHA)?.badge).toBe("pass");
  expect(h.app.status.kind).toBe("idle");
  expect(h.saved.get(SHA)?.runs.map(r => r.id)).toEqual([7]);
});

test("a commit's runs list the newest started first: a workflow that started later goes on top, and none moves as it runs", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // A later workflow on the same commit (a deploy after CI), and CI updated after it.
  const deploy = run({ id: 9, name: "Deploy", runNumber: 3, updatedAt: "2026-03-02T09:10:00Z", status: "in_progress" });
  h.answer({ data: [run({ updatedAt: "2026-03-02T09:20:00Z" }), deploy], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.id)).toEqual([9, 7]);
});

test("a batch that failed on a later page still shows the runs of the commits it read whole", async () => {
  const h = harness();
  h.answer({ data: [run()], error: GITHUB_BANNER.fetchFailed, incomplete: ["b".repeat(40)] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.id)).toEqual([7]);
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.fetchFailed });
});

test("a job log GitHub refuses the token for forgets a command's token, and Reload runs a failed command again", async () => {
  const h = harness();
  const refused = new ProviderAuthError(GITHUB_BANNER.tokenExpired);
  h.api.fetchJobLog.mockImplementation(async () => {
    throw refused;
  });
  await expect(h.service.fetchJobLogForJob(11, { headSha: SHA, status: "in_progress" })).rejects.toBe(refused);
  expect(h.tokens.refusals).toHaveLength(1);
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.tokens.retries).toHaveLength(0);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.tokens.retries).toHaveLength(1);
});

test("an expired token stops automatic requests until a Reload", async () => {
  const h = harness();
  h.answer({ data: [], error: GITHUB_BANNER.tokenExpired, failure: "auth" });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.tokenExpired });
  h.answer({ data: [run()], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(1);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(2);
  expect(h.service.getCommitData(SHA)?.runs).toHaveLength(1);
  expect(h.app.status.kind).toBe("idle");
});

test("an expired token on a run's jobs freezes automatic requests too, and says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchRunJobs.mockResolvedValue({ jobs: [], error: GITHUB_BANNER.tokenExpired, failure: "auth" });
  await h.service.fetchJobsForRun(run({ id: 8, status: "in_progress", conclusion: null }));
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.tokenExpired });
  expect((await h.service.fetchJobsForRun(run({ id: 9, status: "in_progress", conclusion: null }))).error).toBe(
    GITHUB_BANNER.tokenExpired,
  );
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchRunJobs).toHaveBeenCalledTimes(1);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(1);
});

test("a token refused for a run's jobs while the runs are read again stays said: an answer after it hides nothing", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const answer = deferred();
  h.api.fetchCIDataForSHAs.mockImplementationOnce(async () => {
    await answer.promise;
    return { data: [run()], error: null };
  });
  const refresh = h.lifecycle.fetchRefresh(undefined, true, false);
  await waitFor(() => h.api.fetchCIDataForSHAs.mock.calls.length === 2);
  h.api.fetchRunJobs.mockResolvedValue({ jobs: [], error: GITHUB_BANNER.tokenExpired, failure: "auth" });
  await h.service.fetchJobsForRun(run({ id: 8, status: "in_progress", conclusion: null }));
  answer.resolve();
  await refresh;
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.tokenExpired });
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(2);
});

test("leaving GitHub before its first read answers: coming back reads again", async () => {
  const h = harness();
  const answer = deferred();
  h.api.fetchCIDataForSHAs.mockImplementationOnce(async () => {
    await answer.promise;
    return { data: [run()], error: null };
  });
  h.lifecycle.onViewChange();
  await waitFor(() => h.api.fetchCIDataForSHAs.mock.calls.length === 1);
  h.app.view = "git";
  h.lifecycle.onViewChange();
  answer.resolve();
  await settle();
  expect(h.service.getCommitData(SHA)).toBeNull();
  h.app.view = "github-actions";
  h.lifecycle.onViewChange();
  await waitFor(() => h.service.getCommitData(SHA));
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(2);
  h.lifecycle.dispose();
});

test("a run's jobs answered after the settings changed say so: not a run with no jobs", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const answer = deferred<GitHubJobFetchResult>();
  h.api.fetchRunJobs.mockImplementationOnce(() => answer.promise);
  const read = h.service.fetchJobsForRun(run({ id: 8, status: "in_progress", conclusion: null }));
  await waitFor(() => h.api.fetchRunJobs.mock.calls.length > 0);
  h.lifecycle.resetCaches();
  answer.resolve({ jobs: [job], error: null });
  expect(await read).toEqual({ jobs: [], error: null, stale: true });
});

test("a finished run's jobs are read from GitHub once, then kept", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect((await h.service.fetchJobsForRun(run())).jobs.map(j => j.id)).toEqual([70]);
  expect((await h.service.fetchJobsForRun(run())).jobs.map(j => j.id)).toEqual([70]);
  expect(h.api.fetchRunJobs).toHaveBeenCalledTimes(1);
  expect(h.saved.get(SHA)?.jobs?.["7"]?.map(j => j.id)).toEqual([70]);
});

test("opening a run's jobs saves the commit's runs, but never over a newer attempt another window saved", async () => {
  const h = harness();
  const deploy = run({ id: 9, name: "Deploy", runNumber: 3 });
  h.answer({ data: [run(), deploy], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await h.service.fetchJobsForRun(run());
  // Another window saves CI's re-run: its second attempt failed, an hour later.
  const rerun = run({ conclusion: "failure", updatedAt: "2026-03-02T10:05:00Z" });
  const rerunJob = { ...job, id: 71, conclusion: "failure", runAttempt: 2 };
  h.saved.set(SHA, { sha: SHA, runs: [deploy, rerun], jobs: { "7": [rerunJob] } });
  await h.service.fetchJobsForRun(deploy);
  const saved = h.saved.get(SHA);
  expect(saved?.runs.find(r => r.id === 7)?.conclusion).toBe("failure");
  expect(saved?.jobs?.["7"]).toEqual([rerunJob]);
  expect(saved?.jobs?.["9"]?.map(j => j.id)).toEqual([70]);
});

test("each fetch reads the open pull requests: a commit has those whose branch points at it, by number", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockResolvedValue({
    data: [pull({ number: 130, headSha: SHA.toUpperCase() }), pull(), pull({ number: 99, headSha: "b".repeat(40) })],
    error: null,
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123, 130]);
  expect(h.service.pullRequestsAt("b".repeat(40)).map(pr => pr.number)).toEqual([99]);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
});

test("a pull request list that fails keeps the last one and leaves the runs alone", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [], error: GITHUB_BANNER.fetchFailed });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  expect(h.app.status.kind).toBe("idle");
  h.lifecycle.resetCaches();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("each fetch also reads the pull requests merged or closed most recently: a commit has those its branch pointed at", async () => {
  const h = harness();
  const merged = pull({ number: 118, state: "merged", closedAt: "2026-03-02T08:00:00Z" });
  const closed = pull({ number: 117, state: "closed", closedAt: "2026-03-02T09:00:00Z" });
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [merged, closed], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([117, 118]);
  expect(h.service.heldPullRequests().map(pr => pr.number)).toEqual([123, 118, 117]);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [], error: null });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [], error: GITHUB_BANNER.fetchFailed });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([117, 118]);
});

test("one pull request list read and the other not: a pull request merged since shows once, as merged", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  const merged = pull({ state: "merged", closedAt: "2026-03-02T10:00:00Z", updatedAt: "2026-03-02T10:00:00Z" });
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [], error: GITHUB_BANNER.fetchFailed });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [merged], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  expect(h.service.heldPullRequests().map(pr => [pr.number, pr.state])).toEqual([[123, "merged"]]);
});

test("a pull request that changed between the two lists' reads shows once, as its newest copy says", async () => {
  const h = harness();
  // The open list read before it merged, the ended list after: both answered.
  const merged = pull({ state: "merged", closedAt: "2026-03-02T10:00:00Z", updatedAt: "2026-03-02T10:00:00Z" });
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [merged], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  expect(h.service.heldPullRequests().map(pr => [pr.number, pr.state])).toEqual([[123, "merged"]]);
  // And the other way: reopened between the reads, the open list's copy is the newer.
  const reopened = pull({ updatedAt: "2026-03-02T11:00:00Z" });
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [reopened], error: null });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [merged], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  expect(h.service.heldPullRequests().map(pr => [pr.number, pr.state])).toEqual([[123, "open"]]);
});

test("an older pull request list that answers after a newer one changes nothing", async () => {
  const h = harness();
  const first = deferred<{ data: GitHubPullRequest[]; error: string | null }>();
  h.api.fetchOpenPullRequests.mockImplementationOnce(() => first.promise);
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [], error: null });
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  first.resolve({ data: [pull()], error: null });
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("a reset drops the pull request lists still on their way", async () => {
  const h = harness();
  const pending = deferred<{ data: GitHubPullRequest[]; error: string | null }>();
  let aborted = false;
  h.api.fetchOpenPullRequests.mockImplementationOnce((_r, _t, signal) => {
    signal?.addEventListener("abort", () => {
      aborted = true;
    });
    return pending.promise;
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.lifecycle.resetCaches();
  pending.resolve({ data: [pull()], error: null });
  await settle();
  expect(aborted).toBe(true);
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("the pull request lists stop with the lifecycle's requests, also once the runs are done", async () => {
  const h = harness();
  let aborted = false;
  h.api.fetchOpenPullRequests.mockImplementationOnce(
    (_r, _t, signal) =>
      new Promise(() => {
        signal?.addEventListener("abort", () => {
          aborted = true;
        });
      }),
  );
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(aborted).toBe(false);
  h.lifecycle.dispose();
  expect(aborted).toBe(true);
});

test("between whole reads a refresh asks only for the pull requests updated since the newest held, and merges them", async () => {
  const h = harness();
  const open = pull({ number: 123, updatedAt: "2026-03-02T09:00:00Z" });
  const other = pull({ number: 124, updatedAt: "2026-03-02T08:00:00Z", headSha: "b".repeat(40) });
  const ended = pull({
    number: 118,
    state: "merged",
    closedAt: "2026-03-02T07:00:00Z",
    updatedAt: "2026-03-02T07:00:00Z",
  });
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [open, other], error: null });
  h.api.fetchClosedPullRequests.mockResolvedValue({ data: [ended], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  const merged = pull({
    number: 123,
    state: "merged",
    closedAt: "2026-03-02T09:10:00Z",
    updatedAt: "2026-03-02T09:10:00Z",
  });
  const opened = pull({ number: 130, updatedAt: "2026-03-02T09:11:00Z" });
  h.api.fetchUpdatedPullRequests.mockResolvedValue({ data: [opened, merged], error: null, complete: true });
  h.clock.now = 60_000;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.api.fetchOpenPullRequests).toHaveBeenCalledTimes(1);
  expect(h.api.fetchClosedPullRequests).toHaveBeenCalledTimes(1);
  expect(h.api.fetchUpdatedPullRequests.mock.calls[0]?.[2]).toBe("2026-03-02T08:59:00.000Z");
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([130]);
  expect(h.service.pullRequestsAt("b".repeat(40)).map(pr => pr.number)).toEqual([124]);
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([123, 118]);
  h.api.fetchUpdatedPullRequests.mockResolvedValue({ data: [], error: null, complete: true });
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.api.fetchUpdatedPullRequests.mock.calls[1]?.[2]).toBe("2026-03-02T09:10:00.000Z");
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([130]);
});

test("the pull requests are read whole again every 15 minutes, on a Reload, after a list failed, and when too many changed", async () => {
  const h = harness();
  const wholeReads = () => h.api.fetchOpenPullRequests.mock.calls.length;
  const refresh = async (retry = false) => {
    await h.lifecycle.fetchRefresh(undefined, true, retry);
    await settle();
  };
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(wholeReads()).toBe(1);
  await refresh();
  expect(wholeReads()).toBe(1);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [], error: null });
  h.clock.now = PULLS_FULL_EVERY_MS;
  await refresh();
  expect(wholeReads()).toBe(2);
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  await refresh(true);
  expect(wholeReads()).toBe(3);
  h.api.fetchClosedPullRequests.mockResolvedValueOnce({ data: [], error: GITHUB_BANNER.fetchFailed });
  await refresh(true);
  expect(wholeReads()).toBe(4);
  await refresh();
  expect(wholeReads()).toBe(5);
  const updatedCalls = h.api.fetchUpdatedPullRequests.mock.calls.length;
  h.api.fetchUpdatedPullRequests.mockResolvedValueOnce({ data: [], error: null, complete: false });
  await refresh();
  expect(h.api.fetchUpdatedPullRequests.mock.calls.length).toBe(updatedCalls + 1);
  expect(wholeReads()).toBe(6);
  h.api.fetchOpenPullRequests.mockResolvedValue({ data: [pull()], error: null });
  await refresh(true);
  h.api.fetchUpdatedPullRequests.mockResolvedValueOnce({ data: [], error: GITHUB_BANNER.fetchFailed, complete: false });
  await refresh();
  expect(wholeReads()).toBe(7);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  h.lifecycle.resetCaches();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(wholeReads()).toBe(8);
});

test("with no pull request held, or only old ones, a refresh asks from the last whole read on, less the clock's margin", async () => {
  const h = harness();
  h.clock.now = Date.parse("2026-03-02T12:00:00Z");
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.api.fetchOpenPullRequests).toHaveBeenCalledTimes(1);
  expect(h.api.fetchUpdatedPullRequests.mock.calls[0]?.[2]).toBe("2026-03-02T11:50:00.000Z");
});

test("a pull request listed twice (the list moved while read) is held once, and a late, older answer replaces nothing", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockResolvedValue({
    data: [pull({ number: 5, updatedAt: "2026-03-02T09:00:00Z" })],
    error: null,
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  h.api.fetchUpdatedPullRequests.mockResolvedValue({
    data: [
      pull({ number: 7, updatedAt: "2026-03-02T09:20:00Z" }),
      pull({ number: 7, updatedAt: "2026-03-02T09:10:00Z", title: "older copy" }),
      pull({ number: 5, updatedAt: "2026-03-02T08:00:00Z", title: "older than held" }),
    ],
    error: null,
    complete: true,
  });
  h.clock.now = 60_000;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.service.pullRequestsAt(SHA).map(pr => [pr.number, pr.title])).toEqual([
    [5, "feat(payments): retry failed payments"],
    [7, "feat(payments): retry failed payments"],
  ]);
});

test("a running run GitHub no longer lists for its commit (finished and deleted) is gone, unless the list was cut short", async () => {
  const h = harness();
  h.answer({ data: [run({ status: "in_progress", conclusion: null })], error: null });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.badges.get(SHA)?.runningCount).toBe(1);
  h.answer({ data: [], error: null, incomplete: [SHA] });
  await h.lifecycle.fetchRefresh(undefined, true);
  expect(h.app.badges.get(SHA)?.runningCount).toBe(1);
  h.answer({ data: [], error: null });
  await h.lifecycle.fetchRefresh(undefined, true);
  expect(h.service.getCommitData(SHA)?.runs).toEqual([]);
  expect(h.app.badges.get(SHA)?.runningCount ?? 0).toBe(0);
});

test("a token refused in one batch stops automatic requests and says so, also when another batch failed otherwise", async () => {
  const h = harness();
  const shas = Array.from({ length: GQL_BATCH_SIZE + 1 }, (_, i) => i.toString(16).padStart(40, "0"));
  h.api.fetchCIDataForSHAs
    .mockImplementationOnce(async () => ({ data: [], error: GITHUB_BANNER.fetchFailed }))
    .mockImplementationOnce(async () => ({ data: [], error: GITHUB_BANNER.tokenExpired, failure: "auth" }));
  await h.lifecycle.fetchInitial(undefined, shas, true);
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.tokenExpired });
  expect(h.tokens.refusals).toHaveLength(1);
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(2);
});

test("a Reload with an empty graph clears an earlier error, and a refresh still reads the pull requests", async () => {
  const h = harness();
  h.answer({ data: [], error: GITHUB_BANNER.fetchFailed });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status.kind).toBe("error");
  h.app.rows = [];
  await h.service.refreshWindow();
  expect(h.app.status.kind).toBe("idle");
  await settle();
  const reads = () => h.api.fetchOpenPullRequests.mock.calls.length + h.api.fetchUpdatedPullRequests.mock.calls.length;
  const before = reads();
  await h.lifecycle.fetchRefresh(undefined, true);
  await waitFor(() => reads() > before);
});

test("a Reload with an empty graph and no token says so", async () => {
  const h = harness(fixedTokens(null));
  h.app.status = { kind: "error", message: GITHUB_BANNER.fetchFailed };
  h.app.rows = [];
  await h.service.runInitialFetch({ shas: [], showStatus: true, retry: true, epoch: h.lifecycle.getEpoch() });
  expect(h.app.status).toEqual({
    kind: "error",
    message: GITHUB_BANNER.missingToken(DEFAULT_GITHUB_CONFIG, null),
  });
});

test("the pull requests aren't asked for once the fetch they run beside stopped while the token was read", async () => {
  const token = deferred<string>();
  const tokens = { ...fixedTokens(), get: mock(() => token.promise) };
  const h = harness(tokens);
  const stop = new AbortController();
  const read = h.lifecycle.fetchInitial(stop.signal, undefined, true);
  await waitFor(() => tokens.get.mock.calls.length > 0);
  stop.abort();
  token.resolve("token");
  await read;
  await settle();
  expect(h.api.fetchOpenPullRequests).not.toHaveBeenCalled();
  expect(h.api.fetchClosedPullRequests).not.toHaveBeenCalled();
});
