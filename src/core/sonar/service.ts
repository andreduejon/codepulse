/**
 * Sonar for one open repository, without any UI framework: which of its projects' branches to read, their analyses
 * with each one's quality gate and measures, the scans still waiting in Sonar's queue, what the cache keeps, a branch's
 * open issues, and the freeze after an authentication failure. When it fetches is the fetch lifecycle's
 * (core/fetch-lifecycle.ts).
 *
 * Sonar answers per branch, not per commit: each fetch lists the projects' branches, reads the analyses of a branch
 * the graph shows (and the main branch) when it has a new one, and maps each analysis to its commit by its revision.
 */

import { bannerOrFallback } from "../banner";
import type { ProviderFetchArgs } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { failureOf, type ProviderFailure } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderAppPort, ProviderLifecycle } from "../provider-ports";
import type { ProviderCacheLimit } from "../provider-settings";
import { providerError, providerIdle, providerLoading, providerUnavailable } from "../provider-status";
import { collectTopSHAs } from "../sha-selection";
import { SONAR_BANNER } from "./banner";
import { latestAnalyses, shownAnalysis, sonarBadgeCounts } from "./commit-data";
import { mergeSonarEntry, type SonarCacheEntry, type SonarCacheIncoming } from "./merge";
import { queuedCommit } from "./queue";
import type {
  SonarAnalysis,
  SonarCommitData,
  SonarCondition,
  SonarGate,
  SonarIssues,
  SonarMeasures,
  SonarProjectConfig,
  SonarProviderConfig,
  SonarQueuedScan,
} from "./types";
import { sonarBase, sonarBranchName, sonarProjectPage, sonarTime } from "./values";

/** A project's branch as Sonar lists it. */
export interface SonarBranchInfo {
  /** As Sonar names it (`feature%2Fx`). */
  name: string;
  isMain: boolean;
  /** Its newest analysis, ISO; null before any. */
  analysisDate: string | null;
}

/** An analysis as a branch's list has it: its commit, when known. */
export interface SonarAnalysisRef {
  key: string;
  date: string;
  revision: string | null;
}

/** A scan in a project's queue. */
export interface SonarQueueTask {
  id: string;
  /** As Sonar names it; null for the main branch's (Sonar may name none) or a pull request's. */
  branch: string | null;
  /** A pull request's scan: no branch of the graph's. */
  pullRequest: boolean;
  submittedAt: string;
}

/** What an analysis measured, and how its gate ended, as the measures' history has it. */
export interface SonarHistoryPoint {
  measures: SonarMeasures;
  /** Null when the history has no gate for it (a project without one). */
  gate: SonarGate | null;
}

/** Sonar's API: the requests the service makes. Each throws on failure, a `ProviderAuthError` for refused credentials. */
export interface SonarApiPort {
  branches: (server: string, token: string, project: string, signal?: AbortSignal) => Promise<SonarBranchInfo[]>;
  /** A branch's newest analyses, newest first. */
  analyses: (
    server: string,
    token: string,
    project: string,
    branch: string,
    count: number,
    signal?: AbortSignal,
  ) => Promise<SonarAnalysisRef[]>;
  gate: (
    server: string,
    token: string,
    analysis: string,
    signal?: AbortSignal,
  ) => Promise<{ gate: SonarGate; conditions: SonarCondition[] }>;
  /** What the branch's analyses since `from` measured and how their gates ended, by each analysis's date. */
  measures: (
    server: string,
    token: string,
    project: string,
    branch: string,
    from: string,
    signal?: AbortSignal,
  ) => Promise<Map<string, SonarHistoryPoint>>;
  /** The scans the project's queue holds, waiting or being processed. */
  queue: (server: string, token: string, project: string, signal?: AbortSignal) => Promise<SonarQueueTask[]>;
  /** A branch's open issues, worst first. */
  issues: (
    server: string,
    token: string,
    project: string,
    branch: string,
    signal?: AbortSignal,
  ) => Promise<SonarIssues>;
  /** A project's name as Sonar shows it (`e-ant:frontend`), for its rows. */
  projectName: (server: string, token: string, project: string, signal?: AbortSignal) => Promise<string>;
}

