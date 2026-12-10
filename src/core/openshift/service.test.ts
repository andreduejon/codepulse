import { expect, mock, test } from "bun:test";
import { deferred, makeOpenShiftData, makeOpenShiftResource, makeServiceHarness } from "../../testing/fixtures";
import { fixedTokens } from "../../testing/tokens";
import { eventually, settle, waitFor } from "../../testing/wait";
import { FetchLifecycle } from "../fetch-lifecycle";
import type { GraphRow } from "../git/types";
import { OPENSHIFT_BANNER } from "./banner";
import { commitDataFromCacheEntry } from "./commit-data";
import type { OpenShiftCacheEntry } from "./merge";
import { openShiftBadgeCounts } from "./resources";
import { createOpenShiftService, type OpenShiftApiPort, type OpenShiftCachePort } from "./service";
import type { OpenShiftResource } from "./types";
import { DEFAULT_OPENSHIFT_CONFIG } from "./types";
import type { OpenShiftWarning, OpenShiftWarningList } from "./warnings";

const SHA = "c".repeat(40);
const build = makeOpenShiftResource({
  id: "Build:ns:app-1",
  kind: "Build",
  namespace: "ns",
  name: "app-1",
  status: "pass",
  imageRefs: ["sha256:abc"],
  commitSha: SHA,
});
const buildWarning = (overrides: Partial<OpenShiftWarning> = {}): OpenShiftWarning => ({
  id: "event-1",
  namespace: "ns",
  kind: "Build",
  name: "app-1",
  reason: "BuildFailed",
  message: "Build ns/app-1 failed",
  count: 1,
  firstSeen: "2026-03-02T09:16:00Z",
  lastSeen: "2026-03-02T09:16:00Z",
  ...overrides,
});
const carriesWarnings = (items: readonly { incoming: readonly unknown[] }[]) =>
  items.some(item => item.incoming.some(entry => !!(entry as { warnings?: unknown[] }).warnings?.length));
const warnList = (overrides: Partial<OpenShiftWarningList> = {}): OpenShiftWarningList => ({
  warnings: [],
  denied: [],
  failed: [],
  ...overrides,
});

function harness() {
  const { app, saved, appPort, lifecycleHost, cacheBase } = makeServiceHarness<OpenShiftCacheEntry>("openshift", [
    { commit: { hash: SHA, refs: [] } } as unknown as GraphRow,
  ]);
  const touched = new Map<string, boolean>();
  const cache: OpenShiftCachePort = {
    ...cacheBase,
    readLog: async () => null,
    writeLog: async () => {},
    mergeMany: async (_repo, items, merge, _isCurrent, options) => {
      for (const item of items) {
        if (options?.touch === false && !saved.has(item.sha)) continue;
        saved.set(item.sha, merge(item.sha, saved.get(item.sha) ?? null, [...item.incoming]));
        touched.set(item.sha, options?.touch !== false);
      }
      return items.length;
    },
  };
  let error: string | null = null;
  const fromCache = commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA }] as never });
  const listed = {
    ...fromCache,
    namespaces: fromCache.namespaces.map(ns => ({
      ...ns,
      builds: ns.builds.map(({ cacheOnly: _, ...b }) => b),
    })),
  };
  const cluster = { warnings: warnList() };
  const api = {
    fetchOpenShiftInventory: mock(async () => ({
      data: error ? new Map() : new Map([[SHA, listed]]),
      error,
      failure: error ? ("auth" as const) : undefined,
      failures: [],
      successfulRequests: error ? 0 : 1,
    })),
    fetchOpenShiftWarnings: mock(async () => cluster.warnings),
  };
  const restarts = { count: 0 };
  let lifecycle!: FetchLifecycle;
  const service = createOpenShiftService({
    app: appPort,
    api: api as unknown as OpenShiftApiPort,
    cache: () => cache,
    config: () => ({ ...DEFAULT_OPENSHIFT_CONFIG, enabled: true, serverUrl: "https://cluster", namespaces: ["ns"] }),
    token: fixedTokens(),
    lifecycle: () => lifecycle,
    onDataChange: () => {},
    onLiveState: () => {},
    restartLive: () => {
      restarts.count++;
    },
  });
  lifecycle = new FetchLifecycle(lifecycleHost, {
    providerId: "openshift",
    isBackgroundReady: () => false,
    skipShaBackground: true,
    ...service,
  });
  return {
    app,
    cache,
    saved,
    touched,
    api,
    service,
    lifecycle,
    restarts,
    cluster,
    fail: (next: string | null) => {
      error = next;
    },
  };
}

