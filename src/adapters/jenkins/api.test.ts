import { describe, expect, test } from "bun:test";
import { clearDebugEvents, getDebugEvents } from "../../core/debug-events";
import { JENKINS_BANNER } from "../../core/jenkins/banner";
import { buildJenkinsCommitDataMap, buildJenkinsGraphBadges } from "../../core/jenkins/commit-data";
import type { JenkinsRun } from "../../core/jenkins/types";
import { isSafeJenkinsRequestUrl, isValidJenkinsJobUrl } from "../../core/jenkins/validation";
import { makeJenkinsRun } from "../../testing/fixtures";
import {
  deriveJenkinsJobLabel,
  extractCandidateShas,
  extractHeadShas,
  extractSha,
  fetchJenkinsConsoleLog,
  fetchJenkinsDataForSHAs,
  fetchJenkinsGraphDataForSHAs,
  fetchJenkinsRunJobs,
  fetchJenkinsRunsForBuilds,
  jenkinsApiUrl,
  mapStatus,
  normalizeJenkinsJobUrl,
  resolveJenkinsJobs,
  settledNumber,
} from "./api";

const SHA = "a".repeat(40);
const SHA_B = "b".repeat(40);
const FOO = "https://jenkins.example.com/job/foo";
const SERVICE = "https://jenkins.example.com/job/service";
const MB = "org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject";
const WF = "org.jenkinsci.plugins.workflow.job.WorkflowJob";

const makeRun = (
  sha: string,
  id: string,
  updatedAt = "2026-01-01T00:00:00Z",
  overrides: Partial<JenkinsRun> = {},
): JenkinsRun =>
  makeJenkinsRun({
    id,
    name: "build",
    headSha: sha,
    startedAt: "2026-01-01T00:00:00Z",
    updatedAt,
    url: `${FOO}/${id}`,
    jobLabel: "foo",
    jobUrl: FOO,
    ...overrides,
  });

const wfJob = (
  name: string,
  opts: {
    project?: string;
    url?: string;
    displayName?: string;
    buildable?: boolean;
    disabled?: boolean;
    lastBuild?: unknown;
  } = {},
) => ({
  _class: WF,
  name,
  ...(opts.displayName ? { displayName: opts.displayName } : {}),
  url: opts.url ?? `https://jenkins.example.com/job/${opts.project ?? "service"}/job/${name}/`,
  buildable: opts.buildable ?? true,
  disabled: opts.disabled ?? false,
  ...(opts.lastBuild !== undefined ? { lastBuild: opts.lastBuild } : {}),
});

