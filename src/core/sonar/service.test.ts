import { expect, mock, test } from "bun:test";
import { deferred, makeServiceHarness } from "../../testing/fixtures";
import { fixedTokens } from "../../testing/tokens";
import { settle, waitFor } from "../../testing/wait";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import { SONAR_BANNER } from "./banner";
import { shownAnalysis } from "./commit-data";
import { isSonarCacheEntry, SONAR_CACHE_VERSION, type SonarCacheEntry } from "./merge";
import {
  createSonarService,
  type SonarAnalysisRef,
  type SonarApiPort,
  type SonarBranchInfo,
  type SonarCachePort,
  type SonarQueueTask,
} from "./service";
import { DEFAULT_SONAR_CONFIG, type SonarGate, type SonarIssues, type SonarMeasures } from "./types";

const SERVER = "https://sonar.example.com";
const PROJECT = "42_shop:web";
const TIP = "a".repeat(40);
const PARENT = "b".repeat(40);
const OLD = "c".repeat(40);
const FEATURE = "d".repeat(40);
const NEW_DATE = "2026-12-02T13:00:00+0000";

const row = (hash: string, parent: string | null, date: string, refs: { name: string; type: string }[] = []) =>
  ({ commit: { hash, parents: parent ? [parent] : [], commitDate: date, refs } }) as unknown as GraphRow;
const measures = (security: string, coverage: number): SonarMeasures => ({
  ratings: { security: security as "A", reliability: "A", maintainability: "A", hotspots: "E" },
  coverage,
  duplication: 1.5,
  issues: { maintainability: 12 },
});
const issuesNamed = (key: string) => ({
  issues: [
    {
      key,
      rule: "java:S1",
      message: key,
      file: "src/a.ts",
      line: 1,
      severity: "high" as const,
      quality: "reliability" as const,
      createdAt: "2026-12-01T10:00:00+0000",
      url: `${SERVER}/issue/${key}`,
    },
  ],
  total: 1,
});

