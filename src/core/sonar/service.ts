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
import { collectTopSHAs, EXACT_SHA } from "../sha-selection";
import type { TokenPort } from "../token";
import { SONAR_BANNER } from "./banner";
import { latestAnalyses, shownAnalysis, sonarBadgeCounts } from "./commit-data";
import { mergeSonarAnalyses, SONAR_CACHE_VERSION, type SonarCacheEntry } from "./merge";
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
import { isOnSonarServer, sonarBranchName, sonarProjectPage, sonarTime } from "./values";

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
  /** The pipeline's name for its build (`sonar.buildString`), when it sent one. */
  build?: string | null;
}

/** A scan in a project's queue. */
export interface SonarQueueTask {
  id: string;
  /** As Sonar names it; null for the main branch's (Sonar may name none) or a pull request's. */
  branch: string | null;
  /** A pull request's scan: no branch of the graph's. */
  pullRequest: boolean;
  submittedAt: string;
  /** When Sonar started processing it; null while it waits its turn. */
  startedAt: string | null;
}

/** What an analysis measured, and how its gate ended, as the measures' history has it. */
export interface SonarHistoryPoint {
  measures: SonarMeasures;
  /** Null when the history has no gate for it (a project without one). */
  gate: SonarGate | null;
}

/**
 * Sonar's API: the requests the service makes. Each throws on failure, a `ProviderAuthError` for refused credentials.
 */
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

/**
 * The cache: the analyses of each commit, and apart from them (read only when asked) each analysis's open issues as
 * read while it was its branch's newest. They go with their commit's entry.
 */
export interface SonarCachePort {
  read: (repoPath: string, sha: string) => Promise<SonarCacheEntry | null>;
  peekAll: (repoPath: string) => Promise<SonarCacheEntry[]>;
  readIssues: (repoPath: string, sha: string, analysis: string) => Promise<SonarIssues | null>;
  /** Kept only while the commit's entry is: an evicted commit's issues aren't written. */
  writeIssues: (repoPath: string, sha: string, analysis: string, issues: SonarIssues) => Promise<void>;
  mergeMany: <I>(
    repoPath: string,
    items: readonly { sha: string; incoming: readonly I[] }[],
    merge: (sha: string, existing: SonarCacheEntry | null, incoming: I[]) => SonarCacheEntry,
    isCurrent?: () => boolean,
  ) => Promise<number>;
}

/**
 * What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment
 * variable.
 */
export interface SonarAdapters {
  api: SonarApiPort;
  cache: (maxEntries: ProviderCacheLimit) => SonarCachePort;
  token: TokenPort;
}

export interface SonarServicePorts {
  app: ProviderAppPort;
  api: SonarApiPort;
  cache: () => SonarCachePort;
  config: () => SonarProviderConfig;
  token: TokenPort;
  lifecycle: () => ProviderLifecycle;
  onDataChange: () => void;
}

/** How many quality gates, branches, or branches' issues, are read at once. */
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

/** At most `size` of what it is given run at once, the rest waiting their turn: one limit shared by many callers. */
function limiter(size: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= size) await new Promise<void>(resolve => waiting.push(resolve));
    active++;
    try {
      return await work();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}
