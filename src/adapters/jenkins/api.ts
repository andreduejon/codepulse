import { isAbortError } from "../../core/abort";
import { bannerOrFallback, debugError } from "../../core/banner";
import { JENKINS_BANNER } from "../../core/jenkins/banner";
import type { ListedJenkinsJob } from "../../core/jenkins/job-list";
import {
  JENKINS_MULTIBRANCH_JOB_LIMIT,
  type JenkinsArtifact,
  type JenkinsFailedStep,
  type JenkinsFailedTest,
  type JenkinsJob,
  type JenkinsJobConfig,
  type JenkinsListedBuilds,
  type JenkinsRun,
  type JenkinsStage,
  type JenkinsTestReport,
} from "../../core/jenkins/types";
import { isSafeJenkinsRequestUrl } from "../../core/jenkins/validation";
import { failureOf, ProviderAuthError, type ProviderFailure } from "../../core/provider-failure";
import { fetchWithRetry as fetchWithRetryPolicy, runLimited } from "../http";

interface JenkinsBuildApi {
  number?: number;
  id?: string;
  url?: string;
  result?: string | null;
  building?: boolean;
  timestamp?: number;
  duration?: number;
  actions?: unknown[];
  changeSet?: { items?: unknown[] };
  changeSets?: { items?: unknown[] }[];
}
interface JenkinsJobApi {
  _class?: string;
  displayName?: string;
  builds?: JenkinsBuildApi[];
  lastBuild?: { number?: number; url?: string; building?: boolean } | null;
  jobs?: JenkinsMultibranchChildApi[];
}
interface JenkinsMultibranchChildApi {
  _class?: string;
  name?: string;
  displayName?: string;
  url?: string;
  buildable?: boolean;
  disabled?: boolean;
  lastBuild?: { number?: number; timestamp?: number; building?: boolean } | null;
}
interface JenkinsWfapiDescribe {
  startTimeMillis?: number;
  durationMillis?: number;
  stages?: { id?: string; name?: string; status?: string; startTimeMillis?: number; durationMillis?: number }[];
}

const JENKINS_CONCURRENCY = 6;
const JENKINS_HTTP_POLICY = {
  timeoutMs: 20_000,
  attempts: 2,
  retryDelayMs: 500,
  timeoutMessage: JENKINS_BANNER.timeout,
};
const BUILD_DETAIL_FIELDS =
  "number,id,url,result,building,timestamp,duration,actions[lastBuiltRevision[SHA1],scmRevisionAction[revision[hash]]],changeSets[items[commitId,id]],changeSet[items[commitId,id]]";
const MULTIBRANCH_TREE =
  "_class,jobs[_class,name,displayName,url,buildable,disabled,lastBuild[number,timestamp,building]]";
const LAST_BUILD_TREE = "lastBuild[number,building]";
const shallowGraphTree = (limit: number) => `${LAST_BUILD_TREE},builds[${BUILD_DETAIL_FIELDS}]{0,${limit}}`;
const treeApiSuffix = (tree: string) => `api/json?tree=${encodeURIComponent(tree)}`;

const fetchWithRetry = (url: string, init: RequestInit = {}) =>
  fetchWithRetryPolicy(url, init, JENKINS_HTTP_POLICY, "Jenkins");
export const normalizeJenkinsJobUrl = (url: string) => url.trim().replace(/\/+$/, "");
export const jenkinsApiUrl = (jobUrl: string, suffix = "api/json") =>
  `${normalizeJenkinsJobUrl(jobUrl)}/${suffix.replace(/^\/+/, "")}`;
export function deriveJenkinsJobLabel(job: JenkinsJobConfig): string {
  if (job.label?.trim()) return job.label.trim();
  return decodeURIComponent(normalizeJenkinsJobUrl(job.url).split("/").filter(Boolean).at(-1) ?? "jenkins");
}

const isEnabledMultibranchJob = (job: JenkinsMultibranchChildApi) =>
  job._class === "org.jenkinsci.plugins.workflow.job.WorkflowJob" &&
  job.buildable === true &&
  job.disabled !== true &&
  typeof job.url === "string" &&
  job.url.trim().length > 0;

function authHeaders(username: string | undefined, token: string): Record<string, string> {
  if (!username) throw new Error(JENKINS_BANNER.noUsername);
  return { Authorization: `Basic ${Buffer.from(`${username}:${token}`).toString("base64")}` };
}