type H = ReturnType<typeof harness>;

function answer(h: H, commits: Record<string, OpenShiftResource[]>) {
  const data = new Map(
    Object.entries(commits).map(([sha, builds]) => [
      sha,
      builds.length
        ? makeOpenShiftData(sha, builds)
        : {
            sha,
            liveFetched: true,
            namespaces: [
              { namespace: "ns", builds: [], imageStreamTags: [], deployments: [], deploymentConfigs: [], pods: [] },
            ],
          },
    ]),
  );
  Object.assign(h.api, {
    fetchOpenShiftInventory: mock(async () => ({ data, error: null, failures: [], successfulRequests: 1 })),
  });
}

function holdWarningSaves(h: H) {
  const gate = deferred();
  const mergeMany = h.cache.mergeMany;
  let held = false;
  h.cache.mergeMany = async (repo, items, merge, isCurrent, options) => {
    if (!held && carriesWarnings(items)) {
      held = true;
      await gate.promise;
    }
    return mergeMany(repo, items, merge, isCurrent, options);
  };
  return () => gate.resolve();
}

function makeBusyCache(h: H) {
  const mergeMany = h.cache.mergeMany;
  let busy = true;
  h.cache.mergeMany = async (repo, items, merge, isCurrent, options) =>
    busy ? 0 : mergeMany(repo, items, merge, isCurrent, options);
  return {
    release: () => {
      busy = false;
    },
  };
}

function liveCluster(h: H) {
  const pod = (name: string, uid: string): OpenShiftResource =>
    makeOpenShiftResource({ id: `Pod:ns:${name}`, namespace: "ns", name, uid, status: "pass", commitSha: SHA });
  const state = { pods: [] as OpenShiftResource[] };
  Object.assign(h.api, {
    fetchOpenShiftResources: mock(async () => ({
      resources: state.pods,
      controllers: [],
      error: null,
      failures: [],
      successfulRequests: 1,
      resourceVersions: new Map(),
    })),
    watchOpenShiftStream: mock(async () => "end"),
  });
  const liveOnce = async () => {
    const stop = new AbortController();
    const session = h.service.runWatchSession(stop.signal, h.lifecycle.getEpoch());
    await settle();
    stop.abort();
    await session;
  };
  return { pod, state, liveOnce };
}

test("the build list shows the commit's builds and badge, and saves the finished ones", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.namespaces[0]?.builds.map(b => b.name)).toEqual(["app-1"]);
  expect(h.app.badges.has(SHA)).toBe(true);
  expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]);
  expect(h.app.status.kind).toBe("idle");
});

test("an expired token freezes the live list until a Reload, which starts it again", async () => {
  const h = harness();
  h.fail(OPENSHIFT_BANNER.tokenExpired);
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.isFrozen()).toBe(true);
  expect(h.app.status).toEqual({ kind: "error", message: OPENSHIFT_BANNER.tokenExpired });
  h.fail(null);
  const before = h.restarts.count;
  await h.service.refresh();
  expect(h.service.isFrozen()).toBe(false);
  expect(h.restarts.count).toBeGreaterThan(before);
  expect(h.service.getCommitData(SHA)?.namespaces[0]?.builds).toHaveLength(1);
});

