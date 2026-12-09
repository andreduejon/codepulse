/** The Sonar service with its lifecycle, without Solid: the app is a plain object, Sonar and the cache are fakes. */

import { expect, mock, test } from "bun:test";
import { fixedTokens } from "../../testing/tokens";
import { waitFor } from "../../testing/wait";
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
  const savedIssues = new Map<string, SonarIssues>();
  const cache: SonarCachePort = {
    read: async (_repo, sha) => saved.get(sha) ?? null,
    peekAll: async () => [...saved.values()],
    // Kept with the commit's entry, as the cache's artifacts: none for a commit without one.
    readIssues: async (_repo, sha, analysis) => savedIssues.get(`${sha}:${analysis}`) ?? null,
    writeIssues: async (_repo, sha, analysis, issues) => {
      if (saved.has(sha)) savedIssues.set(`${sha}:${analysis}`, issues);
    },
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
    token: fixedTokens(),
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
  return { app, saved, savedIssues, sonar, api, service, lifecycle, config };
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
  // Version 3 lacks only the build, filled in later: it is read. One older is not, its analyses read again.
  expect(isSonarCacheEntry({ ...h.saved.get(PARENT), version: 3 })).toBe(true);
  expect(isSonarCacheEntry({ ...h.saved.get(PARENT), version: 2 })).toBe(false);
  const { version: _version, ...unversioned } = h.saved.get(PARENT) ?? {};
  expect(isSonarCacheEntry(unversioned)).toBe(false);
  expect(h.app.status.kind).toBe("idle");
});

test("the build its pipeline named: read with a new analysis, and filled in on one kept before codepulse read it, its issues kept", async () => {
  const h = harness();
  // Kept by a codepulse that didn't read builds (cache version 3), with its issues: Sonar has none for it any more.
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const kept = h.saved.get(OLD) as SonarCacheEntry;
  h.saved.set(OLD, { ...kept, version: 3 });
  h.savedIssues.set(`${OLD}:an-old`, { issues: [], total: 4 });
  const [newest, older] = h.sonar.analyses.develop as SonarAnalysisRef[];
  h.sonar.analyses.develop = [
    { ...(newest as SonarAnalysisRef), build: "jenkins-shop-develop-46" },
    { ...(older as SonarAnalysisRef), build: "1.4.2" },
  ];
  // A new session: what the cache holds, then Sonar's list.
  const next = harness();
  for (const [sha, entry] of h.saved) next.saved.set(sha, entry);
  for (const [key, issues] of h.savedIssues) next.savedIssues.set(key, issues);
  next.sonar.analyses = h.sonar.analyses;
  next.saved.delete(PARENT);
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  // A new one gets it as it is read; the kept one gets it too, its entry saved again in the current shape.
  expect(next.service.getCommitData(PARENT)?.analyses[0]?.build).toBe("jenkins-shop-develop-46");
  expect(next.service.getCommitData(OLD)?.analyses[0]?.build).toBe("1.4.2");
  expect(next.saved.get(OLD)).toMatchObject({
    version: SONAR_CACHE_VERSION,
    analyses: [{ key: "an-old", build: "1.4.2" }],
  });
  expect(next.savedIssues.get(`${OLD}:an-old`)?.total).toBe(4);
  // Nothing else of the kept one is asked again: no gate, no measures.
  expect(next.api.gate.mock.calls.map(call => call[2])).not.toContain("an-old");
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
  h.sonar.gates["an-tip"] = "passed";
  await h.lifecycle.fetchRefresh();
  expect(h.api.gate.mock.calls.slice(gates).map(call => call[2])).toEqual(["an-tip"]);
  expect(h.service.getCommitData(TIP)?.analyses[0]?.previous?.coverage).toBe(84.6);
});