/** Move Jenkins URLs onto the configured origin so credentials never leave it. */
function onOrigin(url: string, base: string): string {
  const parsed = new URL(url);
  const origin = new URL(base).origin;
  return parsed.origin === origin
    ? parsed.toString()
    : new URL(`${parsed.pathname}${parsed.search}`, origin).toString();
}

function jenkinsAuthError(detail: string): Error {
  debugError("Jenkins", detail);
  return new ProviderAuthError(JENKINS_BANNER.authFailed);
}

async function jenkinsFetch(
  url: string,
  username: string | undefined,
  token: string,
  signal: AbortSignal | undefined,
  errorBanner: string,
): Promise<Response> {
  if (!isSafeJenkinsRequestUrl(url)) {
    debugError("Jenkins", url);
    throw new Error(JENKINS_BANNER.invalidJobUrl);
  }
  // A login page (a redirect to it, or HTML in the answer's place) is an expired token, not the answer.
  const res = await fetchWithRetry(url, { headers: authHeaders(username, token), signal, redirect: "manual" });
  if (res.status >= 300 && res.status < 400 && /securityRealm\/commenceLogin/i.test(res.headers.get("location") ?? ""))
    throw jenkinsAuthError(`login redirect ${url}`);
  if (res.status === 401) throw new ProviderAuthError(JENKINS_BANNER.authFailed);
  if (!res.ok) {
    debugError("Jenkins", `${res.status} ${res.statusText} ${url}`);
    throw Object.assign(new Error(errorBanner), { status: res.status });
  }
  if (/text\/html/i.test(res.headers.get("content-type") ?? "")) throw jenkinsAuthError(`html response ${url}`);
  return res;
}

const fetchJson = async <T>(url: string, username: string | undefined, token: string, signal?: AbortSignal) =>
  (await (await jenkinsFetch(url, username, token, signal, JENKINS_BANNER.fetchFailed)).json()) as T;

const safeDecode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

interface JenkinsListedJobApi {
  _class?: string;
  name?: string;
  url?: string;
  lastBuild?: { actions?: { remoteUrls?: unknown }[] } | null;
  jobs?: JenkinsListedJobApi[];
}

/** A job's fields in the setup's list, and its children's this many levels down (folders, a multibranch's branches). */
const listTree = (depth: number): string =>
  `_class,name,url,lastBuild[actions[remoteUrls]]${depth > 0 ? `,jobs[${listTree(depth - 1)}]` : ""}`;
/** The levels read under the server's own jobs: folders four deep, a multibranch job in the last, its branches. */
const LIST_DEPTH = 5;

const remotesOf = (job: JenkinsListedJobApi): string[] =>
  (job.lastBuild?.actions ?? []).flatMap(action =>
    Array.isArray(action?.remoteUrls) ? action.remoteUrls.filter((url): url is string => typeof url === "string") : [],
  );

/**
 * Every job on the server, for the setup's list, in one request: its folders opened (not listed, nor one deeper than the
 * request reads), a multibranch job listed once with the remotes its branches last read. Each address on the server's
 * own origin: one that isn't an address is left out.
 */
