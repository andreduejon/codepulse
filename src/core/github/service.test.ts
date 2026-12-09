/**
 * The GitHub service with its lifecycle, without Solid: the app is a plain object, GitHub and the cache are fakes.
 */

import { expect, mock, test } from "bun:test";
import { fixedTokens } from "../../testing/tokens";
import { settle } from "../../testing/wait";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import type { ProviderFailure } from "../provider-failure";
import { ProviderAuthError } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
import { GITHUB_BANNER } from "./banner";
import type { GitHubCacheEntry } from "./merge";
import { createGitHubService, type GitHubApiPort, type GitHubCachePort, PULLS_FULL_EVERY_MS } from "./service";
import type { GitHubJob, GitHubJobFetchResult, GitHubPullRequest, GitHubRepo, GitHubWorkflowRun } from "./types";
import { DEFAULT_GITHUB_CONFIG } from "./types";

const SHA = "a".repeat(40);
const REPO: GitHubRepo = { owner: "o", repo: "r", hostname: "github.com" } as GitHubRepo;

const run = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun =>
  ({
    id: 7,
    name: "CI",
    status: "completed",
    conclusion: "success",
    headSha: SHA,
    event: "push",
    runNumber: 12,
    startedAt: "2026-03-02T09:00:00Z",
    updatedAt: "2026-03-02T09:05:00Z",
    url: "https://github.com/o/r/actions/runs/7",
    ...overrides,
  }) as GitHubWorkflowRun;

const job: GitHubJob = {
  id: 70,
  name: "build",
  status: "completed",
  conclusion: "success",
  startedAt: "2026-03-02T09:00:00Z",
  completedAt: "2026-03-02T09:04:00Z",
  steps: [],
  runAttempt: 1,
} as GitHubJob;

function harness(tokens = fixedTokens()) {
  const app = {
    repoPath: "/repo",
    rows: [{ commit: { hash: SHA, refs: [] } }] as unknown as GraphRow[],
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
  };
  const saved = new Map<string, GitHubCacheEntry>();
  const cache: GitHubCachePort = {
    read: async (_repo, sha) => saved.get(sha) ?? null,
    peekAll: async () => [...saved.values()],
    readLog: async () => null,
    writeLog: async () => {},
    mergeMany: async (_repo, items, merge) => {
      for (const item of items) saved.set(item.sha, merge(item.sha, saved.get(item.sha) ?? null, [...item.incoming]));
      return items.length;
    },
  };
  let answer: { data: GitHubWorkflowRun[]; error: string | null; failure?: ProviderFailure } = {
    data: [run()],
    error: null,
  };
  const api = {
    fetchCIDataForSHAs: mock(async () => ({ ...answer, jobs: new Map() })),
    fetchRunJobs: mock(async (): Promise<GitHubJobFetchResult> => ({ jobs: [job], error: null })),
    fetchJobAnnotations: mock(async () => []),
    fetchJobLog: mock(async () => "log"),
    fetchOpenPullRequests: mock(
      async (
        _repo?: GitHubRepo,
        _token?: string,
        _signal?: AbortSignal,
      ): Promise<{ data: GitHubPullRequest[]; error: string | null; failure?: ProviderFailure }> => ({
        data: [],
        error: null,
      }),
    ),
    fetchClosedPullRequests: mock(
      async (): Promise<{ data: GitHubPullRequest[]; error: string | null; failure?: ProviderFailure }> => ({
        data: [],
        error: null,
      }),
    ),
    fetchUpdatedPullRequests: mock(
      async (
        _repo?: GitHubRepo,
        _token?: string,
        _since?: string,
        _signal?: AbortSignal,
      ): Promise<{
        data: GitHubPullRequest[];
        error: string | null;
        complete: boolean;
        failure?: ProviderFailure;
      }> => ({
        data: [],
        error: null,
        complete: true,
      }),
    ),
  };
  const clock = { now: 0 };
  let lifecycle!: FetchLifecycle;
  const service = createGitHubService({
    app: {
      repoPath: () => app.repoPath,
      graphRows: () => app.rows,
      badges: () => app.badges,
      status: () => app.status,
      setStatus: status => {
        app.status = status;
      },
      setBadges: badges => {
        app.badges = badges;
      },
      noteSuccess: () => {},
      suspended: () => false,
      view: () => "github-actions",
    },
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
  lifecycle = new FetchLifecycle(
    {
      view: () => "github-actions",
      repoPath: () => app.repoPath,
      graphRows: () => app.rows,
      autoRefreshInterval: () => 0,
      suspended: () => false,
      untracked: fn => fn(),
      onReset: () => {},
      onActiveFetches: () => {},
    },
    { providerId: "github-actions", isBackgroundReady: () => true, skipShaBackground: true, ...service },
  );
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
  // Automatic: frozen, GitHub is not asked.
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(1);
  // Reload: asked again, and the runs show.
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(2);
  expect(h.service.getCommitData(SHA)?.runs).toHaveLength(1);
  expect(h.app.status.kind).toBe("idle");
});

test("an expired token on a run's jobs freezes automatic requests too, and says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchRunJobs.mockImplementation(async () => ({
    jobs: [],
    error: GITHUB_BANNER.tokenExpired,
    failure: "auth" as const,
  }));
  const running = run({ id: 8, status: "in_progress", conclusion: null });
  await h.service.fetchJobsForRun(running);
  expect(h.app.status).toEqual({ kind: "error", message: GITHUB_BANNER.tokenExpired });
  // Another run's jobs and the automatic refresh ask GitHub no more.
  expect((await h.service.fetchJobsForRun(run({ id: 9, status: "in_progress", conclusion: null }))).error).toBe(
    GITHUB_BANNER.tokenExpired,
  );
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchRunJobs).toHaveBeenCalledTimes(1);
  expect(h.api.fetchCIDataForSHAs).toHaveBeenCalledTimes(1);
});