test("a scan waiting in Sonar's queue is the branch's newest commit from before it came, as Sonar says", async () => {
  const h = harness();
  h.sonar.queue = [
    { id: "task-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
    // Came before the tip was committed: the commit before it, queued again though analysed (Sonar's word). Sonar
    // has started on it: when, kept.
    {
      id: "task-2",
      branch: "develop",
      pullRequest: false,
      submittedAt: "2026-12-01T11:00:00+0000",
      startedAt: "2026-12-02T12:58:00+0000",
    },
    // A pull request's: no branch the graph has.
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
  expect(h.service.getCommitData(PARENT)?.queued.map(scan => [scan.id, scan.startedAt])).toEqual([
    ["task-2", "2026-12-02T12:58:00+0000"],
  ]);
  expect(h.app.badges.get(TIP)?.badge).toBe("running");
  expect(h.service.held().queued).toHaveLength(2);
  // Processed: the queue empties, the analysis takes its place.
  h.sonar.queue = [];
  await h.lifecycle.fetchRefresh();
  expect(h.service.getCommitData(TIP)).toBeNull();
});

test("a branch that fails is the fetch's error and is read again next time; the branches read whole are kept", async () => {
  const h = harness();
  h.sonar.failBranch = "feature%2Flogin";
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: "Sonar request timed out." });
  // develop was read whole: kept, and not read again while unchanged.
  expect(h.service.getCommitData(PARENT)?.analyses[0]?.key).toBe("an-parent");
  expect(h.service.getCommitData(FEATURE)).toBeNull();
  h.sonar.failBranch = null;
  h.api.analyses.mockClear();
  // One branch's failure while the rest answered asks no less often: the next quiet refresh isn't held back.
  await h.lifecycle.fetchRefresh();
  expect(h.api.analyses.mock.calls.map(call => call[3])).toEqual(["feature%2Flogin"]);
  expect(h.service.getCommitData(FEATURE)?.analyses[0]?.key).toBe("an-feature");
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
      .analyses.map(analysis => analysis.key)
      .sort(),
  ).toEqual(["an-feature", "an-old", "an-parent"]);
  expect(h.saved.get(OLD)?.analyses[0]?.key).toBe("an-old");
});

test("a project key Sonar doesn't know (404) names the project, and the others are still read", async () => {
  const h = harness();
  h.config.projects = [{ key: "42_shop:typo" }, { key: PROJECT }];
  h.api.branches.mockImplementation(async (_s: string, _t: string, project: string) => {
    if (project === "42_shop:typo") throw new Error(SONAR_BANNER.notFound);
    return h.sonar.branches;
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.projectNotFound("42_shop:typo") });
  expect(h.service.getCommitData(PARENT)?.analyses[0]?.key).toBe("an-parent");
});

