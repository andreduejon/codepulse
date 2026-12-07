/** The Jenkins service with its lifecycle, without Solid: the app is a plain object, Jenkins and the cache are fakes. */

import { expect, mock, test } from "bun:test";
import { fixedTokens } from "../../testing/tokens";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
import { JENKINS_BANNER } from "./banner";
import type { JenkinsCacheEntry } from "./merge";
import { createJenkinsService, type JenkinsApiPort, type JenkinsCachePort } from "./service";
import type { JenkinsRun } from "./types";
import { DEFAULT_JENKINS_CONFIG } from "./types";

const SHA = "b".repeat(40);
const JOB = "https://jenkins.example.com/job/app/";
const build: JenkinsRun = {
  id: `${JOB}#3`,
  name: "app",
  status: "completed",
  conclusion: "success",
  headSha: SHA,
  runNumber: 3,
  startedAt: "2026-03-02T09:00:00Z",
  updatedAt: "2026-03-02T09:05:00Z",
  url: `${JOB}3/`,
  jobLabel: "app",
  jobUrl: JOB,
};

function harness(tokens = fixedTokens()) {
  const app = {
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
    rows: [{ commit: { hash: SHA, refs: [] } }] as unknown as GraphRow[],
  };
  const saved = new Map<string, JenkinsCacheEntry>();
  const logs = new Map<string, string>();
  const cache: JenkinsCachePort = {
    read: async (_repo, sha) => saved.get(sha) ?? null,
    peekAll: async () => [...saved.values()],
    readLog: async (_repo, sha, key) => logs.get(`${sha}:${key}`) ?? null,
    writeLog: async (_repo, sha, key, log) => {
      logs.set(`${sha}:${key}`, log);
    },
    mergeMany: async (_repo, items, merge) => {
      for (const item of items) saved.set(item.sha, merge(item.sha, saved.get(item.sha) ?? null, [...item.incoming]));
      return items.length;
    },
  };
  let error: string | null = null;
  /** What Jenkins lists next, over the one build of the one job. */
  const overrides: { data?: JenkinsRun[]; jobUrls?: string[] } = {};
  const listed = () => ({
    data: error ? [] : (overrides.data ?? [build]),
    error,
    failure: error ? ("auth" as const) : undefined,
    jobUrls: overrides.jobUrls ?? [JOB],
    discoveryComplete: true,
    discoveryTruncated: false,
    branchJobs: { shown: 1, total: 1 },
    lastBuilds: new Map([[JOB, 3]]),
  });
  const api = {
    fetchJenkinsGraphDataForSHAs: mock(async () => listed()),
    fetchJenkinsDataForSHAs: mock(async () => listed()),
    fetchJenkinsRunsForBuilds: mock(async () => ({ data: [], error: null })),
    fetchJenkinsRunJobs: mock(
      async (): Promise<{ jobs: never[]; error: string | null; failure?: "auth" }> => ({ jobs: [], error: null }),
    ),
    fetchJenkinsConsoleLog: mock(async () => "log"),
  };
  let lifecycle!: FetchLifecycle;
  const config = { ...DEFAULT_JENKINS_CONFIG, enabled: true, username: "user", jobs: [{ url: JOB }] };
  const service = createJenkinsService({
    app: {
      repoPath: () => "/repo",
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
      view: () => "jenkins",
    },
    api: api as unknown as JenkinsApiPort,
    cache: () => cache,
    config: () => config,
    token: tokens,
    lifecycle: () => lifecycle,
    onDataChange: () => {},
  });
  lifecycle = new FetchLifecycle(
    {
      view: () => "jenkins",
      repoPath: () => "/repo",
      graphRows: () => app.rows,
      autoRefreshInterval: () => 0,
      suspended: () => false,
      untracked: fn => fn(),
      onReset: () => {},
      onActiveFetches: () => {},
    },
    { providerId: "jenkins", isBackgroundReady: () => true, skipShaBackground: true, ...service },
  );
  return {
    app,
    saved,
    logs,
    api,
    service,
    lifecycle,
    tokens,
    fail: (next: string | null) => {
      error = next;
    },
    config,
    list: (next: { data?: JenkinsRun[]; jobUrls?: string[] }) => Object.assign(overrides, next),
  };
}

test("a first fetch shows the commit's builds and badge, and saves the finished ones", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(run => run.runNumber)).toEqual([3]);
  expect(h.app.badges.get(SHA)?.badge).toBe("pass");
  expect(h.saved.get(SHA)?.runs).toHaveLength(1);
  expect(h.app.status.kind).toBe("idle");
});

// A multibranch project configured, its branch jobs listed under it (Jenkins gives them without the trailing slash).
const PROJECT = "https://jenkins.example.com/job/backend";
const DEVELOP = `${PROJECT}/job/develop`;
const MERGED = `${PROJECT}/job/tspd-719`;
const branchBuild = (jobUrl: string, number: number, status: "completed" | "running"): JenkinsRun => ({
  ...build,
  id: `${jobUrl}#${number}`,
  runNumber: number,
  status,
  conclusion: status === "completed" ? "failure" : null,
  url: `${jobUrl}/${number}/`,
  jobUrl,
});
function multibranch() {
  const h = harness();
  h.config.jobs = [{ url: `${PROJECT}/` }];
  return h;
}