async function withFetch<T>(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
  run: (calls: string[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    return handler(url, init);
  }) as unknown as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

describe("URL & label helpers", () => {
  test.each([
    ["strips trailing slashes", `${FOO}///`, FOO],
    ["no-op on clean URL", FOO, FOO],
    ["trims whitespace", `  ${FOO}  `, FOO],
  ])("normalizeJenkinsJobUrl: %s", (_l, input, expected) => expect(normalizeJenkinsJobUrl(input)).toBe(expected));

  test.each([
    [FOO, true],
    ["http://jenkins.example.com/job/foo", false],
    ["https://user:token@jenkins.example.com/job/foo", false],
    [`${FOO}?tree=builds`, false],
    [`${FOO}#console`, false],
  ])("isValidJenkinsJobUrl(%s) → %s", (url, expected) => expect(isValidJenkinsJobUrl(url)).toBe(expected));

  test.each([
    [`${FOO}/api/json?tree=builds`, true],
    ["http://jenkins.example.com/job/foo/api/json", false],
    ["https://user:token@jenkins.example.com/job/foo/api/json", false],
  ])("isSafeJenkinsRequestUrl(%s) → %s", (url, expected) => expect(isSafeJenkinsRequestUrl(url)).toBe(expected));

  test.each([
    [FOO, "api/json", `${FOO}/api/json`],
    [FOO, "/api/json", `${FOO}/api/json`],
    [`${FOO}/`, "wfapi/describe", `${FOO}/wfapi/describe`],
  ])("jenkinsApiUrl(%s, %s)", (base, suffix, expected) => expect(jenkinsApiUrl(base, suffix)).toBe(expected));

  test.each([
    [{ label: "My Pipeline", url: "https://x/job/foo" }, "My Pipeline"],
    [{ url: "https://jenkins.example.com/job/develop/" }, "develop"],
    [{ url: "https://jenkins.example.com/job/my%20job" }, "my job"],
  ])("deriveJenkinsJobLabel(%o) → %s", (job, expected) => expect(deriveJenkinsJobLabel(job)).toBe(expected));
});

describe("SHA extraction", () => {
  test.each([
    [
      "commitId in changeSets",
      { changeSets: [{ items: [{ commitId: "abc1234567890123456789012345678901234567" }] }] },
      "abc1234567890123456789012345678901234567",
    ],
    [
      "fallback id in changeSets",
      { changeSets: [{ items: [{ id: "def1234567890123456789012345678901234567" }] }] },
      "def1234567890123456789012345678901234567",
    ],
    [
      "SHA1 in actions",
      { actions: [{ lastBuiltRevision: { SHA1: "aabbccdd11223344556677889900aabbccdd1122" } }] },
      "aabbccdd11223344556677889900aabbccdd1122",
    ],
    ["empty object", {}, null],
    ["null", null, null],
    ["number", 42, null],
    ["short string (< 7 hex)", { commitId: "abc12" }, null],
  ])("extractSha: %s", (_l, raw, expected) => expect(extractSha(raw)).toBe(expected));

  test("extractCandidateShas collects multiple SHAs from nested structure", () => {
    const shas = extractCandidateShas({
      actions: [
        { lastBuiltRevision: { SHA1: "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111" } },
        { scmRevisionAction: { revision: [{ hash: "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222" }] } },
      ],
    });
    expect(shas).toContain("aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111");
    expect(shas).toContain("bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222");
  });

  test("extractHeadShas collects head SHAs but ignores change sets", () => {
    expect(
      extractHeadShas({
        actions: [{ lastBuiltRevision: { SHA1: "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111" } }],
        changeSets: [{ items: [{ commitId: "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222" }] }],
      }),
    ).toEqual(["aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111"]);
  });
});

describe("buildJenkinsCommitDataMap & buildJenkinsGraphBadges", () => {
  test("groups runs by sha, sets resolved flag, and sorts by updatedAt descending", () => {
    const map = buildJenkinsCommitDataMap(
      [
        makeRun("sha1", "1", "2026-01-01T00:00:00Z"),
        makeRun("sha1", "2", "2026-01-02T00:00:00Z"),
        makeRun("sha2", "3"),
      ],
      true,
    );
    expect(map.size).toBe(2);
    expect(map.get("sha1")?.runs.map(r => r.id)).toEqual(["2", "1"]);
    expect(map.get("sha2")?.runs.length).toBe(1);
    expect(buildJenkinsCommitDataMap([makeRun("sha1", "1")], false).get("sha1")?.resolved).toBe(false);
  });

  test.each([
    ["pass when all success", [makeRun("s", "1"), makeRun("s", "2")], { badge: "pass", passCount: 2, failCount: 0 }],
    [
      "fail when any failure",
      [makeRun("s", "1"), makeRun("s", "2", undefined, { conclusion: "failure" }), makeRun("s", "3")],
      { badge: "fail", passCount: 2, failCount: 1 },
    ],
    [
      "running when in progress",
      [makeRun("s", "1", undefined, { status: "running", conclusion: null })],
      { badge: "running" },
    ],
    [
      "neutral when cancelled/skipped",
      [
        makeRun("s", "1", undefined, { conclusion: "cancelled" }),
        makeRun("s", "2", undefined, { conclusion: "skipped" }),
      ],
      { badge: "unknown", unknownCount: 2 },
    ],
  ])("buildJenkinsGraphBadges: %s", (_l, runs, expected) => {
    expect(buildJenkinsGraphBadges(runs).get("s")).toMatchObject(expected);
  });
});

describe("Jenkins request cancellation", () => {
  test.each(["discovery", "full build fetch", "branch build list", "graph probe", "running build refresh"])(
    "rejects mid-request abort during %s without debug errors",
    async path => {
      const controller = new AbortController();
      const reason = new Error("request cancelled");
      const job = { url: FOO };
      const abortRequest = path === "discovery" || path === "running build refresh" ? 1 : 2;
      let calls = 0;
      clearDebugEvents();
      try {
        await withFetch(
          (_url, init) => {
            if (++calls < abortRequest) {
              return Response.json(
                path === "branch build list"
                  ? { _class: MB, jobs: [{ _class: WF, url: `${FOO}/job/main/`, buildable: true }] }
                  : { lastBuild: { number: 2 }, builds: [{ number: 2 }] },
              );
            }
            const signal = init?.signal;
            expect(signal).toBeDefined();
            expect(signal?.aborted).toBe(false);
            return new Promise<Response>((_resolve, reject) => {
              signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
              queueMicrotask(() => controller.abort(reason));
            });
          },
          async () => {
            const signal = controller.signal;
            const request =
              path === "discovery"
                ? resolveJenkinsJobs([job], "user", "token", signal)
                : path === "running build refresh"
                  ? fetchJenkinsRunsForBuilds(
                      [makeRun(SHA, "2", undefined, { status: "running", conclusion: null })],
                      "user",
                      "token",
                      signal,
                    )
                  : path === "graph probe"
                    ? fetchJenkinsGraphDataForSHAs([job], "user", "token", [SHA], {
                        signal,
                        knownLastBuilds: new Map([[FOO, 1]]),
                      })
                    : fetchJenkinsDataForSHAs([job], "user", "token", [SHA], { signal });
            await expect(request).rejects.toBe(reason);
            expect(calls).toBe(abortRequest);
            expect(getDebugEvents().filter(e => e.source === "error" || e.status === "error")).toEqual([]);
          },
        );
      } finally {
        clearDebugEvents();
      }
    },
  );
});

describe("fetchJenkinsGraphDataForSHAs", () => {
  test("sends Basic auth header and maps matching build", async () => {
    await withFetch(
      (_url, init) => {
        expect((init?.headers as Record<string, string> | undefined)?.Authorization).toBe("Basic dXNlcjp0b2tlbg==");
        return Response.json({
          builds: [
            {
              number: 12,
              url: `${FOO}/12/`,
              result: "SUCCESS",
              building: false,
              timestamp: 1_700_000_000_000,
              duration: 12_000,
              actions: [{ lastBuiltRevision: { SHA1: SHA } }],
            },
          ],
        });
      },
      async calls => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", [SHA]);
        expect(result.error).toBeNull();
        expect(result.data).toHaveLength(1);
        expect(result.data[0].runNumber).toBe(12);
        expect(calls[0]).toContain("api/json?tree=");
      },
    );
  });

  test("skips jobs whose lastBuild number is unchanged", async () => {
    await withFetch(
      () => Response.json({ lastBuild: { number: 12 } }),
      async calls => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", [SHA], {
          knownLastBuilds: new Map([[FOO, 12]]),
        });
        expect(result.error).toBeNull();
        expect(result.data).toEqual([]);
        expect(result.lastBuilds.get(FOO)).toBe(12);
        expect(calls).toHaveLength(1);
        expect(calls[0]).toContain("lastBuild");
        expect(calls[0]).not.toContain("builds[");
      },
    );
  });

  test("a last build that is still building is listed again and not remembered: its commit may not be known yet", async () => {
    await withFetch(
      url =>
        Response.json(
          decodeURIComponent(url).includes("builds[")
            ? {
                lastBuild: { number: 12, building: true },
                builds: [
                  {
                    number: 12,
                    url: `${FOO}/12/`,
                    building: true,
                    timestamp: 1_700_000_000_000,
                    actions: [{ lastBuiltRevision: { SHA1: SHA } }],
                  },
                ],
              }
            : { lastBuild: { number: 12, building: true } },
        ),
      async calls => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", [SHA], {
          knownLastBuilds: new Map([[FOO, 12]]),
        });
        expect(calls.some(u => decodeURIComponent(u).includes("builds["))).toBe(true);
        expect(result.data.map(r => [r.runNumber, r.status])).toEqual([[12, "running"]]);
        expect(result.lastBuilds.has(FOO)).toBe(false);
      },
    );
  });

  test("a job with an earlier build still running isn't remembered either: that build may get its commit later", async () => {
    await withFetch(
      () =>
        Response.json({
          lastBuild: { number: 12, building: false },
          builds: [
            { number: 12, url: `${FOO}/12/`, building: false, result: "SUCCESS" },
            { number: 11, url: `${FOO}/11/`, building: true },
          ],
        }),
      async () => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", [SHA]);
        expect(result.lastBuilds.has(FOO)).toBe(false);
      },
    );
  });

  test("a multibranch project's branch jobs are probed by their last build in its one listing", async () => {
    const parent = "https://jenkins.example.com/job/app";
    await withFetch(
      url =>
        Response.json(
          decodeURIComponent(url).startsWith(`${parent}/api/`)
            ? {
                _class: MB,
                jobs: [
                  wfJob("main", { project: "app", lastBuild: { number: 7 } }),
                  wfJob("dev", { project: "app", lastBuild: { number: 3 } }),
                ],
              }
            : { lastBuild: { number: 4 }, builds: [] },
        ),
      async calls => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${parent}/` }], "user", "token", [SHA_B], {
          knownLastBuilds: new Map([
            [`${parent}/job/main`, 7],
            [`${parent}/job/dev`, 2],
          ]),
        });
        expect(calls.filter(u => !u.startsWith(`${parent}/api/`)).map(u => u.split("/api/")[0])).toEqual([
          `${parent}/job/dev`,
        ]);
        expect(result.lastBuilds.get(`${parent}/job/main`)).toBe(7);
        expect(result.lastBuilds.get(`${parent}/job/dev`)).toBe(4);
      },
    );
  });

  test.each([
    [
      "maps one build to head commit only",
      { actions: [{ lastBuiltRevision: { SHA1: SHA } }], changeSets: [{ items: [{ commitId: SHA_B }] }] },
      [SHA, SHA_B],
    ],
    ["maps shallow scmRevisionAction hash", { actions: [{ scmRevisionAction: { revision: { hash: SHA } } }] }, [SHA]],
  ])("%s", async (_label, buildExtra, shas) => {
    await withFetch(
      () =>
        Response.json({
          builds: [
            {
              number: 12,
              url: `${FOO}/12/`,
              result: "SUCCESS",
              building: false,
              timestamp: 1_700_000_000_000,
              duration: 12_000,
              ...buildExtra,
            },
          ],
        }),
      async () => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", shas);
        expect(result.error).toBeNull();
        expect(result.data.map(r => r.headSha)).toEqual([SHA]);
      },
    );
  });

  test.each([
    [
      "SSO redirect",
      new Response(null, {
        status: 302,
        headers: { location: "https://jenkins.example.com/securityRealm/commenceLogin" },
      }),
    ],
    ["HTTP 401", new Response("nope", { status: 401 })],
  ])("reports %s as auth failure", async (_label, response) => {
    await withFetch(
      () => response.clone(),
      async () => {
        const result = await fetchJenkinsGraphDataForSHAs([{ url: `${FOO}/` }], "user", "token", [SHA]);
        expect(result.data).toEqual([]);
        expect(result.error).toBe(JENKINS_BANNER.authFailed);
      },
    );
  });
});

describe("fetchJenkinsDataForSHAs", () => {
  test("preserves successful builds when one build detail request fails", async () => {
    await withFetch(
      url => {
        const decoded = decodeURIComponent(url);
        if (decoded.includes("builds[number,url]"))
          return Response.json({
            _class: WF,
            builds: [
              { number: 2, url: `${FOO}/2/` },
              { number: 1, url: `${FOO}/1/` },
            ],
          });
        if (decoded.includes("/2/api/json")) return new Response("failed", { status: 500, statusText: "Failed" });
        return Response.json({
          number: 1,
          url: `${FOO}/1/`,
          result: "SUCCESS",
          timestamp: 1_700_000_000_000,
          duration: 1_000,
          actions: [{ lastBuiltRevision: { SHA1: SHA } }],
        });
      },
      async () => {
        const result = await fetchJenkinsDataForSHAs([{ url: FOO }], "user", "token", [SHA]);
        expect(result.data).toHaveLength(1);
        expect(result.data[0].runNumber).toBe(1);
        expect(result.error).toBe(JENKINS_BANNER.fetchFailed);
      },
    );
  });

  test("keeps credentialed requests on the configured origin when Jenkins reports another host", async () => {
    await withFetch(
      url =>
        decodeURIComponent(url).includes("builds[number,url]")
          ? Response.json({ builds: [{ number: 1, url: "https://evil.example.net/job/foo/1/" }] })
          : Response.json({
              number: 1,
              url: "https://evil.example.net/job/foo/1/",
              result: "SUCCESS",
              timestamp: 1_700_000_000_000,
              actions: [{ lastBuiltRevision: { SHA1: SHA } }],
            }),
      async calls => {
        const result = await fetchJenkinsDataForSHAs([{ url: FOO }], "user", "token", [SHA]);
        expect(calls).toHaveLength(2);
        expect(calls.every(u => u.startsWith("https://jenkins.example.com/"))).toBe(true);
        expect(result.data[0].url).toBe(`${FOO}/1/`);
      },
    );
  });
});

describe("resolveJenkinsJobs", () => {
  test("discovers enabled pipeline branches from a multibranch parent", async () => {
    await withFetch(
      () =>
        Response.json({
          _class: MB,
          jobs: [
            wfJob("main", { displayName: "main" }),
            wfJob("feature%2Flogin", { displayName: "feature/login", url: `${SERVICE}/job/feature%252Flogin/` }),
            wfJob("PR-12", { displayName: "PR-12" }),
            wfJob("disabled", { buildable: false, disabled: true }),
            {
              _class: "com.cloudbees.hudson.plugins.folder.Folder",
              name: "folder",
              url: `${SERVICE}/job/folder/`,
              buildable: true,
            },
          ],
        }),
      async calls => {
        const result = await resolveJenkinsJobs([{ url: SERVICE, label: "Service" }], "user", "token");
        expect(result.error).toBeNull();
        expect(result.jobs).toEqual([
          { url: `${SERVICE}/job/main`, label: "main", branch: "main" },
          { url: `${SERVICE}/job/feature%252Flogin`, label: "feature/login", branch: "feature/login" },
          { url: `${SERVICE}/job/PR-12`, label: "PR-12" },
        ]);
        expect(decodeURIComponent(calls[0])).toContain(
          "jobs[_class,name,displayName,url,buildable,disabled,lastBuild[number,timestamp,building]]",
        );
      },
    );
  });

  test("over the limit, branches in the graph come first, then the most recently built", async () => {
    await withFetch(
      () =>
        Response.json({
          _class: MB,
          jobs: Array.from({ length: 30 }, (_, idx) =>
            wfJob(idx === 29 ? "feature%2Frefunds" : `branch-${idx}`, {
              url: `${SERVICE}/job/b${idx}/`,
              lastBuild: idx === 1 ? null : { timestamp: 1_000 + idx },
            }),
          ),
        }),
      async () => {
        const result = await resolveJenkinsJobs(
          [{ url: SERVICE }],
          "user",
          "token",
          undefined,
          undefined,
          new Set(["feature/refunds"]),
        );
        expect(result.truncated).toBe(true);
        expect(result.branchJobs).toEqual({ shown: 25, total: 30 });
        const labels = result.jobs.map(j => j.label);
        expect(labels[0]).toBe("feature%2Frefunds");
        expect(labels.slice(1, 4)).toEqual(["branch-28", "branch-27", "branch-26"]);
        expect(labels).not.toContain("branch-1");
        expect(labels).not.toContain("branch-0");
      },
    );
  });

  test("caps discovered enabled branches at 25 after filtering", async () => {
    try {
      await withFetch(
        () =>
          Response.json({
            _class: MB,
            jobs: [
              ...Array.from({ length: 30 }, (_, i) => wfJob(`disabled-${i}`, { buildable: false, disabled: true })),
              ...Array.from({ length: 30 }, (_, i) => wfJob(`branch-${i}`)),
            ],
          }),
        async () => {
          const result = await resolveJenkinsJobs([{ url: SERVICE }], "user", "token");
          expect(result.jobs).toHaveLength(25);
          expect(result.jobs[0].url).toContain("branch-0");
          expect(result.jobs[24].url).toContain("branch-24");
          expect(result.complete).toBe(false);
          expect(result.truncated).toBe(true);
          expect(getDebugEvents()).toContainEqual(
            expect.objectContaining({
              source: "Jenkins",
              message: expect.stringContaining("Multibranch discovery limited to 25 jobs"),
            }),
          );
        },
      );
    } finally {
      clearDebugEvents();
    }
  });

  test("keeps discovery complete when enabled branches fit the limit", async () => {
    await withFetch(
      () => Response.json({ _class: MB, jobs: Array.from({ length: 25 }, (_, i) => wfJob(`branch-${i}`)) }),
      async () => {
        const result = await resolveJenkinsJobs([{ url: SERVICE }], "user", "token");
        expect(result.jobs).toHaveLength(25);
        expect(result.complete).toBe(true);
        expect(result.truncated).toBe(false);
      },
    );
  });

  test("keeps successful direct jobs when another configured URL fails", async () => {
    await withFetch(
      url =>
        url.includes("/job/direct/")
          ? Response.json({ _class: WF })
          : new Response("failed", { status: 404, statusText: "Not Found" }),
      async () => {
        const direct = { url: "https://jenkins.example.com/job/direct" };
        const result = await resolveJenkinsJobs([direct, { url: SERVICE }], "user", "token");
        expect(result.jobs).toEqual([direct]);
        expect(result.error).toBe(JENKINS_BANNER.fetchFailed);
      },
    );
  });

  test("rewrites discovered child URLs to the configured parent origin", async () => {
    await withFetch(
      () =>
        Response.json({
          _class: MB,
          jobs: [wfJob("main", { url: "http://jenkins-internal:8080/jenkins/job/service/job/main/" })],
        }),
      async () => {
        const result = await resolveJenkinsJobs(
          [{ url: "https://jenkins.example.com/jenkins/job/service" }],
          "user",
          "token",
        );
        expect(result.jobs[0].url).toBe("https://jenkins.example.com/jenkins/job/service/job/main");
      },
    );
  });

  test("over the limit, the graph's branches come first across all multibranch projects, not per project", async () => {
    await withFetch(
      url =>
        Response.json({
          _class: MB,
          jobs: url.includes("/job/tools/")
            ? Array.from({ length: 30 }, (_, i) =>
                wfJob(`chore-${i}`, { project: "tools", lastBuild: { timestamp: 2000 + i } }),
              )
            : [
                wfJob("experiment", { lastBuild: { timestamp: 1000 } }),
                wfJob("main", { lastBuild: { timestamp: 10 } }),
              ],
        }),
      async () => {
        const result = await resolveJenkinsJobs(
          [{ url: "https://jenkins.example.com/job/tools" }, { url: SERVICE }],
          "user",
          "token",
          undefined,
          undefined,
          new Set(["main"]),
        );
        expect(result.jobs).toHaveLength(25);
        expect(result.jobs[0]?.url).toBe(`${SERVICE}/job/main`);
        expect(result.jobs[1]?.url).toBe("https://jenkins.example.com/job/tools/job/chore-29");
        expect(result.jobs.some(j => j.url.endsWith("/experiment"))).toBe(false);
        expect(result.branchJobs).toEqual({ shown: 25, total: 32 });
        expect(result.truncated).toBe(true);
      },
    );
  });

  test("the limit notice counts distinct branch jobs: a project listed twice or a branch also configured directly counts once", async () => {
    await withFetch(
      url =>
        url.includes("/job/service/job/")
          ? Response.json({ _class: WF })
          : Response.json({ _class: MB, jobs: Array.from({ length: 30 }, (_, i) => wfJob(`b-${i}`)) }),
      async () => {
        const project = { url: SERVICE };
        const direct = { url: `${SERVICE}/job/b-0`, label: "b-0 (configured)" };
        const result = await resolveJenkinsJobs([project, project, direct], "user", "token");
        expect(new Set(result.jobs.map(j => j.url)).size).toBe(result.jobs.length);
        expect(result.jobs).toHaveLength(26);
        expect(result.branchJobs).toEqual({ shown: 25, total: 29 });
      },
    );
  });

  test("treats a missing root class as a direct job", async () => {
    await withFetch(
      () => Response.json({ builds: [] }),
      async () => {
        const direct = { url: "https://jenkins.example.com/job/direct" };
        expect((await resolveJenkinsJobs([direct], "user", "token")).jobs).toEqual([direct]);
      },
    );
  });
});

describe("fetchJenkinsRunsForBuilds & cached origin safety", () => {
  test("refreshes a known running build without job discovery", async () => {
    await withFetch(
      () =>
        Response.json({
          number: 12,
          url: `${FOO}/12/`,
          result: "SUCCESS",
          building: false,
          timestamp: 1_700_000_000_000,
          duration: 12_000,
        }),
      async calls => {
        const run = makeRun(SHA, `${FOO}#12`, "2026-01-01T00:00:00.000Z", {
          name: "foo",
          status: "running",
          conclusion: null,
          runNumber: 12,
          startedAt: null,
          url: `${FOO}/12/`,
        });
        const result = await fetchJenkinsRunsForBuilds([run], "user", "token");
        expect(result.error).toBeNull();
        expect(result.data[0]?.status).toBe("completed");
        expect(result.data[0]?.conclusion).toBe("success");
        expect(calls).toHaveLength(1);
        expect(calls[0]).toContain("/job/foo/12/");
        expect(calls[0]).not.toContain("/job/foo/api/json");
      },
    );
  });

  test("cached run requests stay on the job origin even when the stored run URL names another host", async () => {
    const run = makeRun(SHA, `${FOO}#12`, "2026-01-01T00:00:00.000Z", {
      name: "foo",
      runNumber: 12,
      startedAt: null,
      url: "https://evil.example.net/job/foo/12/",
    });
    await withFetch(
      () => Response.json({}),
      async calls => {
        await fetchJenkinsRunsForBuilds([run], "user", "token");
        await fetchJenkinsRunJobs(run, "user", "token");
        await fetchJenkinsConsoleLog(run, "user", "token");
        expect(calls).toHaveLength(4);
        expect(calls.every(u => u.startsWith(`${FOO}/12/`))).toBe(true);
      },
    );
  });
});

