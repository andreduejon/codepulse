import { expect, mock, test } from "bun:test";
import { deferred, makeJenkinsRun, makeServiceHarness } from "../../testing/fixtures";
import { fixedTokens } from "../../testing/tokens";
import { waitFor } from "../../testing/wait";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import { JENKINS_BANNER } from "./banner";
import type { JenkinsCacheEntry } from "./merge";
import { createJenkinsService, type JenkinsApiPort, type JenkinsCachePort } from "./service";
import type { JenkinsJobFetchResult, JenkinsRun } from "./types";
import { DEFAULT_JENKINS_CONFIG } from "./types";

const SHA = "b".repeat(40);
const JOB = "https://jenkins.example.com/job/app/";
const build = makeJenkinsRun({
  id: `${JOB}#3`,
  name: "app",
  headSha: SHA,
  runNumber: 3,
  startedAt: "2026-03-02T09:00:00Z",
  updatedAt: "2026-03-02T09:05:00Z",
  url: `${JOB}3/`,
  jobLabel: "app",
  jobUrl: JOB,
});

function harness(tokens = fixedTokens()) {
  const { app, saved, appPort, lifecycleHost, cacheBase } = makeServiceHarness<JenkinsCacheEntry>("jenkins", [
    { commit: { hash: SHA, refs: [] } } as unknown as GraphRow,
  ]);
  const logs = new Map<string, string>();
  const cache: JenkinsCachePort = {
    ...cacheBase,
    readLog: async (_repo, sha, key) => logs.get(`${sha}:${key}`) ?? null,
    writeLog: async (_repo, sha, key, log) => {
      logs.set(`${sha}:${key}`, log);
    },
  };
  let error: string | null = null;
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
    fetchJenkinsGraphDataForSHAs: mock(
      async (
        ..._args: Parameters<JenkinsApiPort["fetchJenkinsGraphDataForSHAs"]>
      ): ReturnType<JenkinsApiPort["fetchJenkinsGraphDataForSHAs"]> => listed(),
    ),
    fetchJenkinsDataForSHAs: mock(async () => listed()),
    fetchJenkinsRunsForBuilds: mock(async () => ({ data: [], error: null })),
    fetchJenkinsRunJobs: mock(async (): Promise<JenkinsJobFetchResult> => ({ jobs: [], error: null })),
    fetchJenkinsConsoleLog: mock(async () => "log"),
  };
  let lifecycle!: FetchLifecycle;
  const config = { ...DEFAULT_JENKINS_CONFIG, enabled: true, username: "user", jobs: [{ url: JOB }] };
  const service = createJenkinsService({
    app: appPort,
    api: api as unknown as JenkinsApiPort,
    cache: () => cache,
    config: () => config,
    token: tokens,
    lifecycle: () => lifecycle,
    onDataChange: () => {},
  });
  lifecycle = new FetchLifecycle(lifecycleHost, {
    providerId: "jenkins",
    isBackgroundReady: () => true,
    skipShaBackground: true,
    ...service,
  });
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
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.runNumber)).toEqual([3]);
  expect(h.app.badges.get(SHA)?.badge).toBe("pass");
  expect(h.saved.get(SHA)?.runs).toHaveLength(1);
  expect(h.app.status.kind).toBe("idle");
});

