import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  fetchCIDataForSHAs,
  fetchClosedPullRequests,
  fetchJobAnnotations,
  fetchJobLog,
  fetchOpenPullRequests,
  fetchRunJobs,
  fetchUpdatedPullRequests,
  MAX_CHECK_SUITE_PAGES,
  MAX_JOB_PAGES,
  mapApiPullRequest,
  nextGithubLink,
} from "../src/adapters/github/api";
import { clearDebugEvents, getDebugEvents } from "../src/core/debug-events";
import { GITHUB_BANNER } from "../src/core/github/banner";
import {
  aggregateRunsToGraphBadge,
  buildCommitDataMap,
  buildGraphBadges,
  GQL_BATCH_SIZE,
  mapRunToBadge,
} from "../src/core/github/commit-data";
import { isTrustedGitHubHost, normalizeGitHubHost, parseGitHubRemote } from "../src/core/github/host";
import type { GitHubApiJob } from "../src/core/github/types";
import { failureOf } from "../src/core/provider-failure";

describe("parseGitHubRemote & host helpers", () => {
  it.each([
    ["HTTPS .git", "https://github.com/owner/repo.git", "github.com", "owner", "repo"],
    ["HTTPS no .git", "https://github.com/owner/repo", "github.com", "owner", "repo"],
    ["HTTPS trailing slash", "https://github.com/owner/repo/", "github.com", "owner", "repo"],
    ["HTTPS .git + slash", "https://github.com/owner/repo.git/", "github.com", "owner", "repo"],
    ["org with hyphens", "https://github.com/my-org/my-repo.git", "github.com", "my-org", "my-repo"],
    ["org with underscores/dots", "https://github.com/my_org/my.repo", "github.com", "my_org", "my.repo"],
    ["case-insensitive domain", "https://GitHub.COM/Owner/Repo.git", "GitHub.COM", "Owner", "Repo"],
    ["GHE HTTPS", "https://github.example.com/owner/repo.git", "github.example.com", "owner", "repo"],
    ["SSH scp .git", "git@github.com:owner/repo.git", "github.com", "owner", "repo"],
    ["SSH scp no .git", "git@github.com:owner/repo", "github.com", "owner", "repo"],
    ["SSH scp hyphens", "git@github.com:my-org/my-repo.git", "github.com", "my-org", "my-repo"],
    ["GHE SSH", "git@github.example.com:owner/repo.git", "github.example.com", "owner", "repo"],
    ["ssh:// with git@", "ssh://git@github.com/owner/repo.git", "github.com", "owner", "repo"],
    ["ssh:// without git@", "ssh://github.com/owner/repo.git", "github.com", "owner", "repo"],
    ["ssh:// without .git", "ssh://git@github.com/owner/repo", "github.com", "owner", "repo"],
    ["GitLab HTTPS", "https://gitlab.com/owner/repo.git", "gitlab.com", "owner", "repo"],
    ["GitLab SSH", "git@gitlab.com:owner/repo.git", "gitlab.com", "owner", "repo"],
    ["Bitbucket HTTPS", "https://bitbucket.org/owner/repo.git", "bitbucket.org", "owner", "repo"],
    ["self-hosted HTTPS", "https://git.example.com/owner/repo.git", "git.example.com", "owner", "repo"],
    ["trimmed whitespace", "  https://github.com/owner/repo.git  ", "github.com", "owner", "repo"],
  ])("parseGitHubRemote(%s)", (_label, url, hostname, owner, repo) => {
    expect(parseGitHubRemote(url)).toEqual({ hostname, owner, repo });
  });

  it.each(["", "   ", "not-a-url", "https://github.com/owner", "https://github.com/"])(
    "parseGitHubRemote rejects malformed %j",
    url => expect(parseGitHubRemote(url)).toBeNull(),
  );

  it.each([
    ["ghe.example.com", "ghe.example.com"],
    ["ghe.example.com:8443", "ghe.example.com:8443"],
    ["https://ghe.example.com", null],
    ["ghe.example.com/foo", null],
  ])("normalizeGitHubHost(%s) → %p", (host, expected) => expect(normalizeGitHubHost(host)).toBe(expected));

  it.each([
    ["github.com", null, true],
    ["ghe.example.com", "ghe.example.com", true],
    ["gitlab.com", "ghe.example.com", false],
  ])("isTrustedGitHubHost(%s, %p) → %p", (host, trusted, expected) =>
    expect(isTrustedGitHubHost(host, trusted)).toBe(expected),
  );
});