test.each([
  [
    { building: false, result: "ABORTED" },
    { status: "completed", conclusion: "cancelled" },
  ],
  [
    { building: false, result: "NOT_BUILT" },
    { status: "completed", conclusion: "skipped" },
  ],
  [
    { building: false, result: "UNSTABLE" },
    { status: "completed", conclusion: "unstable" },
  ],
  [
    { building: true, result: null },
    { status: "running", conclusion: null },
  ],
])("mapStatus(%o) → %o", (input, expected) => expect(mapStatus(input)).toEqual(expected));

describe("fetchJenkinsConsoleLog & fetchJenkinsRunJobs", () => {
  const appRun = makeRun(SHA, "1", "2026-01-01T00:00:00.000Z", {
    name: "app",
    startedAt: null,
    url: "https://jenkins.example.com/job/app/1/",
    jobLabel: "app",
    jobUrl: "https://jenkins.example.com/job/app",
  });

  test.each([
    ["401", () => new Response("nope", { status: 401 }), JENKINS_BANNER.authFailed],
    ["500", () => new Response("boom", { status: 500 }), JENKINS_BANNER.logFailed],
    [
      "SSO redirect",
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://jenkins.example.com/securityRealm/commenceLogin?from=%2F" },
        }),
      JENKINS_BANNER.authFailed,
    ],
    [
      "HTML login page",
      () =>
        new Response("<html>Sign in</html>", { status: 200, headers: { "content-type": "text/html;charset=utf-8" } }),
      JENKINS_BANNER.authFailed,
    ],
  ])("console log %s throws its banner", async (_l, answer, expected) => {
    await withFetch(answer, async () => {
      await expect(fetchJenkinsConsoleLog(appRun, "user", "token")).rejects.toThrow(expected);
    });
  });

  test("empty 200 console log returns empty string", async () => {
    await withFetch(
      () => new Response("", { status: 200 }),
      async () => {
        expect(await fetchJenkinsConsoleLog(appRun, "user", "token")).toBe("");
      },
    );
  });

  test("a build without stages still has its job, so Console and tests", async () => {
    await withFetch(
      url =>
        url.includes("wfapi")
          ? new Response("Not Found", { status: 404 })
          : Response.json({ passCount: 3, failCount: 0, skipCount: 0, suites: [] }),
      async calls => {
        const { jobs, error } = await fetchJenkinsRunJobs(appRun, "user", "token");
        expect(error).toBeNull();
        expect(jobs).toHaveLength(1);
        expect(jobs[0].steps).toEqual([]);
        expect(jobs[0].tests?.passCount).toBe(3);
        expect(calls.some(u => u.includes("testReport"))).toBe(true);
      },
    );
  });

  test("a failed stage request says stages failed, not a generic fetch failure", async () => {
    await withFetch(
      () => {
        throw new Error("socket hang up");
      },
      async () => {
        expect((await fetchJenkinsRunJobs(appRun, "user", "token")).error).toBe(JENKINS_BANNER.stagesFailed);
      },
    );
  });

  const unstableRun: JenkinsRun = {
    ...appRun,
    conclusion: "unstable",
    runNumber: 412,
    url: "https://jenkins.example.com/job/app/412/",
  };
  const withReport = (report: Response, check: (calls: string[]) => Promise<void>) =>
    withFetch(url => {
      if (url.includes("/wfapi/describe"))
        return Response.json({ stages: [{ id: "6", name: "Test", status: "UNSTABLE" }] });
      if (url.includes("/testReport/")) return report;
      throw new Error(`Unexpected request ${url}`);
    }, check);

  test("a finished build's test report gives its counts and its failed tests", async () => {
    const stack =
      "org.opentest4j.AssertionFailedError: expected: <1> but was: <2>\n\tat PaymentServiceTest.refundsTwice(PaymentServiceTest.java:88)";
    const report = Response.json({
      failCount: 2,
      passCount: 1204,
      skipCount: 12,
      suites: [
        {
          cases: [
            {
              className: "com.example.PaymentServiceTest",
              name: "refundsTwice",
              status: "FAILED",
              errorDetails: "expected: <1> but was: <2>",
              errorStackTrace: stack,
            },
            {
              className: "com.example.PaymentServiceTest",
              name: "pays",
              status: "PASSED",
              errorDetails: null,
              errorStackTrace: null,
            },
          ],
        },
        {
          cases: [
            {
              className: "OrderMapperTest",
              name: "mapsCurrency",
              status: "REGRESSION",
              errorDetails: null,
              errorStackTrace: "boom",
            },
          ],
        },
      ],
    });
    await withReport(report, async calls => {
      const { jobs, error } = await fetchJenkinsRunJobs(unstableRun, "user", "token");
      expect(error).toBeNull();
      expect(calls.some(u => u.startsWith("https://jenkins.example.com/job/app/412/testReport/api/json?tree="))).toBe(
        true,
      );
      expect(jobs[0].tests).toEqual({
        passCount: 1204,
        failCount: 2,
        skipCount: 12,
        failed: [
          {
            className: "com.example.PaymentServiceTest",
            name: "refundsTwice",
            details: "expected: <1> but was: <2>",
            stackTrace: stack,
          },
          { className: "OrderMapperTest", name: "mapsCurrency", details: null, stackTrace: "boom" },
        ],
      });
    });
  });

  test("a build without a test report has no tests, and still has its stages", async () => {
    await withReport(new Response("not found", { status: 404 }), async () => {
      clearDebugEvents();
      const { jobs, error } = await fetchJenkinsRunJobs(unstableRun, "user", "token");
      expect(error).toBeNull();
      expect(getDebugEvents().some(e => e.message.startsWith("404"))).toBe(false);
      expect(jobs[0].steps.map(s => s.name)).toEqual(["Test"]);
      expect(jobs[0].tests).toBeNull();
    });
  });

  test("a test report that could not be read is unknown, not missing, so it is asked for again", async () => {
    await withReport(new Response("busy", { status: 503 }), async () => {
      const { jobs, error } = await fetchJenkinsRunJobs(unstableRun, "user", "token");
      expect(error).toBeNull();
      expect(jobs[0].steps.map(s => s.name)).toEqual(["Test"]);
      expect(jobs[0]).not.toHaveProperty("tests");
    });
  });

  test("a running build does not ask for a test report", async () => {
    await withReport(Response.json({}), async calls => {
      await fetchJenkinsRunJobs({ ...unstableRun, status: "running", conclusion: null }, "user", "token");
      expect(calls.some(u => u.includes("/testReport/"))).toBe(false);
    });
  });
});

test.each([
  [{ number: 5 }, 5],
  [{ number: 6, building: true }, null],
  [null, 0],
  [undefined, null],
  [{}, null],
])("settledNumber(%o) → %s", (input, expected) => expect(settledNumber(input)).toBe(expected));