test("the finished builds of a commit are saved whatever the case of their SHA, in their order, and a running one isn't", async () => {
  const h = harness();
  const numbered = (runNumber: number, status: "completed" | "in_progress" = "completed"): JenkinsRun => ({
    ...build,
    id: `${JOB}#${runNumber}`,
    runNumber,
    url: `${JOB}${runNumber}/`,
    headSha: runNumber % 2 === 0 ? SHA.toUpperCase() : SHA,
    status,
    conclusion: status === "completed" ? "success" : null,
  });
  h.list({ data: [numbered(3), numbered(4), numbered(5, "in_progress")] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(
    h.saved
      .get(SHA)
      ?.runs.map(r => r.runNumber)
      .sort(),
  ).toEqual([3, 4]);
});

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
const multibranch = () => {
  const h = harness();
  h.config.jobs = [{ url: `${PROJECT}/` }];
  return h;
};

test("a finished build of a branch job Jenkins no longer lists (its branch merged and deleted) stays the commit's", async () => {
  const h = multibranch();
  h.saved.set(SHA, { sha: SHA, runs: [branchBuild(MERGED, 29, "completed")] });
  h.list({ data: [], jobUrls: [DEVELOP] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.id)).toEqual([`${MERGED}#29`]);
  await h.service.refreshWindow();
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.id)).toEqual([`${MERGED}#29`]);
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

test("a job removed from settings stays removed when discovery read only some branch jobs", async () => {
  const h = multibranch();
  h.saved.set(SHA, { sha: SHA, runs: [branchBuild("https://jenkins.example.com/job/removed", 4, "completed")] });
  h.api.fetchJenkinsGraphDataForSHAs.mockImplementation(async () => ({
    data: [],
    error: null,
    failure: undefined,
    jobUrls: [DEVELOP],
    discoveryComplete: false,
    discoveryTruncated: true,
    branchJobs: { shown: 25, total: 28 },
    lastBuilds: new Map(),
  }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.heldEntries().flatMap(entry => entry.runs)).toEqual([]);
  expect(h.app.badges.get(SHA)).toBeUndefined();
});

test("a commit new in the graph doesn't hide a newer failed build of a commit asked about before", async () => {
  const h = harness();
  const NEW = "c".repeat(40);
  const failed: JenkinsRun = { ...build, id: `${JOB}#4`, runNumber: 4, url: `${JOB}4/`, conclusion: "failure" };
  let last = build;
  // As Jenkins' adapter: a job whose last build is the one known is skipped, else its builds of the commits asked.
  h.api.fetchJenkinsGraphDataForSHAs.mockImplementation(async (_jobs, _user, _token, shas, opts) => ({
    data: opts?.knownLastBuilds?.get(JOB) === last.runNumber ? [] : [last].filter(run => shas.includes(run.headSha)),
    error: null,
    failure: undefined,
    jobUrls: [JOB],
    discoveryComplete: true,
    discoveryTruncated: false,
    branchJobs: { shown: 1, total: 1 },
    lastBuilds: new Map([[JOB, last.runNumber]]),
  }));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.badges.get(SHA)?.badge).toBe("pass");
  h.app.rows.unshift({ commit: { hash: NEW, refs: [] } } as unknown as GraphRow);
  last = failed;
  await h.lifecycle.fetchInitial(undefined, [NEW, SHA]);
  await h.lifecycle.fetchRefresh();
  expect(h.app.badges.get(SHA)?.badge).toBe("fail");
});

test("a job's kept listing goes back for a commit new in the graph, never on a Reload or after a reset", async () => {
  const h = harness();
  const listing = { lastBuild: 3, depth: 20, builds: [] };
  // What each fetch was given, as it was then: the service keeps adding to its map.
  const given: { knownLastBuilds?: number; knownListings?: Map<string, unknown> }[] = [];
  h.api.fetchJenkinsGraphDataForSHAs.mockImplementation(async (_jobs, _user, _token, _shas, opts) => {
    given.push({
      ...(opts?.knownLastBuilds ? { knownLastBuilds: opts.knownLastBuilds.size } : {}),
      ...(opts?.knownListings ? { knownListings: new Map(opts.knownListings) } : {}),
    });
    return {
      data: [],
      error: null,
      failure: undefined,
      jobUrls: [JOB],
      discoveryComplete: true,
      discoveryTruncated: false,
      branchJobs: { shown: 1, total: 1 },
      lastBuilds: new Map([[JOB, 3]]),
      listings: new Map([[JOB, listing]]),
    };
  });
  const asked = () => given.at(-1);
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(asked()?.knownListings?.size).toBe(0);
  h.app.rows.unshift({ commit: { hash: "c".repeat(40), refs: [] } } as unknown as GraphRow);
  await h.lifecycle.fetchRefresh();
  expect(asked()?.knownLastBuilds).toBeUndefined();
  expect(asked()?.knownListings?.get(JOB)).toBe(listing);
  await h.service.refreshWindow();
  expect(asked()?.knownListings).toBeUndefined();
  h.lifecycle.resetCaches();
  await h.lifecycle.fetchInitial();
  expect(asked()?.knownListings?.size).toBe(0);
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
  h.list({ data: [{ ...build, id: `${JOB}#4`, runNumber: 4, status: "running", conclusion: null }] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.runs.map(r => r.status)).toEqual(["running"]);
  token = null;
  await h.lifecycle.fetchRefresh(undefined, true, false);
  expect(h.app.status).toEqual({ kind: "error", message: "Jenkins unavailable. Missing JENKINS_TOKEN." });
  expect(h.api.fetchJenkinsRunsForBuilds).not.toHaveBeenCalled();
  expect(h.tokens.retries).toHaveLength(0);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.tokens.retries).toHaveLength(1);
});

test("a log Jenkins refuses the token for forgets a command's token, so the next request runs it again", async () => {
  const h = harness();
  h.api.fetchJenkinsConsoleLog.mockImplementation(async () => {
    throw new ProviderAuthError(JENKINS_BANNER.authFailed);
  });
  await expect(
    h.service.fetchRunLog({ ...build, id: `${JOB}#4`, runNumber: 4, status: "running", conclusion: null }),
  ).rejects.toThrow(JENKINS_BANNER.authFailed);
  expect(h.tokens.refusals).toHaveLength(1);
});

test("Reload commit runs a token command that gave no token again, as Reload does (signed in since)", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.tokens.retries).toHaveLength(0);
  await h.service.fetchCommitDataForSHA(SHA, true);
  expect(h.tokens.retries).toHaveLength(1);
});

test("a build's stages answered after the settings changed say so: not a build with no stages", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const answer = deferred<JenkinsJobFetchResult>();
  h.api.fetchJenkinsRunJobs.mockImplementationOnce(() => answer.promise);
  const running = { ...build, id: `${JOB}#4`, runNumber: 4, status: "in_progress", conclusion: null };
  const read = h.service.fetchJobsForRun(running);
  await waitFor(() => h.api.fetchJenkinsRunJobs.mock.calls.length > 0);
  h.lifecycle.resetCaches();
  answer.resolve({ jobs: [], error: null });
  expect(await read).toEqual({ jobs: [], error: null, stale: true });
});

test("an authentication failure on a build's stages freezes automatic requests too, and says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.api.fetchJenkinsRunJobs.mockResolvedValue({ jobs: [], error: JENKINS_BANNER.authFailed, failure: "auth" });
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
  expect(h.api.fetchJenkinsConsoleLog).toHaveBeenCalledTimes(1);
  expect(h.logs.get(`${SHA}:${build.id}`)).toBe("log");
  h.logs.clear();
  expect(await h.service.fetchRunLog(build)).toBe("log");
  expect(h.api.fetchJenkinsConsoleLog).toHaveBeenCalledTimes(2);
});