describe("badge & commit-data mapping", () => {
  it.each([
    ["completed", "success", "pass"],
    ["completed", "failure", "fail"],
    ["completed", "cancelled", "unknown"],
    ["completed", "timed_out", "fail"],
    ["completed", "startup_failure", "fail"],
    ["completed", "skipped", "unknown"],
    ["completed", "neutral", "unknown"],
    ["completed", "action_required", "unknown"],
    ["completed", null, "unknown"],
    ["in_progress", null, "running"],
    ["queued", null, "running"],
    ["waiting", null, "running"],
    ["requested", null, "running"],
    ["pending", null, "running"],
  ] as const)("mapRunToBadge(%s, %p) → %p", (status, conclusion, expected) => {
    expect(mapRunToBadge(status, conclusion)).toBe(expected);
  });

  const makeRun = (
    overrides: Partial<{
      id: number;
      status: string;
      conclusion: string | null;
      updatedAt: string;
      headSha: string;
    }> = {},
  ) => ({
    id: 1,
    name: "CI",
    status: "completed",
    conclusion: "success" as string | null,
    headSha: "abc123",
    event: "push",
    runNumber: 1,
    updatedAt: "2024-01-01T01:00:00Z",
    ...overrides,
  });

  it.each([
    [
      "queued run counts as running and latestStatus=queued",
      [makeRun({ status: "queued", conclusion: null })],
      { badge: "running", runningCount: 1, latestStatus: "queued" },
    ],
    [
      "all passing",
      [makeRun({ id: 1 }), makeRun({ id: 2 }), makeRun({ id: 3 })],
      { badge: "pass", passCount: 3, failCount: 0, runningCount: 0 },
    ],
    [
      "any failing",
      [makeRun({ id: 1 }), makeRun({ id: 2, conclusion: "failure" }), makeRun({ id: 3 })],
      { badge: "fail", failCount: 1, passCount: 2 },
    ],
    [
      "any running",
      [makeRun({ id: 1 }), makeRun({ id: 2, status: "in_progress", conclusion: null })],
      { badge: "running", runningCount: 1, passCount: 1 },
    ],
    [
      "fail beats running",
      [makeRun({ id: 1, status: "in_progress", conclusion: null }), makeRun({ id: 2, conclusion: "failure" })],
      { badge: "fail" },
    ],
    [
      "latest run identified",
      [
        makeRun({ id: 1, updatedAt: "2024-01-01T00:00:00Z" }),
        makeRun({ id: 2, updatedAt: "2024-01-02T00:00:00Z", conclusion: "failure" }),
      ],
      { latestRunAt: "2024-01-02T00:00:00Z", latestStatus: "fail" },
    ],
    ["empty runs", [], { badge: "unknown", passCount: 0, latestRunAt: "" }],
  ])("aggregateRunsToGraphBadge: %s", (_label, runs, expected) => {
    expect(aggregateRunsToGraphBadge("abc123", runs)).toMatchObject(expected);
  });

  it("buildGraphBadges groups runs by SHA and handles empty input", () => {
    const badges = buildGraphBadges([
      makeRun({ id: 1, headSha: "sha1" }),
      makeRun({ id: 2, headSha: "sha1", conclusion: "failure" }),
      makeRun({ id: 3, headSha: "sha2" }),
    ]);
    expect(badges.size).toBe(2);
    expect(badges.get("sha1")?.badge).toBe("fail");
    expect(badges.get("sha2")?.badge).toBe("pass");
    expect(buildGraphBadges([])).toEqual(new Map());
  });

  it("buildCommitDataMap groups newest-first and handles empty input", () => {
    const map = buildCommitDataMap([
      makeRun({ id: 1, headSha: "sha1", updatedAt: "2024-01-01T00:00:00Z" }),
      makeRun({ id: 2, headSha: "sha1", updatedAt: "2024-01-02T00:00:00Z" }),
    ]);
    expect(map.get("sha1")?.runs.map(r => r.id)).toEqual([2, 1]);
    expect(buildCommitDataMap([])).toEqual(new Map());
  });
});