test("a finished build of a branch job Jenkins no longer lists (its branch merged and deleted) stays the commit's", async () => {
  const h = multibranch();
  h.saved.set(SHA, { sha: SHA, runs: [branchBuild(MERGED, 29, "completed")] });
  h.list({ data: [], jobUrls: [DEVELOP] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(run => run.id)).toEqual([`${MERGED}#29`]);
  await h.service.refreshWindow();
  expect(h.service.getCommitData(SHA)?.runs.map(run => run.id)).toEqual([`${MERGED}#29`]);
  expect(h.app.badges.get(SHA)?.badge).toBe("fail");
});

test("a build still running when its job is no longer listed goes: it can't finish", async () => {
  const h = multibranch();
  h.list({ data: [branchBuild(MERGED, 30, "running")], jobUrls: [DEVELOP, MERGED] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs).toHaveLength(1);
  h.list({ data: [], jobUrls: [DEVELOP] });
  await h.service.refreshWindow();
  expect(h.service.getCommitData(SHA)?.runs ?? []).toEqual([]);
});

test("the builds of a job no longer configured go, also those the cache kept", async () => {
  const h = multibranch();
  h.saved.set(SHA, { sha: SHA, runs: [branchBuild("https://jenkins.example.com/job/removed", 4, "completed")] });
  h.list({ data: [], jobUrls: [DEVELOP] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs ?? []).toEqual([]);
});

test("an authentication failure stops automatic requests until a Reload", async () => {
  const h = harness();
  h.fail(JENKINS_BANNER.authFailed);
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: JENKINS_BANNER.authFailed });
  h.fail(null);
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchJenkinsGraphDataForSHAs).toHaveBeenCalledTimes(1);
  await h.service.refreshWindow();
  expect(h.api.fetchJenkinsGraphDataForSHAs).toHaveBeenCalledTimes(2);
  expect(h.service.getCommitData(SHA)?.runs).toHaveLength(1);
});

test("a running build's refresh without a token (its command gave none) says why, not loading forever", async () => {
  const tokens = fixedTokens();
  let token: string | null = "token";
  tokens.get = async () => token;
  const h = harness(tokens);
  const running: JenkinsRun = { ...build, id: `${JOB}#4`, runNumber: 4, status: "running", conclusion: null };
  h.list({ data: [running] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(run => run.status)).toEqual(["running"]);
  token = null;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.app.status).toEqual({ kind: "error", message: "Jenkins unavailable. Missing JENKINS_TOKEN." });
  expect(h.api.fetchJenkinsRunsForBuilds).not.toHaveBeenCalled();
  // Reload runs a command that gave none again (signed in since); an automatic refresh doesn't.
  expect(h.tokens.retries).toHaveLength(0);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.tokens.retries).toHaveLength(1);
});

test("a log Jenkins refuses the token for forgets a command's token, so the next request runs it again", async () => {
  const h = harness();
  h.api.fetchJenkinsConsoleLog.mockImplementation(async () => {
    throw new ProviderAuthError(JENKINS_BANNER.tokenExpired);
  });
  const running: JenkinsRun = { ...build, id: `${JOB}#4`, runNumber: 4, status: "running", conclusion: null };
  await expect(h.service.fetchRunLog(running)).rejects.toThrow(JENKINS_BANNER.tokenExpired);
  expect(h.tokens.refusals).toHaveLength(1);
});

test("an authentication failure on a build's stages freezes automatic requests too, and says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchJenkinsRunJobs.mockImplementation(async () => ({
    jobs: [],
    error: JENKINS_BANNER.authFailed,
    failure: "auth" as const,
  }));
  const running = { ...build, id: `${JOB}#4`, runNumber: 4, status: "in_progress", conclusion: null };
  await h.service.fetchJobsForRun(running);
  expect(h.app.status).toEqual({ kind: "error", message: JENKINS_BANNER.authFailed });
  expect((await h.service.fetchJobsForRun({ ...running, id: `${JOB}#5`, runNumber: 5 })).error).toBe(
    JENKINS_BANNER.authFailed,
  );
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.api.fetchJenkinsRunJobs).toHaveBeenCalledTimes(1);
  expect(h.api.fetchJenkinsGraphDataForSHAs).toHaveBeenCalledTimes(1);
});

test("a finished build's log is kept in the cache, not in memory: once the cache lost it, Jenkins is asked again", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(await h.service.fetchRunLog(build)).toBe("log");
  expect(await h.service.fetchRunLog(build)).toBe("log");
  // The second open read the cache.
  expect(h.api.fetchJenkinsConsoleLog).toHaveBeenCalledTimes(1);
  expect(h.logs.get(`${SHA}:${build.id}`)).toBe("log");
  // Evicted (the cache screen, or its limit): asked again.
  h.logs.clear();
  expect(await h.service.fetchRunLog(build)).toBe("log");
  expect(h.api.fetchJenkinsConsoleLog).toHaveBeenCalledTimes(2);
});