test("refused credentials after another project's failure are what the banner says: they stop every request", async () => {
  const h = harness();
  h.config.projects = [{ key: "42_shop:admin" }, { key: PROJECT }];
  h.sonar.forbidden = "42_shop:admin";
  h.api.branches.mockImplementation(async (_s: string, _t: string, project: string) => {
    if (project === "42_shop:admin") throw new Error(SONAR_BANNER.forbidden);
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.app.status).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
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
    { id: "api-1", branch: "develop", pullRequest: false, submittedAt: "2026-12-02T12:30:00+0000", startedAt: null },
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
  expect(h.savedIssues.get(`${PARENT}:an-parent`)).toEqual((parentIssues as { issues: SonarIssues }).issues);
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
  for (const [key, issues] of h.savedIssues) next.savedIssues.set(key, issues);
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
  expect(h.savedIssues.get(`${PARENT}:an-parent`)).toEqual((again as { issues: SonarIssues }).issues);
});

test("before its project was listed, which analysis is newest isn't known; while credentials are refused, the tab says so", async () => {
  const h = harness();
  const first = harness();
  await first.lifecycle.fetchInitial(undefined, undefined, true);
  for (const [sha, entry] of first.saved) h.saved.set(sha, entry);
  h.sonar.auth = true;
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // an-old's issues weren't read (it wasn't its branch's newest), and Sonar refuses the token: it says so.
  const cached = h.service.getCommitData(OLD)?.analyses[0];
  if (!cached) throw new Error("no cached analysis");
  expect(await h.service.fetchIssues(cached)).toEqual({ kind: "error", message: SONAR_BANNER.authFailed });
  // Not yet asked at all: unknown.
  const fresh = harness();
  for (const [sha, entry] of first.saved) fresh.saved.set(sha, entry);
  await fresh.service.fetchCommitDataForSHA(OLD);
  const unasked = fresh.service.getCommitData(OLD)?.analyses[0];
  if (!unasked) throw new Error("no cached analysis");
  expect(await fresh.service.fetchIssues(unasked)).toEqual({ kind: "unknown" });
});

test("a branch the graph doesn't show is still listed: its newest analysis's issues are read, an older one has none", async () => {
  const h = harness();
  let reads = 0;
  h.api.issues.mockImplementation(async () => issuesNamed(`read-${++reads}`));
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // feature/login leaves the graph (merged, its ref deleted) and Sonar purges it: an-feature's branch is gone.
  const feature = h.service.getCommitData(FEATURE)?.analyses[0];
  if (!feature) throw new Error("no analysis");
  const next = harness();
  for (const [sha, entry] of h.saved) next.saved.set(sha, entry);
  next.app.rows = next.app.rows.filter(row => row.commit.hash !== FEATURE);
  next.sonar.branches = next.sonar.branches.filter(branch => branch.name !== "feature%2Flogin");
  await next.lifecycle.fetchInitial(undefined, undefined, true);
  // Its issues were kept when read: still there.
  next.savedIssues.clear();
  expect(await next.service.fetchIssues(feature)).toEqual({ kind: "older" });
  // release/1.0 isn't in the graph, but Sonar lists it: an analysis of its newest date is its newest.
  const release = { ...feature, key: "an-release", sonarBranch: "release%2F1.0", date: "2026-11-01T09:30:00+0000" };
  expect(await next.service.fetchIssues(release)).toMatchObject({ kind: "issues" });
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
  h.api.issues.mockImplementation(async (_s: string, _t: string, _p: string, branch: string) => {
    // Sonar finishes a newer analysis of develop while its issues are read.
    if (branch === "develop")
      h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
    return issuesNamed(branch);
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  expect(h.savedIssues.has(`${FEATURE}:an-feature`)).toBe(true);
});

test("an issues answer after the settings changed, or a cancelled one, keeps nothing and says nothing", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  if (!parent) throw new Error("no analysis");
  h.savedIssues.clear();
  let answer!: () => void;
  h.api.issues.mockImplementation(
    () =>
      new Promise(resolve => {
        answer = () => resolve(issuesNamed("late"));
      }),
  );
  const asked = h.service.fetchIssues(parent, undefined, true);
  await waitFor(() => answer);
  h.lifecycle.resetCaches();
  answer();
  expect(await asked).toEqual({ kind: "unknown" });
  expect(h.savedIssues.size).toBe(0);
  const controller = new AbortController();
  h.api.issues.mockImplementation(async () => {
    controller.abort();
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const again = h.service.getCommitData(PARENT)?.analyses[0];
  if (!again) throw new Error("no analysis");
  expect(await h.service.fetchIssues(again, controller.signal, true)).toEqual({ kind: "unknown" });
});

test("refused credentials while reading issues stop automatic requests, and the provider says so", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const newest = h.service.getCommitData(PARENT)?.analyses[0];
  if (!newest) throw new Error("no analysis");
  h.api.issues.mockImplementation(async () => {
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  });
  // Reload commit reads them again: refused, the ones kept stay, and the provider says why.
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

test("issues read when Sonar finished a newer analysis meanwhile aren't kept: the analysis is no longer the newest", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  if (!parent) throw new Error("no analysis");
  h.savedIssues.clear();
  h.api.issues.mockImplementation(async () => {
    h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
    return issuesNamed("newer-analysis");
  });
  // Reload commit's forced read: the branch moved on while Sonar answered.
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({ kind: "issues" });
  // Held from the fetch: kept, not the newer one's.
  expect(h.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  const fresh = harness();
  for (const [sha, entry] of h.saved) fresh.saved.set(sha, entry);
  fresh.api.issues.mockImplementation(async () => {
    fresh.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
    return issuesNamed("newer-analysis");
  });
  await fresh.lifecycle.fetchInitial(undefined, undefined, true);
  expect(fresh.savedIssues.has(`${PARENT}:an-parent`)).toBe(false);
  // The tab asks: Sonar now lists a newer analysis, so this one has none to read.
  expect(await fresh.service.fetchIssues(parent)).toEqual({ kind: "older" });
});

test("a branch whose read failed, or that Sonar deleted, counts by Sonar's list: its older analysis has no issues to read", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  const feature = h.service.getCommitData(FEATURE)?.analyses[0];
  if (!parent || !feature) throw new Error("no analyses");
  h.savedIssues.clear();
  // develop has a newer analysis, and reading it fails; feature/login is deleted.
  h.sonar.branches[1] = { name: "develop", isMain: false, analysisDate: "2026-12-02T13:00:00+0000" };
  h.sonar.failBranch = "develop";
  h.sonar.branches = h.sonar.branches.filter(branch => branch.name !== "feature%2Flogin");
  await h.service.refreshWindow();
  const asked = h.api.issues.mock.calls.length;
  // Held from the first fetch, they stay; asked anew, Sonar's list says older.
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({ kind: "issues" });
  expect(await h.service.fetchIssues(feature, undefined, true)).toMatchObject({ kind: "issues" });
  expect(h.api.issues.mock.calls.length).toBe(asked);
});

test("one read of an analysis's issues at a time; a forced one started later wins over an earlier slow one", async () => {
  const h = harness();
  // The fetch's own read fails: nothing is held.
  h.api.issues.mockImplementation(async () => {
    throw new Error("Sonar request timed out.");
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const parent = h.service.getCommitData(PARENT)?.analyses[0];
  if (!parent) throw new Error("no analysis");
  let release!: () => void;
  h.api.issues.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = () => resolve(issuesNamed("before-triage"));
      }),
  );
  h.api.issues.mockImplementation(async () => issuesNamed("after-triage"));
  // The tab asks (slow), and asks again before it answers: one read, shared.
  const slow = h.service.fetchIssues(parent);
  const shared = h.service.fetchIssues(parent);
  await waitFor(() => release);
  // Reload commit's forced read starts anew and answers first.
  expect(await h.service.fetchIssues(parent, undefined, true)).toMatchObject({
    issues: { issues: [{ key: "after-triage" }] },
  });
  release();
  // The earlier read's answer doesn't overwrite the later one's.
  expect(await slow).toMatchObject({ issues: { issues: [{ key: "after-triage" }] } });
  expect(await shared).toMatchObject({ issues: { issues: [{ key: "after-triage" }] } });
  expect(h.savedIssues.get(`${PARENT}:an-parent`)?.issues[0]?.key).toBe("after-triage");
  // The fetch's failed read, the slow one, the forced one: three.
  expect(h.api.issues.mock.calls.filter(call => call[3] === "develop")).toHaveLength(3);
});

test("refused credentials when the branches are listed again after an issue read stop automatic requests", async () => {
  const h = harness();
  let lists = 0;
  const branches = h.api.branches.getMockImplementation();
  h.api.branches.mockImplementation(async (...args: Parameters<NonNullable<typeof branches>>) => {
    // The first list is the fetch's; the next, after the issues came, is refused.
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
  // A quiet refresh right after waits out the backoff.
  await h.lifecycle.fetchRefresh();
  expect(h.api.branches.mock.calls.length).toBe(asked);
});

test("a branch Sonar deleted after listing it is no failure; no project Sonar knows points at the server's address", async () => {
  const h = harness();
  h.api.analyses.mockImplementation(async (_s: string, _t: string, _p: string, branch: string) => {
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

test("a project without a gate has no gate read; at most four gates are read at once across branches", async () => {
  const h = harness();
  h.sonar.gates = {};
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  // The history says no gate (null): none is read, the newest's neither.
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