const TEST_REPO = { hostname: "github.com", owner: "owner", repo: "repo" };
const TEST_TOKEN = "ghp_test";
const realFetch = globalThis.fetch;

const mockFetch = (fn: (...args: never[]) => Promise<Response>) => {
  globalThis.fetch = fn as unknown as typeof fetch;
};
const respondJson = (body: unknown, init?: ResponseInit) => mockFetch(mock(async () => Response.json(body, init)));

afterEach(() => {
  clearDebugEvents();
  globalThis.fetch = realFetch;
});

function makeApiJob(overrides: Partial<GitHubApiJob> = {}): GitHubApiJob {
  return {
    id: 1,
    name: "build",
    status: "completed",
    conclusion: "success",
    started_at: "2024-01-01T00:00:00Z",
    completed_at: "2024-01-01T00:01:00Z",
    steps: [
      {
        name: "Checkout",
        status: "completed",
        conclusion: "success",
        number: 1,
        started_at: "2024-01-01T00:00:00Z",
        completed_at: "2024-01-01T00:00:10Z",
      },
      {
        name: "Build",
        status: "completed",
        conclusion: "success",
        number: 2,
        started_at: "2024-01-01T00:00:10Z",
        completed_at: "2024-01-01T00:01:00Z",
      },
    ],
    ...overrides,
  };
}

describe("fetchRunJobs & nextGithubLink", () => {
  it("returns mapped jobs with steps and handles missing steps array", async () => {
    respondJson({ jobs: [makeApiJob(), { ...makeApiJob({ id: 2 }), steps: undefined as unknown as [] }] });
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(error).toBeNull();
    expect(jobs).toHaveLength(2);
    expect(jobs[0].name).toBe("build");
    expect(jobs[0].steps.map(s => [s.name, s.number])).toEqual([
      ["Checkout", 1],
      ["Build", 2],
    ]);
    expect(jobs[1].steps).toEqual([]);
  });

  it("asks for the jobs of every attempt and keeps each job's attempt", async () => {
    let url = "";
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        url = String(input);
        return Response.json({ jobs: [makeApiJob({ id: 1, run_attempt: 1 }), makeApiJob({ id: 2, run_attempt: 2 })] });
      }),
    );
    const { jobs } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(url).toContain("/actions/runs/123/jobs?per_page=100&filter=all");
    expect(jobs.map(j => j.runAttempt)).toEqual([1, 2]);
  });

  it.each([
    ["404", async () => new Response(null, { status: 404 }), "404"],
    [
      "network error",
      async () => {
        throw new Error("Network failure");
      },
      "Network failure",
    ],
  ])("returns explicit error (no throw) on %s", async (_l, handler, debugMatch) => {
    mockFetch(mock(handler));
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 999);
    expect(error).toBe(GITHUB_BANNER.jobsFailed);
    expect(jobs).toEqual([]);
    expect(getDebugEvents().some(e => e.message.includes(debugMatch))).toBe(true);
  });

  it("follows Link rel=next and reports incomplete at the page limit", async () => {
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return n === 1
          ? Response.json(
              { jobs: [makeApiJob({ id: 1, name: "a" })] },
              { headers: { Link: '<https://api.github.com/repos/o/r/actions/runs/123/jobs?page=2>; rel="next"' } },
            )
          : Response.json({ jobs: [makeApiJob({ id: 2, name: "b" })] });
      }),
    );
    const ok = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(ok.error).toBeNull();
    expect(ok.jobs.map(j => j.name)).toEqual(["a", "b"]);
    expect(n).toBe(2);

    n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return Response.json(
          { jobs: [makeApiJob({ id: n, name: `job-${n}` })] },
          { headers: { Link: `<https://api.github.com/repos/o/r/actions/runs/123/jobs?page=${n + 1}>; rel="next"` } },
        );
      }),
    );
    const capped = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(capped.error).toBe(GITHUB_BANNER.incomplete);
    expect(capped.jobs).toHaveLength(MAX_JOB_PAGES);
    expect(n).toBe(MAX_JOB_PAGES);
  });

  it("nextGithubLink enforces matching origin", () => {
    expect(nextGithubLink('<https://api.github.com/repos/o/r/jobs?page=2>; rel="next"', "https://api.github.com")).toBe(
      "https://api.github.com/repos/o/r/jobs?page=2",
    );
    expect(nextGithubLink('<https://evil.example/jobs>; rel="next"', "https://api.github.com")).toBeNull();
  });
});

