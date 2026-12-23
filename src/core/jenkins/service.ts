/**
 * Jenkins for one open repository, without any UI framework: which commits and jobs to ask about, builds and their
 * stages and test reports, console logs, what the cache keeps, the multibranch limit's notice, and the freeze after
 * an authentication failure. When it fetches is the fetch lifecycle's (core/fetch-lifecycle.ts).
 *
 * Everything outside comes through ports; the Solid hook (providers/jenkins/use-jenkins-ci.ts) builds them.
 */

import { abortError } from "../abort";
import { bannerOrFallback } from "../banner";
import type { ProviderFetchArgs } from "../fetch-lifecycle";
import {
  createAuthFreeze,
  graphBranches,
  type LogCachePort,
  readCachedEntries,
  refreshProviderWindow,
  runTokenRequest,
} from "../polling-service";
import { failureOf, type ProviderFailure } from "../provider-failure";
import type { ProviderAppPort, ProviderLifecycle } from "../provider-ports";
import type { ProviderCacheLimit } from "../provider-settings";
import { providerError, providerIdle, providerLoading, providerUnavailable, providerWarning } from "../provider-status";
import { collectRunningSHAs, collectTopSHAs } from "../sha-selection";
import { jobsSettled } from "../status";
import type { TokenPort } from "../token";
import { JENKINS_BANNER } from "./banner";
import { buildJenkinsCommitDataMap, buildJenkinsGraphBadges } from "./commit-data";
import type { ListedJenkinsJob } from "./job-list";
import {
  isTerminalJenkinsRun,
  type JenkinsCacheEntry,
  jobsMapFromCache,
  mergeJenkinsJobs,
  mergeJenkinsRuns,
} from "./merge";
import type {
  JenkinsArtifact,
  JenkinsCommitData,
  JenkinsFailedStep,
  JenkinsJob,
  JenkinsJobConfig,
  JenkinsJobFetchResult,
  JenkinsJobListing,
  JenkinsListedBuilds,
  JenkinsProviderConfig,
  JenkinsRun,
} from "./types";
import { isConfiguredJob, withoutSlash } from "./types";