export async function listJenkinsJobs(
  server: string,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<ListedJenkinsJob[]> {
  const base = normalizeJenkinsJobUrl(server);
  const body = await fetchJson<{ jobs?: JenkinsListedJobApi[] }>(
    `${base}/${treeApiSuffix(`jobs[${listTree(LIST_DEPTH)}]`)}`,
    username,
    token,
    signal,
  );
  const listed: ListedJenkinsJob[] = [];
  const walk = (jobs: readonly JenkinsListedJobApi[], parents: readonly string[]) => {
    for (const job of jobs) {
      if (!job.name || !job.url) continue;
      const path = [...parents, safeDecode(job.name)];
      const multibranch = /MultiBranchProject/.test(job._class ?? "");
      if (job.jobs && !multibranch) walk(job.jobs, path);
      else if (multibranch || !/Folder$/.test(job._class ?? "")) {
        let url: string;
        try {
          url = normalizeJenkinsJobUrl(onOrigin(job.url, base));
        } catch {
          continue;
        }
        listed.push({
          url,
          path: path.join("/"),
          remotes: [...new Set([...remotesOf(job), ...(job.jobs ?? []).flatMap(remotesOf)])],
        });
      }
    }
  };
  walk(body.jobs ?? [], []);
  return listed;
}

export async function resolveJenkinsJobs(
  jobs: JenkinsJobConfig[],
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
  jobTree?: string,
  /** Branch names in the graph: over the limit, their jobs are kept first. */
  preferredBranches: ReadonlySet<string> = new Set(),
) {
  const resolved = new Map<string, JenkinsJobConfig>();
  const rootData = new Map<string, JenkinsJobApi>();
  /** Each branch job's last build, from its project's listing: what a probe compares. */
  const branchLastBuilds = new Map<string, JenkinsJobApi["lastBuild"]>();
  let firstError: string | null = null;
  let failure: ProviderFailure | undefined;
  let discoveredCount = 0;
  let truncated = false;
  const discoveries: ({ job: JenkinsJobConfig; api: JenkinsJobApi } | null)[] = jobs.map(() => null);
  const tree = jobTree ? `${jobTree},${MULTIBRANCH_TREE}` : MULTIBRANCH_TREE;

  await runLimited(
    jobs.map((job, index) => ({ job, index })),
    JENKINS_CONCURRENCY,
    async ({ job, index }) => {
      try {
        discoveries[index] = {
          job,
          api: await fetchJson<JenkinsJobApi>(jenkinsApiUrl(job.url, treeApiSuffix(tree)), username, token, signal),
        };
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        firstError ??= bannerOrFallback(err, JENKINS_BANNER.fetchFailed, "Jenkins");
        failure ??= failureOf(err);
      }
    },
    signal,
  );

  // Branch jobs of every multibranch project, read after the limit is applied to all of them together.
  const candidates: {
    child: JenkinsMultibranchChildApi;
    parentOrigin: string;
    order: number;
    preferred: boolean;
    built: number;
  }[] = [];
  for (const discovery of discoveries) {
    if (!discovery) continue;
    if (discovery.api._class !== "org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject") {
      const url = normalizeJenkinsJobUrl(discovery.job.url);
      resolved.set(url, discovery.job);
      rootData.set(url, discovery.api);
      continue;
    }
    let parentOrigin: string;
    try {
      parentOrigin = new URL(discovery.job.url).origin;
    } catch {
      debugError("Jenkins", discovery.job.url);
      firstError ??= JENKINS_BANNER.invalidJobUrl;
      continue;
    }
    for (const child of (discovery.api.jobs ?? []).filter(isEnabledMultibranchJob)) {
      const name = child.name ? safeDecode(child.name) : "";
      candidates.push({
        child,
        parentOrigin,
        order: candidates.length,
        preferred: preferredBranches.has(name) || (!!child.displayName && preferredBranches.has(child.displayName)),
        built: child.lastBuild?.timestamp ?? -1,
      });
    }
  }

  // Each branch job once, with a valid URL, and not one configured directly: those are what the limit and its notice
  // count.
  const branchJobs: {
    child: JenkinsMultibranchChildApi;
    url: string;
    order: number;
    preferred: boolean;
    built: number;
  }[] = [];
  const seen = new Set<string>();
  for (const { child, parentOrigin, ...rank } of candidates) {
    let url: string;
    try {
      url = normalizeJenkinsJobUrl(onOrigin(child.url ?? "", parentOrigin));
    } catch {
      debugError("Jenkins", child.url ?? "");
      firstError ??= JENKINS_BANNER.invalidJobUrl;
      continue;
    }
    if (!url || resolved.has(url) || seen.has(url)) continue;
    if (!isSafeJenkinsRequestUrl(url)) {
      debugError("Jenkins", url);
      firstError ??= JENKINS_BANNER.invalidJobUrl;
      continue;
    }
    seen.add(url);
    branchJobs.push({ child, url, ...rank });
  }
  // Over the limit, the branches in the graph are read first, then the most recently built (stable otherwise),
  // whichever project they belong to.
  branchJobs.sort((a, b) => Number(b.preferred) - Number(a.preferred) || b.built - a.built || a.order - b.order);
  for (const { child, url } of branchJobs) {
    if (discoveredCount >= JENKINS_MULTIBRANCH_JOB_LIMIT) {
      if (!truncated) debugError("Jenkins", `Multibranch discovery limited to ${JENKINS_MULTIBRANCH_JOB_LIMIT} jobs`);
      truncated = true;
      continue;
    }
    const label = child.displayName?.trim() || child.name?.trim() || deriveJenkinsJobLabel({ url });
    // Jenkins names a branch job after its branch; a pull request's job (`PR-12`, `MR-3`) builds no branch.
    const branch = child.name ? safeDecode(child.name).trim() : "";
    resolved.set(url, { url, label, ...(branch && !/^(PR|MR)-\d+$/.test(branch) ? { branch } : {}) });
    // Its last build, from the project's one listing: a probe skips the branch job when it is unchanged. Kept as listed:
    // `null` is a job never built, a listing without the field says nothing (and the job is read).
    branchLastBuilds.set(url, child.lastBuild);
    discoveredCount++;
  }

  return {
    jobs: [...resolved.values()],
    rootData,
    branchLastBuilds,
    error: firstError,
    failure,
    complete: discoveries.every(Boolean) && !truncated,
    truncated,
    branchJobs: { shown: discoveredCount, total: branchJobs.length },
  };
}

const SHA_RE = /^[0-9a-f]{7,40}$/i;
const readSha = (v: unknown): string | null => (typeof v === "string" && SHA_RE.test(v) ? v : null);

function collectShasByKeys(
  raw: unknown,
  keys: readonly string[],
  skipChangeSets: boolean,
  out = new Set<string>(),
  seen = new Set<unknown>(),
): Set<string> {
  if (!raw || typeof raw !== "object" || seen.has(raw)) return out;
  seen.add(raw);
  const obj = raw as Record<string, unknown>;
  for (const key of keys) {
    const sha = readSha(obj[key]);
    if (sha) out.add(sha);
  }
  for (const [key, child] of Object.entries(obj)) {
    if (skipChangeSets && (key === "changeSet" || key === "changeSets")) continue;
    for (const item of Array.isArray(child) ? child : [child]) collectShasByKeys(item, keys, skipChangeSets, out, seen);
  }
  return out;
}

export function extractSha(raw: unknown): string | null {
  if (raw && typeof raw === "object") {
    const changeSets = (raw as Record<string, unknown>).changeSets;
    if (Array.isArray(changeSets)) {
      for (const cs of changeSets) {
        const items = cs && typeof cs === "object" ? (cs as Record<string, unknown>).items : null;
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          const o = item as Record<string, unknown>;
          const sha = readSha(o.commitId) ?? readSha(o.id);
          if (sha) return sha;
        }
      }
    }
  }
  const first = collectShasByKeys(raw, ["GIT_COMMIT", "commitId", "SHA1", "sha", "commit"], false).values().next();
  return first.done ? null : first.value;
}