function harness(seed?: { saved?: Map<string, SonarCacheEntry>; savedIssues?: Map<string, SonarIssues> }) {
  const { app, saved, appPort, lifecycleHost, cacheBase } = makeServiceHarness<SonarCacheEntry>("sonar", [
    row(TIP, PARENT, "2026-12-02T12:00:00Z", [
      { name: "develop", type: "branch" },
      { name: "origin/develop", type: "remote" },
    ]),
    row(PARENT, OLD, "2026-12-01T10:00:00Z"),
    row(OLD, null, "2026-11-30T10:00:00Z"),
    row(FEATURE, OLD, "2026-12-01T09:00:00Z", [{ name: "origin/feature/login", type: "remote" }]),
  ]);
  const savedIssues = new Map<string, SonarIssues>(seed?.savedIssues);
  if (seed?.saved) for (const [k, v] of seed.saved) saved.set(k, v);
  const cache: SonarCachePort = {
    ...cacheBase,
    readIssues: async (_repo, sha, analysis) => savedIssues.get(`${sha}:${analysis}`) ?? null,
    writeIssues: async (_repo, sha, analysis, issues) => {
      if (saved.has(sha)) savedIssues.set(`${sha}:${analysis}`, issues);
      return saved.has(sha);
    },
  };
  const sonar = {
    branches: [
      { name: "main", isMain: true, analysisDate: null },
      { name: "develop", isMain: false, analysisDate: "2026-12-01T10:30:00+0000" },
      { name: "feature%2Flogin", isMain: false, analysisDate: "2026-12-01T09:30:00+0000" },
      { name: "release%2F1.0", isMain: false, analysisDate: "2026-11-01T09:30:00+0000" },
    ] as SonarBranchInfo[],
    analyses: {
      develop: [
        { key: "an-parent", date: "2026-12-01T10:30:00+0000", revision: PARENT },
        { key: "an-old", date: "2026-11-30T10:30:00+0000", revision: OLD },
      ],
      "feature%2Flogin": [{ key: "an-feature", date: "2026-12-01T09:30:00+0000", revision: FEATURE.toUpperCase() }],
    } as Record<string, SonarAnalysisRef[]>,
    queue: [] as SonarQueueTask[],
    queues: {} as Record<string, SonarQueueTask[]>,
    auth: false,
    failBranch: null as string | null,
    forbidden: null as string | null,
    gates: { "an-parent": "failed", "an-old": "passed", "an-feature": "passed" } as Record<string, SonarGate>,
  };
  const api = {
    branches: mock(async (_s: string, _t: string, project: string) => {
      if (sonar.auth) throw new ProviderAuthError(SONAR_BANNER.authFailed);
      if (project === sonar.forbidden) throw new Error(SONAR_BANNER.forbidden);
      return project === PROJECT ? sonar.branches : [];
    }),
    analyses: mock(async (_s: string, _t: string, _p: string, branch: string, _count: number) => {
      if (branch === sonar.failBranch) throw new Error("Sonar request timed out.");
      return sonar.analyses[branch] ?? [];
    }),
    gate: mock(async (_s: string, _t: string, analysis: string) =>
      analysis === "an-parent"
        ? {
            gate: "failed" as const,
            conditions: [{ metric: "new_violations", passed: false, comparator: "GT", threshold: "0", actual: "2" }],
          }
        : { gate: "passed" as const, conditions: [] },
    ),
    measures: mock(async (_s: string, _t: string, _p: string, branch: string) => {
      const byDate: Record<string, SonarMeasures> = {
        "2026-12-01T10:30:00+0000": measures("C", 84.6),
        "2026-11-30T10:30:00+0000": measures("A", 80),
        "2026-12-01T09:30:00+0000": measures("A", 90),
        [NEW_DATE]: measures("B", 86),
      };
      return new Map(
        (sonar.analyses[branch] ?? []).map(ref => [
          ref.date,
          { measures: byDate[ref.date] ?? measures("A", 70), gate: sonar.gates[ref.key] ?? null },
        ]),
      );
    }),
    queue: mock(async (_s: string, _t: string, project: string) =>
      project === PROJECT ? sonar.queue : (sonar.queues[project] ?? []),
    ),
    issues: mock(
      async (_s: string, _t: string, _p: string, _b: string): Promise<SonarIssues> => ({ issues: [], total: 0 }),
    ),
    projectName: mock(async () => "web"),
  };
  let lifecycle!: FetchLifecycle;
  const config = { ...DEFAULT_SONAR_CONFIG, enabled: true, url: SERVER, projects: [{ key: PROJECT }] };
  const service = createSonarService({
    app: appPort,
    api: api as unknown as SonarApiPort,
    cache: () => cache,
    config: () => config,
    token: fixedTokens(),
    lifecycle: () => lifecycle,
    onDataChange: () => {},
  });
  lifecycle = new FetchLifecycle(lifecycleHost, {
    providerId: "sonar",
    isBackgroundReady: () => true,
    skipShaBackground: true,
    ...service,
  });
  return { app, saved, savedIssues, sonar, api, service, lifecycle, config };
}

type H = ReturnType<typeof harness>;
const firstAnalysis = (h: H, sha: string) => {
  const analysis = h.service.getCommitData(sha)?.analyses[0];
  if (!analysis) throw new Error(`no analysis for ${sha}`);
  return analysis;
};
const advanceDevelop = (h: H, key?: string, revision = TIP, gate?: SonarGate) => {
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: NEW_DATE };
  if (key) h.sonar.analyses.develop = [{ key, date: NEW_DATE, revision }, ...(h.sonar.analyses.develop ?? [])];
  if (key && gate) h.sonar.gates[key] = gate;
};

test("each analysis is its commit's: its gate, ratings, coverage and what changed since the branch's one before", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  expect(parent).toMatchObject({
    key: "an-parent",
    projectName: "web",
    branch: "develop",
    gate: "failed",
    measures: { coverage: 84.6, ratings: { security: "C" } },
    previous: { coverage: 80, ratings: { security: "A" } },
    url: `${SERVER}/dashboard?id=42_shop%3Aweb&branch=develop`,
  });
  expect(parent.conditions[0]).toMatchObject({ metric: "new_violations", passed: false, actual: "2" });
  expect(firstAnalysis(h, FEATURE)).toMatchObject({ branch: "feature/login", gate: "passed" });
  expect(h.app.badges.get(PARENT)?.badge).toBe("fail");
  expect(h.app.badges.get(OLD)?.badge).toBe("pass");
  expect(h.api.analyses.mock.calls.map(c => c[3]).sort()).toEqual(["develop", "feature%2Flogin", "main"]);
  expect(h.api.analyses.mock.calls[0]?.[4]).toBe(h.config.fetchDepth + 1);
  expect(h.api.gate.mock.calls.map(c => c[2]).sort()).toEqual(["an-feature", "an-parent"]);
  expect(firstAnalysis(h, OLD)).toMatchObject({ gate: "passed", conditions: [] });
  expect(h.saved.get(PARENT)?.analyses.map(a => a.key)).toEqual(["an-parent"]);
  expect(h.saved.get(PARENT)?.version).toBe(SONAR_CACHE_VERSION);
  expect(isSonarCacheEntry(h.saved.get(PARENT))).toBe(true);
  expect(isSonarCacheEntry({ ...h.saved.get(PARENT), version: 3 })).toBe(true);
  expect(isSonarCacheEntry({ ...h.saved.get(PARENT), version: 2 })).toBe(false);
  const { version: _, ...unversioned } = h.saved.get(PARENT) ?? {};
  expect(isSonarCacheEntry(unversioned)).toBe(false);
  expect(h.app.status.kind).toBe("idle");
});