/** Jenkins' API: the requests the service makes. */
export interface JenkinsApiPort {
  /** Every job on the server at this address, for the setup's list. */
  listJobs: (
    server: string,
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<ListedJenkinsJob[]>;
  /**
   * The newest builds of the jobs, for the graph's commits; `knownLastBuilds` skips jobs with no new build, and
   * `knownListings` matches a job's kept listing to new commits while its last build is the same.
   */
  fetchJenkinsGraphDataForSHAs: (
    jobs: JenkinsJobConfig[],
    username: string | undefined,
    token: string,
    shas: string[],
    opts?: {
      signal?: AbortSignal;
      buildLimit?: number;
      knownLastBuilds?: ReadonlyMap<string, number>;
      knownListings?: ReadonlyMap<string, JenkinsJobListing>;
      preferredBranches?: ReadonlySet<string>;
      /** The graph's commits: a build checking out several shows under its first of this repository. */
      repoCommits?: ReadonlySet<string>;
    },
  ) => Promise<JenkinsListedBuilds>;
  /** The builds of the jobs for some commits, with their details. */
  fetchJenkinsDataForSHAs: (
    jobs: JenkinsJobConfig[],
    username: string | undefined,
    token: string,
    shas: string[],
    opts?: {
      signal?: AbortSignal;
      buildLimit?: number;
      preferredBranches?: ReadonlySet<string>;
      repoCommits?: ReadonlySet<string>;
    },
  ) => Promise<JenkinsListedBuilds>;
  fetchJenkinsRunsForBuilds: (
    runs: JenkinsRun[],
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<{
    data: JenkinsRun[];
    /** The builds Jenkins no longer has (deleted while they ran). */
    gone: JenkinsRun[];
    error: string | null;
    failure?: ProviderFailure;
  }>;
  fetchJenkinsRunJobs: (
    run: JenkinsRun,
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<{ jobs: JenkinsJob[]; error: string | null; failure?: ProviderFailure }>;
  fetchJenkinsConsoleLog: (
    run: JenkinsRun,
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  /** A stage's first failed step and its own log, or null without the Pipeline REST API or a failed step. */
  fetchJenkinsFailedStep: (
    run: JenkinsRun,
    stageId: string,
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<JenkinsFailedStep | null>;
  /** The files a build archived. */
  fetchJenkinsArtifacts: (
    run: JenkinsRun,
    username: string | undefined,
    token: string,
    signal?: AbortSignal,
  ) => Promise<JenkinsArtifact[]>;
}

/** The cache: finished builds and their stages per commit, and console logs. */
export type JenkinsCachePort = LogCachePort<JenkinsCacheEntry>;

/**
 * What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment
 * variable. The terminal app's are in src/adapters/jenkins/adapters.ts.
 */
export interface JenkinsAdapters {
  api: JenkinsApiPort;
  cache: (maxEntries: ProviderCacheLimit) => JenkinsCachePort;
  token: TokenPort;
}

export interface JenkinsServicePorts {
  app: ProviderAppPort;
  api: JenkinsApiPort;
  cache: () => JenkinsCachePort;
  config: () => JenkinsProviderConfig;
  token: TokenPort;
  lifecycle: () => ProviderLifecycle;
  onDataChange: () => void;
}

/** A job's URL as Jenkins lists it and as it is configured, compared without the trailing slash. */

/** Whether every job knows its test report: one, or none (`null`). */
/** A run's jobs answered after the settings or the repository changed: no one's (core/ci/run-jobs.ts). */
const staleJobs = (): JenkinsJobFetchResult => ({ jobs: [], error: null, stale: true });

const reportsKnown = (jobs: readonly JenkinsJob[]) => jobs.every(job => job.tests !== undefined);

export function createJenkinsService(ports: JenkinsServicePorts) {
  const { app } = ports;
  const lifecycle = () => ports.lifecycle();

  const commitDataCache = new Map<string, JenkinsCommitData>();
  const jobsCache = new Map<string, JenkinsJobFetchResult>();
  const runCache = new Map<string, JenkinsRun>();
  const resolvedShas = new Set<string>();
  const queriedSHAs = new Set<string>();
  const lastBuildByJob = new Map<string, number>();
  /** Each job's builds as last listed: a commit new to the graph is matched to them while the job has no new build. */
  const listingByJob = new Map<string, JenkinsJobListing>();
  const auth = createAuthFreeze(ports.token, ports.config);
  let discoveryTruncated = false;
  let branchJobs = { shown: 0, total: 0 };

  const isAvailable = () => {
    const config = ports.config();
    return config.enabled && config.jobs.length > 0 && !!config.username?.trim() && ports.token.isSet(config);
  };

  const settledStatus = () =>
    discoveryTruncated
      ? providerWarning(JENKINS_BANNER.branchLimit(branchJobs.shown, branchJobs.total))
      : providerIdle();
  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => JENKINS_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));

  function rebuildCaches() {
    const allRuns = [...runCache.values()];
    const rebuilt = buildJenkinsCommitDataMap(allRuns, false);
    commitDataCache.clear();
    for (const sha of queriedSHAs) {
      const existing = rebuilt.get(sha) ?? { sha, runs: [], resolved: resolvedShas.has(sha) };
      existing.resolved = resolvedShas.has(sha);
      commitDataCache.set(sha, existing);
    }
    for (const [sha, data] of rebuilt) {
      data.resolved = resolvedShas.has(sha);
      commitDataCache.set(sha, data);
    }
    app.setBadges(buildJenkinsGraphBadges(allRuns));
    ports.onDataChange();
  }

  /**
   * After a discovery that read every job: the builds of a job Jenkins no longer lists go when they can't be right any
   * more. One still running can't finish, and a job no longer configured takes its builds along (the cache's too). A
   * finished build of a branch job under a configured project stays: its branch was merged and deleted, so Jenkins
   * stopped listing the job, but the build is still its commit's.
   */
  function dropUnlistedRuns(listedJobUrls: readonly string[], configured: readonly JenkinsJobConfig[]): void {
    const listed = new Set(listedJobUrls.map(withoutSlash));
    for (const [key, run] of runCache) {
      if (listed.has(withoutSlash(run.jobUrl))) continue;
      if (!isConfiguredJob(run.jobUrl, configured) || !isTerminalJenkinsRun(run)) runCache.delete(key);
    }
  }

  /**
   * Asks Jenkins about `shas`. Every fetch starts from the configured jobs, so a branch pushed since is found (one
   * request per multibranch project lists its branch jobs). Commits already asked about may skip the jobs whose last
   * build is unchanged and finished. New commits are matched to such a job's kept listing, as listing it again would
   * give the same; a `thorough` fetch (Reload) lists every job again.
   */
  async function fetchForSHAs(shas: string[], mode: "shallow" | "full", signal?: AbortSignal, thorough = false) {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    if (!lifecycle().isCurrent(epoch, repoPath)) return { firstError: null, failure: undefined, stale: true };
    const config = ports.config();
    if (shas.length === 0) return { firstError: null, failure: undefined };
    const token = await ports.token.get(config);
    if (!lifecycle().isCurrent(epoch, repoPath)) return { firstError: null, failure: undefined, stale: true };
    // A command that gave no token (not signed in): say so, and ask again on the next fetch.
    if (!token) return { firstError: missingToken(), failure: undefined };
    const jobs = config.jobs;
    const shortcuts = !thorough && shas.every(sha => queriedSHAs.has(sha));
    const repoCommits = new Set(app.graphRows().map(row => row.commit.hash.toLowerCase()));
    const result =
      mode === "shallow"
        ? await ports.api.fetchJenkinsGraphDataForSHAs(jobs, config.username, token, shas, {
            signal,
            buildLimit: config.fetchDepth,
            ...(shortcuts ? { knownLastBuilds: lastBuildByJob } : {}),
            ...(thorough ? {} : { knownListings: listingByJob }),
            preferredBranches: graphBranches(app.graphRows()),
            repoCommits,
          })
        : await ports.api.fetchJenkinsDataForSHAs(jobs, config.username, token, shas, {
            signal,
            buildLimit: config.fetchDepth,
            preferredBranches: graphBranches(app.graphRows()),
            repoCommits,
          });
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { firstError: null, failure: undefined, stale: true };
    if (result.error === null) {
      for (const sha of shas) {
        queriedSHAs.add(sha);
        if (mode === "full") resolvedShas.add(sha);
      }
    }
    if (result.discoveryComplete) {
      dropUnlistedRuns(result.jobUrls, config.jobs);
      for (const url of listingByJob.keys()) if (!result.jobUrls.includes(url)) listingByJob.delete(url);
    }
    discoveryTruncated = result.discoveryTruncated;
    branchJobs = result.branchJobs;
    for (const [url, number] of result.lastBuilds) lastBuildByJob.set(url, number);
    for (const [url, listing] of result.listings ?? []) listingByJob.set(url, listing);
    for (const run of result.data) runCache.set(`${run.id}:${run.headSha}`, run);
    rebuildCaches();
    // Like GitHub's and OpenShift's: a truncated discovery still caches the finished builds it read. The notice says
    // some branch jobs were not read, and each session asks again, so a build missing here is added later.
    await persistTerminalRuns(repoPath, shas, epoch);
    return { firstError: result.error, failure: result.failure, stale: false };
  }

  /**
   * Read cached commits from disk (no network). With `everyCached`, also the commits below the fetch depth that are
   * not in memory yet: the cache limit decides how many commits keep their builds, the fetch depth only how many
   * Jenkins is asked about. Those are peeked, not read, so showing them does not count as a use for eviction.
   */
  async function hydrateCachedCandidates(
    repoPath: string,
    shas: readonly string[],
    epoch: number,
    everyCached = false,
  ): Promise<void> {
    const loaded = await readCachedEntries({
      cache: ports.cache(),
      repoPath,
      shas,
      everyCached,
      isCurrent: () => lifecycle().isCurrent(epoch, repoPath),
    });
    if (!loaded) return;
    const targets = new Set(shas.map(sha => sha.toLowerCase()));
    const known = new Set([...runCache.values()].map(run => run.headSha.toLowerCase()));
    const entries = [
      ...loaded.read.map(({ entry }) => entry),
      ...loaded.peeked.filter(entry => !targets.has(entry.sha.toLowerCase()) && !known.has(entry.sha.toLowerCase())),
    ];
    let changed = false;
    const configured = ports.config().jobs;
    for (const entry of entries) {
      if (!entry) continue;
      // As the Dashboard reads the cache: a job no longer configured takes its builds along, also when discovery
      // was incomplete and they are not dropped after it.
      for (const run of entry.runs)
        if (isConfiguredJob(run.jobUrl, configured)) runCache.set(`${run.id}:${run.headSha}`, run);
      for (const [id, jobs] of Object.entries(entry.jobs ?? {}))
        if (!jobsCache.has(id)) jobsCache.set(id, { jobs, error: null });
      changed = true;
    }
    if (changed) rebuildCaches();
  }

  /** The finished builds of these commits, with the stages read for them, into the cache (one write for all). */
  async function persistTerminalRuns(repoPath: string, shas: readonly string[], epoch: number): Promise<void> {
    const isCurrent = () => lifecycle().isCurrent(epoch, repoPath);
    if (!isCurrent()) return;
    // The finished runs grouped by commit in one pass over the runs, each group in the runs' order.
    const finished = new Map<string, JenkinsRun[]>();
    for (const run of runCache.values()) {
      if (!isTerminalJenkinsRun(run)) continue;
      const sha = run.headSha.toLowerCase();
      const group = finished.get(sha);
      if (group) group.push(run);
      else finished.set(sha, [run]);
    }
    const items = shas
      .map(sha => ({ sha, incoming: finished.get(sha.toLowerCase()) ?? [] }))
      .filter(item => item.incoming.length > 0);
    if (items.length === 0) return;
    await ports.cache().mergeMany(
      repoPath,
      items,
      (sha, existing, incoming: JenkinsRun[]) => ({
        sha,
        runs: mergeJenkinsRuns(existing?.runs ?? [], incoming),
        jobs: mergeJenkinsJobs(
          existing?.jobs,
          jobsMapFromCache(
            jobsCache,
            incoming.map(run => run.id),
          ),
        ),
      }),
      isCurrent,
    );
  }

  // ── What the lifecycle runs ─────────────────────────────────────────────────────────────────────

  const reportUnavailable = (showStatus: boolean) => {
    if (!showStatus) return;
    const config = ports.config();
    if (config.jobs.length === 0) app.setStatus(providerUnavailable(JENKINS_BANNER.noJobs));
    else if (!config.username?.trim()) app.setStatus(providerUnavailable(JENKINS_BANNER.noUsername));
    else app.setStatus(providerUnavailable(missingToken()));
  };

  const onCancelledStatus = () => {
    if (app.status().kind === "loading") app.setStatus(settledStatus());
  };

  const runInitialFetch = async ({ signal, shas, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    if (showStatus) app.setStatus(providerLoading());
    const window = shas ?? collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const repoPath = app.repoPath();
    await hydrateCachedCandidates(repoPath, window, epoch, true);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    // An explicit retry asks again for every target, also when a fetch it waited behind just marked them queried.
    if (!retry && window.every(sha => queriedSHAs.has(sha))) {
      if (showStatus) app.setStatus(settledStatus());
      lifecycle().noteFetchStarted();
      return;
    }
    // A new commit lists every job's builds, and their numbers are kept as seen: they are matched to the whole window,
    // not only the new commits, so a newer build of a commit asked about before isn't skipped from then on.
    const { firstError, failure, stale } = await fetchForSHAs(window, "shallow", signal, retry);
    if (stale || !lifecycle().isCurrent(epoch, repoPath)) return;
    lifecycle().noteFetchStarted();
    auth.record(failure, firstError ?? null);
    // Reading only some branch jobs is a notice (its own banner), not a failure that delays the next refresh.
    lifecycle().noteFetchResult(!firstError);
    if (!firstError) app.noteSuccess();
    app.setStatus(firstError ? providerError(firstError) : settledStatus());
  };

  const runRefresh = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    const repoPath = app.repoPath();
    if (!auth.beginFetch(retry)) return;
    if (showStatus) app.setStatus(providerLoading());
    // The builds still running, asked about directly (its own badges: on the dashboard, the shown view's are none).
    const target = collectRunningSHAs(app.badges());
    const wanted = new Set(target.map(sha => sha.toLowerCase()));
    const runningRuns = [...runCache.values()].filter(
      run => wanted.has(run.headSha.toLowerCase()) && run.status === "running",
    );
    let runningError: string | null = null;
    let runningFailure: ProviderFailure | undefined;
    if (runningRuns.length > 0) {
      const config = ports.config();
      const token = await ports.token.get(config);
      if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
      // The command gave none: the fetch below says why, on an automatic refresh too, not loading forever.
      if (token) {
        const { data, gone, error, failure } = await ports.api.fetchJenkinsRunsForBuilds(
          runningRuns,
          config.username,
          token,
          signal,
        );
        if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
        for (const run of data) runCache.set(`${run.id}:${run.headSha}`, run);
        // A build deleted while it ran can't finish: asking for it again would fail on every refresh.
        for (const run of gone) runCache.delete(`${run.id}:${run.headSha}`);
        rebuildCaches();
        await persistTerminalRuns(repoPath, target, epoch);
        if (!lifecycle().isCurrent(epoch, repoPath)) return;
        runningError = error;
        runningFailure = failure;
      }
    }
    // Refused credentials stop here: every job asked below would be refused too.
    if (runningFailure === "auth") {
      lifecycle().noteRefreshSettled();
      auth.record(runningFailure, runningError);
      lifecycle().noteFetchResult(false);
      app.setStatus(providerError(runningError ?? missingToken()));
      return;
    }
    // Builds that started since: each job's last build is probed, and only the jobs with a new one are listed.
    const window = collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const { firstError, failure, stale } = await fetchForSHAs(window, "shallow", signal);
    if (stale || !lifecycle().isCurrent(epoch, repoPath)) return;
    lifecycle().noteRefreshSettled();
    // A refusal is what the banner says, also when a running build failed otherwise first.
    const error = (failure === "auth" ? firstError : null) ?? runningError ?? firstError ?? null;
    auth.record(failure === "auth" ? failure : runningFailure, error);
    lifecycle().noteFetchResult(!error);
    if (!error) app.noteSuccess();
    app.setStatus(error ? providerError(error) : settledStatus());
  };

  const onResetCaches = () => {
    commitDataCache.clear();
    jobsCache.clear();
    runCache.clear();
    resolvedShas.clear();
    queriedSHAs.clear();
    lastBuildByJob.clear();
    listingByJob.clear();
    auth.reset();
    discoveryTruncated = false;
    ports.onDataChange();
    app.setBadges(new Map());
    app.setStatus(providerIdle());
  };

  /** Manual Reload / Fetch: re-query the whole graph window (like GitHub), not only running builds. */
  const refreshWindow = () => refreshProviderWindow(app, lifecycle(), "jenkins", ports.config().fetchDepth);

  /** A build's stages and test report: from the cache once final, else asked of Jenkins. */
  async function fetchJobsForRun(run: JenkinsRun, signal?: AbortSignal): Promise<JenkinsJobFetchResult> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    // Only finished stages with a known test report are final; a cached snapshot with a running job or stage, or
    // without its report (not read, or cached before reports were), is fetched again.
    const cached = jobsCache.get(run.id);
    if (cached && jobsSettled(cached.jobs) && reportsKnown(cached.jobs)) return cached;
    if (!lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    // Frozen after an auth failure: no requests until Reload; say why instead of asking Jenkins again.
    if (auth.isFrozen()) return { jobs: [], error: auth.error() ?? JENKINS_BANNER.authFailed };
    const config = ports.config();
    const token = await ports.token.get(config);
    if (!lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    if (!token) return { jobs: [], error: missingToken() };
    const result = await lifecycle().runRequest(
      reqSignal => ports.api.fetchJenkinsRunJobs(run, config.username, token, reqSignal),
      signal,
    );
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return staleJobs();
    // An expired token here freezes automatic requests as the builds' own failure does, and says so.
    if (result.failure === "auth") {
      auth.record(result.failure, result.error);
      app.setStatus(providerError(result.error ?? JENKINS_BANNER.authFailed));
    }
    if (run.status === "completed" && result.error === null && jobsSettled(result.jobs) && reportsKnown(result.jobs)) {
      jobsCache.set(run.id, result);
      await persistTerminalRuns(repoPath, [run.headSha], epoch);
    }
    return result;
  }

  /**
   * A build's console log: a finished build's from the cache, else from Jenkins (and kept in the cache once finished).
   * Nothing stays in memory: a long log is read again from the cache when it opens again. Empty when the repository or
   * settings change meanwhile, or with `rejectStale` (a copy) rejected as aborted.
   */
  async function fetchRunLog(run: JenkinsRun, signal?: AbortSignal, rejectStale = false): Promise<string> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const stale = () => {
      if (rejectStale) throw abortError();
      return "";
    };
    if (!lifecycle().isCurrent(epoch, repoPath)) return stale();
    const disk = ports.cache();
    if (isTerminalJenkinsRun(run)) {
      const diskLog = await disk.readLog(repoPath, run.headSha, run.id).catch(() => null);
      if (!lifecycle().isCurrent(epoch, repoPath)) return stale();
      if (diskLog) return diskLog;
    }
    const log = await runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: missingToken,
      fallback: "",
      rejectStale,
      signal,
      run: (token, reqSignal) => ports.api.fetchJenkinsConsoleLog(run, ports.config().username, token, reqSignal),
    });
    if (run.status === "completed" && log && lifecycle().isCurrent(epoch, repoPath))
      await disk.writeLog(repoPath, run.headSha, run.id, log).catch(() => {});
    return log;
  }

  /** A stage's first failed step and its own log, asked of Jenkins each time (only a copy asks for it). */
  function fetchFailedStep(run: JenkinsRun, stageId: string, signal?: AbortSignal): Promise<JenkinsFailedStep | null> {
    return runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: missingToken,
      fallback: null,
      rejectStale: true,
      signal,
      run: (token, reqSignal) =>
        ports.api.fetchJenkinsFailedStep(run, stageId, ports.config().username, token, reqSignal),
    });
  }

  /** The files a build archived, asked of Jenkins each time (only a copy asks for them). */
  function fetchArtifacts(run: JenkinsRun, signal?: AbortSignal): Promise<JenkinsArtifact[]> {
    return runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: missingToken,
      fallback: [],
      rejectStale: true,
      signal,
      run: (token, reqSignal) => ports.api.fetchJenkinsArtifacts(run, ports.config().username, token, reqSignal),
    });
  }

  /** One commit's builds: from the cache, and with `force` (Reload commit) asked of Jenkins in full. */
  async function fetchCommitDataForSHA(sha: string, force = false): Promise<void> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    await hydrateCachedCandidates(repoPath, [sha], epoch);
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    // Turned off or not set up (a cached event on the dashboard can still offer Load commit): the cache only.
    if (!force || !isAvailable()) return;
    queriedSHAs.delete(sha);
    // Asked for, as Reload is: a token command that gave no token runs again (signed in since).
    auth.reset();
    ports.token.retry(ports.config());
    let firstError: string | null;
    let failure: ProviderFailure | undefined;
    try {
      const result = await lifecycle().trackFetch(() =>
        lifecycle().runRequest(signal => fetchForSHAs([sha], "full", signal)),
      );
      if (result.stale || !lifecycle().isCurrent(epoch, repoPath)) return;
      firstError = result.firstError ?? null;
      failure = result.failure;
    } catch (err) {
      if (!lifecycle().isCurrent(epoch, repoPath) || (err instanceof Error && err.name === "AbortError")) return;
      firstError = bannerOrFallback(err, JENKINS_BANNER.fetchFailed, "Jenkins");
      failure = failureOf(err);
    }
    auth.record(failure, firstError);
    if (firstError) {
      app.setStatus(providerError(firstError));
      return;
    }
    app.noteSuccess();
    if (app.status().kind === "error") app.setStatus(settledStatus());
  }

  return {
    /** A commit's builds, or null before any were read. Not reactive: the adapter makes it so. */
    getCommitData: (sha: string) => commitDataCache.get(sha) ?? null,
    /** Every build held for the open repository. Not reactive: the adapter makes it so. */
    heldEntries: () => [...commitDataCache.values()],
    queriedSHAs,
    isAvailable,
    reportUnavailable,
    onCancelledStatus,
    runInitialFetch,
    runRefresh,
    onResetCaches,
    refreshWindow,
    fetchJobsForRun,
    fetchRunLog,
    fetchFailedStep,
    fetchArtifacts,
    fetchCommitDataForSHA,
  };
}
