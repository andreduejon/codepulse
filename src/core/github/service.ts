import { abortError } from "../abort";
import { bannerOrFallback, debugError } from "../banner";
import type { ProviderFetchArgs } from "../fetch-lifecycle";
import {
  createAuthFreeze,
  type LogCachePort,
  readCachedEntries,
  refreshProviderWindow,
  runTokenRequest,
} from "../polling-service";
import { failureOf, type ProviderFailure } from "../provider-failure";
import type { ProviderAppPort, ProviderLifecycle } from "../provider-ports";
import type { ProviderCacheLimit } from "../provider-settings";
import { providerError, providerIdle, providerLoading, providerUnavailable } from "../provider-status";
import { collectRunningSHAs, collectTopSHAs } from "../sha-selection";
import { jobsSettled } from "../status";
import type { TokenPort } from "../token";
import { GITHUB_BANNER } from "./banner";
import { buildCommitDataMap, buildGraphBadges, GQL_BATCH_SIZE } from "./commit-data";
import { type GitHubCacheEntry, isTerminalGitHubRun, mergeGitHubEntry, mergeGitHubRuns } from "./merge";
import { createPullRequests } from "./pulls";

export { PULLS_CLOCK_SKEW_MS, PULLS_FULL_EVERY_MS, PULLS_OVERLAP_MS } from "./pulls";

import type {
  GitHubAnnotation,
  GitHubArtifact,
  GitHubCommitData,
  GitHubJob,
  GitHubJobFetchResult,
  GitHubProviderConfig,
  GitHubPullRequest,
  GitHubRepo,
  GitHubResult,
  GitHubWorkflowRun,
  GraphQLFetchResult,
} from "./types";

/** A run's jobs answered after the settings or the repository changed: no one's (core/ci/run-jobs.ts). */
const staleJobs = (): GitHubJobFetchResult => ({ jobs: [], error: null, stale: true });

/** The app, as GitHub sees it. */
export type GitHubAppPort = ProviderAppPort;

/** GitHub's API: the requests the service makes. */
export interface GitHubApiPort {
  fetchCIDataForSHAs: (
    repo: GitHubRepo,
    token: string,
    shas: string[],
    opts?: { signal?: AbortSignal },
  ) => Promise<GraphQLFetchResult>;
  fetchRunJobs: (repo: GitHubRepo, token: string, runId: number, signal?: AbortSignal) => Promise<GitHubJobFetchResult>;
  fetchJobAnnotations: (
    repo: GitHubRepo,
    token: string,
    jobId: number,
    signal?: AbortSignal,
  ) => Promise<GitHubAnnotation[] | null>;
  fetchJobLog: (repo: GitHubRepo, token: string, jobId: number, signal?: AbortSignal) => Promise<string>;
  /** The artifacts a run uploaded, and how many it has. */
  fetchRunArtifacts: (
    repo: GitHubRepo,
    token: string,
    runId: number,
    signal?: AbortSignal,
  ) => Promise<{ total: number; artifacts: GitHubArtifact[] }>;
  /** The repository's open pull requests. */
  fetchOpenPullRequests: (
    repo: GitHubRepo,
    token: string,
    signal?: AbortSignal,
  ) => Promise<GitHubResult<GitHubPullRequest[]>>;
  /** The pull requests merged or closed most recently. */
  fetchClosedPullRequests: (
    repo: GitHubRepo,
    token: string,
    signal?: AbortSignal,
  ) => Promise<GitHubResult<GitHubPullRequest[]>>;
  /**
   * The pull requests updated since a time (an ISO date), open or ended. `complete` is false when GitHub had more than
   * the list reads: then the service reads both lists whole.
   */
  fetchUpdatedPullRequests: (
    repo: GitHubRepo,
    token: string,
    since: string,
    signal?: AbortSignal,
  ) => Promise<GitHubResult<GitHubPullRequest[]> & { complete: boolean }>;
}

/** The cache: finished runs and their jobs per commit, and job logs. */
export type GitHubCachePort = LogCachePort<GitHubCacheEntry>;

export type GitHubLifecycle = ProviderLifecycle;

/**
 * What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment
 * variable. The terminal app's are in src/adapters/github/adapters.ts.
 */
