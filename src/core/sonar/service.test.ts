/** The Sonar service with its lifecycle, without Solid: the app is a plain object, Sonar and the cache are fakes. */
import { expect, mock, test } from "bun:test";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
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

/** A commit in the graph: its refs, its parent and when it was committed. */
const row = (hash: string, parent: string | null, date: string, refs: { name: string; type: string }[] = []) =>
  ({ commit: { hash, parents: parent ? [parent] : [], commitDate: date, refs } }) as unknown as GraphRow;

const measures = (security: string, coverage: number): SonarMeasures => ({
  ratings: { security: security as "A", reliability: "A", maintainability: "A", hotspots: "E" },
  coverage,
  duplication: 1.5,
  issues: { maintainability: 12 },
});

function harness() {
  const app = {
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
    rows: [
      row(TIP, PARENT, "2026-12-02T12:00:00Z", [
        { name: "develop", type: "branch" },
        { name: "origin/develop", type: "remote" },
      ]),
      row(PARENT, OLD, "2026-12-01T10:00:00Z"),
      row(OLD, null, "2026-11-30T10:00:00Z"),
      row(FEATURE, OLD, "2026-12-01T09:00:00Z", [{ name: "origin/feature/login", type: "remote" }]),
    ],
  };
  const saved = new Map<string, SonarCacheEntry>();
  const cache: SonarCachePort = {
    read: async (_repo, sha) => saved.get(sha) ?? null,
    peekAll: async () => [...saved.values()],
    mergeMany: async (_repo, items, merge) => {
      for (const item of items) saved.set(item.sha, merge(item.sha, saved.get(item.sha) ?? null, [...item.incoming]));
      return items.length;
    },
  };
  const sonar = {
    branches: [
      { name: "main", isMain: true, analysisDate: null },
      { name: "develop", isMain: false, analysisDate: "2026-12-01T10:30:00+0000" },
      { name: "feature%2Flogin", isMain: false, analysisDate: "2026-12-01T09:30:00+0000" },
      // Not in the graph: never read.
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
    /** Each other project's queue, by its key. */
    queues: {} as Record<string, SonarQueueTask[]>,
    auth: false,
    /** A branch whose list fails (a timeout), and a project the token may not see (403). */
    failBranch: null as string | null,
    forbidden: null as string | null,
    /** How each analysis's gate ended, as the measures' history has it. */
    gates: { "an-parent": "failed", "an-old": "passed", "an-feature": "passed" } as Record<string, SonarGate>,
  };
  const guard = async () => {
    if (sonar.auth) throw new ProviderAuthError(SONAR_BANNER.authFailed);
  };
  const api = {
    branches: mock(async (_s: string, _t: string, project: string) => {
      await guard();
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
        "2026-12-02T13:00:00+0000": measures("B", 86),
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
    app: {
      repoPath: () => "/repo",
      graphRows: () => app.rows,
      badges: () => app.badges,
      status: () => app.status,
      setStatus: status => {
        app.status = status;
      },
      setBadges: badges => {
        app.badges = badges;
      },
      noteSuccess: () => {},
      suspended: () => false,
      view: () => "sonar",
    },
    api: api as unknown as SonarApiPort,
    cache: () => cache,
    config: () => config,
    token: () => "token",
    lifecycle: () => lifecycle,
    onDataChange: () => {},
  });
  lifecycle = new FetchLifecycle(
    {
      view: () => "sonar",
      repoPath: () => "/repo",
      graphRows: () => app.rows,
      autoRefreshInterval: () => 0,
      suspended: () => false,
      untracked: fn => fn(),
      onReset: () => {},
      onActiveFetches: () => {},
    },
    { providerId: "sonar", isBackgroundReady: () => true, skipShaBackground: true, ...service },
  );
  return { app, saved, sonar, api, service, lifecycle, config };
}

test("each analysis is its commit's: its gate, ratings, coverage and what changed since the branch's one before", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  expect(parent).toMatchObject({
    key: "an-parent",
    projectName: "web",
    branch: "develop",
    gate: "failed",
    measures: { coverage: 84.6, ratings: { security: "C" } },
    previous: { coverage: 80, ratings: { security: "A" } },
    url: `${SERVER}/dashboard?id=42_shop%3Aweb&branch=develop`,
  });
  expect(parent?.conditions[0]).toMatchObject({ metric: "new_violations", passed: false, actual: "2" });
  // The branch name as Git has it; the commit as Git writes it.
  expect(h.service.getCommitData(FEATURE)?.analyses[0]).toMatchObject({ branch: "feature/login", gate: "passed" });
  expect(h.app.badges.get(PARENT)?.badge).toBe("fail");
  expect(h.app.badges.get(OLD)?.badge).toBe("pass");
  // A branch the graph doesn't show isn't read; nor is the main one without an analysis.
  expect(h.api.analyses.mock.calls.map(call => call[3]).sort()).toEqual(["develop", "feature%2Flogin", "main"]);
  // One more than the fetch size: the oldest in the window has the one before it.
  expect(h.api.analyses.mock.calls[0]?.[4]).toBe(h.config.fetchDepth + 1);
  // The gate's outcome comes with the measures; its conditions only for a branch's newest and a failed analysis.
  expect(h.api.gate.mock.calls.map(call => call[2]).sort()).toEqual(["an-feature", "an-parent"]);
  expect(h.service.getCommitData(OLD)?.analyses[0]).toMatchObject({ gate: "passed", conditions: [] });
  // What it read is kept: Sonar itself keeps only a day's last analysis after a day.
  expect(h.saved.get(PARENT)?.analyses.map(analysis => analysis.key)).toEqual(["an-parent"]);
  expect(h.saved.get(PARENT)?.version).toBe(SONAR_CACHE_VERSION);
  expect(isSonarCacheEntry(h.saved.get(PARENT))).toBe(true);
  // An entry of an older shape is not read: its analyses are read again, with what codepulse reads now.
  expect(isSonarCacheEntry({ ...h.saved.get(PARENT), version: SONAR_CACHE_VERSION - 1 })).toBe(false);
  const { version: _version, ...unversioned } = h.saved.get(PARENT) ?? {};
  expect(isSonarCacheEntry(unversioned)).toBe(false);
  expect(h.app.status.kind).toBe("idle");
});

test("a branch without a new analysis isn't read again, and analyses read once aren't asked about again", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const gates = h.api.gate.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.analyses.mock.calls).toHaveLength(3);
  // A new one on develop: develop's list is read again, only the new analysis's gate asked for.
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
  h.sonar.analyses.develop = [
    { key: "an-tip", date: "2026-12-02T13:00:00+0000", revision: TIP },
    ...(h.sonar.analyses.develop ?? []),
  ];
  await h.lifecycle.fetchRefresh();
  expect(h.api.gate.mock.calls.slice(gates).map(call => call[2])).toEqual(["an-tip"]);
  expect(h.service.getCommitData(TIP)?.analyses[0]?.previous?.coverage).toBe(84.6);
});

