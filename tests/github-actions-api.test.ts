import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  fetchCIDataForSHAs,
  fetchClosedPullRequests,
  fetchJobAnnotations,
  fetchJobLog,
  fetchOpenPullRequests,
  fetchRunArtifacts,
  fetchRunJobs,
  fetchUpdatedPullRequests,
  MAX_ARTIFACT_PAGES,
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

// ── parseGitHubRemote ─────────────────────────────────────────────────────

describe("parseGitHubRemote", () => {
  describe("HTTPS URLs", () => {
    it.each([
      [
        "parses standard HTTPS URL with .git suffix",
        "https://github.com/owner/repo.git",
        "github.com",
        "owner",
        "repo",
      ],
      ["parses HTTPS URL without .git suffix", "https://github.com/owner/repo", "github.com", "owner", "repo"],
      ["parses HTTPS URL with trailing slash", "https://github.com/owner/repo/", "github.com", "owner", "repo"],
      [
        "parses HTTPS URL with .git and trailing slash",
        "https://github.com/owner/repo.git/",
        "github.com",
        "owner",
        "repo",
      ],
      ["handles org names with hyphens", "https://github.com/my-org/my-repo.git", "github.com", "my-org", "my-repo"],
      [
        "handles org names with underscores and dots",
        "https://github.com/my_org/my.repo",
        "github.com",
        "my_org",
        "my.repo",
      ],
      ["reads the domain in lower case", "https://GitHub.COM/Owner/Repo.git", "github.com", "Owner", "Repo"],
      [
        "parses GitHub Enterprise HTTPS URL",
        "https://github.example.com/owner/repo.git",
        "github.example.com",
        "owner",
        "repo",
      ],
    ])("%s", (_label, url, hostname, owner, repo) => {
      expect(parseGitHubRemote(url)).toEqual({ hostname, owner, repo });
    });
  });

  describe("SSH scp-style URLs", () => {
    it.each([
      ["parses git@ SSH URL with .git suffix", "git@github.com:owner/repo.git", "github.com", "owner", "repo"],
      ["parses git@ SSH URL without .git suffix", "git@github.com:owner/repo", "github.com", "owner", "repo"],
      [
        "handles org/repo with hyphens in SSH format",
        "git@github.com:my-org/my-repo.git",
        "github.com",
        "my-org",
        "my-repo",
      ],
      [
        "parses GitHub Enterprise SSH URL",
        "git@github.example.com:owner/repo.git",
        "github.example.com",
        "owner",
        "repo",
      ],
    ])("%s", (_label, url, hostname, owner, repo) => {
      expect(parseGitHubRemote(url)).toEqual({ hostname, owner, repo });
    });
  });

  describe("SSH protocol URLs", () => {
    it.each([
      ["parses ssh:// URL with git@ prefix", "ssh://git@github.com/owner/repo.git"],
      ["parses ssh:// URL without git@ prefix", "ssh://github.com/owner/repo.git"],
      ["parses ssh:// URL without .git suffix", "ssh://git@github.com/owner/repo"],
    ])("%s", (_label, url) => {
      expect(parseGitHubRemote(url)).toEqual({ hostname: "github.com", owner: "owner", repo: "repo" });
    });
  });

  describe("non-GitHub hosted services — parsed with their hostname", () => {
    it.each([
      ["parses GitLab HTTPS URL (hostname=gitlab.com)", "https://gitlab.com/owner/repo.git", "gitlab.com"],
      ["parses GitLab SSH URL (hostname=gitlab.com)", "git@gitlab.com:owner/repo.git", "gitlab.com"],
      ["parses Bitbucket URL (hostname=bitbucket.org)", "https://bitbucket.org/owner/repo.git", "bitbucket.org"],
      ["parses self-hosted git URL", "https://git.example.com/owner/repo.git", "git.example.com"],
    ])("%s", (_label, url, hostname) => {
      expect(parseGitHubRemote(url)).toEqual({ hostname, owner: "owner", repo: "repo" });
    });
  });

  describe("malformed URLs — return null", () => {
    it.each([
      ["empty string", ""],
      ["whitespace-only string", "   "],
      ["malformed URL", "not-a-url"],
      ["URL missing repo part", "https://github.com/owner"],
      ["URL missing owner part", "https://github.com/"],
    ])("returns null for %s", (_label, url) => {
      expect(parseGitHubRemote(url)).toBeNull();
    });
  });

  describe("whitespace handling", () => {
    it("trims leading/trailing whitespace", () => {
      expect(parseGitHubRemote("  https://github.com/owner/repo.git  ")).toEqual({
        hostname: "github.com",
        owner: "owner",
        repo: "repo",
      });
    });
  });

  describe("a host as Git may write it", () => {
    it.each([
      ["with a user name", "https://someone@github.com/owner/repo.git", "github.com"],
      ["in capitals", "https://GitHub.com/owner/repo.git", "github.com"],
      ["over SSH in capitals", "git@GitHub.com:owner/repo.git", "github.com"],
      ["over ssh:// with another user", "ssh://someone@ghe.Example.com/owner/repo.git", "ghe.example.com"],
      ["with HTTPS's own port", "https://github.com:443/owner/repo.git", "github.com"],
      ["with an Enterprise port", "https://ghe.example.com:8443/owner/repo.git", "ghe.example.com:8443"],
    ])("reads the host %s", (_label, url, hostname) => {
      expect(parseGitHubRemote(url)).toEqual({ hostname, owner: "owner", repo: "repo" });
    });
  });
});