test("a warning about a commit's resource shows with the commit and is saved with its builds", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(h.saved.get(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]);
});

test("a warning the cluster no longer lists stays with its commit; a newer read of it updates it", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ warnings: [buildWarning(), buildWarning({ id: "event-2" })] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  h.cluster.warnings = warnList({
    warnings: [buildWarning({ id: "event-2", count: 4, lastSeen: "2026-03-02T09:30:00Z" })],
  });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => [w.id, w.count])).toEqual([
    ["event-2", 4],
    ["event-1", 1],
  ]);
  expect(h.saved.get(SHA)?.warnings?.map(w => [w.id, w.count])).toEqual([
    ["event-2", 4],
    ["event-1", 1],
  ]);
});

test.each([["denied", "warningsDenied"] as const, ["failed", "warningsFailed"] as const])(
  "a namespace whose event list %s is named, until it recovers",
  async (field, getter) => {
    const h = harness();
    h.cluster.warnings = warnList({ [field]: ["ns"] });
    await h.lifecycle.fetchInitial(undefined, undefined, true);
    expect(h.service[getter]()).toEqual(["ns"]);
    h.cluster.warnings = warnList();
    await h.service.refresh();
    expect(h.service[getter]()).toEqual([]);
  },
);

test("a warning is cached when its namespace's last list lacks it; a failed list changes nothing", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ warnings: [buildWarning(), buildWarning({ id: "event-2" })] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.warningIsCached(buildWarning())).toBe(false);
  h.cluster.warnings = warnList({ warnings: [buildWarning({ id: "event-2" })] });
  await h.service.refresh();
  expect(h.service.warningIsCached(buildWarning())).toBe(true);
  expect(h.service.warningIsCached(buildWarning({ id: "event-2" }))).toBe(false);
  h.cluster.warnings = warnList({ failed: ["ns"] });
  await h.service.refresh();
  expect(h.service.warningIsCached(buildWarning({ id: "event-2" }))).toBe(false);
  expect(h.service.warningsAboutResource(build).map(w => w.id)).toEqual(["event-1", "event-2"]);
});

test("warnings read from the cache are cached until their namespace is listed", async () => {
  const h = harness();
  h.saved.set(SHA, { sha: SHA, builds: [], warnings: [buildWarning()] });
  h.fail(OPENSHIFT_BANNER.tokenExpired);
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(h.service.warningIsCached(buildWarning())).toBe(true);
});

test("a warning about a resource the live list no longer has is not present; the graph counts only present ones", async () => {
  const h = harness();
  const live = liveCluster(h);
  live.state.pods = [live.pod("app-1-abcde", "pod-1")];
  const podWarning = buildWarning({ id: "event-pod", kind: "Pod", name: "app-1-abcde", uid: "pod-1" });
  h.cluster.warnings = warnList({ warnings: [buildWarning(), podWarning] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.warningIsPresent(SHA, podWarning)).toBe(true);
  await live.liveOnce();
  expect(
    h.service
      .getCommitData(SHA)
      ?.warnings?.map(w => w.id)
      .sort(),
  ).toEqual(["event-1", "event-pod"]);
  expect(h.service.warningIsPresent(SHA, podWarning)).toBe(true);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA))).toMatchObject({ warnings: 2 });
  expect(openShiftBadgeCounts(h.app.badges.get(SHA)).cachedEvents).toBeUndefined();
  live.state.pods = [live.pod("app-1-fghij", "pod-2")];
  await live.liveOnce();
  expect(h.service.warningIsPresent(SHA, podWarning)).toBe(false);
  expect(h.service.warningIsPresent(SHA, buildWarning())).toBe(true);
  expect(h.service.getCommitData(SHA)?.warnings).toHaveLength(2);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA))).toMatchObject({ warnings: 1, cachedEvents: 1 });
});