export const extractHeadShas = (raw: unknown) => [
  ...collectShasByKeys(raw, ["GIT_COMMIT", "SHA1", "sha", "commit", "hash"], true),
];
export const extractCandidateShas = (raw: unknown) => [
  ...collectShasByKeys(raw, ["GIT_COMMIT", "commitId", "SHA1", "sha", "commit", "hash"], false),
];

/**
 * The wanted commit a build built: its first checkout of this repository. A build that checks out more (a second
 * branch, a library in the same repository) still built one commit, so it shows under that one, not under each, and
 * under the same one whichever commits were asked about (Reload commit asks about one). `repoCommits`, the commits the
 * graph has, tells this repository's from another's: a checkout of another repository first is passed over. Without
 * it, the first wanted one.
 */
const matchingHeadSha = (raw: unknown, wanted: ReadonlySet<string>, repoCommits?: ReadonlySet<string>) => {
  const heads = extractHeadShas(raw).map(sha => sha.toLowerCase());
  if (!repoCommits) return heads.find(sha => wanted.has(sha));
  const built = heads.find(sha => repoCommits.has(sha) || wanted.has(sha));
  return built && wanted.has(built) ? built : undefined;
};

/** Jenkins build results in the shared vocabulary, so builds and their stages (`mapWfapiStatus`) agree. */
const BUILD_CONCLUSIONS: Record<string, string> = { aborted: "cancelled", not_built: "skipped" };
export function mapStatus(
  build: Pick<JenkinsBuildApi, "building" | "result">,
): Pick<JenkinsRun, "status" | "conclusion"> {
  if (build.building) return { status: "running", conclusion: null };
  const result = (build.result ?? "UNKNOWN").toLowerCase();
  return { status: "completed", conclusion: BUILD_CONCLUSIONS[result] ?? result };
}