test("the build its pipeline named: read with a new analysis, and filled in on one kept before codepulse read it, its issues kept", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.saved.set(OLD, { ...(h.saved.get(OLD) as SonarCacheEntry), version: 3 });
  h.savedIssues.set(`${OLD}:an-old`, { issues: [], total: 4 });
  const [newest, older] = h.sonar.analyses.develop as SonarAnalysisRef[];
  h.sonar.analyses.develop = [
    { ...(newest as SonarAnalysisRef), build: "jenkins-shop-develop-46" },
    { ...(older as SonarAnalysisRef), build: "1.4.2" },
  ];
  const next = harness(h);
  next.sonar.analyses = h.sonar.analyses;
  next.saved.delete(PARENT);
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  expect(firstAnalysis(next, PARENT).build).toBe("jenkins-shop-develop-46");
  expect(firstAnalysis(next, OLD).build).toBe("1.4.2");
  expect(next.saved.get(OLD)).toMatchObject({
    version: SONAR_CACHE_VERSION,
    analyses: [{ key: "an-old", build: "1.4.2" }],
  });
  expect(next.savedIssues.get(`${OLD}:an-old`)?.total).toBe(4);
  expect(next.api.gate.mock.calls.map(c => c[2])).not.toContain("an-old");
});

test("a branch without a new analysis isn't read again, and analyses read once aren't asked about again", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const gates = h.api.gate.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.analyses.mock.calls).toHaveLength(3);
  advanceDevelop(h, "an-tip", TIP, "passed");
  await h.lifecycle.fetchRefresh();
  expect(h.api.gate.mock.calls.slice(gates).map(c => c[2])).toEqual(["an-tip"]);
  expect(firstAnalysis(h, TIP).previous?.coverage).toBe(84.6);
});

test("a scan waiting in Sonar's queue is the branch's newest commit from before it came, as Sonar says", async () => {
  const h = harness();
  h.sonar.queue = [
    { id: "task-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
    {
      id: "task-2",
      branch: "develop",
      pullRequest: false,
      submittedAt: "2026-12-01T11:00:00+0000",
      startedAt: "2026-12-02T12:58:00+0000",
    },
    { id: "task-3", branch: null, pullRequest: true, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
  ];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(TIP)?.queued).toEqual([
    {
      id: "task-1",
      project: PROJECT,
      projectName: "web",
      branch: "develop",
      submittedAt: "2026-12-02T12:30:00+0000",
      startedAt: null,
      sha: TIP,
    },
  ]);
  expect(h.service.getCommitData(PARENT)?.queued.map(s => [s.id, s.startedAt])).toEqual([
    ["task-2", "2026-12-02T12:58:00+0000"],
  ]);
  expect(h.app.badges.get(TIP)?.badge).toBe("running");
  expect(h.service.held().queued).toHaveLength(2);
  h.sonar.queue = [];
  await h.lifecycle.fetchRefresh();
  expect(h.service.getCommitData(TIP)).toBeNull();
});

test("a branch that fails is the fetch's error and is read again next time; the branches read whole are kept", async () => {
  const h = harness();
  h.sonar.failBranch = "feature%2Flogin";
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: "Sonar request timed out." });
  expect(firstAnalysis(h, PARENT).key).toBe("an-parent");
  expect(h.service.getCommitData(FEATURE)).toBeNull();
  h.sonar.failBranch = null;
  h.api.analyses.mockClear();
  await h.lifecycle.fetchRefresh();
  expect(h.api.analyses.mock.calls.map(c => c[3])).toEqual(["feature%2Flogin"]);
  expect(firstAnalysis(h, FEATURE).key).toBe("an-feature");
  expect(h.app.status.kind).toBe("idle");
});