test("a finished build the cluster prunes while the app runs is shown from the cache from the next list on", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.namespaces[0]?.builds[0]?.cacheOnly).toBeUndefined();
  const emptyAnswer = (failed: boolean) => ({
    data: new Map(),
    error: failed ? OPENSHIFT_BANNER.inventoryPartial : null,
    failures: failed ? [{ namespace: "ns", kind: "Build", path: "/builds", error: "500" }] : [],
    successfulRequests: 1,
  });
  Object.assign(h.api, { fetchOpenShiftInventory: mock(async () => emptyAnswer(true)) });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.namespaces[0]?.builds[0]?.cacheOnly).toBeUndefined();
  Object.assign(h.api, { fetchOpenShiftInventory: mock(async () => emptyAnswer(false)) });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.namespaces[0]?.builds.map(b => [b.name, b.cacheOnly])).toEqual([
    ["app-1", true],
  ]);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA)).cached).toBe(1);
});

test("a build only the cache has gives its saved log, or none: the cluster no longer has it to ask", async () => {
  const h = harness();
  const fetchLog = mock(async () => "from the cluster");
  Object.assign(h.api, { fetchOpenShiftBuildLog: fetchLog });
  const pruned: OpenShiftResource = { ...build, cacheOnly: true };
  expect(await h.service.loadBuildLog(pruned)).toBe("");
  expect(await h.service.loadBuildLog(pruned, true)).toBe("");
  expect(fetchLog).not.toHaveBeenCalled();
  expect(await h.service.loadBuildLog(build, true)).toBe("from the cluster");
});

test("a warning about an older commit only shown from the cache is saved without marking it as used", async () => {
  const h = harness();
  const OLD = "d".repeat(40);
  h.saved.set(OLD, { sha: OLD, builds: [{ ...build, id: "Build:ns:app-0", name: "app-0", commitSha: OLD }] as never });
  h.cluster.warnings = warnList({ warnings: [buildWarning({ id: "event-old", name: "app-0" })] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(OLD)?.warnings?.map(w => w.id)).toEqual(["event-old"]);
  expect(h.saved.get(OLD)?.warnings?.map(w => w.id)).toEqual(["event-old"]);
  expect(h.touched.get(OLD)).toBe(false);
  expect(h.touched.get(SHA)).toBe(true);
});

test("a warning about a commit the cache dropped writes it back whole, as the build list does: never without its builds", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.saved.get(SHA)?.builds).toHaveLength(1);
  const mergeMany = h.cache.mergeMany;
  h.cache.mergeMany = (repo, items, merge, isCurrent, options) => {
    if (carriesWarnings(items)) h.saved.delete(SHA);
    return mergeMany(repo, items, merge, isCurrent, options);
  };
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]);
  expect(h.saved.get(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
});

test("a warning whose first save failed is saved with the next change: only a save that landed counts", async () => {
  const h = harness();
  answer(h, { [SHA]: [{ ...build, status: "running" }] });
  const cache = makeBusyCache(h);
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(h.saved.has(SHA)).toBe(false);
  cache.release();
  h.cluster.warnings = warnList({ warnings: [buildWarning({ count: 2, lastSeen: "2026-03-02T09:20:00Z" })] });
  await h.service.refresh();
  await settle();
  expect(h.saved.get(SHA)?.warnings?.map(w => w.count)).toEqual([2]);
});

test("a warning save that lands after its commit left never writes it back without its builds", async () => {
  const h = harness();
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const release = holdWarningSaves(h);
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.service.refresh();
  h.saved.delete(SHA);
  h.app.rows = [{ commit: { hash: "e".repeat(40), refs: [] } }] as unknown as GraphRow[];
  answer(h, {});
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)).toBeNull();
  release();
  await eventually(() => expect(h.saved.get(SHA)?.builds.map(b => b.name) ?? ["dropped"]).not.toEqual([]));
});