function makeBatchResponse(
  commits: Array<{
    sha: string;
    pageInfo?: { hasNextPage: boolean; endCursor: string | null };
    suites: Array<{
      status?: string;
      conclusion?: string | null;
      branch?: { name: string } | null;
      wfRunId?: number;
      wfRunNumber?: number;
      wfName?: string;
      event?: string;
    }>;
  }>,
) {
  const repository: Record<string, unknown> = {};
  commits.forEach((c, i) => {
    repository[`c${i}`] = {
      oid: c.sha,
      checkSuites: {
        pageInfo: c.pageInfo ?? { hasNextPage: false, endCursor: null },
        nodes: c.suites.map(s => ({
          status: s.status ?? "COMPLETED",
          conclusion: s.conclusion !== undefined ? s.conclusion : "SUCCESS",
          ...(s.branch !== undefined ? { branch: s.branch } : {}),
          workflowRun:
            s.wfRunId !== undefined
              ? {
                  databaseId: s.wfRunId,
                  runNumber: s.wfRunNumber ?? 1,
                  event: s.event ?? "push",
                  updatedAt: "2024-01-02T00:00:00Z",
                  workflow: { name: s.wfName ?? "CI" },
                }
              : null,
        })),
      },
    };
  });
  return { data: { repository } };
}