test("a finished run's jobs are read from GitHub once, then kept", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const first = await h.service.fetchJobsForRun(run());
  const second = await h.service.fetchJobsForRun(run());
  expect(first.jobs.map(j => j.id)).toEqual([70]);
  expect(second.jobs.map(j => j.id)).toEqual([70]);
  expect(h.api.fetchRunJobs).toHaveBeenCalledTimes(1);
  expect(h.saved.get(SHA)?.jobs?.["7"]?.map(j => j.id)).toEqual([70]);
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

test("each fetch reads the open pull requests: a commit has those whose branch points at it, by number", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({
    data: [pull({ number: 130, headSha: SHA.toUpperCase() }), pull(), pull({ number: 99, headSha: "b".repeat(40) })],
    error: null,
  }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123, 130]);
  expect(h.service.pullRequestsAt("b".repeat(40)).map(pr => pr.number)).toEqual([99]);
  // A refresh reads them again: one merged meanwhile is gone.
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [pull()], error: null }));
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
});

test("a pull request list that fails keeps the last one and leaves the runs alone", async () => {
  const h = harness();
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [pull()], error: null }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [], error: GITHUB_BANNER.fetchFailed }));
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  expect(h.app.status.kind).toBe("idle");
  // Another repository starts without them.
  h.lifecycle.resetCaches();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("each fetch also reads the pull requests merged or closed most recently: a commit has those its branch pointed at", async () => {
  const h = harness();
  const merged = pull({ number: 118, state: "merged", closedAt: "2026-03-02T08:00:00Z" });
  const closed = pull({ number: 117, state: "closed", closedAt: "2026-03-02T09:00:00Z" });
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [pull()], error: null }));
  h.api.fetchClosedPullRequests.mockImplementation(async () => ({ data: [merged, closed], error: null }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  // The chip and the merge preview: open ones only.
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  // Last ended first.
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([117, 118]);
  expect(h.service.heldPullRequests().map(pr => pr.number)).toEqual([123, 118, 117]);
  // A closed list that fails keeps the last one; the open one still updates.
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [], error: null }));
  h.api.fetchClosedPullRequests.mockImplementation(async () => ({ data: [], error: GITHUB_BANNER.fetchFailed }));
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([117, 118]);
});

test("an older pull request list that answers after a newer one changes nothing", async () => {
  const h = harness();
  let answerFirst!: (value: { data: GitHubPullRequest[]; error: string | null }) => void;
  h.api.fetchOpenPullRequests.mockImplementationOnce(() => new Promise(resolve => (answerFirst = resolve)));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // The refresh's list answers first: no open pull request any more.
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [], error: null }));
  await h.lifecycle.fetchRefresh(undefined, true, true);
  await settle();
  answerFirst({ data: [pull()], error: null });
  await settle();
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("a reset drops the pull request lists still on their way", async () => {
  const h = harness();
  let answer!: (value: { data: GitHubPullRequest[]; error: string | null }) => void;
  let aborted = false;
  h.api.fetchOpenPullRequests.mockImplementationOnce(
    (_repo, _token, signal) =>
      new Promise(resolve => {
        answer = resolve;
        signal?.addEventListener("abort", () => (aborted = true));
      }),
  );
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.lifecycle.resetCaches();
  answer({ data: [pull()], error: null });
  await settle();
  expect(aborted).toBe(true);
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
});

