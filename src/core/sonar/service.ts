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
import {
  createAuthFreeze,
  graphBranches,
  readCachedEntries,
  refreshProviderWindow,
  type ShaCachePort,
} from "../polling-service";
import { failureOf, type ProviderFailure } from "../provider-failure";
import type { ProviderAppPort, ProviderLifecycle } from "../provider-ports";
import type { ProviderCacheLimit } from "../provider-settings";
import { providerError, providerIdle, providerLoading, providerUnavailable } from "../provider-status";
import { collectTopSHAs, EXACT_SHA } from "../sha-selection";
import type { TokenPort } from "../token";
import { SONAR_BANNER } from "./banner";
import { mergeSonarAnalyses, SONAR_CACHE_VERSION, type SonarCacheEntry } from "./merge";
import { queuedCommit } from "./queue";
import { type BranchRead, createSonarStore } from "./store";
import type {
  SonarAnalysis,
  SonarCondition,
  SonarGate,
  SonarIssues,
  SonarMeasures,
  SonarProjectConfig,
  SonarProviderConfig,
  SonarQueuedScan,
} from "./types";
import { isOnSonarServer, sonarBranchName, sonarProjectPage } from "./values";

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
  /** The projects whose name or key holds the text, for the setup's list. */
  searchProjects: (
    server: string,
    token: string,
    text: string,
    signal?: AbortSignal,
  ) => Promise<{ key: string; name: string }[]>;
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
export interface SonarCachePort extends ShaCachePort<SonarCacheEntry> {
  readIssues: (repoPath: string, sha: string, analysis: string) => Promise<SonarIssues | null>;
  /** Kept only while the commit's entry is: an evicted commit's issues aren't written. Whether they were. */
  writeIssues: (repoPath: string, sha: string, analysis: string, issues: SonarIssues) => Promise<boolean>;
}

/**
 * What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment
 * variable.
 */