describe("fetchCIDataForSHAs", () => {
  it("maps runs across commits, skips non-Actions suites, normalises status/conclusion, and maps multiple runs per commit", async () => {
    respondJson(
      makeBatchResponse([
        {
          sha: "aaa",
          suites: [
            { wfRunId: undefined },
            { wfRunId: 1, wfName: "CI" },
            { wfRunId: 10, wfName: "Lint", status: "COMPLETED", conclusion: "FAILURE" },
          ],
        },
        { sha: "bbb", suites: [{ wfRunId: 2, wfName: "Deploy", status: "IN_PROGRESS", conclusion: null }] },
        { sha: "eee", suites: [] },
      ]),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["aaa", "bbb", "eee"]);
    expect(result.data.map(r => [r.headSha, r.id, r.name, r.status, r.conclusion])).toEqual([
      ["aaa", 1, "CI", "completed", "success"],
      ["aaa", 10, "Lint", "completed", "failure"],
      ["bbb", 2, "Deploy", "in_progress", null],
    ]);
  });

  it.each([
    ["HTTP 401", async () => new Response(null, { status: 401 }), GITHUB_BANNER.tokenExpired, null],
    ["HTTP 403", async () => new Response(null, { status: 403 }), GITHUB_BANNER.fetchFailed, "403"],
    [
      "GraphQL errors",
      async () => Response.json({ errors: [{ message: "Not Found" }] }),
      GITHUB_BANNER.fetchFailed,
      "Not Found",
    ],
    [
      "network error",
      async () => {
        throw new Error("Network failure");
      },
      GITHUB_BANNER.fetchFailed,
      "Network failure",
    ],
  ])("handles %s gracefully", async (_label, handler, expectedBanner, debugMatch) => {
    mockFetch(mock(handler));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.data).toEqual([]);
    expect(result.error).toBe(expectedBanner);
    if (debugMatch) expect(getDebugEvents().some(e => e.message.includes(debugMatch))).toBe(true);
  });

  it("sends POST with Bearer auth, aliased OIDs, branch field, and omits WorkflowRun.jobs", async () => {
    let url = "";
    let auth = "";
    let body: { query: string; variables: Record<string, unknown> } = { query: "", variables: {} };
    mockFetch(
      mock(async (u: string, init: RequestInit) => {
        url = u;
        auth = new Headers(init.headers as HeadersInit).get("authorization") ?? "";
        body = JSON.parse(init.body as string);
        return Response.json(
          makeBatchResponse([
            {
              sha: "sha1",
              suites: [
                { wfRunId: 1, wfName: "CI", event: "pull_request", branch: { name: "feature/login" } },
                { wfRunId: 2, wfName: "Fork", event: "pull_request", branch: null },
              ],
            },
          ]),
        );
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["sha1", "sha2"]);
    expect(url).toBe("https://api.github.com/graphql");
    expect(auth).toBe(`Bearer ${TEST_TOKEN}`);
    expect(body.variables).toEqual({ owner: "owner", repo: "repo" });
    expect(body.query).toContain('c0: object(oid: "sha1")');
    expect(body.query).toContain('c1: object(oid: "sha2")');
    expect(body.query).toContain("branch { name }");
    expect(body.query).not.toContain("jobs(");
    expect(result.data.map(r => [r.name, r.headBranch])).toEqual([
      ["CI", "feature/login"],
      ["Fork", undefined],
    ]);
    expect("headBranch" in (result.data[1] ?? {})).toBe(false);
  });

  it("paginates check suites and logs truncation at the page limit", async () => {
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return Response.json(
          makeBatchResponse([
            n === 1
              ? {
                  sha: "sha",
                  pageInfo: { hasNextPage: true, endCursor: "CURSOR" },
                  suites: [{ wfRunId: 1, wfName: "CI" }],
                }
              : { sha: "sha", suites: [{ wfRunId: 2, wfName: "Deploy", conclusion: "FAILURE" }] },
          ]),
        );
      }),
    );
    const paged = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["sha"]);
    expect(n).toBe(2);
    expect(paged.data.map(r => r.name)).toEqual(["CI", "Deploy"]);
    expect(paged.error).toBeNull();

    n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return Response.json(
          makeBatchResponse([
            { sha: "abc", pageInfo: { hasNextPage: true, endCursor: `PAGE${n}` }, suites: [{ wfRunId: n }] },
          ]),
        );
      }),
    );
    const capped = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(capped.error).toBeNull();
    expect(capped.data).toHaveLength(MAX_CHECK_SUITE_PAGES);
    expect(n).toBe(MAX_CHECK_SUITE_PAGES);
    expect(getDebugEvents().some(e => e.message.includes("Check suites truncated"))).toBe(true);
  });

  it("keeps GraphQL failures visible and deduplicates their messages", async () => {
    let calls = 0;
    mockFetch(
      mock(async () => {
        calls++;
        return Response.json({
          errors: [
            { message: "Field jobs does not exist on type WorkflowRun" },
            { message: "Not Found" },
            { message: "Not Found" },
          ],
        });
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.error).toBe(GITHUB_BANNER.fetchFailed);
    expect(calls).toBe(1);
    const errors = getDebugEvents().filter(e => e.status === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message.match(/Not Found/g)).toHaveLength(1);
    expect(errors[0].message).toContain("Field jobs does not exist");
  });

  it("handles empty shas without fetching, null aliases, and positive GQL_BATCH_SIZE", async () => {
    let called = false;
    mockFetch(
      mock(async () => {
        called = true;
        return Response.json({});
      }),
    );
    expect((await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, [])).data).toEqual([]);
    expect(called).toBe(false);
    respondJson({ data: { repository: { c0: null } } });
    expect((await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["unknown-sha"])).data).toEqual([]);
    expect(GQL_BATCH_SIZE).toBeGreaterThan(0);
  });
});