describe("normalizeGitHubHost", () => {
  it.each([
    ["accepts hostname only", "ghe.example.com", "ghe.example.com"],
    ["accepts hostname with port", "ghe.example.com:8443", "ghe.example.com:8443"],
    ["rejects protocol", "https://ghe.example.com", null],
    ["rejects path", "ghe.example.com/foo", null],
  ])("%s", (_label, host, expected) => {
    expect(normalizeGitHubHost(host)).toBe(expected);
  });
});

describe("isTrustedGitHubHost", () => {
  it.each([
    ["always trusts github.com", "github.com", null, true],
    ["trusts configured enterprise host", "ghe.example.com", "ghe.example.com", true],
    ["rejects unconfigured hosts", "gitlab.com", "ghe.example.com", false],
  ])("%s", (_label, host, trustedHost, expected) => {
    expect(isTrustedGitHubHost(host, trustedHost)).toBe(expected);
  });
});

// ── mapRunToBadge ─────────────────────────────────────────────────────────

describe("mapRunToBadge", () => {
  it.each([
    ["completed", "success", "pass"],
    ["completed", "failure", "fail"],
    ["completed", "cancelled", "unknown"], // not a build failure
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
  ] as const)("maps %s + %p → %p", (status, conclusion, expected) => {
    expect(mapRunToBadge(status, conclusion)).toBe(expected);
  });
});

// ── aggregateRunsToGraphBadge ─────────────────────────────────────────────

function makeRun(
  overrides: Partial<{
    id: number;
    status: string;
    conclusion: string | null;
    updatedAt: string;
    headSha: string;
  }> = {},
) {
  return {
    id: overrides.id ?? 1,
    name: "CI",
    status: overrides.status ?? "completed",
    conclusion: overrides.conclusion ?? "success",
    headSha: overrides.headSha ?? "abc123",
    event: "push",
    runNumber: 1,
    updatedAt: overrides.updatedAt ?? "2024-01-01T01:00:00Z",
  };
}

describe("aggregateRunsToGraphBadge", () => {
  it("a queued run counts as running, so the commit is read again until it ends, and its column says queued", () => {
    const badge = aggregateRunsToGraphBadge("abc123", [makeRun({ status: "queued", conclusion: null })]);
    expect(badge.badge).toBe("running");
    expect(badge.runningCount).toBe(1);
    expect(badge.latestStatus).toBe("queued");
  });

  it("a run underway outweighs the latest: running while one runs, though one queued since is newer", () => {
    const badge = aggregateRunsToGraphBadge("abc123", [
      makeRun({ id: 1, status: "in_progress", conclusion: null, updatedAt: "2024-01-01T01:00:00Z" }),
      makeRun({ id: 2, status: "queued", conclusion: null, updatedAt: "2024-01-01T02:00:00Z" }),
      makeRun({ id: 3, updatedAt: "2024-01-01T03:00:00Z" }),
    ]);
    expect(badge.latestStatus).toBe("running");
    expect(badge.latestRunAt).toBe("2024-01-01T03:00:00Z");
  });

  it("all passing → badge=pass, correct counts", () => {
    const runs = [makeRun({ id: 1 }), makeRun({ id: 2 }), makeRun({ id: 3 })];
    const badge = aggregateRunsToGraphBadge("abc123", runs);
    expect(badge.badge).toBe("pass");
    expect(badge.passCount).toBe(3);
    expect(badge.failCount).toBe(0);
    expect(badge.runningCount).toBe(0);
  });

  it("any failing → badge=fail regardless of others", () => {
    const runs = [
      makeRun({ id: 1 }),
      makeRun({ id: 2, status: "completed", conclusion: "failure" }),
      makeRun({ id: 3 }),
    ];
    const badge = aggregateRunsToGraphBadge("abc123", runs);
    expect(badge.badge).toBe("fail");
    expect(badge.failCount).toBe(1);
    expect(badge.passCount).toBe(2);
  });

  it("any running with no failures → badge=running", () => {
    const runs = [makeRun({ id: 1 }), makeRun({ id: 2, status: "in_progress", conclusion: null })];
    const badge = aggregateRunsToGraphBadge("abc123", runs);
    expect(badge.badge).toBe("running");
    expect(badge.runningCount).toBe(1);
    expect(badge.passCount).toBe(1);
  });

  it("fail beats running in badge", () => {
    const runs = [
      makeRun({ id: 1, status: "in_progress", conclusion: null }),
      makeRun({ id: 2, status: "completed", conclusion: "failure" }),
    ];
    const badge = aggregateRunsToGraphBadge("abc123", runs);
    expect(badge.badge).toBe("fail");
  });

  it("latest run is identified correctly", () => {
    const older = makeRun({ id: 1, updatedAt: "2024-01-01T00:00:00Z" });
    const newer = makeRun({ id: 2, updatedAt: "2024-01-02T00:00:00Z", conclusion: "failure" });
    const badge = aggregateRunsToGraphBadge("abc123", [older, newer]);
    expect(badge.latestRunAt).toBe("2024-01-02T00:00:00Z");
    expect(badge.latestStatus).toBe("fail");
  });

  it("empty runs → badge=unknown", () => {
    const badge = aggregateRunsToGraphBadge("abc123", []);
    expect(badge.badge).toBe("unknown");
    expect(badge.passCount).toBe(0);
    expect(badge.latestRunAt).toBe("");
  });
});