test("a warning whose save failed is saved by a later refresh, also when it did not change", async () => {
  const h = harness();
  const cache = makeBusyCache(h);
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  expect(h.saved.has(SHA)).toBe(false);
  cache.release();
  await h.service.refresh();
  await settle();
  expect(h.saved.get(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
});

test("a warning save held while its build finished writes the finished build too", async () => {
  const h = harness();
  answer(h, { [SHA]: [{ ...build, status: "running" }] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  const release = holdWarningSaves(h);
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.service.refresh();
  answer(h, { [SHA]: [build] });
  await h.service.refresh();
  expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]);
  h.saved.delete(SHA);
  release();
  await eventually(() => expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]));
});

test("a build list that writes back a dropped commit keeps the finished builds codepulse holds", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  h.saved.delete(SHA);
  answer(h, { [SHA]: [] });
  await h.service.refresh();
  await settle();
  expect(h.saved.get(SHA)?.builds.map(b => b.name)).toEqual(["app-1"]);
});

test("an older commit only shown from the cache is never written back by a build list, also when it is all it lists", async () => {
  const h = harness();
  const OLD = "d".repeat(40);
  h.saved.set(OLD, {
    sha: OLD,
    builds: [{ ...build, id: "Build:ns:app-0", name: "app-0", commitSha: OLD }] as never,
    warnings: [buildWarning({ id: "event-old", name: "app-0" })],
  });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(OLD)?.warnings?.map(w => w.id)).toEqual(["event-old"]);
  h.saved.delete(OLD);
  answer(h, { [OLD]: [] });
  await h.service.refresh();
  await settle();
  expect(h.saved.has(OLD)).toBe(false);
});

test("a kept warning whose save failed is saved by a later build list, also once the cluster lists nothing of its commit", async () => {
  const h = harness();
  answer(h, { [SHA]: [{ ...build, status: "running" }] });
  const cache = makeBusyCache(h);
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await settle();
  cache.release();
  answer(h, {});
  await h.service.refresh();
  await settle();
  expect(h.saved.get(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
});

test("an answer to the warnings that lands after a reset changes nothing", async () => {
  const h = harness();
  const pending = deferred<OpenShiftWarningList>();
  let asked = false;
  Object.assign(h.api, {
    fetchOpenShiftWarnings: mock(() => {
      asked = true;
      return pending.promise;
    }),
  });
  const run = h.lifecycle.fetchInitial(undefined, undefined, true);
  await waitFor(() => asked);
  h.lifecycle.resetCaches();
  pending.resolve(warnList({ warnings: [buildWarning()], denied: ["ns"] }));
  await run;
  expect(h.service.warningsDenied()).toEqual([]);
  expect(h.service.warningIsCached(buildWarning())).toBe(true);
});

test("an expired token on the warnings freezes automatic requests and says so", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ failure: "auth" });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.isFrozen()).toBe(true);
  expect(h.app.status).toEqual({ kind: "error", message: OPENSHIFT_BANNER.tokenExpired });
});

test("the warnings of a commit codepulse no longer holds are let go with it", async () => {
  const h = harness();
  h.cluster.warnings = warnList({ warnings: [buildWarning()] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.warningsAboutResource(build).map(w => w.id)).toEqual(["event-1"]);
  h.app.rows = [{ commit: { hash: "e".repeat(40), refs: [] } }] as unknown as GraphRow[];
  h.saved.clear();
  h.cluster.warnings = warnList();
  answer(h, {});
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)).toBeNull();
  expect(h.service.warningsAboutResource(build)).toEqual([]);
});

test("Normal events show with the commit while the cluster lists them, and are never saved", async () => {
  const h = harness();
  const started = buildWarning({
    id: "event-normal",
    reason: "BuildStarted",
    message: "Build ns/app-1 is now running",
  });
  h.cluster.warnings = warnList({ warnings: [buildWarning()], normal: [started] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.normalEvents?.map(e => e.id)).toEqual(["event-normal"]);
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(h.saved.get(SHA)?.warnings?.map(w => w.id)).toEqual(["event-1"]);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA))).toMatchObject({ warnings: 1, normal: 1 });
  h.cluster.warnings = warnList({ warnings: [buildWarning()], normal: [] });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.normalEvents ?? []).toEqual([]);
});