describe("fetchJobLog & fetchJobAnnotations", () => {
  it("fetchJobLog returns log text or empty string", async () => {
    mockFetch(mock(async () => new Response("line 1\nline 2", { status: 200 })));
    expect(await fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).toBe("line 1\nline 2");
    mockFetch(mock(async () => new Response("", { status: 200 })));
    expect(await fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).toBe("");
  });

  it.each([
    ["401", async () => new Response(null, { status: 401 }), GITHUB_BANNER.tokenExpired, "auth"],
    [
      "rate limit",
      async () => new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
      GITHUB_BANNER.rateLimit,
      null,
    ],
    ["404", async () => new Response(null, { status: 404 }), GITHUB_BANNER.logFailed, null],
    [
      "network",
      async () => {
        throw new Error("socket hang up");
      },
      GITHUB_BANNER.logFailed,
      null,
    ],
  ] as const)("fetchJobLog throws on %s", async (_l, handler, expected, failureKind) => {
    mockFetch(mock(handler));
    const err = await fetchJobLog(TEST_REPO, TEST_TOKEN, 7).catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(expected);
    if (failureKind) expect(failureOf(err)).toBe(failureKind);
  });

  it("fetchJobAnnotations maps fields, returns null on failure, and paginates", async () => {
    let url = "";
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        url = String(input);
        return Response.json([
          {
            path: "src/auth.test.ts",
            start_line: 42,
            annotation_level: "failure",
            message: "Expected 200, received 401\n  at line 42",
            title: "auth test",
          },
          { path: ".github", start_line: 0, annotation_level: "warning", message: "Node 16 is deprecated" },
        ]);
      }),
    );
    expect(await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5)).toEqual([
      { level: "failure", path: "src/auth.test.ts", line: 42, message: "Expected 200, received 401\n  at line 42" },
      { level: "warning", path: ".github", line: null, message: "Node 16 is deprecated" },
    ]);
    expect(url).toEndWith("/repos/owner/repo/check-runs/5/annotations?per_page=100");

    mockFetch(mock(async () => new Response(null, { status: 403 })));
    expect(await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5)).toBeNull();

    const notice = { path: "a.ts", start_line: 1, annotation_level: "notice", message: "note" };
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const u = String(input);
        urls.push(u);
        return u.includes("page=2")
          ? Response.json([{ path: "b.ts", start_line: 9, annotation_level: "failure", message: "boom" }])
          : Response.json(
              Array.from({ length: 100 }, () => notice),
              { headers: { link: `<${u}&page=2>; rel="next"` } },
            );
      }),
    );
    const annotations = await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5);
    expect(urls).toHaveLength(2);
    expect(annotations).toHaveLength(101);
    expect(annotations?.at(-1)).toEqual({ level: "failure", path: "b.ts", line: 9, message: "boom" });
  });
});

