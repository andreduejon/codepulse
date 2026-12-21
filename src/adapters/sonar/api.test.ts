/** Sonar's Web API as the adapter reads it, against answers shaped as SonarQube Server 24.12 gives them. */
import { afterEach, expect, test } from "bun:test";
import { ProviderAuthError } from "../../core/provider-failure";
import { SONAR_BANNER } from "../../core/sonar/banner";
import {
  fetchSonarAnalyses,
  fetchSonarBranches,
  fetchSonarGate,
  fetchSonarIssues,
  fetchSonarMeasures,
  fetchSonarProjectName,
  fetchSonarQueue,
  searchSonarProjects,
} from "./api";

const SERVER = "https://sonar.example.com/";
const PROJECT = "42_shop:web";
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Sonar answering each path with `answers[path]`, and every request it got. */
function sonar(answers: Record<string, unknown>, status = 200) {
  const requests: { url: URL; auth: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const body = answers[url.pathname.replace("/api/", "")];
    return new Response(JSON.stringify(body ?? { errors: [{ msg: "Component not found" }] }), {
      status: body === undefined ? 404 : status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return requests;
}

test("a project's branches and a branch's analyses, with a Bearer token", async () => {
  const requests = sonar({
    "project_branches/list": {
      branches: [
        {
          name: "main",
          isMain: true,
          type: "BRANCH",
          status: { qualityGateStatus: "ERROR" },
          analysisDate: "2026-12-02T11:02:31+0000",
        },
        { name: "refactor%2Fngrx", isMain: false, type: "BRANCH", status: { qualityGateStatus: "OK" } },
      ],
    },
    "project_analyses/search": {
      paging: { pageIndex: 1, pageSize: 2, total: 46 },
      analyses: [
        {
          key: "an-1",
          date: "2026-12-02T12:07:18+0000",
          revision: "2d8f11417167c0a554c987043e5bb58554cf1dec",
          detectedCI: "Jenkins",
          buildString: "jenkins-shop-main-46",
        },
        { key: "an-2", date: "2026-12-01T13:11:19+0000", buildString: "  " },
      ],
    },
  });
  expect(await fetchSonarBranches(SERVER, "squ_token", PROJECT)).toEqual([
    { name: "main", isMain: true, analysisDate: "2026-12-02T11:02:31+0000" },
    { name: "refactor%2Fngrx", isMain: false, analysisDate: null },
  ]);
  expect(await fetchSonarAnalyses(SERVER, "squ_token", PROJECT, "refactor%2Fngrx", 20)).toEqual([
    // The pipeline's build as it sent it, none for an empty one.
    {
      key: "an-1",
      date: "2026-12-02T12:07:18+0000",
      revision: "2d8f11417167c0a554c987043e5bb58554cf1dec",
      build: "jenkins-shop-main-46",
    },
    { key: "an-2", date: "2026-12-01T13:11:19+0000", revision: null, build: null },
  ]);
  expect(requests[0]?.auth).toBe("Bearer squ_token");
  // The branch as Sonar names it, sent as it is (encoded once more in the query).
  expect(requests[1]?.url.searchParams.get("branch")).toBe("refactor%2Fngrx");
  expect(requests[1]?.url.searchParams.get("ps")).toBe("20");
});

test("an analysis's quality gate and its conditions", async () => {
  sonar({
    "qualitygates/project_status": {
      projectStatus: {
        status: "ERROR",
        period: { mode: "PREVIOUS_VERSION", date: "2025-04-08T08:48:07+0000" },
        conditions: [
          { status: "OK", metricKey: "new_coverage", comparator: "LT", errorThreshold: "80", actualValue: "84.6" },
          { status: "ERROR", metricKey: "new_violations", comparator: "GT", errorThreshold: "0", actualValue: "2" },
        ],
      },
    },
  });
  expect(await fetchSonarGate(SERVER, "t", "an-1")).toEqual({
    gate: "failed",
    conditions: [
      { metric: "new_coverage", passed: true, comparator: "LT", threshold: "80", actual: "84.6" },
      { metric: "new_violations", passed: false, comparator: "GT", threshold: "0", actual: "2" },
    ],
  });
});

test("measures over time, by each analysis's date: ratings as letters, coverage and issue counts", async () => {
  sonar({
    "measures/search_history": {
      paging: { pageIndex: 1, pageSize: 1000, total: 2 },
      measures: [
        {
          metric: "software_quality_security_rating",
          history: [
            { date: "2026-12-01T13:11:19+0000", value: "1.0" },
            { date: "2026-12-02T12:07:18+0000", value: "3.0" },
          ],
        },
        {
          metric: "software_quality_reliability_rating",
          history: [{ date: "2026-12-02T12:07:18+0000", value: "4.0" }],
        },
        { metric: "security_review_rating", history: [{ date: "2026-12-02T12:07:18+0000", value: "5.0" }] },
        { metric: "coverage", history: [{ date: "2026-12-02T12:07:18+0000", value: "84.6" }] },
        { metric: "duplicated_lines_density", history: [{ date: "2026-12-02T12:07:18+0000", value: "4.5" }] },
        {
          metric: "software_quality_maintainability_issues",
          history: [{ date: "2026-12-02T12:07:18+0000", value: "2326" }],
        },
        { metric: "security_hotspots", history: [{ date: "2026-12-02T12:07:18+0000", value: "3" }] },
        { metric: "violations", history: [{ date: "2026-12-02T12:07:18+0000", value: "2329" }] },
        { metric: "alert_status", history: [{ date: "2026-12-02T12:07:18+0000", value: "ERROR" }] },
        // A metric without a value at that analysis.
        { metric: "software_quality_maintainability_rating", history: [{ date: "2026-12-02T12:07:18+0000" }] },
      ],
    },
  });
  const measures = await fetchSonarMeasures(SERVER, "t", PROJECT, "develop", "2026-12-01T13:11:19+0000");
  expect(measures.get("2026-12-02T12:07:18+0000")).toEqual({
    measures: {
      ratings: { security: "C", reliability: "D", hotspots: "E" },
      coverage: 84.6,
      duplication: 4.5,
      issues: { maintainability: 2326, hotspots: 3 },
      openIssues: 2329,
    },
    // How the gate ended, in the same request: no request per analysis for it.
    gate: "failed",
  });
  expect(measures.get("2026-12-01T13:11:19+0000")?.measures.ratings).toEqual({ security: "A" });
  expect(measures.get("2026-12-01T13:11:19+0000")?.gate).toBeNull();
});

test("the scans in the queue, and a branch's open issues worst first, each by its worst impact", async () => {
  sonar({
    "ce/component": {
      queue: [
        { id: "task-1", type: "REPORT", status: "PENDING", branch: "develop", submittedAt: "2026-12-02T12:21:39+0000" },
        // The main branch's scan may name no branch.
        // Being processed now: it started.
        {
          id: "task-2",
          type: "REPORT",
          status: "IN_PROGRESS",
          submittedAt: "2026-12-02T12:16:32+0000",
          startedAt: "2026-12-03T10:52:27+0000",
        },
        { id: "task-3", type: "REPORT", pullRequest: "42", submittedAt: "2026-12-02T12:30:00+0000" },
        // Not a scan: Sonar queues other work too.
        { id: "task-4", type: "ISSUE_SYNC", branch: "develop", submittedAt: "2026-12-02T12:31:00+0000" },
      ],
      current: { status: "SUCCESS", branch: "develop", analysisId: "an-1" },
    },
    "issues/search": {
      total: 96,
      issues: [
        {
          key: "is-1",
          rule: "typescript:S3358",
          component: `${PROJECT}:app/service.ts`,
          line: 91,
          message: "Extract this nested ternary operation into an independent statement.",
          impacts: [{ softwareQuality: "MAINTAINABILITY", severity: "MEDIUM" }],
          creationDate: "2026-11-26T21:19:36+0000",
        },
        {
          key: "is-2",
          rule: "typescript:S2245",
          component: `${PROJECT}:app/random.ts`,
          message: "Make sure this pseudo-random number generator is safe.",
          impacts: [
            { softwareQuality: "MAINTAINABILITY", severity: "LOW" },
            { softwareQuality: "SECURITY", severity: "HIGH" },
          ],
          creationDate: "2026-11-20T10:00:00+0000",
        },
      ],
    },
  });
  expect(await fetchSonarQueue(SERVER, "t", PROJECT)).toEqual([
    { id: "task-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:21:39+0000", startedAt: null },
    {
      id: "task-2",
      branch: null,
      pullRequest: false,
      submittedAt: "2026-12-02T12:16:32+0000",
      startedAt: "2026-12-03T10:52:27+0000",
    },
    { id: "task-3", branch: null, pullRequest: true, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
  ]);
  const issues = await fetchSonarIssues(SERVER, "t", PROJECT, "develop");
  expect(issues.total).toBe(96);
  expect(issues.issues.map(issue => [issue.key, issue.severity, issue.quality, issue.file, issue.line])).toEqual([
    ["is-2", "high", "security", "app/random.ts", null],
    ["is-1", "medium", "maintainability", "app/service.ts", 91],
  ]);
  expect(issues.issues[0]?.url).toBe(
    "https://sonar.example.com/project/issues?id=42_shop%3Aweb&open=is-2&branch=develop",
  );
});

test("a project's name as Sonar shows it, its key when Sonar has none", async () => {
  const requests = sonar({ "components/show": { component: { key: PROJECT, name: "shop:web", qualifier: "TRK" } } });
  expect(await fetchSonarProjectName(SERVER, "t", PROJECT)).toBe("shop:web");
  expect(requests[0]?.url.searchParams.get("component")).toBe(PROJECT);
  sonar({ "components/show": { component: { key: PROJECT } } });
  expect(await fetchSonarProjectName(SERVER, "t", PROJECT)).toBe(PROJECT);
});

test("a token Sonar doesn't take (401), or a login page, is an auth failure; a project it may not see (403) or doesn't know (404) isn't", async () => {
  sonar({ "project_branches/list": {} }, 401);
  const refused = fetchSonarBranches(SERVER, "t", PROJECT);
  await expect(refused).rejects.toBeInstanceOf(ProviderAuthError);
  sonar({ "project_branches/list": {} }, 403);
  const forbidden = fetchSonarBranches(SERVER, "t", PROJECT).catch(error => error);
  expect(await forbidden).not.toBeInstanceOf(ProviderAuthError);
  expect((await forbidden).message).toBe(SONAR_BANNER.forbidden);
  sonar({});
  const unknown = fetchSonarBranches(SERVER, "t", PROJECT).catch(error => error);
  expect(await unknown).not.toBeInstanceOf(ProviderAuthError);
  expect((await unknown).message).toBe(SONAR_BANNER.notFound);
  // A single sign-on proxy in front of Sonar: a redirect to its login page, or the page itself.
  let redirect: RequestRedirect | undefined;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    redirect = init?.redirect;
    return new Response(null, { status: 302, headers: { location: "https://sso.example.com/login" } });
  }) as typeof fetch;
  await expect(fetchSonarBranches(SERVER, "t", PROJECT)).rejects.toBeInstanceOf(ProviderAuthError);
  expect(redirect).toBe("manual");
  globalThis.fetch = (async (_input: string | URL | Request) =>
    new Response("<html>Sign in</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
  await expect(fetchSonarBranches(SERVER, "t", PROJECT)).rejects.toBeInstanceOf(ProviderAuthError);
  await expect(fetchSonarBranches("http://sonar.example.com", "t", PROJECT)).rejects.toThrow(SONAR_BANNER.invalidUrl);
});

test("more open issues than the limit: read a severity at a time from the worst, so the worst are the ones read", async () => {
  const issue = (key: string, severity: string) => ({
    key,
    rule: "java:S1",
    component: `${PROJECT}:src/A.java`,
    line: 1,
    message: key,
    impacts: [{ softwareQuality: "MAINTAINABILITY", severity }],
    creationDate: "2026-12-01T10:00:00+0000",
  });
  const asked: (string | null)[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const severity = url.searchParams.get("impactSeverities");
    asked.push(severity);
    const ps = Number(url.searchParams.get("ps"));
    // Sonar's own order is by date: the first page is all low, the blocker is older.
    const all = [
      ...Array.from({ length: 600 }, (_, index) => issue(`low-${index}`, "LOW")),
      issue("blocker", "BLOCKER"),
    ];
    const kept = severity ? all.filter(found => found.impacts[0]?.severity === severity) : all;
    return new Response(
      JSON.stringify({
        paging: { pageIndex: 1, pageSize: ps, total: kept.length },
        issues: kept.slice(0, ps),
        facets: [
          {
            property: "impactSeverities",
            values: [
              { val: "BLOCKER", count: 1 },
              { val: "HIGH", count: 0 },
              { val: "MEDIUM", count: 0 },
              { val: "LOW", count: 600 },
              { val: "INFO", count: 0 },
            ],
          },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  const read = await fetchSonarIssues(SERVER, "t", PROJECT, "main");
  expect(read.total).toBe(601);
  expect(read.issues).toHaveLength(500);
  expect(read.issues[0]?.key).toBe("blocker");
  // The page in Sonar's order, then the blocker and as many low as fit; the empty severities aren't asked.
  expect(asked).toEqual([null, "BLOCKER", "LOW"]);
});

test("issues of several severities count once, at their worst, and don't crowd out the next severity; one cut short keeps Sonar's count", async () => {
  type Impact = { softwareQuality: string; severity: string };
  const issue = (key: string, impacts: Impact[]) => ({
    key,
    rule: "java:S1",
    component: `${PROJECT}:src/A.java`,
    line: 1,
    message: key,
    impacts,
    creationDate: "2026-12-01T10:00:00+0000",
  });
  const blockerAndHigh = Array.from({ length: 400 }, (_, i) =>
    issue(`bh-${i}`, [
      { softwareQuality: "SECURITY", severity: "BLOCKER" },
      { softwareQuality: "RELIABILITY", severity: "HIGH" },
    ]),
  );
  const highOnly = Array.from({ length: 200 }, (_, i) =>
    issue(`h-${i}`, [{ softwareQuality: "RELIABILITY", severity: "HIGH" }]),
  );
  const low = Array.from({ length: 600 }, (_, i) =>
    issue(`l-${i}`, [{ softwareQuality: "MAINTAINABILITY", severity: "LOW" }]),
  );
  const all = [...low, ...highOnly, ...blockerAndHigh];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const severity = url.searchParams.get("impactSeverities");
    const ps = Number(url.searchParams.get("ps"));
    const p = Number(url.searchParams.get("p") ?? "1");
    const kept = severity ? all.filter(found => found.impacts.some(impact => impact.severity === severity)) : all;
    return new Response(
      JSON.stringify({
        paging: { pageIndex: p, pageSize: ps, total: kept.length },
        issues: kept.slice((p - 1) * ps, p * ps),
        facets: [
          {
            property: "impactSeverities",
            values: [
              { val: "BLOCKER", count: 400 },
              { val: "HIGH", count: 600 },
              { val: "LOW", count: 600 },
            ],
          },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  const read = await fetchSonarIssues(SERVER, "t", PROJECT, "main");
  const by = (severity: string) => read.issues.filter(found => found.severity === severity).length;
  // Every blocker, then the high-only ones the blockers' second severity didn't crowd out: no low ones fit.
  expect([by("blocker"), by("high"), by("low")]).toEqual([400, 100, 0]);
  expect(read.total).toBe(1200);
  // HIGH and LOW were cut short: Sonar's counts say how many they have.
  expect(read.counts).toEqual({ high: 600, low: 600 });
});

test("a severity the limit cuts on its only page keeps Sonar's count", async () => {
  const issue = (key: string, severity: string) => ({
    key,
    rule: "java:S1",
    component: `${PROJECT}:src/A.java`,
    line: 1,
    message: key,
    impacts: [{ softwareQuality: "RELIABILITY", severity }],
    creationDate: "2026-12-01T10:00:00+0000",
  });
  const all = [
    ...Array.from({ length: 150 }, (_, i) => issue(`h-${i}`, "HIGH")),
    ...Array.from({ length: 400 }, (_, i) => issue(`b-${i}`, "BLOCKER")),
  ];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const severity = url.searchParams.get("impactSeverities");
    const ps = Number(url.searchParams.get("ps"));
    const kept = severity ? all.filter(found => found.impacts[0]?.severity === severity) : all;
    return new Response(
      JSON.stringify({
        paging: { pageIndex: 1, pageSize: ps, total: kept.length },
        issues: kept.slice(0, ps),
        facets: [
          {
            property: "impactSeverities",
            values: [
              { val: "BLOCKER", count: 400 },
              { val: "HIGH", count: 150 },
            ],
          },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  const read = await fetchSonarIssues(SERVER, "t", PROJECT, "main");
  expect(read.issues).toHaveLength(500);
  // 100 of the 150 high ones fit: the tab says "of 150".
  expect(read.counts).toEqual({ high: 150 });
});

test("a redirect on the server itself is followed with the token; an HTML answer, whatever its status, is a login page", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (!url.includes("/sonarqube/"))
      return new Response(null, {
        status: 301,
        headers: { location: url.replace("example.com/api/", "example.com/sonarqube/api/") },
      });
    return new Response(JSON.stringify({ branches: [] }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  expect(await fetchSonarBranches(SERVER, "t", PROJECT)).toEqual([]);
  expect(seen.map(request => request.auth)).toEqual(["Bearer t", "Bearer t"]);
  globalThis.fetch = (async (_input: string | URL | Request) =>
    new Response("<html>Sign in</html>", { status: 403, headers: { "content-type": "text/html" } })) as typeof fetch;
  await expect(fetchSonarBranches(SERVER, "t", PROJECT)).rejects.toBeInstanceOf(ProviderAuthError);
});

test("the projects whose name or key holds the text, for the setup's list", async () => {
  const requests = sonar({
    "components/search": {
      components: [{ key: "42_shop:web", name: "shop-web" }, { key: "42_shop:api" }, { name: "keyless" }],
    },
  });
  expect(await searchSonarProjects(SERVER, "token", "shop")).toEqual([
    { key: "42_shop:web", name: "shop-web" },
    { key: "42_shop:api", name: "42_shop:api" },
  ]);
  expect(Object.fromEntries(requests[0]?.url.searchParams ?? [])).toEqual({ qualifiers: "TRK", q: "shop", ps: "100" });
});