// ── buildGraphBadges ──────────────────────────────────────────────────────

describe("buildGraphBadges", () => {
  it("groups runs by SHA and builds badges", () => {
    const runs = [
      makeRun({ id: 1, headSha: "sha1" }),
      makeRun({ id: 2, headSha: "sha1", conclusion: "failure" }),
      makeRun({ id: 3, headSha: "sha2" }),
    ];
    const badges = buildGraphBadges(runs);
    expect(badges.size).toBe(2);
    expect(badges.get("sha1")?.badge).toBe("fail");
    expect(badges.get("sha2")?.badge).toBe("pass");
  });

  it("returns empty map for empty input", () => {
    expect(buildGraphBadges([])).toEqual(new Map());
  });
});

// ── buildCommitDataMap ────────────────────────────────────────────────────

describe("buildCommitDataMap", () => {
  it("groups runs by SHA sorted newest-first", () => {
    const older = makeRun({ id: 1, headSha: "sha1", updatedAt: "2024-01-01T00:00:00Z" });
    const newer = makeRun({ id: 2, headSha: "sha1", updatedAt: "2024-01-02T00:00:00Z" });
    const map = buildCommitDataMap([older, newer]);
    expect(map.size).toBe(1);
    const data = map.get("sha1");
    expect(data?.runs[0].id).toBe(2); // newest first
    expect(data?.runs[1].id).toBe(1);
  });

  it("returns empty map for empty input", () => {
    expect(buildCommitDataMap([])).toEqual(new Map());
  });
});

// ── Shared test helpers ───────────────────────────────────────────────────

const TEST_REPO = { hostname: "github.com", owner: "owner", repo: "repo" };
const TEST_TOKEN = "ghp_test";

/** The real fetch, kept before any test replaces it: `globalThis.fetch = fetch` in a cleanup would put back the mock. */
const realFetch = globalThis.fetch;

/** Helper to assign a mock function as globalThis.fetch without TS complaining
 *  about the `preconnect` property that Bun adds to its native fetch. */
// biome-ignore lint/suspicious/noExplicitAny: intentional test helper cast
function mockFetch(fn: (...args: any[]) => Promise<Response>): void {
  // biome-ignore lint/suspicious/noExplicitAny: intentional test helper cast
  globalThis.fetch = fn as any;
}

afterEach(() => {
  clearDebugEvents();
  globalThis.fetch = realFetch;
});

// ── fetchRunJobs (mocked fetch) ───────────────────────────────────────────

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

describe("fetchRunJobs", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("returns mapped jobs with steps", async () => {
    mockFetch(mock(async () => new Response(JSON.stringify({ jobs: [makeApiJob()] }), { status: 200 })));
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(error).toBeNull();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].name).toBe("build");
    expect(jobs[0].steps).toHaveLength(2);
    expect(jobs[0].steps[0].name).toBe("Checkout");
    expect(jobs[0].steps[1].number).toBe(2);
  });

  it("asks for the jobs of every attempt and keeps each job's attempt", async () => {
    let url = "";
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        url = String(input);
        return new Response(
          JSON.stringify({ jobs: [makeApiJob({ id: 1, run_attempt: 1 }), makeApiJob({ id: 2, run_attempt: 2 })] }),
          { status: 200 },
        );
      }),
    );
    const { jobs } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(url).toContain("/actions/runs/123/jobs?per_page=100&filter=all");
    expect(jobs.map(job => job.runAttempt)).toEqual([1, 2]);
  });

  it("returns explicit error (no throw) on 404", async () => {
    mockFetch(mock(async () => new Response(null, { status: 404 })));
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 999);
    expect(error).toBe(GITHUB_BANNER.jobsFailed);
    expect(jobs).toHaveLength(0);
    expect(getDebugEvents().some(event => event.source === "GitHub" && event.message.includes("404"))).toBe(true);
  });

  it("returns explicit error (no throw) on network error", async () => {
    mockFetch(
      mock(async () => {
        throw new Error("Network failure");
      }),
    );
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(error).toBe(GITHUB_BANNER.jobsFailed);
    expect(jobs).toHaveLength(0);
    expect(getDebugEvents().some(event => event.message.includes("Network failure"))).toBe(true);
  });

  it("handles missing steps array gracefully", async () => {
    const jobWithoutSteps = { ...makeApiJob(), steps: undefined as unknown as [] };
    mockFetch(mock(async () => new Response(JSON.stringify({ jobs: [jobWithoutSteps] }), { status: 200 })));
    const { jobs } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(jobs[0].steps).toEqual([]);
  });

  it("follows Link rel=next and concatenates job pages", async () => {
    const page1 = new Response(JSON.stringify({ jobs: [makeApiJob({ id: 1, name: "a" })] }), {
      status: 200,
      headers: { Link: '<https://api.github.com/repos/o/r/actions/runs/123/jobs?page=2>; rel="next"' },
    });
    const page2 = new Response(JSON.stringify({ jobs: [makeApiJob({ id: 2, name: "b" })] }), { status: 200 });
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return n === 1 ? page1 : page2;
      }),
    );
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(error).toBeNull();
    expect(jobs.map(j => j.name)).toEqual(["a", "b"]);
    expect(n).toBe(2);
  });

  it("keeps the first page's jobs when a later page can't be read, as when it answers an HTTP error", async () => {
    const first = () =>
      new Response(JSON.stringify({ jobs: [makeApiJob({ id: 1, name: "a" })] }), {
        status: 200,
        headers: { Link: '<https://api.github.com/repos/o/r/actions/runs/123/jobs?page=2>; rel="next"' },
      });
    for (const second of [
      () => new Response("<html>bad gateway</html>", { status: 200 }),
      () => new Response(null, { status: 502 }),
    ]) {
      let n = 0;
      mockFetch(
        mock(async () => {
          n++;
          return n === 1 ? first() : second();
        }),
      );
      const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
      expect(error).not.toBeNull();
      expect(jobs.map(j => j.name)).toEqual(["a"]);
    }
  });

  it("reports incomplete jobs instead of a silent partial list at the page limit", async () => {
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return new Response(JSON.stringify({ jobs: [makeApiJob({ id: n, name: `job-${n}` })] }), {
          status: 200,
          headers: { Link: `<https://api.github.com/repos/o/r/actions/runs/123/jobs?page=${n + 1}>; rel="next"` },
        });
      }),
    );
    const { jobs, error } = await fetchRunJobs(TEST_REPO, TEST_TOKEN, 123);
    expect(error).toBe(GITHUB_BANNER.incomplete);
    expect(jobs).toHaveLength(MAX_JOB_PAGES);
    expect(n).toBe(MAX_JOB_PAGES);
  });
});