export interface GitHubAdapters {
  api: GitHubApiPort;
  cache: (maxEntries: ProviderCacheLimit) => GitHubCachePort;
  token: TokenPort;
}

export interface GitHubServicePorts {
  app: GitHubAppPort;
  api: GitHubApiPort;
  /** The cache as configured now (its limit follows the settings). */
  cache: () => GitHubCachePort;
  /** The settings as they are now. */
  config: () => GitHubProviderConfig;
  /** The open repository's GitHub repository, when its host is trusted. */
  repo: () => GitHubRepo | null;
  /** The remote read as a GitHub repository, trusted or not (to say why it is unavailable). */
  parsedRepo: () => GitHubRepo | null;
  /** The token, from its variable or its command. */
  token: TokenPort;
  lifecycle: () => GitHubLifecycle;
  /** Runs or jobs changed: what shows them reads again. */
  onDataChange: () => void;
  /** The time, in milliseconds since 1970 (`Date.now`): when the pull requests were last read whole. */
  now?: () => number;
}

export function createGitHubService(ports: GitHubServicePorts) {
  const { app } = ports;
  const lifecycle = () => ports.lifecycle();

  /** SHA → all runs for that commit. */
  let commitDataCache = new Map<string, GitHubCommitData>();
  /** runId → jobs (pre-populated from GraphQL; REST fallback for on-demand fetches) */
  const jobsCache = new Map<number, GitHubJob[]>();
  /**
   * runId → the run's `updatedAt` its cached jobs belong to. A re-run keeps the run id but changes the run, so jobs
   * cached for an earlier version are not reused for it.
   */
  const jobsRunVersion = new Map<number, string>();
  const cacheJobs = (run: Pick<GitHubWorkflowRun, "id" | "updatedAt">, jobs: GitHubJob[]) => {
    jobsCache.set(run.id, jobs);
    jobsRunVersion.set(run.id, run.updatedAt);
  };
  /** The cached jobs, when they belong to this version of the run. */
  const cachedJobsFor = (run: GitHubWorkflowRun) =>
    jobsRunVersion.get(run.id) === run.updatedAt ? jobsCache.get(run.id) : undefined;
  /** Commits already asked about: new ones are caught up quietly, a Reload asks again. */
  const queriedSHAs = new Set<string>();
  const auth = createAuthFreeze(ports.token, ports.config);
  /** The repository's pull requests, read beside the runs. */
  const pulls = createPullRequests({
    api: ports.api,
    repo: ports.repo,
    token: () => ports.token.get(ports.config()),
    repoPath: app.repoPath,
    lifecycle,
    onDataChange: ports.onDataChange,
    now: ports.now,
  });

  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => GITHUB_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));

  const isAvailable = (): boolean => {
    const config = ports.config();
    if (!config.enabled) return false;
    if (!ports.repo()) return false;
    return ports.token.isSet(config);
  };

  function publishBadges() {
    const cachedRuns = [...commitDataCache.values()].flatMap(data => data.runs);
    app.setBadges(buildGraphBadges(cachedRuns));
  }

  /** Fetch CI data for the given SHAs and merge results into caches. The caller dedups and filters. */
  async function fetchForSHAs(
    shas: string[],
    signal?: AbortSignal,
  ): Promise<{ firstError: string | null; failure?: ProviderFailure; failedSHAs: string[] }> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    if (!lifecycle().isCurrent(epoch, repoPath)) return { firstError: null, failedSHAs: [] };
    if (shas.length === 0) return { firstError: null, failedSHAs: [] };
    const repo = ports.repo();
    const token = await ports.token.get(ports.config());
    if (!lifecycle().isCurrent(epoch, repoPath)) return { firstError: null, failedSHAs: [] };
    // A command that gave no token (not signed in): say so, and ask again on the next fetch.
    if (!token) return { firstError: missingToken(), failedSHAs: shas };
    if (!repo) return { firstError: null, failedSHAs: [] };

    // Split into batches of GQL_BATCH_SIZE and fire in parallel
    const batches: string[][] = [];
    for (let i = 0; i < shas.length; i += GQL_BATCH_SIZE) batches.push(shas.slice(i, i + GQL_BATCH_SIZE));
    const results = await Promise.all(
      // Without the runs' jobs: github.com's schema has no WorkflowRun.jobs (nor GitHub Enterprise Server 3.16 to
      // 3.22), so asking cost every session a rejected query and a second round trip. A run's jobs come from REST when
      // it opens.
      batches.map(batch => ports.api.fetchCIDataForSHAs(repo, token, batch, { signal })),
    );
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return { firstError: null, failedSHAs: [] };
    // A refused token in any batch wins over another batch's error: it freezes polling and says so.
    const failed = results.find(r => r.failure === "auth") ?? results.find(r => r.error);
    const firstError = failed?.error ?? null;
    const failedSHAs: string[] = [];
    // A batch that failed on a later page has the commits read whole before it: only the rest failed.
    for (let i = 0; i < results.length; i++)
      if (results[i]?.error) failedSHAs.push(...(results[i]?.incomplete ?? batches[i] ?? []));
    const failedShaSet = new Set(failedSHAs);
    const cutShort = new Set(results.flatMap(result => (result.error ? [] : (result.incomplete ?? []))));

    // Merge all batch results (include successful batches even if others errored)
    const allRuns: GitHubWorkflowRun[] = [];
    for (const result of results) allRuns.push(...result.data);
    const newCommitData = buildCommitDataMap(allRuns);
    for (const sha of shas) {
      if (failedShaSet.has(sha)) continue;
      const incoming = newCommitData.get(sha)?.runs ?? [];
      // A commit's runs read whole: one still running it no longer lists finished and was deleted, not running on.
      const existing = (commitDataCache.get(sha)?.runs ?? []).filter(
        run => cutShort.has(sha) || isTerminalGitHubRun(run),
      );
      commitDataCache.set(sha, { sha, runs: mergeGitHubRuns(existing, incoming) });
    }
    ports.onDataChange();
    publishBadges();
    await persistTerminalRuns(repoPath, shas, epoch);
    return { firstError, failure: failed?.failure, failedSHAs };
  }

  /**
   * Read cached commits from disk (no network). With `everyCached`, also the commits below the fetch depth: the
   * cache limit decides how many commits keep their runs, the fetch depth only how many GitHub is asked about.
   * Those are peeked, not read, so showing them does not count as a use for eviction.
   */
  async function hydrateCachedCandidates(
    repoPath: string,
    shas: readonly string[],
    epoch: number,
    everyCached = false,
  ): Promise<void> {
    const pending = shas.filter(sha => !commitDataCache.has(sha));
    const loaded = await readCachedEntries({
      cache: ports.cache(),
      repoPath,
      shas: pending,
      everyCached,
      isCurrent: () => lifecycle().isCurrent(epoch, repoPath),
    });
    if (!loaded) return;
    const targets = new Set(pending);
    const entries = [
      ...loaded.read,
      ...loaded.peeked
        .map(entry => ({ sha: entry.sha.toLowerCase(), entry }))
        .filter(({ sha }) => !targets.has(sha) && !commitDataCache.has(sha)),
    ];
    let changed = false;
    for (const { sha, entry } of entries) {
      if (!entry) continue;
      commitDataCache.set(sha, { sha, runs: entry.runs });
      for (const [id, jobs] of Object.entries(entry.jobs ?? {})) {
        const listed = entry.runs.find(candidate => candidate.id === Number(id));
        if (listed && !jobsCache.has(listed.id)) cacheJobs(listed, jobs);
      }
      changed = true;
    }
    if (!changed) return;
    ports.onDataChange();
    publishBadges();
  }

  /** The finished runs of these commits, with the jobs read for them, into the cache (one write for all). */
  async function persistTerminalRuns(repoPath: string, shas: readonly string[], epoch: number): Promise<void> {
    const isCurrent = () => lifecycle().isCurrent(epoch, repoPath);
    if (!isCurrent()) return;
    const items = shas
      .map(sha => ({ sha, incoming: (commitDataCache.get(sha)?.runs ?? []).filter(isTerminalGitHubRun) }))
      .filter(item => item.incoming.length > 0);
    if (items.length === 0) return;
    await ports.cache().mergeMany(
      repoPath,
      items,
      (sha, existing, incoming: GitHubWorkflowRun[]) => {
        const fresh = new Map<number, GitHubJob[]>();
        for (const run of incoming) {
          const jobs = cachedJobsFor(run);
          if (jobs) fresh.set(run.id, jobs);
        }
        return mergeGitHubEntry(sha, existing, incoming, fresh);
      },
      isCurrent,
    );
  }

  // ── What the lifecycle runs ─────────────────────────────────────────────────────────────────────

  const reportUnavailable = (showStatus: boolean) => {
    if (!showStatus) return;
    const config = ports.config();
    if (!config.enabled) app.setStatus(providerUnavailable(GITHUB_BANNER.disabled));
    else if (!ports.parsedRepo()) app.setStatus(providerUnavailable(GITHUB_BANNER.noRemote));
    else if (!ports.repo()) {
      const host = ports.parsedRepo()?.hostname;
      if (host) debugError("GitHub", `Untrusted host: ${host}`);
      app.setStatus(providerUnavailable(GITHUB_BANNER.untrustedHost));
    } else if (!ports.token.isSet(config)) app.setStatus(providerUnavailable(missingToken()));
  };

  const runInitialFetch = async ({ signal, shas, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    const allSHAs = shas ?? collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const repoPath = app.repoPath();
    await hydrateCachedCandidates(repoPath, allSHAs, epoch, true);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    // An explicit retry asks again for every target, also when a fetch it waited behind just marked them queried.
    const unqueried = retry ? allSHAs : allSHAs.filter(sha => !queriedSHAs.has(sha));
    // The pull requests on the first fetch and on a Reload (a refresh reads them again too), beside the runs: they
    // never hold up what the runs say.
    if (!pulls.read() || retry) void pulls.fetch(signal, true);
    if (unqueried.length === 0) {
      lifecycle().noteFetchStarted();
      if (!retry || app.status().kind !== "error") return;
      // A Reload with no commit to ask about (an empty or unreadable graph): an earlier error no longer stands, unless
      // there is still no token.
      const token = await ports.token.get(ports.config());
      if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
      app.setStatus(token ? providerIdle() : providerError(missingToken()));
      return;
    }
    if (showStatus) app.setStatus(providerLoading());
    try {
      const { firstError, failure, failedSHAs } = await fetchForSHAs(unqueried, signal);
      if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
      // Noted once it answers: one stopped (the view left) reads again when the view is back.
      lifecycle().noteFetchStarted();
      for (const sha of unqueried) queriedSHAs.add(sha);
      for (const sha of failedSHAs) queriedSHAs.delete(sha);
      auth.record(failure);
      lifecycle().noteFetchResult(!firstError);
      // A run's jobs refused the token meanwhile: that error stays, polling stopped, until a Reload.
      if (!firstError && auth.isFrozen()) return;
      if (!firstError) app.noteSuccess();
      // An error shows also from a background fetch (like Jenkins): the runs would otherwise look not loaded yet.
      if (firstError) app.setStatus(providerError(firstError));
      else if (showStatus || app.status().kind === "error") app.setStatus(providerIdle());
    } catch (err) {
      if (signal?.aborted) return;
      lifecycle().noteFetchStarted();
      const message = bannerOrFallback(err, GITHUB_BANNER.fetchFailed, "GitHub");
      auth.record(failureOf(err));
      lifecycle().noteFetchResult(false);
      app.setStatus(providerError(message));
      for (const sha of unqueried) queriedSHAs.delete(sha);
    }
  };

  const runRefresh = async ({ signal, retry, epoch }: ProviderFetchArgs) => {
    const repoPath = app.repoPath();
    if (!auth.beginFetch(retry)) return;
    // The runs still running (its own badges: on the dashboard, the shown view's are none), and the newest commits,
    // where a workflow may have started since (a deploy, a re-run): one query for both.
    const runningSHAs = collectRunningSHAs(app.badges());
    const shas = [...new Set([...runningSHAs, ...collectTopSHAs(app.graphRows(), ports.config().fetchDepth)])];
    // A Reload reads them whole: what an update since doesn't tell (one deleted, or out of the token's sight) shows.
    // Also with no commit to ask about: the pull requests don't need the graph.
    void pulls.fetch(signal, retry);
    if (shas.length === 0) return lifecycle().noteRefreshSettled();
    try {
      const { firstError, failure } = await fetchForSHAs(shas, signal);
      if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
      lifecycle().noteRefreshSettled();
      auth.record(failure);
      lifecycle().noteFetchResult(!firstError);
      // A run's jobs refused the token meanwhile: that error stays, polling stopped, until a Reload.
      if (!firstError && auth.isFrozen()) return;
      if (!firstError) app.noteSuccess();
      // Like Jenkins: a failed refresh is visible (cached runs stay), not only in Debug.
      if (firstError) app.setStatus(providerError(firstError));
      else if (app.status().kind === "error") app.setStatus(providerIdle());
      if (firstError) debugError("GitHub", firstError);
    } catch (err) {
      if (signal?.aborted) return;
      lifecycle().noteRefreshSettled();
      lifecycle().noteFetchResult(false);
      debugError("GitHub", err);
    }
  };

  const onResetCaches = () => {
    commitDataCache = new Map();
    jobsCache.clear();
    jobsRunVersion.clear();
    queriedSHAs.clear();
    pulls.reset();
    auth.reset();
    ports.onDataChange();
    app.setBadges(new Map());
    app.setStatus(providerIdle());
  };

  /** Reload: the graph's window asked again, showing status. */
  const refreshWindow = () => refreshProviderWindow(app, lifecycle(), "github-actions", ports.config().fetchDepth);

  /** One commit's runs: from the cache, and with `force` asked of GitHub again. */
  async function fetchCommitDataForSHA(sha: string, force = false): Promise<void> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    await hydrateCachedCandidates(repoPath, [sha], epoch);
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    if (!force) return;
    await lifecycle().fetchInitial(undefined, [sha], true, true);
  }

  /** Failed jobs say why: their annotations are read once (a job is a check run) and kept with the job. */
  const latestAttempt = (jobs: readonly GitHubJob[]) =>
    jobs.reduce((max, job) => Math.max(max, job.runAttempt ?? 1), 1);
  /** Only the latest attempt's failed jobs: earlier attempts are history, folded away in the tree. */
  const annotationsMissing = (jobs: readonly GitHubJob[]) => {
    const latest = latestAttempt(jobs);
    return (job: GitHubJob) =>
      job.conclusion === "failure" && job.annotations === undefined && (job.runAttempt ?? 1) === latest;
  };
  async function withAnnotations(jobs: GitHubJob[], signal?: AbortSignal): Promise<GitHubJob[]> {
    const needsAnnotations = annotationsMissing(jobs);
    if (!jobs.some(needsAnnotations)) return jobs;
    const repo = ports.repo();
    const token = await ports.token.get(ports.config());
    if (!repo || !token || auth.isFrozen()) return jobs;
    return Promise.all(
      jobs.map(async job => {
        if (!needsAnnotations(job)) return job;
        const annotations = await lifecycle().runRequest(
          requestSignal => ports.api.fetchJobAnnotations(repo, token, job.id, requestSignal),
          signal,
        );
        return annotations ? { ...job, annotations } : job;
      }),
    );
  }

  /** A run's jobs: from the cache once every job and step finished, else asked of GitHub. */
  async function fetchJobsForRun(run: GitHubWorkflowRun, signal?: AbortSignal): Promise<GitHubJobFetchResult> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    // Only finished jobs are final; a cached snapshot with a running job or step is fetched again, and so is one of
    // an earlier version of the run (a re-run keeps its id).
    const cached = cachedJobsFor(run);
    // Jobs listed by GraphQL (or cached before v0.17) carry no attempt: REST is asked once, to learn about re-runs.
    const attemptsKnown = !!cached && cached.every(job => job.runAttempt !== undefined);
    if (cached && run.status === "completed" && jobsSettled(cached) && attemptsKnown) {
      if (!cached.some(annotationsMissing(cached))) return { jobs: cached, error: null };
      const annotated = await withAnnotations(cached, signal);
      if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
      if (annotated.some((job, index) => job !== cached[index])) {
        cacheJobs(run, annotated);
        await persistTerminalRuns(repoPath, [run.headSha], epoch);
      }
      return { jobs: annotated, error: null };
    }
    if (!lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    // Finished GraphQL jobs still show when REST cannot be asked about attempts.
    const fallback = cached && jobsSettled(cached) ? { jobs: cached, error: null } : null;
    // Frozen after a 401: no requests until Reload; say why instead of asking GitHub again.
    if (auth.isFrozen()) return fallback ?? { jobs: [], error: GITHUB_BANNER.tokenExpired };

    const repo = ports.repo();
    const token = await ports.token.get(ports.config());
    if (!lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    if (!token) return fallback ?? { jobs: [], error: missingToken() };
    if (!repo) return fallback ?? { jobs: [], error: GITHUB_BANNER.unavailable };

    const fetched = await lifecycle().runRequest(signal => ports.api.fetchRunJobs(repo, token, run.id, signal), signal);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    if (fetched.error) {
      // An expired token here freezes automatic requests as the runs' own 401 does, and says so.
      if (fetched.failure === "auth") {
        auth.record(fetched.failure);
        app.setStatus(providerError(GITHUB_BANNER.tokenExpired));
      }
      return fallback ?? fetched;
    }
    // REST lists every attempt, so its jobs know theirs (1 where the host does not say).
    const listed = fetched.jobs.map(job => (job.runAttempt === undefined ? { ...job, runAttempt: 1 } : job));
    const jobs = await withAnnotations(listed, signal);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    if (run.status === "completed" && jobsSettled(jobs)) {
      cacheJobs(run, jobs);
      await persistTerminalRuns(repoPath, [run.headSha], epoch);
    }
    return { jobs, error: null };
  }

  /** The artifacts a run uploaded, asked of GitHub each time (only a copy asks for them). */
  function fetchRunArtifacts(
    runId: number,
    signal?: AbortSignal,
  ): Promise<{ total: number; artifacts: GitHubArtifact[] }> {
    const repo = ports.repo();
    return runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: missingToken,
      fallback: { total: 0, artifacts: [] },
      rejectStale: true,
      signal,
      run: async (token, reqSignal) => {
        if (!repo) throw new Error(GITHUB_BANNER.noRemote);
        return ports.api.fetchRunArtifacts(repo, token, runId, reqSignal);
      },
    });
  }

  /**
   * A job's log: a finished run's from the cache, else from GitHub (and kept once the run finished). Empty when the
   * repository or settings change meanwhile, or with `rejectStale` (a copy) rejected as aborted.
   */
  async function fetchJobLogForJob(
    jobId: number,
    run: { headSha: string; status: string },
    signal?: AbortSignal,
    rejectStale = false,
  ): Promise<string> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const stale = () => {
      if (rejectStale) throw abortError();
      return "";
    };
    if (!lifecycle().isCurrent(epoch, repoPath)) return stale();
    const key = String(jobId);
    const disk = ports.cache();
    if (isTerminalGitHubRun(run)) {
      const diskLog = await disk.readLog(repoPath, run.headSha, key).catch(() => null);
      if (!lifecycle().isCurrent(epoch, repoPath)) return stale();
      if (diskLog) return diskLog;
    }
    const repo = ports.repo();
    const log = await runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: missingToken,
      fallback: "",
      rejectStale,
      signal,
      run: async (token, reqSignal) => {
        if (!repo) throw new Error(GITHUB_BANNER.noRemote);
        return ports.api.fetchJobLog(repo, token, jobId, reqSignal);
      },
    });
    if (isTerminalGitHubRun(run) && log && lifecycle().isCurrent(epoch, repoPath))
      await disk.writeLog(repoPath, run.headSha, key, log).catch(() => {});
    return log;
  }

  return {
    /** A commit's runs, or null before any were read. Not reactive: the adapter makes it so. */
    getCommitData: (sha: string) => commitDataCache.get(sha) ?? null,
    pullRequestsAt: pulls.openAt,
    closedPullRequestsAt: pulls.closedAt,
    heldPullRequests: pulls.held,
    /** Every run held for the open repository. Not reactive: the adapter makes it so. */
    heldEntries: () => [...commitDataCache.values()],
    queriedSHAs,
    isAvailable,
    reportUnavailable,
    runInitialFetch,
    runRefresh,
    onResetCaches,
    refreshWindow,
    fetchCommitDataForSHA,
    fetchJobsForRun,
    fetchJobLogForJob,
    fetchRunArtifacts,
  };
}