describe("pull request APIs", () => {
  const apiPull = (overrides: Record<string, unknown> = {}) => ({
    number: 123,
    title: "feat: retry",
    html_url: "https://github.com/owner/repo/pull/123",
    draft: false,
    user: { login: "mei" },
    head: { sha: "A".repeat(40), ref: "feature/retry" },
    base: { ref: "main", sha: "B".repeat(40) },
    updated_at: "2026-03-02T09:00:00Z",
    ...overrides,
  });

  it("reads every page of open pull requests, and leaves out one it cannot read", async () => {
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return urls.length === 1
          ? Response.json([apiPull(), apiPull({ number: "x" }), apiPull({ head: { sha: "nope" } })], {
              headers: { link: '<https://api.github.com/repos/owner/repo/pulls?state=open&page=2>; rel="next"' },
            })
          : Response.json([apiPull({ number: 7, draft: true, user: null })]);
      }),
    );
    const { data, error } = await fetchOpenPullRequests(TEST_REPO, TEST_TOKEN);
    expect(error).toBeNull();
    expect(urls[0]).toContain("/pulls?state=open&per_page=100");
    expect(data).toEqual([
      {
        number: 123,
        title: "feat: retry",
        url: "https://github.com/owner/repo/pull/123",
        draft: false,
        author: "mei",
        headSha: "a".repeat(40),
        headRef: "feature/retry",
        baseRef: "main",
        baseSha: "b".repeat(40),
        state: "open",
        createdAt: "",
        updatedAt: "2026-03-02T09:00:00Z",
        closedAt: null,
      },
      expect.objectContaining({ number: 7, draft: true, author: "" }),
    ]);
  });

  it("maps open, merged, closed, and missing-head pull requests", () => {
    const at = "2026-03-02T09:00:00Z";
    expect(mapApiPullRequest(apiPull({ created_at: at }))).toMatchObject({
      state: "open",
      createdAt: at,
      closedAt: null,
    });
    expect(mapApiPullRequest(apiPull({ state: "closed", merged_at: at, closed_at: at }))).toMatchObject({
      state: "merged",
      closedAt: at,
    });
    expect(mapApiPullRequest(apiPull({ state: "closed", merged_at: null, closed_at: at }))).toMatchObject({
      state: "closed",
      closedAt: at,
    });
    expect(mapApiPullRequest(apiPull({ head: { ref: "x" } }))).toBeNull();
  });

  it("closed ones stop once a page reaches past the 30-day window", async () => {
    const closed = (number: number, daysAgo: number) => {
      const ts = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      return apiPull({ number, state: "closed", merged_at: ts, closed_at: ts, updated_at: ts });
    };
    const pages = [[closed(10, 1), closed(9, 12)], [closed(8, 20), closed(7, 40)], [closed(6, 50)]];
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const page = urls.push(String(input));
        return Response.json(pages[page - 1] ?? [], {
          headers: {
            link: `<https://api.github.com/repos/owner/repo/pulls?state=closed&page=${page + 1}>; rel="next"`,
          },
        });
      }),
    );
    const { data, error } = await fetchClosedPullRequests(TEST_REPO, TEST_TOKEN);
    expect(error).toBeNull();
    expect(urls[0]).toContain("state=closed&sort=updated&direction=desc&per_page=100");
    expect(urls).toHaveLength(2);
    expect(data.map(pr => [pr.number, pr.state])).toEqual([
      [10, "merged"],
      [9, "merged"],
      [8, "merged"],
      [7, "merged"],
    ]);
  });

  it("logs a helpful 404 message and reports 401 auth failure", async () => {
    mockFetch(mock(async () => new Response(null, { status: 404 })));
    expect((await fetchClosedPullRequests(TEST_REPO, TEST_TOKEN)).error).toBe(GITHUB_BANNER.fetchFailed);
    expect(
      getDebugEvents()
        .filter(e => e.source === "GitHub" && e.status === "error")
        .map(e => e.message),
    ).toEqual(["Closed pull requests HTTP 404: the token can't see the repository, or lacks Pull requests: Read"]);
    mockFetch(mock(async () => new Response(null, { status: 401 })));
    expect(await fetchOpenPullRequests(TEST_REPO, TEST_TOKEN)).toEqual({
      data: [],
      complete: false,
      error: GITHUB_BANNER.tokenExpired,
      failure: "auth",
    });
  });

  it("fetchUpdatedPullRequests stops at cutoff, deduplicates across pages, and marks incomplete past 10 pages", async () => {
    const at = (m: number) => `2026-03-02T09:${String(m).padStart(2, "0")}:00Z`;
    const servePages = (pages: unknown[][]) => {
      const urls: string[] = [];
      mockFetch(
        mock(async (input: RequestInfo | URL) => {
          const page = urls.push(String(input));
          return Response.json(pages[page - 1] ?? [], {
            headers: { link: `<https://api.github.com/repos/owner/repo/pulls?state=all&page=${page + 1}>; rel="next"` },
          });
        }),
      );
      return urls;
    };

    const u1 = servePages([
      [apiPull({ number: 5, updated_at: at(50) }), apiPull({ number: 4, updated_at: at(40) })],
      [apiPull({ number: 3, state: "closed", merged_at: at(30), closed_at: at(30), updated_at: at(30) })],
      [apiPull({ number: 2, updated_at: at(10) })],
    ]);
    const r1 = await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, at(35));
    expect(r1.error).toBeNull();
    expect(r1.complete).toBe(true);
    expect(u1[0]).toContain("/pulls?state=all&sort=updated&direction=desc&per_page=10");
    expect(u1).toHaveLength(2);
    expect(r1.data.map(pr => [pr.number, pr.state])).toEqual([
      [5, "open"],
      [4, "open"],
      [3, "merged"],
    ]);

    servePages([
      [apiPull({ number: 3, updated_at: at(50) }), apiPull({ number: 2, updated_at: at(40) })],
      [apiPull({ number: 2, updated_at: at(40) }), apiPull({ number: 1, updated_at: "2026-03-02T08:00:00Z" })],
    ]);
    expect((await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, at(0))).data.map(pr => pr.number)).toEqual([3, 2, 1]);

    const u3 = servePages(Array.from({ length: 12 }, (_, i) => [apiPull({ number: 99 - i, updated_at: at(50) })]));
    const r3 = await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, at(0));
    expect(r3.error).toBeNull();
    expect(r3.complete).toBe(false);
    expect(u3).toHaveLength(10);
  });
});
