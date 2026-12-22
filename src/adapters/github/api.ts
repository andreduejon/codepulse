import { bannerOrFallback, debugError, isBanner } from "../../core/banner";
import { DASHBOARD_WINDOW_DAYS } from "../../core/dashboard-settings";
import { GITHUB_BANNER } from "../../core/github/banner";
import type {
  GitHubAnnotation,
  GitHubApiJob,
  GitHubArtifact,
  GitHubJob,
  GitHubJobFetchResult,
  GitHubPullRequest,
  GitHubRepo,
  GitHubResult,
  GitHubStep,
  GitHubWorkflowRun,
  GraphQLFetchResult,
} from "../../core/github/types";
import { failureOf, ProviderAuthError } from "../../core/provider-failure";
import { fetchWithRetry as fetchWithRetryPolicy } from "../http";

const GITHUB_HTTP_POLICY = { timeoutMs: 20_000, attempts: 2, retryDelayMs: 500, timeoutMessage: GITHUB_BANNER.timeout };
const createHeaders = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
});
const apiBase = (repo: GitHubRepo) =>
  repo.hostname === "github.com"
    ? `https://api.github.com/repos/${repo.owner}/${repo.repo}`
    : // GitHub Enterprise Server uses /api/v3 prefix
      `https://${repo.hostname}/api/v3/repos/${repo.owner}/${repo.repo}`;
const graphqlEndpoint = (repo: GitHubRepo) =>
  repo.hostname === "github.com" ? "https://api.github.com/graphql" : `https://${repo.hostname}/api/graphql`;