test("a Normal event about a pod that is gone stays, cached, while the cluster still lists it", async () => {
  const h = harness();
  const live = liveCluster(h);
  const killing = buildWarning({ id: "killing", kind: "Pod", name: "app-1-abcde", uid: "pod-1", reason: "Killing" });
  h.cluster.warnings = warnList({ normal: [killing] });
  live.state.pods = [live.pod("app-1-abcde", "pod-1")];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await live.liveOnce();
  expect(h.service.getCommitData(SHA)?.normalEvents?.map(e => e.id)).toEqual(["killing"]);
  live.state.pods = [live.pod("app-1-fghij", "pod-2")];
  await live.liveOnce();
  expect(h.service.getCommitData(SHA)?.normalEvents?.map(e => e.id)).toEqual(["killing"]);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA))).toMatchObject({ cachedEvents: 1 });
  h.cluster.warnings = warnList({ normal: [] });
  await h.service.refresh();
  expect(h.service.getCommitData(SHA)?.normalEvents ?? []).toEqual([]);
});

test("a namespace whose event list failed keeps the warnings it listed before, to link once their pod shows", async () => {
  const h = harness();
  const live = liveCluster(h);
  const backOff = buildWarning({ id: "backoff", kind: "Pod", name: "app-1-abcde", uid: "pod-1", reason: "BackOff" });
  h.cluster.warnings = warnList({ warnings: [backOff] });
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  expect(h.service.getCommitData(SHA)?.warnings ?? []).toEqual([]);
  h.cluster.warnings = warnList({ failed: ["ns"] });
  await h.service.refresh();
  live.state.pods = [live.pod("app-1-abcde", "pod-1")];
  await live.liveOnce();
  expect(h.service.getCommitData(SHA)?.warnings?.map(e => e.id)).toEqual(["backoff"]);
});

test("a failing pod's status shows as the commit's failures and counts red; a build pod's warning is the build's", async () => {
  const h = harness();
  const live = liveCluster(h);
  const crashing: OpenShiftResource = {
    ...live.pod("app-1-abcde", "pod-1"),
    status: "fail",
    statusRows: [{ status: "waiting", reason: "CrashLoopBackOff", message: "back-off 5m0s" }],
  };
  const buildPod = makeOpenShiftResource({
    id: "Pod:ns:app-1-build",
    namespace: "ns",
    name: "app-1-build",
    uid: "build-pod",
    status: "pass",
    labels: { "openshift.io/build.name": "app-1" },
  });
  const mount = buildWarning({
    id: "mount",
    kind: "Pod",
    name: "app-1-build",
    uid: "build-pod",
    reason: "FailedMount",
  });
  h.cluster.warnings = warnList({ warnings: [mount] });
  live.state.pods = [crashing, buildPod];
  await h.lifecycle.fetchInitial(undefined, undefined, true);
  await live.liveOnce();
  expect(h.service.getCommitData(SHA)?.failures?.map(f => [f.name, f.reason])).toEqual([
    ["app-1-abcde", "CrashLoopBackOff"],
  ]);
  expect(h.service.getCommitData(SHA)?.warnings?.map(w => w.id)).toEqual(["mount"]);
  expect(h.service.warningIsPresent(SHA, mount)).toBe(true);
  expect(openShiftBadgeCounts(h.app.badges.get(SHA))).toMatchObject({ failures: 1, warnings: 1 });
  expect(openShiftBadgeCounts(h.app.badges.get(SHA)).cachedEvents).toBeUndefined();
  live.state.pods = [{ ...crashing, status: "pass", statusRows: undefined }, buildPod];
  await live.liveOnce();
  expect(h.service.getCommitData(SHA)?.failures ?? []).toEqual([]);
});