test("the pull request lists stop with the lifecycle's requests, also once the runs are done", async () => {
  const h = harness();
  let aborted = false;
  h.api.fetchOpenPullRequests.mockImplementationOnce(
    (_repo, _token, signal) =>
      new Promise(() => {
        signal?.addEventListener("abort", () => (aborted = true));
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
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [open, other], error: null }));
  h.api.fetchClosedPullRequests.mockImplementation(async () => ({ data: [ended], error: null }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  // #123 merged since, and #130 opened: only those come back.
  const merged = pull({
    number: 123,
    state: "merged",
    closedAt: "2026-03-02T09:10:00Z",
    updatedAt: "2026-03-02T09:10:00Z",
  });
  const opened = pull({ number: 130, updatedAt: "2026-03-02T09:11:00Z" });
  h.api.fetchUpdatedPullRequests.mockImplementation(async () => ({
    data: [opened, merged],
    error: null,
    complete: true,
  }));
  h.clock.now = 60_000;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.api.fetchOpenPullRequests).toHaveBeenCalledTimes(1);
  expect(h.api.fetchClosedPullRequests).toHaveBeenCalledTimes(1);
  // From the newest held, a minute back: one updated in the same second is not missed.
  expect(h.api.fetchUpdatedPullRequests.mock.calls[0]?.[2]).toBe("2026-03-02T08:59:00.000Z");
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([130]);
  expect(h.service.pullRequestsAt("b".repeat(40)).map(pr => pr.number)).toEqual([124]);
  expect(h.service.closedPullRequestsAt(SHA).map(pr => pr.number)).toEqual([123, 118]);
  // The next one starts from the newest it merged.
  h.api.fetchUpdatedPullRequests.mockImplementation(async () => ({ data: [], error: null, complete: true }));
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
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [pull()], error: null }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(wholeReads()).toBe(1);
  await refresh();
  expect(wholeReads()).toBe(1);
  // 15 minutes on: one deleted meanwhile (no update says so) is gone.
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [], error: null }));
  h.clock.now = PULLS_FULL_EVERY_MS;
  await refresh();
  expect(wholeReads()).toBe(2);
  expect(h.service.pullRequestsAt(SHA)).toEqual([]);
  // A Reload.
  await refresh(true);
  expect(wholeReads()).toBe(3);
  // A list that fails: no starting point, so the next refresh reads them whole too.
  h.api.fetchClosedPullRequests.mockImplementationOnce(async () => ({ data: [], error: GITHUB_BANNER.fetchFailed }));
  await refresh(true);
  expect(wholeReads()).toBe(4);
  await refresh();
  expect(wholeReads()).toBe(5);
  // More updated than the short list reads: whole, in the same refresh.
  const updatedCalls = h.api.fetchUpdatedPullRequests.mock.calls.length;
  h.api.fetchUpdatedPullRequests.mockImplementationOnce(async () => ({ data: [], error: null, complete: false }));
  await refresh();
  expect(h.api.fetchUpdatedPullRequests.mock.calls.length).toBe(updatedCalls + 1);
  expect(wholeReads()).toBe(6);
  // The short list failing keeps what is held, and asks the same again next time.
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({ data: [pull()], error: null }));
  await refresh(true);
  h.api.fetchUpdatedPullRequests.mockImplementationOnce(async () => ({
    data: [],
    error: GITHUB_BANNER.fetchFailed,
    complete: false,
  }));
  await refresh();
  expect(wholeReads()).toBe(7);
  expect(h.service.pullRequestsAt(SHA).map(pr => pr.number)).toEqual([123]);
  // A reset forgets the starting point: another repository starts whole.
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
  h.api.fetchOpenPullRequests.mockImplementation(async () => ({
    data: [pull({ number: 5, updatedAt: "2026-03-02T09:00:00Z" })],
    error: null,
  }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  h.api.fetchUpdatedPullRequests.mockImplementation(async () => ({
    data: [
      pull({ number: 7, updatedAt: "2026-03-02T09:20:00Z" }),
      pull({ number: 7, updatedAt: "2026-03-02T09:10:00Z", title: "older copy" }),
      pull({ number: 5, updatedAt: "2026-03-02T08:00:00Z", title: "older than held" }),
    ],
    error: null,
    complete: true,
  }));
  h.clock.now = 60_000;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  await settle();
  expect(h.service.pullRequestsAt(SHA).map(pr => [pr.number, pr.title])).toEqual([
    [5, "feat(payments): retry failed payments"],
    [7, "feat(payments): retry failed payments"],
  ]);
});