type Limit = ReturnType<typeof limiter>;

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
  /**
   * Each branch's newest analysis date when it was last read (`project\0branch`): an unchanged one isn't read again.
   */
  const branchRead = new Map<string, string | null>();
  /**
   * Every branch Sonar listed this session, shown or not, with its newest analysis's date (`project\0branch`), and the
   * projects listed: an analysis is its branch's newest when its date is that, and a branch Sonar no longer lists has
   * no newest.
   */
  const listedBranches = new Map<string, string | null>();
  const listedProjects = new Set<string>();
  /** Each analysis's issue read in flight (one at a time), and how many were started: a later one wins. */
  const reading = new Map<string, { promise: Promise<IssuesRead>; force: boolean }>();
  const readCount = new Map<string, number>();
  /**
   * Each analysis's open issues asked for this session, by its key, as read while it was its branch's newest (Sonar
   * keeps none for an older one). The cache keeps them apart from the analyses, so an analysis keeps them after a
   * newer one comes.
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
    return ports.token.isSet(config);
  };

  function rememberAuthError(error: string | null, failure: ProviderFailure | undefined): void {
    if (failure === "auth") {
      authFrozen = true;
      authError = error;
      // A command's token runs the command again on the Reload that ends the freeze: signed in again since.
      ports.token.refused(ports.config());
    }
  }
  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => SONAR_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));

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

  /**
   * One branch read whole: its new analyses, and its newest analysis's date and key (an unchanged one isn't read
   * again).
   */
  interface BranchRead {
    id: string;
    date: string | null;
    latest: string | null;
    fresh: SonarAnalysis[];
  }

  /**
   * What reading one project gave: each branch read whole is kept (a branch that failed is read again next time), and
   * a cancel drops it all.
   */
  interface ProjectRead {
    branches: BranchRead[];
    /** Its queue as Sonar says it now; null when the queue couldn't be read (the one held stays). */
    queue: SonarQueuedScan[] | null;
    /** Every branch Sonar listed, shown or not, with its newest analysis's date. */
    listed: { id: string; date: string | null }[];
    /** A branch's failure: the project's error, after what it read is kept. */
    failure: unknown;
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

  /** One branch's analyses in the fetch window that aren't held: each with its gate, measures and the one before. */
  async function readBranch(
    project: string,
    name: string,
    branch: SonarBranchInfo,
    branchName: string,
    server: string,
    token: string,
    gateLimit: Limit,
    signal?: AbortSignal,
  ): Promise<BranchRead> {
    const config = ports.config();
    const id = `${project}\0${branch.name}`;
    // One more than the window: the oldest in it has the one before it, for what changed since.
    const listed = await ports.api.analyses(server, token, project, branch.name, config.fetchDepth + 1, signal);
    const window = listed.slice(0, config.fetchDepth);
    const read: BranchRead = { id, date: branch.analysisDate, latest: listed[0]?.key ?? null, fresh: [] };
    // A held analysis without the build its pipeline named (kept before codepulse read it) gets it: it is saved again.
    for (const ref of window) {
      const held = analyses.get(ref.key);
      if (held && held.build === undefined && ref.build) read.fresh.push({ ...held, build: ref.build });
    }
    // Only an analysis of a whole commit hash maps to a commit (a scanner may pass a short one, or none).
    const wanted = window.filter(ref => ref.revision && EXACT_SHA.test(ref.revision) && !analyses.has(ref.key));
    if (wanted.length === 0) return read;
    const before = (ref: SonarAnalysisRef) => predecessor(project, branch.name, ref.date, listed);
    const oldest = wanted[wanted.length - 1] as SonarAnalysisRef;
    const from = before(oldest)?.date ?? oldest.date;
    const history = await ports.api.measures(server, token, project, branch.name, from, signal);
    // The gate's outcome is in the history; its conditions are read for the branch's newest analysis and a failed
    // one (what the tab and the tooltip show). Not for a passed one, nor for one the history says has no gate (a
    // project without one): without its point in the history, it is read to know.
    const needsConditions = (ref: SonarAnalysisRef) => {
      const point = history.get(ref.date);
      if (point && (point.gate === null || point.gate === "none")) return false;
      return ref.key === listed[0]?.key || point?.gate !== "passed";
    };
    // The fetch's one limit on gate requests, whatever branch asks.
    const gates = await Promise.all(
      wanted.map(ref =>
        needsConditions(ref) ? gateLimit(() => ports.api.gate(server, token, ref.key, signal)) : Promise.resolve(null),
      ),
    );
    wanted.forEach((ref, index) => {
      const point = history.get(ref.date);
      const previousRef = before(ref);
      const previous = previousRef
        ? (history.get(previousRef.date)?.measures ?? analyses.get(previousRef.key)?.measures)
        : undefined;
      read.fresh.push({
        key: ref.key,
        project,
        projectName: name,
        branch: branchName,
        sonarBranch: branch.name,
        sha: (ref.revision as string).toLowerCase(),
        date: ref.date,
        ...(ref.build ? { build: ref.build } : {}),
        gate: gates[index]?.gate ?? point?.gate ?? "none",
        conditions: gates[index]?.conditions ?? [],
        measures: point?.measures ?? EMPTY_MEASURES,
        ...(previous ? { previous } : {}),
        url: sonarProjectPage(server, project, branch.isMain ? null : branch.name),
      });
    });
    return read;
  }

  /** One project's branches the graph shows, and its main one: the analyses of each that has a new one. */
  async function readProject(
    project: SonarProjectConfig,
    server: string,
    token: string,
    thorough: boolean,
    gateLimit: Limit,
    signal?: AbortSignal,
  ): Promise<ProjectRead> {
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
    const read: ProjectRead = {
      branches: [],
      queue: null,
      listed: branches.map(branch => ({ id: `${project.key}\0${branch.name}`, date: branch.analysisDate })),
      failure: null,
    };
    const toRead = branches.filter(branch => {
      if (!branch.isMain && !shown.has(graphName(branch.name, shown))) return false;
      const id = `${project.key}\0${branch.name}`;
      return thorough || !branchRead.has(id) || branchRead.get(id) !== branch.analysisDate;
    });
    // A few branches at once; each one read whole is kept, a failed one is the project's error and the branches after
    // it wait for the next fetch (a server timing out isn't asked about every branch). A branch Sonar no longer has
    // (deleted since it was listed) is no failure: it isn't listed next time.
    for (let start = 0; start < toRead.length && !read.failure; start += PARALLEL_GATES) {
      const results = await Promise.all(
        toRead.slice(start, start + PARALLEL_GATES).map(branch =>
          readBranch(project.key, name, branch, graphName(branch.name, shown), server, token, gateLimit, signal).then(
            value => ({ value }),
            (error: unknown) => ({ error }),
          ),
        ),
      );
      for (const result of results) {
        if ("value" in result) read.branches.push(result.value);
        else {
          // A cancel drops it all; refused credentials are the fetch's failure.
          if (signal?.aborted || failureOf(result.error) === "auth") throw result.error;
          if (bannerOrFallback(result.error, SONAR_BANNER.fetchFailed, "Sonar") !== SONAR_BANNER.notFound)
            read.failure ??= result.error;
        }
      }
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
          ? [
              {
                id: task.id,
                project: project.key,
                projectName: name,
                branch,
                submittedAt: task.submittedAt,
                startedAt: task.startedAt,
                sha,
              },
            ]
          : [];
      });
    }
    return read;
  }

  /**
   * A project's failure as its banner, naming the project when it is that project's alone. Not found is the project's
   * key only when the project's own request (its branches) said so.
   */
  function projectError(err: unknown, project: string, ofProject: boolean): string {
    const message = bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar");
    if (message === SONAR_BANNER.forbidden) return SONAR_BANNER.projectForbidden(project);
    if (message === SONAR_BANNER.notFound && ofProject) return SONAR_BANNER.projectNotFound(project);
    return message;
  }

  /** The branches Sonar lists for a project now, shown or not: which analysis is each one's newest. */
  function noteListed(project: string, branches: readonly { id: string; date: string | null }[]): void {
    for (const id of [...listedBranches.keys()]) if (id.startsWith(`${project}\0`)) listedBranches.delete(id);
    for (const branch of branches) listedBranches.set(branch.id, branch.date);
    listedProjects.add(project);
  }

  /**
   * Asks Sonar about every project. `thorough` (Reload) reads every branch again, also one without a new analysis.
   * `partial`: a project's own failure while others answered, no reason to ask less often.
   */
  async function fetchProjects(
    signal?: AbortSignal,
    thorough = false,
  ): Promise<{ error: string | null; failure?: ProviderFailure; stale: boolean; partial?: boolean }> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const config = ports.config();
    const token = await ports.token.get(config);
    if (!lifecycle().isCurrent(epoch, repoPath)) return { error: null, failure: undefined, stale: true };
    // A command that gave no token (not signed in): say so, and ask again on the next fetch.
    if (!token) return { error: missingToken(), failure: undefined, stale: false };
    const reads: [string, ProjectRead][] = [];
    let error: string | null = null;
    let failure: ProviderFailure | undefined;
    // The first failure says what failed, unless refused credentials come after it: they stop every request, so they
    // are what the banner says.
    const fail = (err: unknown, project: string, ofProject: boolean) => {
      const auth = failureOf(err) === "auth";
      if (error !== null && !auth) return;
      error = auth ? bannerOrFallback(err, SONAR_BANNER.authFailed, "Sonar") : projectError(err, project, ofProject);
      failure = failureOf(err);
    };
    const gateLimit = limiter(PARALLEL_GATES);
    let unknownProjects = 0;
    for (const project of config.projects) {
      try {
        const read = await readProject(project, config.url, token, thorough, gateLimit, signal);
        reads.push([project.key, read]);
        if (read.failure) fail(read.failure, project.key, false);
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === "AbortError"))
          return { error: null, failure: undefined, stale: true };
        if (bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar") === SONAR_BANNER.notFound) unknownProjects++;
        fail(err, project.key, true);
        if (failureOf(err) === "auth") break;
      }
    }
    // Not one project Sonar knows: more likely the server's address (a path missing) than every key.
    if (unknownProjects > 0 && unknownProjects === config.projects.length && failure !== "auth")
      error = SONAR_BANNER.serverNotFound;
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { error: null, failure: undefined, stale: true };
    // What each project that answered gave, all at once: its analyses, the branches they were read from, its queue.
    const fresh = reads.flatMap(([, read]) => read.branches.flatMap(branch => branch.fresh));
    for (const analysis of fresh) analyses.set(analysis.key, analysis);
    for (const [project, read] of reads) {
      for (const branch of read.branches) branchRead.set(branch.id, branch.date);
      // Which branches Sonar has now: one it no longer lists has no newest analysis.
      noteListed(project, read.listed);
      if (read.queue) queuedByProject.set(project, read.queue);
    }
    // A project no longer configured takes its queue along.
    const configured = new Set(config.projects.map(project => project.key));
    for (const project of queuedByProject.keys()) if (!configured.has(project)) queuedByProject.delete(project);
    rebuild();
    await persist(repoPath, fresh, epoch);
    if (failure !== "auth") {
      const refused = await readNewestIssues(reads, config.url, token, epoch, signal);
      if (refused) {
        error = refused;
        failure = "auth";
      }
    }
    // Outlived by a reset or a cancel: it says nothing more.
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { error: null, failure: undefined, stale: true };
    // A project that answered: one with no failure, or a branch read whole. Only then is a failure partial.
    const answered = reads.some(([, read]) => read.failure === null || read.branches.length > 0);
    return { error, failure, stale: false, partial: error !== null && failure !== "auth" && answered };
  }

  /**
   * The open issues of each branch's newest analysis just read, unless held or kept: read while it is the newest, they
   * stay its own after a newer one comes (Sonar then has none of it). A failure here is no fetch's (the tab asks
   * again), but refused credentials are: they come back as the banner.
   */
  async function readNewestIssues(
    reads: readonly [string, ProjectRead][],
    server: string,
    token: string,
    epoch: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const repoPath = app.repoPath();
    const current = () => !signal?.aborted && lifecycle().isCurrent(epoch, repoPath);
    const candidates = reads.flatMap(([, read]) =>
      read.branches.flatMap(branch => {
        const analysis = branch.latest ? analyses.get(branch.latest) : undefined;
        return analysis && analysis.sonarBranch !== null && !issuesCache.has(analysis.key) ? [analysis] : [];
      }),
    );
    let refused: string | null = null;
    await inBatches(candidates, PARALLEL_GATES, async analysis => {
      if (refused || !current()) return;
      const kept = await ports.cache().readIssues(repoPath, analysis.sha, analysis.key);
      if (!current()) return;
      if (kept) {
        issuesCache.set(analysis.key, kept);
        return;
      }
      if (isNewest(analysis) !== true) return;
      const read = await readIssues(analysis, server, token, epoch, repoPath, signal, false);
      if (read.kind === "refused") refused = read.message;
    });
    return refused;
  }

  type IssuesRead =
    | { kind: "issues"; issues: SonarIssues }
    | { kind: "older" }
    | { kind: "stale" }
    | { kind: "refused"; message: string }
    | { kind: "failed"; message: string };

  /**
   * An analysis's issues from Sonar, kept only if it is still its branch's newest once they came: Sonar may have
   * finished a newer analysis meanwhile, and the branch's issues would be that one's. One read per analysis at a time
   * (a second asker shares it); a forced read starts anew, and an earlier read's answer never overwrites a later one's.
   * `stale`: cancelled, or outlived by a reset.
   */
  function readIssues(
    analysis: SonarAnalysis,
    server: string,
    token: string,
    epoch: number,
    repoPath: string,
    signal: AbortSignal | undefined,
    force: boolean,
  ): Promise<IssuesRead> {
    const key = analysis.key;
    const running = reading.get(key);
    if (running && (!force || running.force)) return running.promise;
    const number = (readCount.get(key) ?? 0) + 1;
    readCount.set(key, number);
    const current = () => !signal?.aborted && lifecycle().isCurrent(epoch, repoPath);
    const outcome = (err: unknown): IssuesRead => {
      if (!current() || (err instanceof Error && err.name === "AbortError")) return { kind: "stale" };
      if (failureOf(err) === "auth")
        return { kind: "refused", message: bannerOrFallback(err, SONAR_BANNER.authFailed, "Sonar") };
      return { kind: "failed", message: bannerOrFallback(err, SONAR_BANNER.issuesFailed, "Sonar") };
    };
    /** This read's own promise, once made: an answer that finds a later read compares with it. */
    const self: { promise?: Promise<IssuesRead> } = {};
    const promise = (async (): Promise<IssuesRead> => {
      let issues: SonarIssues;
      let branches: SonarBranchInfo[];
      try {
        issues = await ports.api.issues(server, token, analysis.project, analysis.sonarBranch as string, signal);
        if (!current()) return { kind: "stale" };
        branches = await ports.api.branches(server, token, analysis.project, signal);
      } catch (err) {
        return outcome(err);
      }
      if (!current()) return { kind: "stale" };
      noteListed(
        analysis.project,
        branches.map(branch => ({ id: `${analysis.project}\0${branch.name}`, date: branch.analysisDate })),
      );
      if (isNewest(analysis) !== true) return { kind: "older" };
      // A later read of the same analysis started meanwhile: its answer is the one kept.
      if (readCount.get(key) !== number) {
        const later = reading.get(key);
        if (later && later.promise !== self.promise) return later.promise;
        const held = issuesCache.get(key);
        return held ? { kind: "issues", issues: held } : { kind: "stale" };
      }
      issuesCache.set(key, issues);
      await ports.cache().writeIssues(repoPath, analysis.sha, key, issues);
      return { kind: "issues", issues };
    })();
    self.promise = promise;
    reading.set(key, { promise, force });
    void promise.finally(() => {
      if (reading.get(key)?.promise === promise) reading.delete(key);
    });
    return promise;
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
        version: SONAR_CACHE_VERSION,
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
    // Only this server's analyses of the projects configured: a project forgotten, or another server, stays out.
    const config = ports.config();
    const projects = new Set(config.projects.map(project => project.key));

    let changed = false;
    for (const entry of [...read, ...peeked]) {
      for (const analysis of entry?.analyses ?? []) {
        if (analyses.has(analysis.key) || !projects.has(analysis.project) || !isOnSonarServer(analysis.url, config.url))
          continue;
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
    else app.setStatus(providerUnavailable(missingToken()));
  };

  const onCancelledStatus = () => {
    if (app.status().kind === "loading") app.setStatus(providerIdle());
  };

  async function settle(
    run: () => Promise<{ error: string | null; failure?: ProviderFailure; stale: boolean; partial?: boolean }>,
  ) {
    const result = await run();
    if (result.stale) return;
    rememberAuthError(result.error, result.failure);
    // One project's failure while the others answered is said, but asks no less often.
    lifecycle().noteFetchResult(!result.error || !!result.partial);
    if (result.error) app.setStatus(providerError(result.error));
    else {
      app.noteSuccess();
      app.setStatus(providerIdle());
    }
  }

  const runInitialFetch = async ({ signal, shas, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (authFrozen && !retry) return;
    if (retry) {
      authFrozen = false;
      // Reload: a command that gave no token runs again (signed in since).
      ports.token.retry(ports.config());
    }
    if (showStatus) app.setStatus(providerLoading());
    const window = shas ?? collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const repoPath = app.repoPath();
    await hydrate(repoPath, window, epoch, true);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    lifecycle().noteFetchStarted();
    await settle(() => fetchProjects(signal, retry));
    if (lifecycle().isCurrent(epoch, repoPath)) for (const sha of window) queriedSHAs.add(sha);
  };

  const runRefresh = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (authFrozen && !retry) return;
    if (retry) {
      authFrozen = false;
      // Reload: a command that gave no token runs again (signed in since).
      ports.token.retry(ports.config());
    }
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
    reading.clear();
    readCount.clear();
    listedBranches.clear();
    listedProjects.clear();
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

  /**
   * One commit's analyses from the cache; with `force` (Reload commit) every branch is read again, through the fetch
   * queue as any fetch (one at a time, its status shown, credentials asked again).
   */
  async function fetchCommitDataForSHA(sha: string, force = false): Promise<void> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    await hydrate(repoPath, [sha], epoch);
    if (!force || !lifecycle().isCurrent(epoch, repoPath)) return;
    await lifecycle().fetchInitial(undefined, [sha], true, true);
  }

  /**
   * Whether the analysis is its branch's newest, as Sonar last listed the project's branches (every fetch, and after
   * each
   * issue read): its date is the branch's newest analysis's. Not when Sonar no longer lists the branch. Null before the
   * project was listed this session.
   */
  function isNewest(analysis: SonarAnalysis): boolean | null {
    if (analysis.sonarBranch === null) return false;
    if (!listedProjects.has(analysis.project)) return null;
    const date = listedBranches.get(`${analysis.project}\0${analysis.sonarBranch}`);
    return date !== null && date !== undefined && sonarTime(date) === sonarTime(analysis.date);
  }

  type IssuesResult =
    | { kind: "issues"; issues: SonarIssues }
    | { kind: "older" }
    | { kind: "unknown" }
    | { kind: "error"; message: string };

  /**
   * An analysis's open issues: as read while it was its branch's newest (this session, or kept in the cache), else read
   * now if it still is. Sonar keeps none of an older analysis, so one whose issues weren't read in time has none
   * (`older`). Before its project was listed this session, which one is newest isn't known (`unknown`): ask again once
   * it is. `force` (Reload commit) reads the newest analysis's again: triaged in Sonar meanwhile, they changed; if that
   * fails, the ones kept stay. A request cancelled, or answered after the repository or settings changed, gives
   * `unknown` and keeps nothing.
   */
  async function fetchIssues(analysis: SonarAnalysis, signal?: AbortSignal, force = false): Promise<IssuesResult> {
    const epoch = lifecycle().getEpoch();
    const repoPath = app.repoPath();
    const current = () => !signal?.aborted && lifecycle().isCurrent(epoch, repoPath);
    let held = issuesCache.get(analysis.key);
    if (!held) {
      held = (await ports.cache().readIssues(repoPath, analysis.sha, analysis.key)) ?? undefined;
      if (!current()) return { kind: "unknown" };
      if (held) issuesCache.set(analysis.key, held);
    }
    const newest = isNewest(analysis);
    if (held && !(force && newest === true)) return { kind: "issues", issues: held };
    const kept = (otherwise: IssuesResult): IssuesResult => (held ? { kind: "issues", issues: held } : otherwise);
    if (authFrozen) return kept({ kind: "error", message: authError ?? SONAR_BANNER.authFailed });
    if (newest === false) return kept({ kind: "older" });
    if (newest === null) return kept({ kind: "unknown" });
    const config = ports.config();
    const token = await ports.token.get(config);
    if (!token) return kept({ kind: "error", message: missingToken() });
    let read: IssuesRead;
    try {
      read = await lifecycle().runRequest(
        signal => readIssues(analysis, config.url, token, epoch, repoPath, signal, force),
        signal,
      );
    } catch {
      return { kind: "unknown" };
    }
    if (!current()) return { kind: "unknown" };
    switch (read.kind) {
      case "issues":
        return read;
      case "older":
        return kept({ kind: "older" });
      case "stale":
        return { kind: "unknown" };
      case "refused":
        // Refused credentials stop the automatic requests: the provider says so, not only this tab.
        rememberAuthError(read.message, "auth");
        app.setStatus(providerError(read.message));
        return kept({ kind: "error", message: read.message });
      case "failed":
        return kept({ kind: "error", message: read.message });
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
