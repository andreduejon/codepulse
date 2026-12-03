/** The Sonar service with its lifecycle, without Solid: the app is a plain object, Sonar and the cache are fakes. */
import { expect, mock, test } from "bun:test";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
import { SONAR_BANNER } from "./banner";
import type { SonarCacheEntry } from "./merge";
import {
  createSonarService,
  type SonarAnalysisRef,
  type SonarApiPort,
  type SonarBranchInfo,
  type SonarCachePort,
  type SonarQueueTask,
} from "./service";
import { DEFAULT_SONAR_CONFIG, type SonarMeasures } from "./types";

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
    auth: false,
  };
  const guard = async () => {
    if (sonar.auth) throw new ProviderAuthError(SONAR_BANNER.authFailed);
  };
  const api = {
    branches: mock(async () => {
      await guard();
      return sonar.branches;
    }),
    analyses: mock(async (_s: string, _t: string, _p: string, branch: string) => sonar.analyses[branch] ?? []),
    gate: mock(async (_s: string, _t: string, analysis: string) =>
      analysis === "an-parent"
        ? {
            gate: "failed" as const,
            conditions: [{ metric: "new_violations", passed: false, comparator: "GT", threshold: "0", actual: "2" }],
          }
        : { gate: "passed" as const, conditions: [] },
    ),
    measures: mock(
      async () =>
        new Map([
          ["2026-12-01T10:30:00+0000", measures("C", 84.6)],
          ["2026-11-30T10:30:00+0000", measures("A", 80)],
          ["2026-12-01T09:30:00+0000", measures("A", 90)],
        ]),
    ),
    queue: mock(async () => sonar.queue),
    issues: mock(async (_s: string, _t: string, _p: string, _b: string) => ({ issues: [], total: 0 })),
    searchProjects: mock(async () => []),
  };
  let lifecycle!: FetchLifecycle;
  const config = { ...DEFAULT_SONAR_CONFIG, enabled: true, url: SERVER, projects: [{ key: PROJECT, name: "web" }] };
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
  // What it read is kept: Sonar itself keeps only a day's last analysis after a day.
  expect(h.saved.get(PARENT)?.analyses.map(analysis => analysis.key)).toEqual(["an-parent"]);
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

test("a scan waiting in Sonar's queue is the branch's newest commit from before it came, unless that one is analysed", async () => {
  const h = harness();
  h.sonar.queue = [
    { id: "task-1", branch: "develop", submittedAt: "2026-12-02T12:30:00+0000" },
    // Came before the tip was committed: the commit before it, already analysed, so none.
    { id: "task-2", branch: "develop", submittedAt: "2026-12-01T11:00:00+0000" },
    { id: "task-3", branch: null, submittedAt: "2026-12-02T12:30:00+0000" },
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
  expect(h.app.badges.get(TIP)?.badge).toBe("running");
  expect(h.service.held().queued).toHaveLength(1);
  // Processed: the queue empties, the analysis takes its place.
  h.sonar.queue = [];
  await h.lifecycle.fetchRefresh();
  expect(h.service.getCommitData(TIP)).toBeNull();
});

test("issues are read only for a branch's newest analysis: Sonar keeps none for older ones", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const newest = h.service.getCommitData(PARENT)?.analyses[0];
  const older = h.service.getCommitData(OLD)?.analyses[0];
  if (!newest || !older) throw new Error("no analyses");
  expect(await h.service.fetchIssues(newest)).toEqual({ kind: "issues", issues: { issues: [], total: 0 } });
  expect(h.api.issues.mock.calls[0]?.slice(2, 4)).toEqual([PROJECT, "develop"]);
  expect(await h.service.fetchIssues(older)).toEqual({ kind: "older" });
  // Asked once.
  await h.service.fetchIssues(newest);
  expect(h.api.issues).toHaveBeenCalledTimes(1);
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