test("a scan waiting in Sonar's queue is the branch's newest commit from before it came, as Sonar says", async () => {
  const h = harness();
  h.sonar.queue = [
    { id: "task-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000" },
    // Came before the tip was committed: the commit before it, queued again though analysed (Sonar's word).
    { id: "task-2", branch: "develop", pullRequest: false, submittedAt: "2026-12-01T11:00:00+0000" },
    // A pull request's: no branch the graph has.
    { id: "task-3", branch: null, pullRequest: true, submittedAt: "2026-12-02T12:30:00+0000" },
  ];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(TIP)?.queued).toEqual([
    {
      id: "task-1",
      project: PROJECT,
      projectName: "web",
      branch: "develop",
      submittedAt: "2026-12-02T12:30:00+0000",
      sha: TIP,
    },
  ]);
  expect(h.service.getCommitData(PARENT)?.queued.map(scan => scan.id)).toEqual(["task-2"]);
  expect(h.app.badges.get(TIP)?.badge).toBe("running");
  expect(h.service.held().queued).toHaveLength(2);
  // Processed: the queue empties, the analysis takes its place.
  h.sonar.queue = [];
  await h.lifecycle.fetchRefresh();
  expect(h.service.getCommitData(TIP)).toBeNull();
});

test("a failed fetch keeps nothing it read: the branches it had read are read again next time", async () => {
  const h = harness();
  h.sonar.failBranch = "feature%2Flogin";
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: "Sonar request timed out." });
  expect(h.service.getCommitData(PARENT)).toBeNull();
  h.sonar.failBranch = null;
  // The next refresh, once the backoff after the failure is over.
  await h.lifecycle.fetchRefresh(undefined, true);
  // develop was read in the failed fetch, its analyses dropped: it is read again, not skipped as unchanged.
  expect(h.service.getCommitData(PARENT)?.analyses[0]?.key).toBe("an-parent");
});

test("a commit analysed again counts as its newest analysis: a failed gate fixed since shows passed", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.badges.get(PARENT)?.badge).toBe("fail");
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
  h.sonar.analyses.develop = [
    { key: "an-parent-again", date: "2026-12-02T13:00:00+0000", revision: PARENT },
    ...(h.sonar.analyses.develop ?? []),
  ];
  h.sonar.gates["an-parent-again"] = "passed";
  await h.lifecycle.fetchRefresh();
  expect(h.app.badges.get(PARENT)?.badge).toBe("pass");
  expect(shownAnalysis(h.service.getCommitData(PARENT))?.key).toBe("an-parent-again");
});

test("a project the token may not see (403) is its own failure: the others' queues stay current, nothing freezes", async () => {
  const h = harness();
  h.config.projects = [{ key: PROJECT }, { key: "42_shop:admin" }, { key: "42_shop:api" }];
  h.sonar.forbidden = "42_shop:admin";
  h.sonar.queues["42_shop:api"] = [
    { id: "api-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000" },
  ];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.projectForbidden("42_shop:admin") });
  expect(h.service.getCommitData(TIP)?.queued.map(scan => scan.id)).toEqual(["api-1"]);
  // Not refused credentials: the next refresh asks again, and the api project's scan, processed, goes.
  const asked = h.api.branches.mock.calls.length;
  h.sonar.queues["42_shop:api"] = [];
  // The next refresh, once the backoff after the failure is over.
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
  expect(h.service.getCommitData(COMMIT)?.analyses[0]).toMatchObject({ branch: "fix%2Fold", sonarBranch: "fix%2Fold" });
});