describe("nextGithubLink", () => {
  it("returns next URL when origin matches", () => {
    expect(nextGithubLink('<https://api.github.com/repos/o/r/jobs?page=2>; rel="next"', "https://api.github.com")).toBe(
      "https://api.github.com/repos/o/r/jobs?page=2",
    );
  });

  it("rejects next URL on a different origin", () => {
    expect(nextGithubLink('<https://evil.example/jobs>; rel="next"', "https://api.github.com")).toBeNull();
  });
});

// ── fetchCIDataForSHAs ────────────────────────────────────────────────────

/**
 * Build a minimal valid GraphQL batch-object response for fetchCIDataForSHAs.
 *
 * The response shape is:
 *   { data: { repository: { c0: { oid, checkSuites: { nodes: [...] } }, c1: ..., ... } } }
 *
 * Each entry in `commits` corresponds to one alias key (c0, c1, …) in the
 * same order as the shas array passed to fetchCIDataForSHAs.
 */
function makeBatchResponse(
  commits: Array<{
    sha: string;
    suites: Array<{
      status?: string;
      conclusion?: string | null;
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
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: c.suites.map(s => ({
          status: s.status ?? "COMPLETED",
          conclusion: s.conclusion !== undefined ? s.conclusion : "SUCCESS",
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
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("returns runs for two commits on different branches", async () => {
    const response = makeBatchResponse([
      {
        sha: "aaa",
        suites: [{ wfRunId: 1, wfName: "CI" }],
      },
      {
        sha: "bbb",
        suites: [
          {
            wfRunId: 2,
            wfName: "Deploy",
            status: "IN_PROGRESS",
            conclusion: null,
          },
        ],
      },
    ]);
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["aaa", "bbb"]);

    expect(result.data).toHaveLength(2);
    expect(result.data[0].headSha).toBe("aaa");
    expect(result.data[0].name).toBe("CI");
    expect(result.data[0].status).toBe("completed");
    expect(result.data[0].conclusion).toBe("success");
    expect(result.data[1].headSha).toBe("bbb");
    expect(result.data[1].status).toBe("in_progress");
    expect(result.data[1].conclusion).toBeNull();
  });

  it("skips check suites with no workflowRun (non-Actions checks)", async () => {
    const response = makeBatchResponse([
      {
        sha: "ccc",
        suites: [
          { wfRunId: undefined as unknown as number }, // no workflowRun
          { wfRunId: 5, wfName: "CI" },
        ],
      },
    ]);
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["ccc"]);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(5);
  });

  it("normalises UPPER_SNAKE_CASE status/conclusion to lower_snake_case", async () => {
    const response = makeBatchResponse([
      {
        sha: "ddd",
        suites: [{ wfRunId: 7, status: "COMPLETED", conclusion: "FAILURE" }],
      },
    ]);
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["ddd"]);
    expect(result.data[0].status).toBe("completed");
    expect(result.data[0].conclusion).toBe("failure");
  });

  it("maps HTTP 401 to a token-expired banner", async () => {
    mockFetch(mock(async () => new Response(null, { status: 401 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.data).toHaveLength(0);
    expect(result.error).toBe(GITHUB_BANNER.tokenExpired);
  });

  it("returns empty result on HTTP error (graceful degradation)", async () => {
    mockFetch(mock(async () => new Response(null, { status: 403 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.data).toHaveLength(0);
    expect(result.error).toBe(GITHUB_BANNER.fetchFailed);
    expect(getDebugEvents().some(event => event.source === "GitHub" && event.message.includes("403"))).toBe(true);
  });

  it("returns empty result on GraphQL errors field", async () => {
    const response = { errors: [{ message: "Not Found" }] };
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.data).toHaveLength(0);
    expect(result.error).toBe(GITHUB_BANNER.fetchFailed);
    expect(getDebugEvents().some(event => event.message.includes("Not Found"))).toBe(true);
  });

  it("says GitHub's rate limit when GraphQL reports it as an error, or a secondary limit refuses the request", async () => {
    const limited = { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded for user ID 1." }] };
    mockFetch(mock(async () => new Response(JSON.stringify(limited), { status: 200 })));
    expect((await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"])).error).toBe(GITHUB_BANNER.rateLimit);
    // A secondary limit: requests are left, GitHub says when to try again.
    mockFetch(
      mock(
        async () =>
          new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit." }), {
            status: 403,
            headers: { "retry-after": "60", "x-ratelimit-remaining": "4000" },
          }),
      ),
    );
    expect((await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"])).error).toBe(GITHUB_BANNER.rateLimit);
  });

  it("keeps check suites found before the page limit, says which commits were cut short and logs the truncation", async () => {
    let page = 0;
    mockFetch(
      mock(async () => {
        page++;
        const response = makeBatchResponse([{ sha: "abc", suites: [{ wfRunId: page }] }]);
        const commit = response.data.repository.c0 as {
          checkSuites: { pageInfo: { hasNextPage: boolean; endCursor: string | null } };
        };
        commit.checkSuites.pageInfo = { hasNextPage: true, endCursor: `PAGE${page}` };
        return new Response(JSON.stringify(response), { status: 200 });
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.error).toBeNull();
    expect(result.incomplete).toEqual(["abc"]);
    expect(result.data).toHaveLength(MAX_CHECK_SUITE_PAGES);
    expect(page).toBe(MAX_CHECK_SUITE_PAGES);
    expect(getDebugEvents().some(event => event.message.includes("Check suites truncated"))).toBe(true);
  });

  it("keeps unrelated GraphQL failures visible and deduplicates their messages", async () => {
    let calls = 0;
    mockFetch(
      mock(async () => {
        calls++;
        return new Response(
          JSON.stringify({
            errors: [
              { message: "Field jobs does not exist on type WorkflowRun" },
              { message: "Not Found" },
              { message: "Not Found" },
            ],
          }),
          { status: 200 },
        );
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.error).toBe(GITHUB_BANNER.fetchFailed);
    expect(calls).toBe(1);
    const errors = getDebugEvents().filter(event => event.status === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message.match(/Not Found/g)).toHaveLength(1);
    expect(errors[0].message).toContain("Field jobs does not exist");
  });

  it("returns empty result on network error", async () => {
    mockFetch(
      mock(async () => {
        throw new Error("Network failure");
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(result.data).toHaveLength(0);
    expect(result.error).toBe(GITHUB_BANNER.fetchFailed);
    expect(getDebugEvents().some(event => event.message.includes("Network failure"))).toBe(true);
  });

  it("returns empty result immediately for empty shas array", async () => {
    // fetch should not be called at all
    let fetchCalled = false;
    mockFetch(
      mock(async () => {
        fetchCalled = true;
        return new Response("{}", { status: 200 });
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, []);
    expect(result.data).toHaveLength(0);
    expect(fetchCalled).toBe(false);
  });

  it("handles commits with no check suites gracefully", async () => {
    const response = makeBatchResponse([{ sha: "eee", suites: [] }]);
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["eee"]);
    expect(result.data).toHaveLength(0);
  });

  it("handles a SHA not found in repository (null alias) gracefully", async () => {
    // GitHub returns null for an unknown object oid
    const response = { data: { repository: { c0: null } } };
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["unknown-sha"]);
    expect(result.data).toHaveLength(0);
  });

  it("sends POST to GraphQL endpoint with correct body shape", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    mockFetch(
      mock(async (url: string, init: RequestInit) => {
        capturedUrl = url;
        capturedBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return new Response(JSON.stringify(makeBatchResponse([])), { status: 200 });
      }),
    );
    await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["sha1", "sha2"]);
    expect(capturedUrl).toBe("https://api.github.com/graphql");
    // Variables contain owner and repo but NOT branch (branch-agnostic)
    const vars = capturedBody.variables as Record<string, unknown>;
    expect(vars?.owner).toBe("owner");
    expect(vars?.repo).toBe("repo");
    expect(vars?.branch).toBeUndefined();
    // Query should contain aliased object(oid:) calls for each SHA
    const query = capturedBody.query as string;
    expect(query).toContain('object(oid: "sha1")');
    expect(query).toContain('object(oid: "sha2")');
    expect(query).toContain("c0:");
    expect(query).toContain("c1:");
  });

  it("sends Authorization Bearer header", async () => {
    let authHeader = "";
    mockFetch(
      mock(async (_url: string, init: RequestInit) => {
        authHeader = new Headers(init.headers as HeadersInit).get("authorization") ?? "";
        return new Response(JSON.stringify(makeBatchResponse([])), { status: 200 });
      }),
    );
    await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["abc"]);
    expect(authHeader).toBe(`Bearer ${TEST_TOKEN}`);
  });

  it("maps multiple runs per commit to separate entries in runs array", async () => {
    const response = makeBatchResponse([
      {
        sha: "ggg",
        suites: [
          { wfRunId: 100, wfName: "CI" },
          { wfRunId: 101, wfName: "Deploy" },
          { wfRunId: 102, wfName: "Lint" },
        ],
      },
    ]);
    mockFetch(mock(async () => new Response(JSON.stringify(response), { status: 200 })));
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["ggg"]);
    expect(result.data).toHaveLength(3);
    expect(result.data.every(r => r.headSha === "ggg")).toBe(true);
    const names = result.data.map(r => r.name);
    expect(names).toContain("CI");
    expect(names).toContain("Deploy");
    expect(names).toContain("Lint");
  });

  it("a later page that fails leaves only the commits still paging incomplete", async () => {
    const page1 = makeBatchResponse([
      { sha: "aaa", suites: [{ wfRunId: 1 }] },
      { sha: "bbb", suites: [{ wfRunId: 2 }] },
    ]);
    const second = page1.data.repository.c1 as { checkSuites: { pageInfo: object } };
    second.checkSuites.pageInfo = { hasNextPage: true, endCursor: "CURSOR" };
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return n === 1 ? new Response(JSON.stringify(page1), { status: 200 }) : new Response("", { status: 502 });
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["aaa", "bbb"]);
    expect(result.error).not.toBeNull();
    expect(result.incomplete).toEqual(["bbb"]);
    expect(result.data.map(run => run.headSha)).toContain("aaa");
  });

  it("paginates check suites when hasNextPage is true", async () => {
    const page1 = {
      data: {
        repository: {
          c0: {
            oid: "sha",
            checkSuites: {
              pageInfo: { hasNextPage: true, endCursor: "CURSOR" },
              nodes: [
                {
                  status: "COMPLETED",
                  conclusion: "SUCCESS",
                  workflowRun: {
                    databaseId: 1,
                    runNumber: 1,
                    event: "push",
                    updatedAt: "2024-01-02T00:00:00Z",
                    workflow: { name: "CI" },
                  },
                },
              ],
            },
          },
        },
      },
    };
    const page2 = {
      data: {
        repository: {
          c0: {
            oid: "sha",
            checkSuites: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  status: "COMPLETED",
                  conclusion: "FAILURE",
                  workflowRun: {
                    databaseId: 2,
                    runNumber: 2,
                    event: "push",
                    updatedAt: "2024-01-02T00:00:00Z",
                    workflow: { name: "Deploy" },
                  },
                },
              ],
            },
          },
        },
      },
    };
    let n = 0;
    mockFetch(
      mock(async () => {
        n++;
        return new Response(JSON.stringify(n === 1 ? page1 : page2), { status: 200 });
      }),
    );
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["sha"]);
    expect(n).toBe(2);
    expect(result.data.map(r => r.name)).toEqual(["CI", "Deploy"]);
    expect(result.error).toBeNull();
  });

  it("keeps the branch a run was for, and asks for it", async () => {
    const response = {
      data: {
        repository: {
          c0: {
            oid: "sha",
            checkSuites: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  status: "COMPLETED",
                  conclusion: "SUCCESS",
                  branch: { name: "feature/login" },
                  workflowRun: {
                    databaseId: 1,
                    runNumber: 1,
                    event: "pull_request",
                    updatedAt: "2024-01-02T00:00:00Z",
                    workflow: { name: "CI" },
                  },
                },
                {
                  status: "COMPLETED",
                  conclusion: "SUCCESS",
                  branch: null,
                  workflowRun: {
                    databaseId: 2,
                    runNumber: 2,
                    event: "pull_request",
                    updatedAt: "2024-01-02T00:00:00Z",
                    workflow: { name: "Fork" },
                  },
                },
              ],
            },
          },
        },
      },
    };
    const fetcher = mock(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify(response), { status: 200 }),
    );
    mockFetch(fetcher);
    const result = await fetchCIDataForSHAs(TEST_REPO, TEST_TOKEN, ["sha"]);
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).toContain("branch { name }");
    expect(result.data.map(run => [run.name, run.headBranch])).toEqual([
      ["CI", "feature/login"],
      ["Fork", undefined],
    ]);
    // A run without a branch (from a fork) has no headBranch at all.
    expect("headBranch" in (result.data[1] ?? {})).toBe(false);
  });

  it("exports GQL_BATCH_SIZE as a positive integer", () => {
    expect(typeof GQL_BATCH_SIZE).toBe("number");
    expect(GQL_BATCH_SIZE).toBeGreaterThan(0);
  });
});

describe("fetchJobLog", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("returns the log text, and an empty string for a job without output", async () => {
    mockFetch(mock(async () => new Response("line 1\nline 2", { status: 200 })));
    expect(await fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).toBe("line 1\nline 2");
    mockFetch(mock(async () => new Response("", { status: 200 })));
    expect(await fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).toBe("");
  });

  it("throws the reason for a failed request instead of looking empty", async () => {
    mockFetch(mock(async () => new Response(null, { status: 401 })));
    await expect(fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).rejects.toThrow(GITHUB_BANNER.tokenExpired);
    // A refused token says so, as on the runs: the service forgets a command's token.
    expect(failureOf(await fetchJobLog(TEST_REPO, TEST_TOKEN, 7).catch(error => error))).toBe("auth");
    mockFetch(mock(async () => new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } })));
    await expect(fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).rejects.toThrow(GITHUB_BANNER.rateLimit);
    mockFetch(mock(async () => new Response(null, { status: 404 })));
    await expect(fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).rejects.toThrow(GITHUB_BANNER.logFailed);
    mockFetch(
      mock(async () => {
        throw new Error("socket hang up");
      }),
    );
    await expect(fetchJobLog(TEST_REPO, TEST_TOKEN, 7)).rejects.toThrow(GITHUB_BANNER.logFailed);
  });
});