/** Its rate limit, or a secondary one: a 403 that says when to try again, with requests left. */
const isGitHubRateLimit = (res: Response) =>
  res.status === 429 ||
  (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")));
/** A 401 is an auth failure: the service stops automatic requests until a Reload. */
const httpFailure = (res: Response): { failure?: "auth" } => (res.status === 401 ? { failure: "auth" } : {});

function githubHttpBanner(res: Response, kind: "fetch" | "jobs" | "logs"): string {
  if (res.status === 401) return GITHUB_BANNER.tokenExpired;
  if (isGitHubRateLimit(res)) return GITHUB_BANNER.rateLimit;
  return kind === "jobs"
    ? GITHUB_BANNER.jobsFailed
    : kind === "logs"
      ? GITHUB_BANNER.logFailed
      : GITHUB_BANNER.fetchFailed;
}

function debugGitHubHttp(res: Response, kind: "fetch" | "jobs" | "logs", detail: string): string {
  let extra = detail;
  if (isGitHubRateLimit(res)) {
    const remaining = res.headers.get("x-ratelimit-remaining") ?? "0";
    const reset = res.headers.get("x-ratelimit-reset");
    const resetDate = reset ? new Date(Number(reset) * 1000) : null;
    extra =
      resetDate && !Number.isNaN(resetDate.getTime())
        ? `${detail}; rate limit remaining=${remaining} resets ${resetDate.toISOString()}`
        : `${detail}; rate limit remaining=${remaining}`;
  }
  debugError("GitHub", extra);
  return githubHttpBanner(res, kind);
}

const fetchWithRetry = (url: string, init: RequestInit = {}) =>
  fetchWithRetryPolicy(url, init, GITHUB_HTTP_POLICY, "GitHub");

const mapApiJob = (j: GitHubApiJob): GitHubJob => ({
  id: j.id,
  name: j.name,
  status: j.status,
  conclusion: j.conclusion,
  startedAt: j.started_at ?? null,
  completedAt: j.completed_at ?? null,
  // Hosts that do not report attempts have one attempt per run.
  runAttempt: typeof j.run_attempt === "number" ? j.run_attempt : 1,
  steps: (j.steps ?? []).map(
    (s): GitHubStep => ({
      name: s.name,
      status: s.status,
      conclusion: s.conclusion,
      number: s.number,
      startedAt: s.started_at ?? null,
      completedAt: s.completed_at ?? null,
    }),
  ),
});

interface GqlCheckSuite {
  status: string;
  conclusion: string | null;
  branch?: { name: string } | null;
  workflowRun: {
    databaseId: number;
    runNumber: number;
    url?: string;
    event: string;
    createdAt: string;
    updatedAt: string;
    workflow: { name: string; databaseId?: number | null };
  } | null;
}
interface GqlCommitObject {
  oid: string;
  checkSuites: { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes: GqlCheckSuite[] } | null;
}
/** Shape of the batched object(oid:) GraphQL query result. */
interface GqlBatchQueryResult {
  data?: { repository?: Record<string, GqlCommitObject | null> | null };
  /** GraphQL's own rate limit comes as one of these (`RATE_LIMITED`), with HTTP 200. */
  errors?: Array<{ message: string; type?: string }>;
}

function mapGqlCheckSuiteToRun(suite: GqlCheckSuite, sha: string): GitHubWorkflowRun | null {
  // Suites without a workflowRun are non-Actions checks (e.g. Dependabot) — skip.
  if (!suite.workflowRun) return null;
  const wr = suite.workflowRun;
  return {
    id: wr.databaseId,
    name: wr.workflow.name || "(unnamed)",
    ...(typeof wr.workflow.databaseId === "number" ? { workflowId: wr.workflow.databaseId } : {}),
    url: wr.url,
    status: suite.status.toLowerCase(),
    conclusion: suite.conclusion ? suite.conclusion.toLowerCase() : null,
    headSha: sha,
    ...(suite.branch?.name ? { headBranch: suite.branch.name } : {}),
    event: wr.event,
    runNumber: wr.runNumber,
    startedAt: wr.createdAt,
    updatedAt: wr.updatedAt,
  };
}

export const GQL_CHECK_SUITE_PAGE_SIZE = 100;
export const MAX_CHECK_SUITE_PAGES = 5;
export const MAX_JOB_PAGES = 10;

const CHECK_SUITE_NODE_FIELDS = `
      status
      conclusion
      branch { name }
      workflowRun {
        databaseId
        runNumber
        event
        createdAt
        updatedAt
        url
        workflow { databaseId name }
      }`;

const commitFragment = (afterVar?: string) =>
  `... on Commit {
  oid
  checkSuites(first: ${GQL_CHECK_SUITE_PAGE_SIZE}${afterVar ? `, after: ${afterVar}` : ""}) {
    pageInfo { hasNextPage endCursor }
    nodes {${CHECK_SUITE_NODE_FIELDS}
    }
  }
}`;

/**
 * Build a GraphQL query string that fetches check suites for up to
 * GQL_BATCH_SIZE commit SHAs using aliased `object(oid:)` fields.
 *
 * Each alias is `c<index>` so the response keys are predictable.
 * Works for any commit on any branch — no branch restriction.
 */
function buildBatchQuery(shas: string[]): string {
  const fragment = commitFragment();
  const aliases = shas.map((sha, i) => `  c${i}: object(oid: "${sha}") { ${fragment} }`).join("\n");
  return `query CIBatch($owner: String!, $repo: String!) {\n  repository(owner: $owner, name: $repo) {\n${aliases}\n  }\n}`;
}

function buildCheckSuitePageQuery(count: number): string {
  const varDecls = ["$owner: String!", "$repo: String!"];
  const aliases: string[] = [];
  for (let i = 0; i < count; i++) {
    varDecls.push(`$oid${i}: GitObjectID!`, `$after${i}: String`);
    aliases.push(`  c${i}: object(oid: $oid${i}) { ${commitFragment(`$after${i}`)} }`);
  }
  return `query CISuitePage(${varDecls.join(", ")}) {\n  repository(owner: $owner, name: $repo) {\n${aliases.join("\n")}\n  }\n}`;
}

function collectRunsFromRepoData(
  repoData: Record<string, GqlCommitObject | null>,
  count: number,
  runs: GitHubWorkflowRun[],
): Array<{ sha: string; cursor: string }> {
  const next: Array<{ sha: string; cursor: string }> = [];
  for (let i = 0; i < count; i++) {
    const commitObj = repoData[`c${i}`];
    if (!commitObj) continue;
    for (const suite of commitObj.checkSuites?.nodes ?? []) {
      const run = mapGqlCheckSuiteToRun(suite, commitObj.oid);
      if (run) runs.push(run);
    }
    const pageInfo = commitObj.checkSuites?.pageInfo;
    if (pageInfo?.hasNextPage && pageInfo.endCursor) next.push({ sha: commitObj.oid, cursor: pageInfo.endCursor });
  }
  return next;
}

/**
 * Fetch CI check-suite data for a batch of commit SHAs using the GitHub
 * GraphQL API.  Works for commits on ANY branch — not limited to a single
 * branch's history.
 *
 * Callers should split large SHA arrays into chunks of ≤ GQL_BATCH_SIZE
 * before calling this function.
 *
 * Returns the workflow runs only: a run's jobs load over REST when it is expanded. Commits with more check suites
 * than one page are followed for up to MAX_CHECK_SUITE_PAGES pages. On an error it returns the runs read so far
 * with a banner; it throws only when the signal is aborted.
 */
export async function fetchCIDataForSHAs(
  repo: GitHubRepo,
  token: string,
  shas: string[],
  opts: { signal?: AbortSignal } = {},
): Promise<GraphQLFetchResult> {
  const { signal } = opts;
  if (shas.length === 0) return { data: [], error: null };
  const runs: GitHubWorkflowRun[] = [];
  const postGql = async (
    query: string,
    variables: Record<string, string>,
  ): Promise<{ err: GraphQLFetchResult } | { repoData: Record<string, GqlCommitObject | null> }> => {
    const res = await fetchWithRetry(graphqlEndpoint(repo), {
      method: "POST",
      headers: { ...createHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal,
    });
    if (!res.ok)
      return {
        err: {
          data: runs,
          error: debugGitHubHttp(res, "fetch", `GraphQL HTTP ${res.status} for ${repo.owner}/${repo.repo}`),
          ...httpFailure(res),
        } as GraphQLFetchResult,
      };
    const json = (await res.json()) as GqlBatchQueryResult;
    if (json.errors?.length) {
      debugError("GitHub", [...new Set(json.errors.map(e => e.message))].join(". "));
      const limited = json.errors.some(e => e.type === "RATE_LIMITED");
      return {
        err: { data: runs, error: limited ? GITHUB_BANNER.rateLimit : GITHUB_BANNER.fetchFailed } as GraphQLFetchResult,
      };
    }
    return { repoData: json.data?.repository ?? {} };
  };

  // The commits whose runs are still paging, once the first page is read.
  let pending: { sha: string; cursor: string }[] | undefined;
  try {
    const first = await postGql(buildBatchQuery(shas), { owner: repo.owner, repo: repo.repo });
    if ("err" in first) return first.err;
    pending = collectRunsFromRepoData(first.repoData, shas.length, runs);

    for (let page = 1; page < MAX_CHECK_SUITE_PAGES && pending.length > 0; page++) {
      const variables: Record<string, string> = { owner: repo.owner, repo: repo.repo };
      pending.forEach((p, i) => {
        variables[`oid${i}`] = p.sha;
        variables[`after${i}`] = p.cursor;
      });
      const next = await postGql(buildCheckSuitePageQuery(pending.length), variables);
      // The commits read whole keep their runs: only those still paging are incomplete.
      if ("err" in next) return { ...next.err, incomplete: pending.map(p => p.sha) };
      pending = collectRunsFromRepoData(next.repoData, pending.length, runs);
    }

    // Not an error: the batch's data stays usable, and failing it would refetch every page each refresh. The commits cut
    // short are `incomplete`: a run missing from them may be on a page not read.
    if (pending.length > 0) {
      debugError(
        "GitHub",
        `Check suites truncated after ${MAX_CHECK_SUITE_PAGES} pages for ${pending.length} commit(s)`,
      );
      return { data: runs, error: null, incomplete: pending.map(p => p.sha) };
    }
    return { data: runs, error: null };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      data: runs,
      error: bannerOrFallback(err, GITHUB_BANNER.fetchFailed, "GitHub"),
      ...(pending ? { incomplete: pending.map(p => p.sha) } : {}),
    };
  }
}

/** Follow GitHub `Link: rel="next"` only when origin matches the REST API base. */
export function nextGithubLink(linkHeader: string | null, apiOrigin: string): string | null {
  const match = linkHeader ? /<([^>]+)>\s*;\s*rel="next"/i.exec(linkHeader) : null;
  if (!match) return null;
  try {
    const next = new URL(match[1]);
    return next.origin === new URL(apiOrigin).origin ? next.href : null;
  } catch {
    return null;
  }
}

/**
 * Fetch all jobs (with steps) for a single workflow run.
 *
 * Follows `Link: rel="next"` up to MAX_JOB_PAGES.
 */
export async function fetchRunJobs(
  repo: GitHubRepo,
  token: string,
  runId: number,
  signal?: AbortSignal,
): Promise<GitHubJobFetchResult> {
  const headers = createHeaders(token);
  const origin = apiBase(repo);
  // Every attempt's jobs, so a re-run can show what the earlier attempts did.
  let url: string | null = `${origin}/actions/runs/${runId}/jobs?per_page=100&filter=all`;
  const jobs: GitHubJob[] = [];
  try {
    for (let page = 0; page < MAX_JOB_PAGES && url; page++) {
      const res = await fetchWithRetry(url, { headers, signal });
      if (!res.ok)
        return {
          jobs,
          error: debugGitHubHttp(res, "jobs", `Jobs HTTP ${res.status} for run ${runId}`),
          ...httpFailure(res),
        };
      const json = (await res.json()) as { jobs?: GitHubApiJob[] };
      jobs.push(...(json.jobs ?? []).map(mapApiJob));
      url = nextGithubLink(res.headers.get("link"), origin);
    }
    if (url) {
      debugError("GitHub", `Jobs for run ${runId} truncated after ${MAX_JOB_PAGES} pages`);
      return { jobs, error: GITHUB_BANNER.incomplete };
    }
    return { jobs, error: null };
  } catch (err) {
    if (signal?.aborted) throw err;
    // As an HTTP error on a later page: the pages read before it still show, with the error.
    return { jobs, error: bannerOrFallback(err, GITHUB_BANNER.jobsFailed, "GitHub") };
  }
}

/** The most annotation pages read for one job (100 each). */
const MAX_ANNOTATION_PAGES = 5;

/**
 * A job's annotations (an Actions job is a check run with the same id). Null when they could not be read, so the
 * caller asks again later; a failed job still shows without them.
 */
export async function fetchJobAnnotations(
  repo: GitHubRepo,
  token: string,
  jobId: number,
  signal?: AbortSignal,
): Promise<GitHubAnnotation[] | null> {
  const origin = apiBase(repo);
  let url: string | null = `${origin}/check-runs/${jobId}/annotations?per_page=100`;
  const annotations: GitHubAnnotation[] = [];
  try {
    // Every page: a failure can come after a page of notices. A page that cannot be read leaves them all unread.
    for (let page = 0; page < MAX_ANNOTATION_PAGES && url; page++) {
      const res = await fetchWithRetry(url, { headers: createHeaders(token), signal });
      if (!res.ok) {
        debugGitHubHttp(res, "jobs", `Annotations HTTP ${res.status} for job ${jobId}`);
        return null;
      }
      const json = (await res.json()) as unknown;
      if (!Array.isArray(json)) return null;
      for (const raw of json) {
        const item = raw as Record<string, unknown>;
        const level = item.annotation_level;
        if (level !== "failure" && level !== "warning" && level !== "notice") continue;
        annotations.push({
          level,
          path: typeof item.path === "string" ? item.path : "",
          line: typeof item.start_line === "number" && item.start_line > 0 ? item.start_line : null,
          message: typeof item.message === "string" ? item.message : "",
        });
      }
      url = nextGithubLink(res.headers.get("link"), origin);
    }
    return annotations;
  } catch (err) {
    if (signal?.aborted) throw err;
    debugError("GitHub", `Annotations for job ${jobId} failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * Fetch the plain-text log output for a single job.
 *
 * The GitHub API returns a redirect to a temporary pre-signed URL for the log
 * content.  We follow the redirect and return the raw text.
 *
 * An empty string is a job without output. A failed request throws its banner (`GitHub refused the token. …`,
 * `GitHub log failed.`), so the log dialog can say why instead of showing an empty log.
 */
export async function fetchJobLog(
  repo: GitHubRepo,
  token: string,
  jobId: number,
  signal?: AbortSignal,
): Promise<string> {
  try {
    // GitHub redirects to a pre-signed S3/Azure URL — follow the redirect.
    const res = await fetchWithRetry(`${apiBase(repo)}/actions/jobs/${jobId}/logs`, {
      headers: createHeaders(token),
      signal,
      redirect: "follow",
    });
    if (!res.ok) {
      debugGitHubHttp(res, "logs", `Logs HTTP ${res.status} for job ${jobId}`);
      const banner = githubHttpBanner(res, "logs");
      // A refused token says so, as on the runs: the service forgets a command's token.
      if (res.status === 401) throw new ProviderAuthError(banner);
      throw new Error(banner);
    }
    return await res.text();
  } catch (err) {
    if (signal?.aborted || failureOf(err) === "auth") throw err;
    throw new Error(bannerOrFallback(err, GITHUB_BANNER.logFailed, "GitHub"));
  }
}

/** The most pages of a run's artifacts read (100 each): a run that uploads one per test can have hundreds. */
export const MAX_ARTIFACT_PAGES = 5;

/** The artifacts a run uploaded, up to 500, and how many it has. A failed request throws its banner. */
export async function fetchRunArtifacts(
  repo: GitHubRepo,
  token: string,
  runId: number,
  signal?: AbortSignal,
): Promise<{ total: number; artifacts: GitHubArtifact[] }> {
  const artifacts: GitHubArtifact[] = [];
  let total: number | undefined;
  let listed = 0;
  for (let page = 1; page <= MAX_ARTIFACT_PAGES; page++) {
    const res = await fetchWithRetry(
      `${apiBase(repo)}/actions/runs/${runId}/artifacts?per_page=100${page > 1 ? `&page=${page}` : ""}`,
      { headers: createHeaders(token), signal },
    );
    if (!res.ok) {
      debugGitHubHttp(res, "fetch", `Artifacts HTTP ${res.status} for run ${runId}`);
      const banner = githubHttpBanner(res, "fetch");
      if (res.status === 401) throw new ProviderAuthError(banner);
      throw new Error(banner);
    }
    const json = (await res.json()) as { total_count?: number; artifacts?: Record<string, unknown>[] };
    const items = json.artifacts ?? [];
    total ??= json.total_count;
    listed += items.length;
    for (const item of items)
      if (typeof item.id === "number" && typeof item.name === "string")
        artifacts.push({
          id: item.id,
          name: item.name,
          sizeBytes: typeof item.size_in_bytes === "number" ? item.size_in_bytes : 0,
          expired: item.expired === true,
        });
    // A full page with more to come (or no count to tell): the next page.
    if (items.length < 100 || (total !== undefined && listed >= total)) break;
  }
  return { total: total ?? artifacts.length, artifacts };
}

/** The most pages of open pull requests read (100 each). */
const MAX_PULL_PAGES = 5;

/** One pull request as the API lists it, or null when a field codepulse needs is missing or of another type. */
export function mapApiPullRequest(raw: unknown): GitHubPullRequest | null {
  const item = raw as Record<string, unknown> | null;
  const head = item?.head as Record<string, unknown> | undefined;
  const base = item?.base as Record<string, unknown> | undefined;
  const user = item?.user as Record<string, unknown> | undefined;
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  const number = item?.number;
  const title = text(item?.title);
  const url = text(item?.html_url);
  const headSha = text(head?.sha);
  const headRef = text(head?.ref);
  const baseRef = text(base?.ref);
  if (typeof number !== "number" || title === null || url === null || headRef === null || baseRef === null) return null;
  if (!headSha || !/^[0-9a-f]{40}$/i.test(headSha)) return null;
  const baseSha = text(base?.sha) ?? "";
  const mergedAt = text(item?.merged_at);
  const closedAt = mergedAt ?? text(item?.closed_at);
  return {
    number,
    state: mergedAt ? "merged" : item?.state === "closed" && closedAt ? "closed" : "open",
    title,
    url,
    draft: item?.draft === true,
    author: text(user?.login) ?? "",
    headSha: headSha.toLowerCase(),
    headRef,
    baseRef,
    baseSha: /^[0-9a-f]{40}$/i.test(baseSha) ? baseSha.toLowerCase() : "",
    createdAt: text(item?.created_at) ?? "",
    updatedAt: text(item?.updated_at) ?? "",
    closedAt: item?.state === "closed" ? closedAt : null,
  };
}

/**
 * Pull requests by a list query, up to `maxPages` pages; on a failure, its banner and what was read before it. Each
 * failure goes to Debug once, naming the list (`what`).
 */
async function fetchPullRequestPages(
  repo: GitHubRepo,
  token: string,
  what: string,
  query: string,
  maxPages: number,
  signal?: AbortSignal,
  /** Sorted by update, newest first: stop after the page that reaches back past this time. */
  until?: string,
  perPage = 100,
): Promise<GitHubResult<GitHubPullRequest[]> & { complete: boolean }> {
  const origin = apiBase(repo);
  let url: string | null = `${origin}/pulls?${query}&per_page=${perPage}`;
  const pulls: GitHubPullRequest[] = [];
  const seen = new Set<number>();
  try {
    for (let page = 0; page < maxPages && url; page++) {
      const res = await fetchWithRetry(url, { headers: createHeaders(token), signal });
      if (!res.ok)
        return {
          data: pulls,
          complete: false,
          error: debugGitHubHttp(
            res,
            "fetch",
            // GitHub answers 404 for a private repository the token can't see, as for one that doesn't exist.
            `${what} HTTP ${res.status}${res.status === 404 ? ": the token can't see the repository, or lacks Pull requests: Read" : ""}`,
          ),
          ...httpFailure(res),
        };
      const json = (await res.json()) as unknown;
      if (!Array.isArray(json)) {
        debugError("GitHub", `${what}: not a list`);
        return { data: pulls, complete: false, error: GITHUB_BANNER.fetchFailed };
      }
      const list = json.flatMap(raw => mapApiPullRequest(raw) ?? []);
      // A list that moved while it was read (one updated meanwhile) can give a pull request again on the next page:
      // the first copy, the newer, is kept.
      for (const pull of list) {
        if (seen.has(pull.number)) continue;
        seen.add(pull.number);
        pulls.push(pull);
      }
      const oldest = list.at(-1)?.updatedAt ?? "";
      url = until && oldest && oldest < until ? null : nextGithubLink(res.headers.get("link"), origin);
    }
    if (url) debugError("GitHub", `${what} truncated after ${maxPages} pages`);
    return { data: pulls, complete: url === null, error: null };
  } catch (err) {
    if (signal?.aborted) throw err;
    const message = err instanceof Error ? err.message : String(err);
    debugError("GitHub", `${what}: ${message}`);
    return { data: pulls, complete: false, error: isBanner(message) ? message : GITHUB_BANNER.fetchFailed };
  }
}

/** The repository's open pull requests, newest first. */
export const fetchOpenPullRequests = (repo: GitHubRepo, token: string, signal?: AbortSignal) =>
  fetchPullRequestPages(repo, token, "Open pull requests", "state=open", MAX_PULL_PAGES, signal);

/** The Dashboard's longest time window: closed pull requests are read back that far. */
const CLOSED_PULLS_DAYS = Math.max(...DASHBOARD_WINDOW_DAYS);
/**
 * The pull requests merged or closed most recently (by their last update), back as far as the Dashboard's longest
 * window shows: page after page of 100, up to 5.
 */
export const fetchClosedPullRequests = (repo: GitHubRepo, token: string, signal?: AbortSignal) =>
  fetchPullRequestPages(
    repo,
    token,
    "Closed pull requests",
    "state=closed&sort=updated&direction=desc",
    MAX_PULL_PAGES,
    signal,
    new Date(Date.now() - CLOSED_PULLS_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  );

/**
 * The pull requests updated since a time, open or ended, newest update first: what changed since the last read, in a
 * request of a few. `complete` is false when there were more than 10 pages of them (then a whole read is cheaper) or a
 * page failed.
 */
export const fetchUpdatedPullRequests = (repo: GitHubRepo, token: string, since: string, signal?: AbortSignal) =>
  fetchPullRequestPages(
    repo,
    token,
    "Updated pull requests",
    "state=all&sort=updated&direction=desc",
    10,
    signal,
    since,
    10,
  );