/** The cache: the analyses of each commit, and their issues as read while each was its branch's newest. */
export interface SonarCachePort {
  read: (repoPath: string, sha: string) => Promise<SonarCacheEntry | null>;
  peekAll: (repoPath: string) => Promise<SonarCacheEntry[]>;
  mergeMany: <I>(
    repoPath: string,
    items: readonly { sha: string; incoming: readonly I[] }[],
    merge: (sha: string, existing: SonarCacheEntry | null, incoming: I[]) => SonarCacheEntry,
    isCurrent?: () => boolean,
  ) => Promise<number>;
}

/** What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment variable. */
export interface SonarAdapters {
  api: SonarApiPort;
  cache: (maxEntries: ProviderCacheLimit) => SonarCachePort;
  token: (envVar: string) => string | null;
}

export interface SonarServicePorts {
  app: ProviderAppPort;
  api: SonarApiPort;
  cache: () => SonarCachePort;
  config: () => SonarProviderConfig;
  token: (envVar: string) => string | null;
  lifecycle: () => ProviderLifecycle;
  onDataChange: () => void;
}

/** How many quality gates, or branches' issues, are read at once. */
const PARALLEL_GATES = 4;

/**
 * A branch as the graph names it: Sonar's own name when the graph has that (a branch that is called `a%2Fb`), else
 * decoded (a Jenkins multibranch job passes `feature/x` as `feature%2Fx`).
 */
function graphName(name: string, shown: ReadonlySet<string>): string {
  return shown.has(name) ? name : sonarBranchName(name);
}

/** Branch names in the graph (local, and remote without the remote's name): their analyses are read. */
function graphBranches(rows: readonly GraphRow[]): Set<string> {
  const names = new Set<string>();
  for (const row of rows) {
    for (const ref of row.commit.refs) {
      if (ref.type === "branch") names.add(ref.name);
      else if (ref.type === "remote") names.add(ref.name.slice(ref.name.indexOf("/") + 1));
    }
  }
  return names;
}

/** Runs `work` on each item, `limit` at a time, in order. */
async function inBatches<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += limit)
    results.push(...(await Promise.all(items.slice(start, start + limit).map(work))));
  return results;
}

const EMPTY_MEASURES: SonarMeasures = { ratings: {}, coverage: null, duplication: null, issues: {} };