test("an analysis of a commit Sonar doesn't name whole (a short hash) is left out; the others are kept", async () => {
  const h = harness();
  h.sonar.analyses.develop = [
    { key: "an-parent", date: "2026-12-01T10:30:00+0000", revision: PARENT },
    { key: "an-short", date: "2026-11-30T12:00:00+0000", revision: "1234567" },
    { key: "an-old", date: "2026-11-30T10:30:00+0000", revision: OLD },
  ];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(
    h.service
      .held()
      .analyses.map(a => a.key)
      .sort(),
  ).toEqual(["an-feature", "an-old", "an-parent"]);
  expect(h.saved.get(OLD)?.analyses[0]?.key).toBe("an-old");
});

test("a project key Sonar doesn't know (404) names the project, and the others are still read", async () => {
  const h = harness();
  h.config.projects = [{ key: "42_shop:typo" }, { key: PROJECT }];
  h.api.branches.mockImplementation(async (_s, _t, project) => {
    if (project === "42_shop:typo") throw new Error(SONAR_BANNER.notFound);
    return h.sonar.branches;
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.projectNotFound("42_shop:typo") });
  expect(firstAnalysis(h, PARENT).key).toBe("an-parent");
});

test("refused credentials after another project's failure are what the banner says: they stop every request", async () => {
  const h = harness();
  h.config.projects = [{ key: "42_shop:admin" }, { key: PROJECT }];
  h.sonar.forbidden = "42_shop:admin";
  h.api.branches.mockImplementation(async (_s, _t, project) => {
    if (project === "42_shop:admin") throw new Error(SONAR_BANNER.forbidden);
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
});

test("projects are asked about side by side, and the banner is still the first failure in the list's order", async () => {
  const h = harness();
  h.config.projects = [{ key: "42_shop:admin" }, { key: "42_shop:typo" }, { key: PROJECT }];
  const admin = deferred<SonarBranchInfo[]>();
  h.api.branches.mockImplementation(async (_s, _t, project) => {
    if (project === "42_shop:admin") return admin.promise;
    if (project === "42_shop:typo") throw new Error(SONAR_BANNER.notFound);
    return h.sonar.branches;
  });
  const run = h.lifecycle.fetchInitial(undefined, undefined, true);
  // Every project's branches asked for before the first answers; the second's failure comes first.
  await waitFor(() => h.api.branches.mock.calls.length === 3 && h.api.analyses.mock.calls.length > 0);
  admin.reject(new Error(SONAR_BANNER.forbidden));
  await run;
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.projectForbidden("42_shop:admin") });
  expect(firstAnalysis(h, PARENT).key).toBe("an-parent");
});

test("projects side by side read no more branches at once than one project did", async () => {
  const h = harness();
  h.config.projects = [{ key: PROJECT }, { key: "42_shop:api" }];
  h.api.branches.mockImplementation(async () => h.sonar.branches);
  let reading = 0;
  let most = 0;
  const answers: (() => void)[] = [];
  h.api.analyses.mockImplementation(async (_s, _t, _p, branch) => {
    most = Math.max(most, ++reading);
    await new Promise<void>(resolve => answers.push(resolve));
    reading--;
    return h.sonar.analyses[branch] ?? [];
  });
  const run = h.lifecycle.fetchInitial(undefined, undefined, true);
  // Three branches each (main, develop, feature/login): four read, two waiting their turn.
  await waitFor(() => answers.length === 4);
  while (answers.length > 0) {
    answers.shift()?.();
    await settle();
  }
  await run;
  expect(h.api.analyses).toHaveBeenCalledTimes(6);
  expect(most).toBe(4);
});

test("a project's name is asked for beside its branches, and refused credentials on it are still the fetch's failure", async () => {
  const h = harness();
  const name = deferred<string>();
  h.api.projectName.mockImplementation(() => name.promise);
  const run = h.lifecycle.fetchInitial(undefined, undefined, true);
  await waitFor(() => h.api.branches.mock.calls.length > 0 && h.api.queue.mock.calls.length > 0);
  name.reject(new ProviderAuthError(SONAR_BANNER.authFailed));
  await run;
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  expect(h.service.getCommitData(PARENT)).toBeNull();
});