const WFAPI_STATUS: Record<string, { status: string; conclusion: string | null }> = {
  IN_PROGRESS: { status: "running", conclusion: null },
  // Waiting for someone to approve it (an `input` step): not finished, and not running either.
  PAUSED_PENDING_INPUT: { status: "queued", conclusion: null },
  // Waiting for an agent (Jenkins' own graph says it, a REST API may pass it on): not finished either.
  QUEUED: { status: "queued", conclusion: null },
  SUCCESS: { status: "completed", conclusion: "success" },
  FAILED: { status: "completed", conclusion: "failure" },
  FAILURE: { status: "completed", conclusion: "failure" },
  ERROR: { status: "completed", conclusion: "failure" },
  ABORTED: { status: "completed", conclusion: "cancelled" },
  NOT_EXECUTED: { status: "completed", conclusion: "skipped" },
};
const mapWfapiStatus = (status: string | undefined) =>
  (status ? WFAPI_STATUS[status] : undefined) ?? {
    status: "completed",
    conclusion: status ? status.toLowerCase() : null,
  };

const isoOrNull = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : null);
const endIsoOrNull = (start: number | undefined, dur: number | undefined) =>
  start != null && dur != null ? new Date(start + dur).toISOString() : null;

function mapRun(job: JenkinsJobConfig, build: JenkinsBuildApi, sha: string): JenkinsRun {
  const number = build.number ?? Number(build.id ?? 0);
  const label = deriveJenkinsJobLabel(job);
  const jobUrl = normalizeJenkinsJobUrl(job.url);
  return {
    id: `${jobUrl}#${number}`,
    name: label,
    runNumber: number,
    headSha: sha,
    startedAt: isoOrNull(build.timestamp),
    updatedAt: build.timestamp
      ? new Date(build.timestamp + (build.duration ?? 0)).toISOString()
      : new Date().toISOString(),
    url: build.url ? onOrigin(build.url, job.url) : `${jobUrl}/${number}`,
    jobLabel: label,
    jobUrl,
    ...(job.branch ? { branch: job.branch } : {}),
    ...mapStatus(build),
  };
}

export async function fetchJenkinsRunsForBuilds(
  runs: JenkinsRun[],
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<{ data: JenkinsRun[]; gone: JenkinsRun[]; error: string | null; failure?: ProviderFailure }> {
  const out: JenkinsRun[] = [];
  const gone: JenkinsRun[] = [];
  let firstError: string | null = null;
  let failure: ProviderFailure | undefined;
  await runLimited(
    runs,
    JENKINS_CONCURRENCY,
    async run => {
      try {
        const build = await fetchJson<JenkinsBuildApi>(
          jenkinsApiUrl(onOrigin(run.url, run.jobUrl), treeApiSuffix(BUILD_DETAIL_FIELDS)),
          username,
          token,
          signal,
        );
        out.push(
          mapRun(
            { url: run.jobUrl, label: run.jobLabel, ...(run.branch ? { branch: run.branch } : {}) },
            build,
            run.headSha,
          ),
        );
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        if ((err as { status?: number }).status === 404) {
          gone.push(run);
          return;
        }
        firstError ??= bannerOrFallback(err, JENKINS_BANNER.fetchFailed, "Jenkins");
        failure ??= failureOf(err);
      }
    },
    signal,
  );
  return { data: out, gone, error: firstError, failure };
}

/**
 * A last build's number once it has finished; 0 for a job with no build at all (a branch discovered but never built: a
 * known state too, so it isn't listed again until its first build); null while it builds, or when not known.
 */
export function settledNumber(build: { number?: number; building?: boolean } | null | undefined): number | null {
  if (build === null) return 0;
  return typeof build?.number === "number" && !build.building ? build.number : null;
}

async function listBuildsForSHAs(
  jobs: JenkinsJobConfig[],
  username: string | undefined,
  token: string,
  shas: string[],
  opts: {
    signal?: AbortSignal;
    buildLimit?: number;
    preferredBranches?: ReadonlySet<string>;
    tree: string;
    loadJob: (
      job: JenkinsJobConfig,
      resolved: Awaited<ReturnType<typeof resolveJenkinsJobs>>,
      wanted: Set<string>,
      runs: JenkinsRun[],
      lastBuilds: Map<string, number>,
      onError: (err: unknown) => void,
    ) => Promise<void>;
  },
): Promise<JenkinsListedBuilds> {
  const wanted = new Set(shas.map(s => s.toLowerCase()));
  const runs: JenkinsRun[] = [];
  const lastBuilds = new Map<string, number>();
  const resolved = await resolveJenkinsJobs(jobs, username, token, opts.signal, opts.tree, opts.preferredBranches);
  let firstError = resolved.error;
  let failure = resolved.failure;
  const onError = (err: unknown) => {
    if (isAbortError(err, opts.signal)) throw err;
    firstError ??= bannerOrFallback(err, JENKINS_BANNER.fetchFailed, "Jenkins");
    failure ??= failureOf(err);
  };
  await runLimited(
    resolved.jobs,
    JENKINS_CONCURRENCY,
    async job => {
      try {
        await opts.loadJob(job, resolved, wanted, runs, lastBuilds, onError);
      } catch (err) {
        onError(err);
      }
    },
    opts.signal,
  );
  runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    data: runs,
    error: firstError,
    failure,
    jobUrls: resolved.jobs.map(j => normalizeJenkinsJobUrl(j.url)),
    discoveryComplete: resolved.complete,
    discoveryTruncated: resolved.truncated,
    branchJobs: resolved.branchJobs,
    lastBuilds,
  };
}