// ── fetchJobAnnotations (mocked fetch) ────────────────────────────────────

describe("fetchRunArtifacts", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("lists a run's artifacts with their size and whether GitHub still keeps them; a refused token says so", async () => {
    const calls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return Response.json({
          total_count: 3,
          artifacts: [
            { id: 9, name: "playwright-report", size_in_bytes: 4096, expired: false },
            { id: 10, name: "old-trace", expired: true },
            { name: "no id" },
          ],
        });
      }),
    );
    expect(await fetchRunArtifacts(TEST_REPO, TEST_TOKEN, 814)).toEqual({
      total: 3,
      artifacts: [
        { id: 9, name: "playwright-report", sizeBytes: 4096, expired: false },
        { id: 10, name: "old-trace", sizeBytes: 0, expired: true },
      ],
    });
    expect(calls).toEqual(["https://api.github.com/repos/owner/repo/actions/runs/814/artifacts?per_page=100"]);
    mockFetch(mock(async () => new Response(null, { status: 401 })));
    expect(failureOf(await fetchRunArtifacts(TEST_REPO, TEST_TOKEN, 814).catch(error => error))).toBe("auth");
  });

  it("reads page after page while GitHub has more, up to five", async () => {
    const calls: string[] = [];
    const page = (from: number) =>
      Array.from({ length: 100 }, (_, i) => ({ id: from + i, name: `shot-${from + i}.png`, size_in_bytes: 1 }));
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        const number = Number(/&page=(\d+)/.exec(url)?.[1] ?? 1);
        return Response.json({ total_count: 750, artifacts: page((number - 1) * 100) });
      }),
    );
    const { total, artifacts } = await fetchRunArtifacts(TEST_REPO, TEST_TOKEN, 814);
    expect(total).toBe(750);
    expect(artifacts).toHaveLength(500);
    expect(calls).toHaveLength(MAX_ARTIFACT_PAGES);
    expect(calls[1]).toEndWith("/actions/runs/814/artifacts?per_page=100&page=2");
  });
});