test("a commit analysed again counts as its newest analysis: a failed gate fixed since shows passed", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.badges.get(PARENT)?.badge).toBe("fail");
  advanceDevelop(h, "an-parent-again", PARENT, "passed");
  await h.lifecycle.fetchRefresh();
  expect(h.app.badges.get(PARENT)?.badge).toBe("pass");
  expect(shownAnalysis(h.service.getCommitData(PARENT))?.key).toBe("an-parent-again");
});

test("a project the token may not see (403) is its own failure: the others' queues stay current, nothing freezes", async () => {
  const h = harness();
  h.config.projects = [{ key: PROJECT }, { key: "42_shop:admin" }, { key: "42_shop:api" }];
  h.sonar.forbidden = "42_shop:admin";
  h.sonar.queues["42_shop:api"] = [
    { id: "api-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
  ];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.projectForbidden("42_shop:admin") });
  expect(h.service.getCommitData(TIP)?.queued.map(s => s.id)).toEqual(["api-1"]);
  const asked = h.api.branches.mock.calls.length;
  h.sonar.queues["42_shop:api"] = [];
  await h.lifecycle.fetchRefresh(undefined, true);
  expect(h.api.branches.mock.calls.length).toBeGreaterThan(asked);
  expect(h.service.getCommitData(TIP)).toBeNull();
});

test("a branch whose Sonar name is the graph's own (a%2Fb) is read under it, not decoded", async () => {
  const h = harness();
  const COMMIT = "e".repeat(40);
  h.app.rows = [
    ...h.app.rows,
    row(COMMIT, OLD, "2026-12-01T08:00:00Z", [{ name: "origin/fix%2Fold", type: "remote" }]),
  ];
  h.sonar.branches.push({ name: "fix%2Fold", isMain: false, analysisDate: "2026-12-01T08:30:00+0000" });
  h.sonar.analyses["fix%2Fold"] = [{ key: "an-fix", date: "2026-12-01T08:30:00+0000", revision: COMMIT }];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(firstAnalysis(h, COMMIT)).toMatchObject({ branch: "fix%2Fold", sonarBranch: "fix%2Fold" });
});

test("what changed is since the analysis just before, also one held that Sonar no longer lists", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: NEW_DATE };
  h.sonar.analyses.develop = [
    { key: "an-tip", date: NEW_DATE, revision: TIP },
    { key: "an-old", date: "2026-11-30T10:30:00+0000", revision: OLD },
  ];
  await h.lifecycle.fetchRefresh();
  expect(firstAnalysis(h, TIP).previous?.coverage).toBe(84.6);
});

test("each branch's newest analysis has its issues read with the fetch, and kept: they stay its own after a newer one", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async (_s, _t, _p, branch) => issuesNamed(`${branch}-${++reads}`));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.api.issues.mock.calls.map(c => c[3]).sort()).toEqual(["develop", "feature%2Flogin"]);
  const parent = firstAnalysis(h, PARENT);
  const older = firstAnalysis(h, OLD);
  const parentIssues = await h.service.fetchIssues(parent);
  expect(parentIssues).toMatchObject({ kind: "issues", issues: { total: 1 } });
  expect(h.api.issues).toHaveBeenCalledTimes(2);
  expect(await h.service.fetchIssues(older)).toEqual({ kind: "older" });
  expect(h.savedIssues.get(`${PARENT}:an-parent`)).toEqual((parentIssues as { issues: SonarIssues }).issues);
  expect(isSonarCacheEntry(h.saved.get(PARENT))).toBe(true);
  advanceDevelop(h, "an-tip");
  await h.lifecycle.fetchRefresh(undefined, true);
  expect(h.api.issues).toHaveBeenCalledTimes(3);
  expect(await h.service.fetchIssues(parent)).toEqual(parentIssues);
  const next = harness(h);
  next.sonar.auth = true;
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  expect(await next.service.fetchIssues(firstAnalysis(next, PARENT))).toEqual(parentIssues);
  expect(next.api.issues).not.toHaveBeenCalled();
});