test("what changed is since the analysis just before, also one held that Sonar no longer lists", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // Sonar pruned an-parent (a day's earlier analysis): the new one compares with it, held, not with an-old.
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
  h.sonar.analyses.develop = [
    { key: "an-tip", date: "2026-12-02T13:00:00+0000", revision: TIP },
    { key: "an-old", date: "2026-11-30T10:30:00+0000", revision: OLD },
  ];
  await h.lifecycle.fetchRefresh();
  expect(h.service.getCommitData(TIP)?.analyses[0]?.previous?.coverage).toBe(84.6);
});

/** An issue list a test tells apart: one issue, named. */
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

test("each branch's newest analysis has its issues read with the fetch, and kept: they stay its own after a newer one", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async (_s: string, _t: string, _p: string, branch: string) =>
    issuesNamed(`${branch}-${++reads}`),
  );
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // The newest of each branch read: develop's and the feature's.
  expect(h.api.issues.mock.calls.map(call => call[3]).sort()).toEqual(["develop", "feature%2Flogin"]);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  const older = h.service.getCommitData(OLD)?.analyses[0];
  if (!parent || !older) throw new Error("no analyses");
  const parentIssues = await h.service.fetchIssues(parent);
  expect(parentIssues).toMatchObject({ kind: "issues", issues: { total: 1 } });
  // Held: not asked again. One read before the fetch has no issues: Sonar keeps none.
  expect(h.api.issues).toHaveBeenCalledTimes(2);
  expect(await h.service.fetchIssues(older)).toEqual({ kind: "older" });
  // Kept in the cache with its analysis.
  expect(h.saved.get(PARENT)?.issues?.["an-parent"]).toEqual((parentIssues as { issues: SonarIssues }).issues);
  expect(isSonarCacheEntry(h.saved.get(PARENT))).toBe(true);

  // A newer analysis on develop: its issues are read, and an-parent keeps the ones read while it was the newest.
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
  h.sonar.analyses.develop = [
    { key: "an-tip", date: "2026-12-02T13:00:00+0000", revision: TIP },
    ...(h.sonar.analyses.develop ?? []),
  ];
  await h.lifecycle.fetchRefresh(undefined, true);
  expect(h.api.issues).toHaveBeenCalledTimes(3);
  expect(await h.service.fetchIssues(parent)).toEqual(parentIssues);

  // Another session has them from the cache, even before Sonar answers.
  const next = harness();
  for (const [sha, entry] of h.saved) next.saved.set(sha, entry);
  next.sonar.auth = true;
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  const cached = next.service.getCommitData(PARENT)?.analyses[0];
  if (!cached) throw new Error("no cached analysis");
  expect(await next.service.fetchIssues(cached)).toEqual(parentIssues);
  expect(next.api.issues).not.toHaveBeenCalled();
});

test("Reload commit reads the newest analysis's issues again (triaged in Sonar meanwhile), not an older one's", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async () => issuesNamed(`read-${++reads}`));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  if (!parent) throw new Error("no analysis");
  const before = h.api.issues.mock.calls.length;
  const again = await h.service.fetchIssues(parent, undefined, true);
  expect(h.api.issues.mock.calls.length).toBe(before + 1);
  expect(h.saved.get(PARENT)?.issues?.["an-parent"]).toEqual((again as { issues: SonarIssues }).issues);
});

test("before its branch was read, which analysis is newest isn't known: issues are unknown, not older", async () => {
  const h = harness();
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  for (const [sha, entry] of first.saved) h.saved.set(sha, entry);
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // an-old's issues weren't read (it wasn't its branch's newest): whether it is now isn't known yet.
  const cached = h.service.getCommitData(OLD)?.analyses[0];
  if (!cached) throw new Error("no cached analysis");
  expect(await h.service.fetchIssues(cached)).toEqual({ kind: "unknown" });
});

test("refused credentials while reading issues stop automatic requests, and the provider says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const newest = h.service.getCommitData(PARENT)?.analyses[0];
  if (!newest) throw new Error("no analysis");
  h.api.issues.mockImplementation(async () => {
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  // Reload commit reads them again.
  expect(await h.service.fetchIssues(newest, undefined, true)).toEqual({
    kind: "error",
    message: SONAR_BANNER.authFailed,
  });
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  const asked = h.api.branches.mock.calls.length;
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("the cache shows only this server's analyses of the projects configured: one forgotten stays out", async () => {
  const h = harness();
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  for (const [sha, entry] of first.saved) h.saved.set(sha, entry);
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
  const h = harness();
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  for (const [sha, entry] of first.saved) h.saved.set(sha, entry);
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(PARENT)?.analyses[0]?.gate).toBe("failed");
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