describe("fetchJobAnnotations", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("reads the job's check run annotations: level, place and message", async () => {
    let url = "";
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        url = String(input);
        return new Response(
          JSON.stringify([
            {
              path: "src/auth.test.ts",
              start_line: 42,
              annotation_level: "failure",
              message: "Expected 200, received 401\n  at line 42",
              title: "auth test",
            },
            { path: ".github", start_line: 0, annotation_level: "warning", message: "Node 16 is deprecated" },
          ]),
          { status: 200 },
        );
      }),
    );
    const annotations = await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5);
    expect(url).toEndWith("/repos/owner/repo/check-runs/5/annotations?per_page=100");
    expect(annotations).toEqual([
      { level: "failure", path: "src/auth.test.ts", line: 42, message: "Expected 200, received 401\n  at line 42" },
      { level: "warning", path: ".github", line: null, message: "Node 16 is deprecated" },
    ]);
  });

  it("a failed request gives no annotations rather than an error", async () => {
    mockFetch(mock(async () => new Response(null, { status: 403 })));
    expect(await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5)).toBeNull();
  });

  it("follows the next pages, so a failure after many notices still shows", async () => {
    const notice = { path: "a.ts", start_line: 1, annotation_level: "notice", message: "note" };
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("page=2"))
          return new Response(
            JSON.stringify([{ path: "b.ts", start_line: 9, annotation_level: "failure", message: "boom" }]),
          );
        return new Response(JSON.stringify(Array.from({ length: 100 }, () => notice)), {
          headers: { link: `<${url}&page=2>; rel="next"` },
        });
      }),
    );
    const annotations = await fetchJobAnnotations(TEST_REPO, TEST_TOKEN, 5);
    expect(urls).toHaveLength(2);
    expect(annotations).toHaveLength(101);
    expect(annotations?.at(-1)).toEqual({ level: "failure", path: "b.ts", line: 9, message: "boom" });
  });
});