test("Reload commit reads the newest analysis's issues again (triaged in Sonar meanwhile), not an older one's", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async () => issuesNamed(`read-${++reads}`));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const before = h.api.issues.mock.calls.length;
  const again = await h.service.fetchIssues(firstAnalysis(h, PARENT), undefined, true);
  expect(h.api.issues.mock.calls.length).toBe(before + 1);
  expect(h.savedIssues.get(`${PARENT}:an-parent`)).toEqual((again as { issues: SonarIssues }).issues);
});

test("before its project was listed, which analysis is newest isn't known; while credentials are refused, the tab says so", async () => {
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  const h = harness({ saved: first.saved });
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(await h.service.fetchIssues(firstAnalysis(h, OLD))).toEqual({
    kind: "error",
    message: SONAR_BANNER.authFailed,
  });
  const fresh = harness({ saved: first.saved });
  await fresh.service.fetchCommitDataForSHA(OLD);
  expect(await fresh.service.fetchIssues(firstAnalysis(fresh, OLD))).toEqual({ kind: "unknown" });
});

test("a branch the graph doesn't show is still listed: its newest analysis's issues are read, an older one has none", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async () => issuesNamed(`read-${++reads}`));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const feature = firstAnalysis(h, FEATURE);
  const next = harness({ saved: h.saved });
  next.app.rows = next.app.rows.filter(r => r.commit.hash !== FEATURE);
  next.sonar.branches = next.sonar.branches.filter(b => b.name !== "feature%2Flogin");
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  next.savedIssues.clear();
  expect(await next.service.fetchIssues(feature)).toEqual({ kind: "older" });
  expect(
    await next.service.fetchIssues({
      ...feature,
      key: "an-release",
      sonarBranch: "release%2F1.0",
      date: "2026-11-01T09:30:00+0000",
    }),
  ).toMatchObject({ kind: "issues" });
});

