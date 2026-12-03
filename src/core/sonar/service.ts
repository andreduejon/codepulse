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
import { shownAnalysis, sonarBadgeCounts } from "./commit-data";
import { mergeSonarAnalyses, type SonarCacheEntry } from "./merge";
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
import { sonarBranchName, sonarProjectPage } from "./values";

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
  /** As Sonar names it; null for a pull request's. */
  branch: string | null;
  submittedAt: string;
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
  /** What the branch's analyses since `from` measured, by each analysis's date. */
  measures: (
    server: string,
    token: string,
    project: string,
    branch: string,
    from: string,
    signal?: AbortSignal,
  ) => Promise<Map<string, SonarMeasures>>;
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

/** The cache: the analyses of each commit. */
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

/** How many quality gates are read at once. */
const PARALLEL_GATES = 4;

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
  let queued: SonarQueuedScan[] = [];
  const commitData = new Map<string, SonarCommitData>();
  /** Each branch's newest analysis date when it was last read (`project\0branch`): an unchanged one isn't read again. */
  const branchRead = new Map<string, string | null>();
  /** Each branch's newest analysis (`project\0branch`): only its issues can be read. */
  const latestOfBranch = new Map<string, string>();
  const issuesCache = new Map<string, SonarIssues>();
  /** Each project's name, asked once; its key when Sonar can't say. */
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
    for (const scan of queued) entry(scan.sha).queued.push(scan);
    const badges = new Map<string, GraphBadge>();
    for (const data of commitData.values()) {
      data.analyses.sort((a, b) => b.date.localeCompare(a.date));
      const newest = data.analyses[0];
      const failed = data.analyses.some(analysis => analysis.gate === "failed");
      const passed = data.analyses.some(analysis => analysis.gate === "passed");
      const waiting = data.queued.length > 0;
      const badge = failed ? "fail" : waiting ? "running" : passed ? "pass" : "unknown";
      badges.set(data.sha, {
        sha: data.sha,
        badge,
        passCount: data.analyses.filter(analysis => analysis.gate === "passed").length,
        failCount: data.analyses.filter(analysis => analysis.gate === "failed").length,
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

  /** One project's branches the graph shows, and its main one: the analyses of each that has a new one. */
  async function readProject(
    project: SonarProjectConfig,
    server: string,
    token: string,
    thorough: boolean,
    signal?: AbortSignal,
  ): Promise<{ fresh: SonarAnalysis[]; queue: SonarQueuedScan[] }> {
    const config = ports.config();
    if (!projectNames.has(project.key))
      projectNames.set(
        project.key,
        await ports.api.projectName(server, token, project.key, signal).catch(error => {
          // Refused credentials are the fetch's failure; any other leaves the key as its name.
          if (failureOf(error) === "auth" || signal?.aborted) throw error;
          return project.key;
        }),
      );
    const name = projectNames.get(project.key) ?? project.key;
    const [branches, tasks] = await Promise.all([
      ports.api.branches(server, token, project.key, signal),
      ports.api.queue(server, token, project.key, signal),
    ]);
    const shown = graphBranches(app.graphRows());
    const fresh: SonarAnalysis[] = [];
    for (const branch of branches) {
      const branchName = sonarBranchName(branch.name);
      if (!branch.isMain && !shown.has(branchName)) continue;
      const id = `${project.key}\0${branch.name}`;
      if (!thorough && branchRead.has(id) && branchRead.get(id) === branch.analysisDate) continue;
      const refs = await ports.api.analyses(server, token, project.key, branch.name, config.fetchDepth, signal);
      if (refs[0]) latestOfBranch.set(id, refs[0].key);
      const wanted = refs.filter(ref => ref.revision && !analyses.has(ref.key));
      if (wanted.length > 0) {
        // The measures of each new analysis and of the one before it (what changed since), in one request.
        const oldest = refs.indexOf(wanted[wanted.length - 1] as SonarAnalysisRef);
        const from = (refs[oldest + 1] ?? refs[oldest])?.date ?? wanted[0]?.date ?? "";
        const [measures, gates] = await Promise.all([
          ports.api.measures(server, token, project.key, branch.name, from, signal),
          inBatches(wanted, PARALLEL_GATES, ref => ports.api.gate(server, token, ref.key, signal)),
        ]);
        wanted.forEach((ref, index) => {
          const before = refs[refs.indexOf(ref) + 1];
          const previous = before ? measures.get(before.date) : undefined;
          fresh.push({
            key: ref.key,
            project: project.key,
            projectName: name,
            branch: branchName,
            sonarBranch: branch.name,
            sha: (ref.revision as string).toLowerCase(),
            date: ref.date,
            gate: gates[index]?.gate ?? "none",
            conditions: gates[index]?.conditions ?? [],
            measures: measures.get(ref.date) ?? EMPTY_MEASURES,
            ...(previous ? { previous } : {}),
            url: sonarProjectPage(server, project.key, branch.isMain ? null : branch.name),
          });
        });
      }
      branchRead.set(id, branch.analysisDate);
    }
    const analysed = new Set([...analyses.values(), ...fresh].map(analysis => analysis.sha));
    const queue = tasks.flatMap(task => {
      if (task.branch === null) return [];
      const branch = sonarBranchName(task.branch);
      const sha = queuedCommit(app.graphRows(), branch, task.submittedAt, analysed);
      return sha
        ? [{ id: task.id, project: project.key, projectName: name, branch, submittedAt: task.submittedAt, sha }]
        : [];
    });
    return { fresh, queue };
  }

  /** Asks Sonar about every project. `thorough` (Reload) reads every branch again, also one without a new analysis. */
  async function fetchProjects(signal?: AbortSignal, thorough = false) {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const config = ports.config();
    const token = ports.token(config.tokenEnvVar);
    if (!token) return { error: null, failure: undefined, stale: false };
    const fresh: SonarAnalysis[] = [];
    const queue: SonarQueuedScan[] = [];
    let error: string | null = null;
    let failure: ProviderFailure | undefined;
    for (const project of config.projects) {
      try {
        const read = await readProject(project, config.url, token, thorough, signal);
        fresh.push(...read.fresh);
        queue.push(...read.queue);
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === "AbortError"))
          return { error: null, failure: undefined, stale: true };
        error ??= bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar");
        failure ??= failureOf(err);
        if (failureOf(err) === "auth") break;
      }
    }
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { error: null, failure: undefined, stale: true };
    for (const analysis of fresh) analyses.set(analysis.key, analysis);
    // A failed project keeps the queue it had; the others' is as Sonar says now.
    if (!error) queued = queue;
    rebuild();
    await persist(repoPath, fresh, epoch);
    return { error, failure, stale: false };
  }

  /** New analyses into the cache, per commit (one write for all). */
  async function persist(repoPath: string, fresh: readonly SonarAnalysis[], epoch: number): Promise<void> {
    const isCurrent = () => lifecycle().isCurrent(epoch, repoPath);
    if (fresh.length === 0 || !isCurrent()) return;
    const bySha = new Map<string, SonarAnalysis[]>();
    for (const analysis of fresh) bySha.set(analysis.sha, [...(bySha.get(analysis.sha) ?? []), analysis]);
    await ports.cache().mergeMany(
      repoPath,
      [...bySha].map(([sha, incoming]) => ({ sha, incoming })),
      (sha, existing, incoming: SonarAnalysis[]) => ({
        sha,
        analyses: mergeSonarAnalyses(existing?.analyses ?? [], incoming),
      }),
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
    let changed = false;
    for (const entry of [...read, ...peeked]) {
      for (const analysis of entry?.analyses ?? []) {
        if (analyses.has(analysis.key)) continue;
        analyses.set(analysis.key, analysis);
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
    queued = [];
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
   * An analysis's open issues: Sonar keeps them only for a branch's newest analysis, so for an older one there are
   * none to read (`older`).
   */
  async function fetchIssues(
    analysis: SonarAnalysis,
    signal?: AbortSignal,
  ): Promise<{ kind: "issues"; issues: SonarIssues } | { kind: "older" } | { kind: "error"; message: string }> {
    if (analysis.sonarBranch === null) return { kind: "older" };
    if (latestOfBranch.get(`${analysis.project}\0${analysis.sonarBranch}`) !== analysis.key) return { kind: "older" };
    const cached = issuesCache.get(analysis.key);
    if (cached) return { kind: "issues", issues: cached };
    if (authFrozen) return { kind: "error", message: authError ?? SONAR_BANNER.authFailed };
    const config = ports.config();
    const token = ports.token(config.tokenEnvVar);
    if (!token) return { kind: "error", message: SONAR_BANNER.missingToken(config.tokenEnvVar) };
    try {
      const issues = await lifecycle().runRequest(
        signal => ports.api.issues(config.url, token, analysis.project, analysis.sonarBranch as string, signal),
        signal,
      );
      issuesCache.set(analysis.key, issues);
      return { kind: "issues", issues };
    } catch (err) {
      rememberAuthError(null, failureOf(err));
      return { kind: "error", message: bannerOrFallback(err, SONAR_BANNER.issuesFailed, "Sonar") };
    }
  }

  return {
    /** A commit's analyses and queued scans, or null when it has none. Not reactive: the adapter makes it so. */
    getCommitData: (sha: string) => commitData.get(sha.toLowerCase()) ?? commitData.get(sha) ?? null,
    /** Every analysis and queued scan held for the open repository. Not reactive: the adapter makes it so. */
    held: () => ({ analyses: [...analyses.values()], queued: [...queued] }),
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