export const fetchJenkinsDataForSHAs = (
  jobs: JenkinsJobConfig[],
  username: string | undefined,
  token: string,
  shas: string[],
  opts: {
    signal?: AbortSignal;
    buildLimit?: number;
    preferredBranches?: ReadonlySet<string>;
    repoCommits?: ReadonlySet<string>;
  } = {},
): Promise<JenkinsListedBuilds> => {
  const buildLimit = opts.buildLimit ?? 20;
  const refsTree = `builds[number,url]{0,${buildLimit}}`;
  return listBuildsForSHAs(jobs, username, token, shas, {
    ...opts,
    tree: refsTree,
    loadJob: async (job, resolved, wanted, runs, _lastBuilds, onError) => {
      const api =
        resolved.rootData.get(normalizeJenkinsJobUrl(job.url)) ??
        (await fetchJson<JenkinsJobApi>(jenkinsApiUrl(job.url, treeApiSuffix(refsTree)), username, token, opts.signal));
      const builds = api.builds ?? (api.lastBuild ? [api.lastBuild] : []);
      await runLimited(
        builds.slice(0, buildLimit),
        JENKINS_CONCURRENCY,
        async ref => {
          try {
            if (!ref.number && !ref.url) return;
            const buildUrl = ref.url
              ? jenkinsApiUrl(onOrigin(ref.url, job.url), treeApiSuffix(BUILD_DETAIL_FIELDS))
              : jenkinsApiUrl(`${job.url}/${ref.number}`, treeApiSuffix(BUILD_DETAIL_FIELDS));
            const build = await fetchJson<JenkinsBuildApi>(buildUrl, username, token, opts.signal);
            const sha = matchingHeadSha(build, wanted, opts.repoCommits);
            if (sha) runs.push(mapRun(job, build, sha));
          } catch (err) {
            onError(err);
          }
        },
        opts.signal,
      );
    },
  });
};

export const fetchJenkinsGraphDataForSHAs = (
  jobs: JenkinsJobConfig[],
  username: string | undefined,
  token: string,
  shas: string[],
  opts: {
    signal?: AbortSignal;
    buildLimit?: number;
    knownLastBuilds?: ReadonlyMap<string, number>;
    preferredBranches?: ReadonlySet<string>;
    repoCommits?: ReadonlySet<string>;
  } = {},
): Promise<JenkinsListedBuilds> => {
  const buildLimit = opts.buildLimit ?? 20;
  const probeOnly = !!opts.knownLastBuilds && opts.knownLastBuilds.size > 0;
  return listBuildsForSHAs(jobs, username, token, shas, {
    ...opts,
    tree: probeOnly ? LAST_BUILD_TREE : shallowGraphTree(buildLimit),
    loadJob: async (job, resolved, wanted, runs, lastBuilds) => {
      const url = normalizeJenkinsJobUrl(job.url);
      const probed = resolved.rootData.get(url);
      // Unchanged since the last fetch, and finished: nothing new to list.
      const lastNumber = settledNumber(probed ? probed.lastBuild : resolved.branchLastBuilds.get(url));
      if (lastNumber !== null && opts.knownLastBuilds?.get(url) === lastNumber) {
        lastBuilds.set(url, lastNumber);
        return;
      }
      const api =
        !probeOnly && probed
          ? probed
          : await fetchJson<JenkinsJobApi>(
              jenkinsApiUrl(job.url, treeApiSuffix(shallowGraphTree(buildLimit))),
              username,
              token,
              opts.signal,
            );
      // Only a job whose listed builds have all finished is remembered: one still building (the last or an earlier
      // one) may not have checked out its commit yet, so its job is listed again next time.
      const listed = settledNumber(api.lastBuild);
      if (listed !== null && !(api.builds ?? []).some(b => b.building)) lastBuilds.set(url, listed);
      for (const build of api.builds ?? []) {
        const sha = matchingHeadSha(build, wanted, opts.repoCommits);
        if (sha) runs.push(mapRun(job, build, sha));
      }
    },
  });
};