test("refused credentials while the fetch reads the newest analyses' issues stop automatic requests", async () => {
  const h = harness();
  h.api.issues.mockImplementation(async () => {
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("issues answered after a newer analysis of the branch came are dropped: they may be the newer one's", async () => {
  const h = harness();
  h.api.issues.mockImplementation(async (_s, _t, _p, branch) => {
    if (branch === "develop") advanceDevelop(h);
    return issuesNamed(branch);
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  expect(h.savedIssues.has(`${FEATURE}:an-feature`)).toBe(true);
});

test("an issues answer after the settings changed, or a cancelled one, keeps nothing and says nothing", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  h.savedIssues.clear();
  const pending = deferred<SonarIssues>();
  let asked = false;
  h.api.issues.mockImplementation(() => {
    asked = true;
    return pending.promise;
  });
  const req = h.service.fetchIssues(parent, undefined, true);
  await waitFor(() => asked);
  h.lifecycle.resetCaches();
  pending.resolve(issuesNamed("late"));
  expect(await req).toEqual({ kind: "unknown" });
  expect(h.savedIssues.size).toBe(0);
  const controller = new AbortController();
  h.api.issues.mockImplementation(async () => {
    controller.abort();
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(await h.service.fetchIssues(firstAnalysis(h, PARENT), controller.signal, true)).toEqual({ kind: "unknown" });
});

test("refused credentials while reading issues stop automatic requests, and the provider says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const newest = firstAnalysis(h, PARENT);
  h.api.issues.mockImplementation(async () => {
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  expect(await h.service.fetchIssues(newest, undefined, true)).toEqual({
    kind: "issues",
    issues: { issues: [], total: 0 },
  });
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("the cache shows only this server's analyses of the projects configured: one forgotten stays out", async () => {
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  const h = harness({ saved: first.saved });
  h.config.projects = [{ key: "42_shop:api" }];
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(PARENT)).toBeNull();
  h.config.projects = [{ key: PROJECT }];
  h.config.url = "https://other-sonar.example.com";
  await h.service.fetchCommitDataForSHA(PARENT);
  expect(h.service.getCommitData(PARENT)).toBeNull();
});

test("cached analyses show before Sonar answers, also of commits not in the window", async () => {
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  const h = harness({ saved: first.saved });
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(firstAnalysis(h, PARENT).gate).toBe("failed");
});

test("refused credentials stop automatic requests until Reload, and say so", async () => {
  const h = harness();
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
  h.sonar.auth = false;
  await h.service.refreshWindow();
  expect(h.app.status.kind).toBe("idle");
  expect(h.service.getCommitData(PARENT)?.analyses).toHaveLength(1);
});

test("without a server, projects or token, it says which is missing", () => {
  const h = harness();
  h.config.url = "";
  h.service.reportUnavailable(true);
  expect(h.app.status).toEqual({ kind: "unavailable", message: SONAR_BANNER.noUrl });
  h.config.url = SERVER;
  h.config.projects = [];
  h.service.reportUnavailable(true);
  expect(h.app.status).toEqual({ kind: "unavailable", message: SONAR_BANNER.noProjects });
  expect(h.service.isAvailable()).toBe(false);
});

test("issues read when Sonar finished a newer analysis meanwhile aren't kept: the analysis is no longer the newest", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  h.savedIssues.clear();
  h.api.issues.mockImplementation(async () => {
    advanceDevelop(h);
    return issuesNamed("newer-analysis");
  });
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({ kind: "issues" });
  expect(h.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  const fresh = harness({ saved: h.saved });
  fresh.api.issues.mockImplementation(async () => {
    advanceDevelop(fresh);
    return issuesNamed("newer-analysis");
  });
  await fresh.lifecycle.fetchInitial(undefined, undefined, true);
  expect(fresh.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  expect(await fresh.service.fetchIssues(parent)).toEqual({ kind: "older" });
});

test("a branch whose read failed, or that Sonar deleted, counts by Sonar's list: its older analysis has no issues to read", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  const feature = firstAnalysis(h, FEATURE);
  h.savedIssues.clear();
  advanceDevelop(h);
  h.sonar.failBranch = "develop";
  h.sonar.branches = h.sonar.branches.filter(b => b.name !== "feature%2Flogin");
  await h.service.refreshWindow();
  const asked = h.api.issues.mock.calls.length;
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({ kind: "issues" });
  expect(await h.service.fetchIssues(feature, undefined, true)).toMatchObject({ kind: "issues" });
  expect(h.api.issues.mock.calls.length).toBe(asked);
});

test("one read of an analysis's issues at a time; a forced one started later wins over an earlier slow one", async () => {
  const h = harness();
  h.api.issues.mockImplementation(async () => {
    throw new Error("Sonar request timed out.");
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  const gate = deferred<SonarIssues>();
  let asked = false;
  h.api.issues.mockImplementationOnce(() => {
    asked = true;
    return gate.promise;
  });
  h.api.issues.mockImplementation(async () => issuesNamed("after-triage"));
  const slow = h.service.fetchIssues(parent);
  const shared = h.service.fetchIssues(parent);
  await waitFor(() => asked);
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({
    issues: { issues: [{ key: "after-triage" }] },
  });
  gate.resolve(issuesNamed("before-triage"));
  expect(await slow).toMatchObject({ issues: { issues: [{ key: "after-triage" }] } });
  expect(await shared).toMatchObject({ issues: { issues: [{ key: "after-triage" }] } });
  expect(h.savedIssues.get(`${PARENT}:an-parent`)?.issues[0]?.key).toBe("after-triage");
  expect(h.api.issues.mock.calls.filter(c => c[3] === "develop")).toHaveLength(3);
});

test("a shared read of an analysis's issues goes on for the asker still waiting when the first one leaves", async () => {
  const h = harness();
  h.api.issues.mockImplementation(async () => {
    throw new Error("Sonar request timed out.");
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = firstAnalysis(h, PARENT);
  const gate = deferred<SonarIssues>();
  let stopped = false;
  let asked = 0;
  h.api.issues.mockImplementation((_server, _token, _project, _branch, signal?: AbortSignal) => {
    asked++;
    // As a request does: it stops when its signal aborts.
    signal?.addEventListener("abort", () => {
      stopped = true;
      gate.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    });
    return gate.promise;
  });
  const leaving = new AbortController();
  const first = h.service.fetchIssues(parent, leaving.signal);
  const second = h.service.fetchIssues(parent);
  await waitFor(() => asked > 0);
  // The tab that asked first closes: the other asker still waits for the answer.
  leaving.abort();
  expect(stopped).toBe(false);
  gate.resolve(issuesNamed("shared"));
  expect(await first).toEqual({ kind: "unknown" });
  expect(await second).toMatchObject({ issues: { issues: [{ key: "shared" }] } });
  // One read, shared.
  expect(asked).toBe(1);
});

test("refused credentials when the branches are listed again after an issue read stop automatic requests", async () => {
  const h = harness();
  let lists = 0;
  const branches = h.api.branches.getMockImplementation();
  h.api.branches.mockImplementation(async (...args: Parameters<NonNullable<typeof branches>>) => {
    if (++lists > 1) throw new ProviderAuthError(SONAR_BANNER.authFailed);
    return branches?.(...args) ?? [];
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("a project whose every branch read fails didn't answer: the fetch backs off", async () => {
  const h = harness();
  h.api.analyses.mockImplementation(async () => {
    throw new Error("Sonar request timed out.");
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: "Sonar request timed out." });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("a branch Sonar deleted after listing it is no failure; no project Sonar knows points at the server's address", async () => {
  const h = harness();
  h.api.analyses.mockImplementation(async (_s, _t, _p, branch) => {
    if (branch === "feature%2Flogin") throw new Error(SONAR_BANNER.notFound);
    return h.sonar.analyses[branch] ?? [];
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status.kind).toBe("idle");
  const lost = harness();
  lost.config.projects = [{ key: PROJECT }, { key: "42_shop:api" }];
  lost.api.branches.mockImplementation(async () => {
    throw new Error(SONAR_BANNER.notFound);
  });
  await lost.lifecycle.fetchInitial(undefined, undefined, true);
  expect(lost.app.status).toEqual({ kind: "error", message: SONAR_BANNER.serverNotFound });
});

test("an analysis Sonar deleted after listing it is left out; the branch's others are kept", async () => {
  const h = harness();
  h.sonar.gates["an-old"] = "failed";
  h.api.gate.mockImplementation(async (_s, _t, analysis) => {
    if (analysis === "an-old") throw new Error(SONAR_BANNER.notFound);
    return { gate: analysis === "an-parent" ? "failed" : "passed", conditions: [] };
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(firstAnalysis(h, PARENT)).toMatchObject({ key: "an-parent", gate: "failed" });
  expect(h.service.getCommitData(OLD)).toBeNull();
  expect(h.app.status.kind).toBe("idle");
});

test("a project without a gate has no gate read; at most four gates are read at once across branches", async () => {
  const h = harness();
  h.sonar.gates = {};
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.api.gate).not.toHaveBeenCalled();
  const busy = harness();
  for (const name of ["develop", "feature%2Flogin"])
    busy.sonar.analyses[name] = Array.from({ length: 6 }, (_, i) => ({
      key: `${name}-${i}`,
      date: `2026-11-${String(20 + i).padStart(2, "0")}T10:00:00+0000`,
      revision: `${i}`.repeat(40),
    }));
  busy.sonar.gates = Object.fromEntries(
    ["develop", "feature%2Flogin"].flatMap(name => Array.from({ length: 6 }, (_, i) => [`${name}-${i}`, "failed"])),
  );
  let running = 0;
  let most = 0;
  busy.api.gate.mockImplementation(async () => {
    most = Math.max(most, ++running);
    await Promise.resolve();
    await Promise.resolve();
    running--;
    return { gate: "failed" as const, conditions: [] };
  });
  await busy.lifecycle.fetchInitial(undefined, undefined, true);
  expect(busy.api.gate.mock.calls.length).toBe(12);
  expect(most).toBeLessThanOrEqual(4);
});

test("a project's name that comes after a reset is not kept: the next fetch asks again", async () => {
  const h = harness();
  const pending = deferred<string>();
  h.api.projectName.mockImplementation(() => pending.promise);
  const first = h.lifecycle.fetchInitial(undefined, undefined, true);
  await waitFor(() => h.api.projectName.mock.calls.length > 0);
  h.lifecycle.resetCaches();
  pending.resolve("late");
  await first;
  h.api.projectName.mockImplementation(async () => "shop");
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(firstAnalysis(h, PARENT).projectName).toBe("shop");
});

test("leaving Sonar before its first read answers: coming back reads again", async () => {
  const h = harness();
  const answer = deferred();
  h.api.branches.mockImplementationOnce(async () => {
    await answer.promise;
    return h.sonar.branches;
  });
  h.lifecycle.onViewChange();
  await waitFor(() => h.api.branches.mock.calls.length === 1);
  h.app.view = "git";
  h.lifecycle.onViewChange();
  answer.resolve();
  await settle();
  expect(h.service.queriedSHAs.has(PARENT)).toBe(false);
  h.app.view = "sonar";
  h.lifecycle.onViewChange();
  await waitFor(() => h.service.getCommitData(PARENT));
  h.lifecycle.dispose();
});