// ── fetchOpenPullRequests ─────────────────────────────────────────────────

describe("fetchOpenPullRequests", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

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
        if (urls.length === 1)
          return new Response(
            JSON.stringify([apiPull(), apiPull({ number: "x" }), apiPull({ head: { sha: "nope" } })]),
            {
              status: 200,
              headers: { link: '<https://api.github.com/repos/owner/repo/pulls?state=open&page=2>; rel="next"' },
            },
          );
        return new Response(JSON.stringify([apiPull({ number: 7, draft: true, user: null })]), { status: 200 });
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

  it("a pull request is open, merged (it has a merge time) or closed without merging, with its times", () => {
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
    // Without a head commit it can't be placed: left out.
    expect(mapApiPullRequest(apiPull({ head: { ref: "x" } }))).toBeNull();
  });

  it("closed ones are read page by page back to the Dashboard's longest window, and no further", async () => {
    const day = 24 * 60 * 60 * 1000;
    const closed = (number: number, daysAgo: number) =>
      apiPull({
        number,
        state: "closed",
        merged_at: new Date(Date.now() - daysAgo * day).toISOString(),
        closed_at: new Date(Date.now() - daysAgo * day).toISOString(),
        updated_at: new Date(Date.now() - daysAgo * day).toISOString(),
      });
    const pages = [[closed(10, 1), closed(9, 12)], [closed(8, 20), closed(7, 40)], [closed(6, 50)]];
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const page = urls.push(String(input));
        return new Response(JSON.stringify(pages[page - 1] ?? []), {
          status: 200,
          headers: {
            link: `<https://api.github.com/repos/owner/repo/pulls?state=closed&page=${page + 1}>; rel="next"`,
          },
        });
      }),
    );
    const { data, error } = await fetchClosedPullRequests(TEST_REPO, TEST_TOKEN);
    expect(error).toBeNull();
    expect(urls[0]).toContain("state=closed&sort=updated&direction=desc&per_page=100");
    // The second page reaches back past 30 days: the third is not asked for.
    expect(urls).toHaveLength(2);
    expect(data.map(pr => [pr.number, pr.state])).toEqual([
      [10, "merged"],
      [9, "merged"],
      [8, "merged"],
      [7, "merged"],
    ]);
  });

  it("a 404 goes to Debug once, naming the list and what it usually means", async () => {
    clearDebugEvents();
    mockFetch(mock(async () => new Response(null, { status: 404 })));
    expect((await fetchClosedPullRequests(TEST_REPO, TEST_TOKEN)).error).toBe(GITHUB_BANNER.fetchFailed);
    const messages = getDebugEvents()
      .filter(event => event.source === "GitHub" && event.status === "error")
      .map(event => event.message);
    expect(messages).toEqual([
      "Closed pull requests HTTP 404: the token can't see the repository, or lacks Pull requests: Read",
    ]);
  });

  it("says why a list failed, an expired token as such", async () => {
    mockFetch(mock(async () => new Response(null, { status: 401 })));
    expect(await fetchOpenPullRequests(TEST_REPO, TEST_TOKEN)).toEqual({
      data: [],
      complete: false,
      error: GITHUB_BANNER.tokenExpired,
      failure: "auth",
    });
  });

  it("those updated since a time: open and ended, ten a page, page by page until one reaches back past it", async () => {
    const at = (minute: number) => `2026-03-02T09:${String(minute).padStart(2, "0")}:00Z`;
    const pages = [
      [apiPull({ number: 5, updated_at: at(50) }), apiPull({ number: 4, updated_at: at(40) })],
      [apiPull({ number: 3, state: "closed", merged_at: at(30), closed_at: at(30), updated_at: at(30) })],
      [apiPull({ number: 2, updated_at: at(10) })],
    ];
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const page = urls.push(String(input));
        return new Response(JSON.stringify(pages[page - 1] ?? []), {
          status: 200,
          headers: { link: `<https://api.github.com/repos/owner/repo/pulls?state=all&page=${page + 1}>; rel="next"` },
        });
      }),
    );
    const { data, error, complete } = await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, at(35));
    expect(error).toBeNull();
    expect(complete).toBe(true);
    expect(urls[0]).toContain("/pulls?state=all&sort=updated&direction=desc&per_page=10");
    // The second page reaches back past 09:35: the third is not asked for.
    expect(urls).toHaveLength(2);
    expect(data.map(pr => [pr.number, pr.state])).toEqual([
      [5, "open"],
      [4, "open"],
      [3, "merged"],
    ]);
  });

  it("a pull request a list gives on two pages (it moved while read) comes once, its first copy", async () => {
    const pages = [
      [
        apiPull({ number: 3, updated_at: "2026-03-02T09:50:00Z" }),
        apiPull({ number: 2, updated_at: "2026-03-02T09:40:00Z" }),
      ],
      [
        apiPull({ number: 2, updated_at: "2026-03-02T09:40:00Z" }),
        apiPull({ number: 1, updated_at: "2026-03-02T08:00:00Z" }),
      ],
    ];
    let page = 0;
    mockFetch(
      mock(async () => {
        page++;
        return new Response(JSON.stringify(pages[page - 1] ?? []), {
          status: 200,
          headers: { link: `<https://api.github.com/repos/owner/repo/pulls?state=all&page=${page + 1}>; rel="next"` },
        });
      }),
    );
    const { data } = await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, "2026-03-02T09:00:00Z");
    expect(data.map(pr => pr.number)).toEqual([3, 2, 1]);
  });

  it("those updated since a time are not complete when ten pages don't reach back to it", async () => {
    const urls: string[] = [];
    mockFetch(
      mock(async (input: RequestInfo | URL) => {
        const page = urls.push(String(input));
        return new Response(JSON.stringify([apiPull({ number: 100 - page, updated_at: "2026-03-02T09:50:00Z" })]), {
          status: 200,
          headers: { link: `<https://api.github.com/repos/owner/repo/pulls?state=all&page=${page + 1}>; rel="next"` },
        });
      }),
    );
    const { complete, error } = await fetchUpdatedPullRequests(TEST_REPO, TEST_TOKEN, "2026-03-02T09:00:00Z");
    expect(error).toBeNull();
    expect(complete).toBe(false);
    expect(urls).toHaveLength(10);
  });
});