/** At most this many failed tests are kept and listed; the counts still say how many failed. */
const MAX_FAILED_TESTS = 50;
const TEST_REPORT_TREE =
  "failCount,passCount,skipCount,suites[cases[className,name,status,errorDetails,errorStackTrace]]";

/**
 * A finished build's JUnit test report. Null when the build has none (404) or it could not be read: the build still
 * shows, only without a Tests row.
 */
export async function fetchJenkinsTestReport(
  run: JenkinsRun,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<JenkinsTestReport | null | undefined> {
  try {
    const url = jenkinsApiUrl(
      onOrigin(run.url, run.jobUrl),
      `testReport/api/json?tree=${encodeURIComponent(TEST_REPORT_TREE)}`,
    );
    if (!isSafeJenkinsRequestUrl(url)) return null;
    const res = await fetchWithRetry(url, { headers: authHeaders(username, token), signal, redirect: "manual" });
    // Most builds have no report: that is no error, so Debug stays quiet about it.
    if (res.status === 404) return null;
    // Not read: unknown rather than none, so it is asked for again.
    if (!res.ok || /text\/html/i.test(res.headers.get("content-type") ?? "")) {
      debugError("Jenkins", `${res.status} ${res.statusText} ${url}`);
      return undefined;
    }
    const report = (await res.json()) as {
      failCount?: number;
      passCount?: number;
      skipCount?: number;
      suites?: { cases?: Record<string, unknown>[] }[];
    };
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
    const failed = (report.suites ?? [])
      .flatMap(s => s.cases ?? [])
      .filter(t => t.status === "FAILED" || t.status === "REGRESSION")
      .slice(0, MAX_FAILED_TESTS)
      .map(
        (t): JenkinsFailedTest => ({
          className: typeof t.className === "string" ? t.className : "",
          name: typeof t.name === "string" ? t.name : "test",
          details: text(t.errorDetails),
          stackTrace: text(t.errorStackTrace),
        }),
      );
    return {
      passCount: report.passCount ?? 0,
      failCount: report.failCount ?? failed.length,
      skipCount: report.skipCount ?? 0,
      failed,
    };
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return undefined;
  }
}

export async function fetchJenkinsRunJobs(
  run: JenkinsRun,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<{ jobs: JenkinsJob[]; error: string | null; failure?: ProviderFailure }> {
  try {
    // Stages come from the Pipeline REST API plugin. Without it (or for a freestyle build) the build has none, and
    // still its console and test report.
    const wfapi = await fetchJson<JenkinsWfapiDescribe>(
      jenkinsApiUrl(onOrigin(run.url, run.jobUrl), "wfapi/describe"),
      username,
      token,
      signal,
    ).catch((err: unknown): JenkinsWfapiDescribe => {
      if ((err as { status?: number }).status === 404) return {};
      throw err;
    });
    const stages: JenkinsStage[] = (wfapi.stages ?? []).map(stage => ({
      id: stage.id ?? stage.name ?? "stage",
      name: stage.name ?? "stage",
      ...mapWfapiStatus(stage.status),
      startedAt: isoOrNull(stage.startTimeMillis),
      completedAt: endIsoOrNull(stage.startTimeMillis, stage.durationMillis),
    }));
    const job: JenkinsJob = {
      id: run.id,
      name: "Pipeline",
      status: run.status,
      conclusion: run.conclusion,
      startedAt: isoOrNull(wfapi.startTimeMillis) ?? run.startedAt,
      completedAt: endIsoOrNull(wfapi.startTimeMillis, wfapi.durationMillis),
      steps: stages,
    };
    // Reports are written when the build ends, so only a finished build is asked for one.
    const tests = run.status === "completed" ? await fetchJenkinsTestReport(run, username, token, signal) : undefined;
    return { jobs: [tests === undefined ? job : { ...job, tests }], error: null };
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    // Like GitHub's "jobs failed": say which part failed, not a generic fetch failure.
    return { jobs: [], error: bannerOrFallback(err, JENKINS_BANNER.stagesFailed, "Jenkins"), failure: failureOf(err) };
  }
}

export async function fetchJenkinsConsoleLog(
  run: JenkinsRun,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = `${normalizeJenkinsJobUrl(onOrigin(run.url, run.jobUrl))}/consoleText`;
  const res = await jenkinsFetch(url, username, token, signal, JENKINS_BANNER.logFailed);
  return res.text();
}

/** A flow node as the Pipeline REST API describes it (`execution/node/<id>/wfapi/describe`). */
interface JenkinsWfapiNode {
  id?: string;
  name?: string;
  status?: string;
  parameterDescription?: string;
  startTimeMillis?: number;
  error?: { message?: string };
  _links?: { log?: { href?: string } };
}

/** `execution/node/<id>/wfapi/log`: the end of the step's log, as HTML. */
interface JenkinsWfapiLog {
  text?: string;
  hasMore?: boolean;
}

const HTML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** The Pipeline REST API's log is HTML (links, console notes): its text, tags left out and entities read. */
export function jenkinsHtmlLogText(html: string): string {
  return html.replace(/<[^>]*>/g, "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== "#") return HTML_ENTITIES[name.toLowerCase()] ?? entity;
    const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    // Not a character (past U+10FFFF): left as it was written.
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

/**
 * A stage's first failed step and its own log, from the Pipeline REST API: the stage's steps
 * (`execution/node/<stage>/wfapi/describe`), then that step's log. Its first unstable step when none failed. Null
 * without the API (a 404), or with no failed or unstable step.
 */
export async function fetchJenkinsFailedStep(
  run: JenkinsRun,
  stageId: string,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<JenkinsFailedStep | null> {
  const node = (id: string, endpoint: string) =>
    jenkinsApiUrl(onOrigin(run.url, run.jobUrl), `execution/node/${encodeURIComponent(id)}/wfapi/${endpoint}`);
  const stage = await fetchJson<{ stageFlowNodes?: JenkinsWfapiNode[] }>(
    node(stageId, "describe"),
    username,
    token,
    signal,
  ).catch((err: unknown) => {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  });
  // In the order they ran: the first failed step is where the stage went wrong, the ones after only follow it. A
  // stage with no failed step went wrong in an unstable one (a test report with failures, `unstable(…)`).
  const ran = (stage?.stageFlowNodes ?? [])
    .filter(step => step.id)
    .sort((a, b) => (a.startTimeMillis ?? 0) - (b.startTimeMillis ?? 0) || Number(a.id) - Number(b.id));
  const failedSteps = ran.filter(step => step.status === "FAILED");
  const failed = failedSteps.length > 0 ? failedSteps : ran.filter(step => step.status === "UNSTABLE");
  const step = failed.find(candidate => candidate._links?.log) ?? failed[0];
  if (!step?.id) return null;
  const log = step._links?.log
    ? await fetchJson<JenkinsWfapiLog>(node(step.id, "log"), username, token, signal)
    : ({} as JenkinsWfapiLog);
  const text = jenkinsHtmlLogText(log.text ?? "").replace(/\r\n/g, "\n");
  // Cut to its last 10 KB, it starts within a line: that line is left out.
  const cut = log.hasMore === true;
  return {
    name: step.name ?? "step",
    command: step.parameterDescription ?? null,
    error: step.error?.message ?? null,
    log: cut ? text.slice(text.indexOf("\n") + 1) : text,
    cut,
  };
}

/** The files a build archived, in Jenkins's order, each with its URL. */
export async function fetchJenkinsArtifacts(
  run: JenkinsRun,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<JenkinsArtifact[]> {
  const build = normalizeJenkinsJobUrl(onOrigin(run.url, run.jobUrl));
  const json = await fetchJson<{ artifacts?: { relativePath?: string }[] }>(
    jenkinsApiUrl(build, treeApiSuffix("artifacts[relativePath]")),
    username,
    token,
    signal,
  );
  return (json.artifacts ?? []).flatMap(({ relativePath: path }) =>
    path ? [{ path, url: `${build}/artifact/${path.split("/").map(encodeURIComponent).join("/")}` }] : [],
  );
}