export interface SonarAdapters {
  api: SonarApiPort;
  /** The repository's files a project key is written in, read for the setup's list. */
  keyFiles: (repoPath: string) => { name: string; text: string }[];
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

/** How many quality gates, branches, branches' issues, or projects, are read at once. */
const PARALLEL_GATES = 4;

/**
 * A branch as the graph names it: Sonar's own name when the graph has that (a branch that is called `a%2Fb`), else
 * decoded (a Jenkins multibranch job passes `feature/x` as `feature%2Fx`).
 */
function graphName(name: string, shown: ReadonlySet<string>): string {
  return shown.has(name) ? name : sonarBranchName(name);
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

  /** Each analysis's issue read in flight (one at a time), and how many were started: a later one wins. */
  const reading = new Map<
    string,
    { promise: Promise<IssuesRead>; force: boolean; join: (asker: AbortSignal | undefined) => void }
  >();
  const readCount = new Map<string, number>();
  const store = createSonarStore();
  const queriedSHAs = new Set<string>();
  const auth = createAuthFreeze(ports.token, ports.config);

  const isAvailable = () => {
    const config = ports.config();
    if (!config.enabled || !config.url.trim() || config.projects.length === 0) return false;
    return ports.token.isSet(config);
  };

  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => SONAR_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));

  /** Each commit's analyses and badge again, from what the store holds: told to the app. */
  function rebuild(): void {
    app.setBadges(store.rebuild());
    ports.onDataChange();
  }

  /**
   * What reading one project gave: each branch read whole is kept (a branch that failed is read again next time), and
   * a cancel drops it all.
   */
  interface ProjectRead {
    /** Its name, when Sonar said it in this read. */
    name?: string;
    branches: BranchRead[];
    /** Its queue as Sonar says it now; null when the queue couldn't be read (the one held stays). */
    queue: SonarQueuedScan[] | null;
    /** Every branch Sonar listed, shown or not, with its newest analysis's date. */
    listed: { id: string; date: string | null }[];
    /** A branch's failure: the project's error, after what it read is kept. */
    failure: unknown;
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
      const held = store.analyses.get(ref.key);
      if (held && held.build === undefined && ref.build) read.fresh.push({ ...held, build: ref.build });
    }
    // Only an analysis of a whole commit hash maps to a commit (a scanner may pass a short one, or none).
    const wanted = window.filter(ref => ref.revision && EXACT_SHA.test(ref.revision) && !store.analyses.has(ref.key));
    if (wanted.length === 0) return read;
    const before = (ref: SonarAnalysisRef) => store.predecessor(project, branch.name, ref.date, listed);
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
    // The fetch's one limit on gate requests, whatever branch asks. An analysis Sonar no longer has (deleted since it
    // was listed) is left out, not the branch.
    const gates = await Promise.all(
      wanted.map(ref =>
        needsConditions(ref)
          ? gateLimit(() =>
              ports.api.gate(server, token, ref.key, signal).catch((error: unknown) => {
                if (
                  signal?.aborted ||
                  bannerOrFallback(error, SONAR_BANNER.fetchFailed, "Sonar") !== SONAR_BANNER.notFound
                )
                  throw error;
                return "gone" as const;
              }),
            )
          : Promise.resolve(null),
      ),
    );
    wanted.forEach((ref, index) => {
      const gate = gates[index];
      if (gate === "gone") return;
      const point = history.get(ref.date);
      const previousRef = before(ref);
      const previous = previousRef
        ? (history.get(previousRef.date)?.measures ?? store.analyses.get(previousRef.key)?.measures)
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
        gate: gate?.gate ?? point?.gate ?? "none",
        conditions: gate?.conditions ?? [],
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
    limits: { branches: Limit; gates: Limit },
    signal?: AbortSignal,
  ): Promise<ProjectRead> {
    // Its branches and queue beside its name; the name's failure, waited for first, is still the one that counts.
    const listing = Promise.all([
      ports.api.branches(server, token, project.key, signal),
      // The queue is extra: a project whose queue the token may not see still has its analyses.
      ports.api.queue(server, token, project.key, signal).catch(error => {
        if (failureOf(error) === "auth" || signal?.aborted) throw error;
        return null;
      }),
    ]);
    listing.catch(() => {});
    // Refused credentials are the fetch's failure; any other leaves the key as its name, asked again next time. Kept
    // with the rest of what the project gave, once the fetch is still current.
    const asked = store.projectNames.has(project.key)
      ? null
      : await ports.api.projectName(server, token, project.key, signal).catch(error => {
          if (failureOf(error) === "auth" || signal?.aborted) throw error;
          return null;
        });
    const name = asked ?? store.projectNames.get(project.key) ?? project.key;
    const [branches, tasks] = await listing;
    const shown = graphBranches(app.graphRows());
    const read: ProjectRead = {
      ...(asked ? { name: asked } : {}),
      branches: [],
      queue: null,
      listed: branches.map(branch => ({ id: `${project.key}\0${branch.name}`, date: branch.analysisDate })),
      failure: null,
    };
    const toRead = branches.filter(branch => {
      if (!branch.isMain && !shown.has(graphName(branch.name, shown))) return false;
      const id = `${project.key}\0${branch.name}`;
      return thorough || !store.branchRead.has(id) || store.branchRead.get(id) !== branch.analysisDate;
    });
    // A few branches at once, of every project; each one read whole is kept, a failed one is the project's error and
    // its branches not yet started wait for the next fetch (a server timing out isn't asked about every branch). A
    // branch Sonar no longer has (deleted since it was listed) is no failure: it isn't listed next time.
    let failed = false;
    const results = await Promise.all(
      toRead.map(branch =>
        limits.branches(async () =>
          failed
            ? null
            : readBranch(
                project.key,
                name,
                branch,
                graphName(branch.name, shown),
                server,
                token,
                limits.gates,
                signal,
              ).then(
                value => ({ value }),
                (error: unknown) => {
                  failed ||= bannerOrFallback(error, SONAR_BANNER.fetchFailed, "Sonar") !== SONAR_BANNER.notFound;
                  return { error };
                },
              ),
        ),
      ),
    );
    for (const result of results) {
      if (!result) continue;
      if ("value" in result) read.branches.push(result.value);
      else {
        // A cancel drops it all; refused credentials are the fetch's failure.
        if (signal?.aborted || failureOf(result.error) === "auth") throw result.error;
        if (bannerOrFallback(result.error, SONAR_BANNER.fetchFailed, "Sonar") !== SONAR_BANNER.notFound)
          read.failure ??= result.error;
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
    const limits = { branches: limiter(PARALLEL_GATES), gates: limiter(PARALLEL_GATES) };
    // A few projects at once, sharing the limits; what each gave is taken in the list's order, as if read one by one.
    const results = await inBatches(config.projects, PARALLEL_GATES, project =>
      readProject(project, config.url, token, thorough, limits, signal).then(
        read => ({ read }),
        (err: unknown) => ({ err }),
      ),
    );
    let unknownProjects = 0;
    for (const [index, project] of config.projects.entries()) {
      const result = results[index] as (typeof results)[number];
      if ("read" in result) {
        reads.push([project.key, result.read]);
        if (result.read.failure) fail(result.read.failure, project.key, false);
        continue;
      }
      const err = result.err;
      if (signal?.aborted || (err instanceof Error && err.name === "AbortError"))
        return { error: null, failure: undefined, stale: true };
      if (bannerOrFallback(err, SONAR_BANNER.fetchFailed, "Sonar") === SONAR_BANNER.notFound) unknownProjects++;
      fail(err, project.key, true);
      if (failureOf(err) === "auth") break;
    }
    // Not one project Sonar knows: more likely the server's address (a path missing) than every key.
    if (unknownProjects > 0 && unknownProjects === config.projects.length && failure !== "auth")
      error = SONAR_BANNER.serverNotFound;
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath))
      return { error: null, failure: undefined, stale: true };
    // What each project that answered gave, all at once: its analyses, the branches they were read from, its queue.
    const fresh = store.take(reads, new Set(config.projects.map(project => project.key)));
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
        const analysis = branch.latest ? store.analyses.get(branch.latest) : undefined;
        return analysis && analysis.sonarBranch !== null && !store.knowsIssues(analysis.key) ? [analysis] : [];
      }),
    );
    let refused: string | null = null;
    await inBatches(candidates, PARALLEL_GATES, async analysis => {
      if (refused || !current()) return;
      const kept = await ports.cache().readIssues(repoPath, analysis.sha, analysis.key);
      if (!current()) return;
      if (kept) {
        store.keepIssues(analysis.key, kept, true);
        return;
      }
      if (store.isNewest(analysis) !== true) return;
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
    if (running && (!force || running.force)) {
      running.join(signal);
      return running.promise;
    }
    const number = (readCount.get(key) ?? 0) + 1;
    readCount.set(key, number);
    // Its own signal: it stops once every asker has gone, not when the first one does (a second shares it).
    const shared = new AbortController();
    let askers = 0;
    const leaves: (() => void)[] = [];
    const join = (asker: AbortSignal | undefined) => {
      // One that never leaves keeps it going.
      if (!asker) askers = Number.POSITIVE_INFINITY;
      else if (!asker.aborted) {
        askers++;
        const leave = () => {
          if (--askers <= 0) shared.abort();
        };
        asker.addEventListener("abort", leave, { once: true });
        leaves.push(() => asker.removeEventListener("abort", leave));
      }
    };
    join(signal);
    if (askers === 0) shared.abort();
    const current = () => !shared.signal.aborted && lifecycle().isCurrent(epoch, repoPath);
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
        issues = await ports.api.issues(server, token, analysis.project, analysis.sonarBranch as string, shared.signal);
        if (!current()) return { kind: "stale" };
        branches = await ports.api.branches(server, token, analysis.project, shared.signal);
      } catch (err) {
        return outcome(err);
      }
      if (!current()) return { kind: "stale" };
      store.noteListed(
        analysis.project,
        branches.map(branch => ({ id: `${analysis.project}\0${branch.name}`, date: branch.analysisDate })),
      );
      if (store.isNewest(analysis) !== true) return { kind: "older" };
      // A later read of the same analysis started meanwhile: its answer is the one kept.
      if (readCount.get(key) !== number) {
        const later = reading.get(key);
        if (later && later.promise !== self.promise) return later.promise;
        const held = store.issues.get(key);
        return held ? { kind: "issues", issues: held } : { kind: "stale" };
      }
      store.keepIssues(key, issues);
      if (await ports.cache().writeIssues(repoPath, analysis.sha, key, issues)) store.issuesSaved(key, issues);
      return { kind: "issues", issues };
    })();
    self.promise = promise;
    reading.set(key, { promise, force, join });
    void promise.finally(() => {
      if (reading.get(key)?.promise === promise) reading.delete(key);
      for (const leave of leaves) leave();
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
    const loaded = await readCachedEntries({
      cache: ports.cache(),
      repoPath,
      shas,
      everyCached,
      isCurrent: () => lifecycle().isCurrent(epoch, repoPath),
    });
    if (!loaded) return;
    // Only this server's analyses of the projects configured: a project forgotten, or another server, stays out.
    const config = ports.config();
    const projects = new Set(config.projects.map(project => project.key));

    const changed = store.adopt(
      [...loaded.read.map(({ entry }) => entry), ...loaded.peeked].flatMap(entry => entry?.analyses ?? []),
      analysis => projects.has(analysis.project) && isOnSonarServer(analysis.url, config.url),
    );
    if (changed) rebuild();
  }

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
  ): Promise<boolean> {
    const result = await run();
    if (result.stale) return false;
    auth.record(result.failure, result.error);
    // One project's failure while the others answered is said, but asks no less often.
    lifecycle().noteFetchResult(!result.error || !!result.partial);
    if (result.error) app.setStatus(providerError(result.error));
    else {
      app.noteSuccess();
      app.setStatus(providerIdle());
    }
    return true;
  }

  const runInitialFetch = async ({ signal, shas, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    if (showStatus) app.setStatus(providerLoading());
    const window = shas ?? collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    const repoPath = app.repoPath();
    await hydrate(repoPath, window, epoch, true);
    if (signal?.aborted || !lifecycle().isCurrent(epoch, repoPath)) return;
    // Noted once it answers: one stopped (the view left) reads again when the view is back.
    if (!(await settle(() => fetchProjects(signal, retry)))) return;
    lifecycle().noteFetchStarted();
    for (const sha of window) queriedSHAs.add(sha);
  };

  const runRefresh = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    if (showStatus) app.setStatus(providerLoading());
    const repoPath = app.repoPath();
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    if (await settle(() => fetchProjects(signal, retry))) lifecycle().noteRefreshSettled();
  };

  const onResetCaches = () => {
    store.clear();
    reading.clear();
    readCount.clear();
    queriedSHAs.clear();
    auth.reset();
    ports.onDataChange();
    app.setBadges(new Map());
    app.setStatus(providerIdle());
  };

  /** Reload: every branch read again. */
  async function refreshWindow(): Promise<void> {
    if (app.suspended()) return;
    store.readBranchesAgain();
    await refreshProviderWindow(app, lifecycle(), "sonar", ports.config().fetchDepth);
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
    let held = store.issuesOf(analysis.key);
    if (!held) {
      held = (await ports.cache().readIssues(repoPath, analysis.sha, analysis.key)) ?? undefined;
      if (!current()) return { kind: "unknown" };
      if (held) store.keepIssues(analysis.key, held, true);
    }
    const newest = store.isNewest(analysis);
    if (held && !(force && newest === true)) return { kind: "issues", issues: held };
    const kept = (otherwise: IssuesResult): IssuesResult => (held ? { kind: "issues", issues: held } : otherwise);
    if (auth.isFrozen()) return kept({ kind: "error", message: auth.error() ?? SONAR_BANNER.authFailed });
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
        auth.record("auth", read.message);
        app.setStatus(providerError(read.message));
        return kept({ kind: "error", message: read.message });
      case "failed":
        return kept({ kind: "error", message: read.message });
    }
  }

  return {
    /** A commit's analyses and queued scans, or null when it has none. Not reactive: the adapter makes it so. */
    getCommitData: store.commit,
    /** Every analysis and queued scan held for the open repository. Not reactive: the adapter makes it so. */
    held: store.held,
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