export function createSonarService(ports: SonarServicePorts) {
  const { app } = ports;
  const lifecycle = () => ports.lifecycle();

  /** Every analysis held, by its key. */
  const analyses = new Map<string, SonarAnalysis>();
  /** Each project's queue as Sonar last said it: a project that failed to answer keeps its own. */
  const queuedByProject = new Map<string, SonarQueuedScan[]>();
  const queued = () => [...queuedByProject.values()].flat();
  const commitData = new Map<string, SonarCommitData>();
  /** Each branch's newest analysis date when it was last read (`project\0branch`): an unchanged one isn't read again. */
  const branchRead = new Map<string, string | null>();
  /** Each branch's newest analysis (`project\0branch`): only its issues can be read. */
  const latestOfBranch = new Map<string, string>();
  /**
   * Each analysis's open issues, by its key, as read while it was its branch's newest (Sonar keeps none for an older
   * one): kept in the cache, so an analysis keeps them after a newer one comes.
   */
  const issuesCache = new Map<string, SonarIssues>();
  /** Each project's name, asked until Sonar says it; its key meanwhile. */
  const projectNames = new Map<string, string>();
  const queriedSHAs = new Set<string>();
  let authFrozen = false;
  let authError: string | null = null;

  const isAvailable = () => {
    const config = ports.config();
    if (!config.enabled || !config.url.trim() || config.projects.length === 0) return false;
    return ports.token(config.tokenEnvVar) !== null;
  };

  function rememberAuthError(error: string | null, failure: ProviderFailure | undefined): void {
    if (failure === "auth") {
      authFrozen = true;
      authError = error;
    }
  }

  function rebuild(): void {
    commitData.clear();
    const entry = (sha: string) => {
      const data = commitData.get(sha) ?? { sha, analyses: [], queued: [] };
      commitData.set(sha, data);
      return data;
    };
    for (const analysis of analyses.values()) entry(analysis.sha).analyses.push(analysis);
    for (const scan of queued()) entry(scan.sha).queued.push(scan);
    const badges = new Map<string, GraphBadge>();
    for (const data of commitData.values()) {
      data.analyses.sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
      const newest = data.analyses[0];
      // A commit analysed again counts as its newest analysis says, per project and branch: an earlier failure fixed.
      const latest = latestAnalyses(data.analyses);
      const failed = latest.some(analysis => analysis.gate === "failed");
      const passed = latest.some(analysis => analysis.gate === "passed");
      const waiting = data.queued.length > 0;
      const badge = failed ? "fail" : waiting ? "running" : passed ? "pass" : "unknown";
      badges.set(data.sha, {
        sha: data.sha,
        badge,
        passCount: latest.filter(analysis => analysis.gate === "passed").length,
        failCount: latest.filter(analysis => analysis.gate === "failed").length,
        runningCount: data.queued.length,
        latestRunAt: newest?.date ?? data.queued[0]?.submittedAt ?? "",
        latestStatus: badge,
        // What its badges count: the column is as wide as the widest row's.
        counts: sonarBadgeCounts(shownAnalysis(data)),
      });
    }
    app.setBadges(badges);
    ports.onDataChange();
  }

  /** What reading one project gave: kept only when the whole fetch is (a failure or a cancel drops it all). */
  interface ProjectRead {
    fresh: SonarAnalysis[];
    /** Its queue as Sonar says it now; null when the queue couldn't be read (the one held stays). */
    queue: SonarQueuedScan[] | null;
    /** Each branch read: its newest analysis date and key, so an unchanged branch isn't read again. */
    branches: { id: string; date: string | null; latest: string | null }[];
  }

  /** The analysis of this project's branch just before `date`: in what Sonar listed, or held from before. */
  function predecessor(
    project: string,
    sonarBranch: string,
    date: string,
    listed: readonly SonarAnalysisRef[],
  ): { key: string; date: string } | null {
    const time = sonarTime(date);
    const candidates = [
      ...listed.map(ref => ({ key: ref.key, date: ref.date })),
      ...[...analyses.values()]
        .filter(analysis => analysis.project === project && analysis.sonarBranch === sonarBranch)
        .map(analysis => ({ key: analysis.key, date: analysis.date })),
    ].filter(candidate => sonarTime(candidate.date) < time);
    return candidates.sort((a, b) => sonarTime(b.date) - sonarTime(a.date))[0] ?? null;
  }

  /** One project's branches the graph shows, and its main one: the analyses of each that has a new one. */
  async function readProject(
    project: SonarProjectConfig,
    server: string,
    token: string,
    thorough: boolean,
    signal?: AbortSignal,
  ): Promise<ProjectRead> {
    const config = ports.config();
    if (!projectNames.has(project.key)) {
      // Refused credentials are the fetch's failure; any other leaves the key as its name, asked again next time.
      const name = await ports.api.projectName(server, token, project.key, signal).catch(error => {
        if (failureOf(error) === "auth" || signal?.aborted) throw error;
        return null;
      });
      if (name) projectNames.set(project.key, name);
    }
    const name = projectNames.get(project.key) ?? project.key;
    const [branches, tasks] = await Promise.all([
      ports.api.branches(server, token, project.key, signal),
      // The queue is extra: a project whose queue the token may not see still has its analyses.
      ports.api.queue(server, token, project.key, signal).catch(error => {
        if (failureOf(error) === "auth" || signal?.aborted) throw error;
        return null;
      }),
    ]);
    const shown = graphBranches(app.graphRows());
    const read: ProjectRead = { fresh: [], queue: null, branches: [] };
    for (const branch of branches) {
      const branchName = graphName(branch.name, shown);
      if (!branch.isMain && !shown.has(branchName)) continue;
      const id = `${project.key}\0${branch.name}`;
      if (!thorough && branchRead.has(id) && branchRead.get(id) === branch.analysisDate) continue;
      // One more than the window: the oldest in it has the one before it, for what changed since.
      const listed = await ports.api.analyses(server, token, project.key, branch.name, config.fetchDepth + 1, signal);
      const window = listed.slice(0, config.fetchDepth);
      read.branches.push({ id, date: branch.analysisDate, latest: listed[0]?.key ?? null });
      const wanted = window.filter(ref => ref.revision && !analyses.has(ref.key));
      if (wanted.length === 0) continue;
      const before = (ref: SonarAnalysisRef) => predecessor(project.key, branch.name, ref.date, listed);
      const oldest = wanted[wanted.length - 1] as SonarAnalysisRef;
      const from = before(oldest)?.date ?? oldest.date;
      const history = await ports.api.measures(server, token, project.key, branch.name, from, signal);
      // The gate's outcome is in the history; its conditions are read for the branch's newest analysis and a failed
      // one (what the tab and the tooltip show), not for every passed one.
      const needsConditions = (ref: SonarAnalysisRef) =>
        ref.key === listed[0]?.key || history.get(ref.date)?.gate !== "passed";
      const gates = await inBatches(wanted, PARALLEL_GATES, ref =>
        needsConditions(ref) ? ports.api.gate(server, token, ref.key, signal) : Promise.resolve(null),
      );
      wanted.forEach((ref, index) => {
        const point = history.get(ref.date);
        const previousRef = before(ref);
        const previous = previousRef
          ? (history.get(previousRef.date)?.measures ?? analyses.get(previousRef.key)?.measures)
          : undefined;
        read.fresh.push({
          key: ref.key,
          project: project.key,
          projectName: name,
          branch: branchName,
          sonarBranch: branch.name,
          sha: (ref.revision as string).toLowerCase(),
          date: ref.date,
          gate: gates[index]?.gate ?? point?.gate ?? "none",
          conditions: gates[index]?.conditions ?? [],
          measures: point?.measures ?? EMPTY_MEASURES,
          ...(previous ? { previous } : {}),
          url: sonarProjectPage(server, project.key, branch.isMain ? null : branch.name),
        });
      });
    }
    if (tasks) {
      const main = branches.find(branch => branch.isMain)?.name ?? null;
      read.queue = tasks.flatMap(task => {
        // A pull request's scan is of no branch the graph has.
        const sonarBranch = task.pullRequest ? null : (task.branch ?? main);
        if (sonarBranch === null) return [];
        const branch = graphName(sonarBranch, shown);
        const sha = queuedCommit(app.graphRows(), branch, task.submittedAt);
        return sha
          ? [{ id: task.id, project: project.key, projectName: name, branch, submittedAt: task.submittedAt, sha }]
          : [];
      });
    }
    return read;
  }

  /** Asks Sonar about every project. `thorough` (Reload) reads every branch again, also one without a new analysis. */
  async function fetchProjects(signal?: AbortSignal, thorough = false) {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const config = ports.config();
    const token = ports.token(config.tokenEnvVar);
    if (!token) return { error: null, failure: undefined, stale: false };
    const reads: [string, ProjectRead][] = [];
    let error: string | null = null;
    let failure: ProviderFailure | undefined;
    for (const project of config.projects) {
      try {
        reads.push([project.key, await readProject(project, config.url, token, thorough, signal)]);
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === "AbortError"))
          return { error: null, failure: undefined, stale: true };
        const message = bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar");
        // A project the token may not see is that project's failure, named.
        error ??= message === SONAR_BANNER.forbidden ? SONAR_BANNER.projectForbidden(project.key) : message;
        failure ??= failureOf(err);
        if (failureOf(err) === "auth") break;
      }
    }
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { error: null, failure: undefined, stale: true };
    // What each project that answered gave, all at once: its analyses, the branches they were read from, its queue.
    const fresh = reads.flatMap(([, read]) => read.fresh);
    for (const analysis of fresh) analyses.set(analysis.key, analysis);
    for (const [project, read] of reads) {
      for (const branch of read.branches) {
        branchRead.set(branch.id, branch.date);
        if (branch.latest) latestOfBranch.set(branch.id, branch.latest);
      }
      if (read.queue) queuedByProject.set(project, read.queue);
    }
    // A project no longer configured takes its queue along.
    const configured = new Set(config.projects.map(project => project.key));
    for (const project of queuedByProject.keys()) if (!configured.has(project)) queuedByProject.delete(project);
    rebuild();
    await persist(
      repoPath,
      fresh.map(analysis => ({ sha: analysis.sha, item: { analysis } })),
      epoch,
    );
    await readNewestIssues(reads, config.url, token, epoch, signal);
    return { error, failure, stale: false };
  }

  /**
   * The open issues of each branch's newest analysis just read, unless held: read while it is the newest, they stay
   * its own after a newer one comes (Sonar then has none of it). A failure here is no fetch's: the tab asks again.
   */
  async function readNewestIssues(
    reads: readonly [string, ProjectRead][],
    server: string,
    token: string,
    epoch: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const repoPath = app.repoPath();
    const newest = reads
      .flatMap(([, read]) => read.branches.map(branch => (branch.latest ? analyses.get(branch.latest) : undefined)))
      .filter((analysis): analysis is SonarAnalysis => !!analysis && !issuesCache.has(analysis.key));
    const read = await inBatches(newest, PARALLEL_GATES, async analysis => {
      if (signal?.aborted || authFrozen || analysis.sonarBranch === null) return null;
      const issues = await ports.api
        .issues(server, token, analysis.project, analysis.sonarBranch, signal)
        .catch(() => null);
      return issues ? { analysis, issues } : null;
    });
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    const kept = read.filter(item => item !== null);
    for (const { analysis, issues } of kept) issuesCache.set(analysis.key, issues);
    await persist(
      repoPath,
      kept.map(({ analysis, issues }) => ({ sha: analysis.sha, item: { issuesOf: analysis.key, issues } })),
      epoch,
    );
  }

  /** New analyses, or an analysis's issues, into the cache, per commit (one write for all). */
  async function persist(
    repoPath: string,
    items: readonly { sha: string; item: SonarCacheIncoming }[],
    epoch: number,
  ): Promise<void> {
    const isCurrent = () => lifecycle().isCurrent(epoch, repoPath);
    if (items.length === 0 || !isCurrent()) return;
    const bySha = new Map<string, SonarCacheIncoming[]>();
    for (const { sha, item } of items) bySha.set(sha, [...(bySha.get(sha) ?? []), item]);
    await ports.cache().mergeMany(
      repoPath,
      [...bySha].map(([sha, incoming]) => ({ sha, incoming })),
      mergeSonarEntry,
      isCurrent,
    );
  }

  /** The cached analyses of these commits, and with `everyCached` every other one the cache holds (peeked). */
  async function hydrate(repoPath: string, shas: readonly string[], epoch: number, everyCached = false): Promise<void> {
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    const disk = ports.cache();
    const [read, peeked] = await Promise.all([
      Promise.all(shas.map(sha => disk.read(repoPath, sha))),
      everyCached ? disk.peekAll(repoPath) : Promise.resolve([]),
    ]);
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    // Only this server's analyses of the projects configured: a project forgotten, or another server, stays out.
    const config = ports.config();
    const projects = new Set(config.projects.map(project => project.key));
    const server = sonarBase(config.url);
    let changed = false;
    for (const entry of [...read, ...peeked]) {
      for (const analysis of entry?.analyses ?? []) {
        if (analyses.has(analysis.key) || !projects.has(analysis.project) || !analysis.url.startsWith(`${server}/`))
          continue;
        analyses.set(analysis.key, analysis);
        const issues = entry?.issues?.[analysis.key];
        if (issues && !issuesCache.has(analysis.key)) issuesCache.set(analysis.key, issues);
        changed = true;
      }
    }
    if (changed) rebuild();
  }

  // ── What the lifecycle runs ─────────────────────────────────────────────────────────────────────

  const reportUnavailable = (showStatus: boolean) => {
    if (!showStatus) return;
    const config = ports.config();
    if (!config.url.trim()) app.setStatus(providerUnavailable(SONAR_BANNER.noUrl));
    else if (config.projects.length === 0) app.setStatus(providerUnavailable(SONAR_BANNER.noProjects));
    else app.setStatus(providerUnavailable(SONAR_BANNER.missingToken(config.tokenEnvVar)));
  };

  const onCancelledStatus = () => {
    if (app.status().kind === "loading") app.setStatus(providerIdle());
  };

  async function settle(run: () => Promise<{ error: string | null; failure?: ProviderFailure; stale: boolean }>) {
    const result = await run();
    if (result.stale) return;
    rememberAuthError(result.error, result.failure);
    lifecycle().noteFetchResult(!result.error);
    if (result.error) app.setStatus(providerError(result.error));
    else {
      app.noteSuccess();
      app.setStatus(providerIdle());
    }
  }

  const runInitialFetch = async ({ signal, shas, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (authFrozen && !retry) return;
    if (retry) authFrozen = false;
    if (showStatus) app.setStatus(providerLoading());
    const window = shas ?? collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const repoPath = app.repoPath();
    await hydrate(repoPath, window, epoch, true);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    lifecycle().noteFetchStarted();
    await settle(() => fetchProjects(signal, retry));
    for (const sha of window) queriedSHAs.add(sha);
  };

  const runRefresh = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (authFrozen && !retry) return;
    if (retry) authFrozen = false;
    if (showStatus) app.setStatus(providerLoading());
    const repoPath = app.repoPath();
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    await settle(() => fetchProjects(signal, retry));
    lifecycle().noteRefreshSettled();
  };

  const onResetCaches = () => {
    analyses.clear();
    queuedByProject.clear();
    commitData.clear();
    branchRead.clear();
    latestOfBranch.clear();
    issuesCache.clear();
    projectNames.clear();
    queriedSHAs.clear();
    authFrozen = false;
    authError = null;
    ports.onDataChange();
    app.setBadges(new Map());
    app.setStatus(providerIdle());
  };

  // ── What the app asks ───────────────────────────────────────────────────────────────────────────

  /** Reload: every branch read again. */
  async function refreshWindow(): Promise<void> {
    if (app.suspended()) return;
    branchRead.clear();
    const window = collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    await lifecycle().fetchInitial(undefined, window, true, true);
    if (app.view() === "sonar") lifecycle().startAutoRefresh();
  }

  /** One commit's analyses from the cache; with `force` (Reload commit) every branch is read again. */
  async function fetchCommitDataForSHA(sha: string, force = false): Promise<void> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    await hydrate(repoPath, [sha], epoch);
    if (!force || !isAvailable() || !lifecycle().isCurrent(epoch, repoPath)) return;
    authFrozen = false;
    try {
      await lifecycle().trackFetch(() => lifecycle().runRequest(signal => settle(() => fetchProjects(signal, true))));
    } catch (err) {
      if (!lifecycle().isCurrent(epoch, repoPath) || (err instanceof Error && err.name === "AbortError")) return;
      app.setStatus(providerError(bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar")));
    }
  }

  /**
   * An analysis's open issues: as read while it was its branch's newest (held, and kept in the cache), else read now if
   * it still is. Sonar keeps none of an older analysis, so one whose issues weren't read in time has none (`older`).
   * Before its branch was read this session, which one is newest isn't known (`unknown`): ask again once it is.
   * `force` (Reload commit) reads the newest analysis's again: triaged in Sonar meanwhile, they changed.
   */
  async function fetchIssues(
    analysis: SonarAnalysis,
    signal?: AbortSignal,
    force = false,
  ): Promise<
    | { kind: "issues"; issues: SonarIssues }
    | { kind: "older" }
    | { kind: "unknown" }
    | { kind: "error"; message: string }
  > {
    const cached = issuesCache.get(analysis.key);
    const latest =
      analysis.sonarBranch === null ? null : latestOfBranch.get(`${analysis.project}\0${analysis.sonarBranch}`);
    if (cached && !(force && latest === analysis.key)) return { kind: "issues", issues: cached };
    if (latest === null) return { kind: "older" };
    if (latest === undefined) return { kind: "unknown" };
    if (latest !== analysis.key) return { kind: "older" };
    if (authFrozen) return { kind: "error", message: authError ?? SONAR_BANNER.authFailed };
    const epoch = lifecycle().getEpoch();
    const config = ports.config();
    const token = ports.token(config.tokenEnvVar);
    if (!token) return { kind: "error", message: SONAR_BANNER.missingToken(config.tokenEnvVar) };
    try {
      const issues = await lifecycle().runRequest(
        signal => ports.api.issues(config.url, token, analysis.project, analysis.sonarBranch as string, signal),
        signal,
      );
      issuesCache.set(analysis.key, issues);
      await persist(app.repoPath(), [{ sha: analysis.sha, item: { issuesOf: analysis.key, issues } }], epoch);
      return { kind: "issues", issues };
    } catch (err) {
      const message = bannerOrFallback(err, SONAR_BANNER.issuesFailed, "Sonar");
      // Refused credentials stop the automatic requests: the provider says so, not only this tab.
      if (failureOf(err) === "auth") {
        rememberAuthError(message, "auth");
        app.setStatus(providerError(message));
      }
      return { kind: "error", message };
    }
  }

  return {
    /** A commit's analyses and queued scans, or null when it has none. Not reactive: the adapter makes it so. */
    getCommitData: (sha: string) => commitData.get(sha.toLowerCase()) ?? commitData.get(sha) ?? null,
    /** Every analysis and queued scan held for the open repository. Not reactive: the adapter makes it so. */
    held: () => ({ analyses: [...analyses.values()], queued: queued() }),
    queriedSHAs,
    isAvailable,
    reportUnavailable,
    onCancelledStatus,
    runInitialFetch,
    runRefresh,
    onResetCaches,
    refreshWindow,
    fetchCommitDataForSHA,
    fetchIssues,
  };
}

export type SonarService = ReturnType<typeof createSonarService>;
