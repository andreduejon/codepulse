import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { openShiftAdapters } from "../../../adapters/openshift/adapters";
import * as api from "../../../adapters/openshift/api";
import { OpenShiftCache, type OpenShiftCacheEntry } from "../../../adapters/openshift/cache";
import { OPENSHIFT_BANNER } from "../../../core/openshift/banner";
import {
  commitDataFromCacheEntry,
  commitHasDigestSeed,
  mergeLiveIntoCommit,
  selectOpenShiftCandidateSHAs,
} from "../../../core/openshift/commit-data";
import type { OpenShiftListedInventory, OpenShiftResource, OpenShiftWatchResult } from "../../../core/openshift/types";
import { deferred, makeGraphChain, makeOpenShiftData, makeOpenShiftResource } from "../../../testing/fixtures";
import { eventually, pause, settle, waitFor } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { useOpenShift } from "./use-openshift";

const SHA = "a".repeat(40);
const build = makeOpenShiftResource({
  id: "Build:ns:app-1",
  kind: "Build",
  namespace: "ns",
  name: "app-1",
  status: "pass",
  imageRefs: ["sha256:abc"],
  commitSha: SHA,
});
const pod = makeOpenShiftResource({
  id: "Pod:ns:app",
  kind: "Pod",
  namespace: "ns",
  name: "app",
  status: "pass",
  imageRefs: ["sha256:abc"],
});
const ist = makeOpenShiftResource({
  ...build,
  kind: "ImageStreamTag",
  id: "ImageStreamTag:ns:app:latest",
  name: "app:latest",
});
const expiredList: OpenShiftListedInventory = {
  resources: [],
  controllers: [],
  failures: [],
  successfulRequests: 0,
  error: OPENSHIFT_BANNER.tokenExpired,
  failure: "auth",
  resourceVersions: new Map(),
};
const emptyInv = (error: string | null = null, failure?: "auth") => ({
  data: new Map(),
  error,
  ...(failure ? { failure } : {}),
  failures: [],
  successfulRequests: error ? 0 : 1,
});
const failedList = (successfulRequests: number, error: string): OpenShiftListedInventory => ({
  resources: [],
  controllers: [],
  failures: [{ namespace: "ns", kind: "Pod", path: "/api/v1/namespaces/ns/pods", error: "boom" }],
  successfulRequests,
  error,
  resourceVersions: new Map(),
});

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function mountOpenShift(
  suspendedInitially = false,
  withToken = true,
  options: {
    fetchDepth?: 10 | 20 | 50;
    older?: string[];
    cached?: OpenShiftCacheEntry[];
    listedResources?: OpenShiftResource[];
    seeds?: OpenShiftCacheEntry[];
    inventoryGate?: Promise<void>;
    watchKinds?: string[];
  } = {},
) {
  const tokenEnvVar = "CODEPULSE_TEST_OPENSHIFT_TOKEN";
  const prevToken = process.env[tokenEnvVar];
  if (withToken) process.env[tokenEnvVar] = "test-token";
  else delete process.env[tokenEnvVar];
  cleanup.push(() => {
    if (prevToken === undefined) delete process.env[tokenEnvVar];
    else process.env[tokenEnvVar] = prevToken;
  });

  const cachedBySha = new Map<string, OpenShiftCacheEntry>([
    [SHA, { sha: SHA, builds: [{ ...build, commitSha: SHA }] }],
    ...(options.cached ?? []).map(entry => [entry.sha, entry] as const),
  ]);
  const liveAnswer = (): OpenShiftListedInventory => ({
    resources: options.listedResources ?? [{ ...pod, commitSha: SHA }],
    controllers: [],
    error: null,
    failures: [],
    successfulRequests: 1,
    resourceVersions: new Map((options.watchKinds ?? ["Pod"]).map(kind => [`ns:${kind}`, "1"])),
  });
  const seedData = () =>
    new Map([
      [SHA, commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA }] })],
      ...(options.seeds ?? []).map(entry => [entry.sha, commitDataFromCacheEntry(entry)] as const),
    ]);

  const cacheList = spyOn(OpenShiftCache.prototype, "list").mockResolvedValue([...cachedBySha.keys()]);
  const cacheRead = spyOn(OpenShiftCache.prototype, "read").mockImplementation(
    async (_r, sha) => cachedBySha.get(sha) ?? null,
  );
  const cachePeek = spyOn(OpenShiftCache.prototype, "peekAll").mockResolvedValue([...cachedBySha.values()]);
  const cacheWrite = spyOn(OpenShiftCache.prototype, "write").mockResolvedValue();
  const cacheSave = spyOn(OpenShiftCache.prototype, "mergeMany").mockResolvedValue(1);
  const logRead = spyOn(OpenShiftCache.prototype, "readLog").mockResolvedValue(null);
  const logWrite = spyOn(OpenShiftCache.prototype, "writeLog").mockResolvedValue();
  const inventory = spyOn(api, "fetchOpenShiftInventory").mockImplementation(async () => {
    if (options.inventoryGate) await options.inventoryGate;
    return {
      data: new Map(
        [...seedData()].map(([sha, data]) => [
          sha,
          {
            ...data,
            namespaces: data.namespaces.map(ns => ({ ...ns, builds: ns.builds.map(({ cacheOnly: _, ...b }) => b) })),
          },
        ]),
      ),
      error: null,
      failures: [],
      successfulRequests: 1,
    };
  });
  const warnings = spyOn(api, "fetchOpenShiftWarnings").mockResolvedValue({ warnings: [], denied: [], failed: [] });
  const live = spyOn(api, "fetchOpenShiftResources").mockImplementation(async () => liveAnswer());
  const watches: Array<{
    signal: AbortSignal;
    onEvent: Parameters<typeof api.watchOpenShiftStream>[5];
    resolve: (v: OpenShiftWatchResult) => void;
    reject: (e: unknown) => void;
  }> = [];
  const watch = spyOn(api, "watchOpenShiftStream").mockImplementation(
    (...args) => new Promise((resolve, reject) => watches.push({ signal: args[4], onEvent: args[5], resolve, reject })),
  );
  cleanup.push(() => {
    for (const s of [
      cacheList,
      cacheRead,
      cachePeek,
      cacheWrite,
      cacheSave,
      logRead,
      logWrite,
      inventory,
      warnings,
      live,
      watch,
    ])
      s.mockRestore();
    for (const w of watches) w.resolve("end");
  });

  let mounted!: {
    state: ReturnType<typeof createAppState>["state"];
    actions: ReturnType<typeof createAppState>["actions"];
    openShift: ReturnType<typeof useOpenShift>;
    setSuspended: (v: boolean) => void;
  };
  createRoot(dispose => {
    cleanup.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath("/repo");
    actions.setActiveProviderView("openshift");
    actions.setGraphRows(makeGraphChain([SHA, ...(options.older ?? [])]));
    const [suspended, setSuspended] = createSignal(suspendedInitially);
    const openShift = useOpenShift({
      state,
      actions,
      adapters: openShiftAdapters(),
      suspended,
      watchRetryDelayMs: 10,
      config: {
        enabled: true,
        tokenEnvVar,
        serverUrl: "https://cluster.example",
        namespaces: ["ns"],
        autoRefreshSeconds: 0,
        ...(options.fetchDepth && { fetchDepth: options.fetchDepth }),
      },
    });
    mounted = { state, actions, openShift, setSuspended };
  });
  return {
    ...mounted,
    cacheList,
    cacheRead,
    cachePeek,
    cacheWrite,
    cacheSave,
    logRead,
    logWrite,
    inventory,
    live,
    watches,
  };
}

type Mounted = ReturnType<typeof mountOpenShift>;
const idle = async (m: Mounted) => {
  await settle();
  await waitFor(() => !m.state.providers.get("openshift")?.activity?.());
  await settle();
};
const started = async (m: Mounted, count = 1) => {
  await waitFor(() => m.watches.length >= count);
  await idle(m);
};
const pods = (m: Mounted) => m.openShift.getCommitData(SHA)?.namespaces[0]?.pods ?? [];

describe("OpenShift suspension", () => {
  test("preserves memory and badges, stops watches/cache probes, and rejects old watch events after resume", async () => {
    const m = mountOpenShift();
    await settle();
    expect(m.watches).toHaveLength(1);
    await m.openShift.fetchCommitDataForSHA(SHA);
    const memory = m.openShift.getCommitData(SHA);
    const badges = m.state.graphBadges();
    expect(memory?.namespaces[0].pods).toHaveLength(1);
    m.setSuspended(true);
    expect(m.watches[0].signal.aborted).toBe(true);
    expect(m.openShift.getCommitData(SHA)).toEqual(memory);
    expect(m.state.graphBadges()).toEqual(badges);
    const reads = m.cacheRead.mock.calls.length;
    await m.openShift.fetchCommitDataForSHA(SHA);
    await m.openShift.refresh();
    expect(m.cacheRead.mock.calls.length).toBe(reads);
    m.setSuspended(false);
    await settle();
    expect(m.watches).toHaveLength(2);
    m.watches[0].onEvent({ type: "DELETED", object: { kind: "Pod", metadata: { name: "app", namespace: "ns" } } });
    await settle();
    expect(pods(m)).toHaveLength(1);
    expect(m.openShift.liveAge()).toBe("live");
  });

  test("explicit invalidation while paused cannot hydrate or fetch until resume", async () => {
    const m = mountOpenShift(true);
    m.openShift.invalidate();
    await m.openShift.refresh();
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await settle();
    for (const s of [m.cachePeek, m.cacheRead, m.cacheWrite, m.cacheSave, m.inventory, m.live])
      expect(s).not.toHaveBeenCalled();
    m.setSuspended(false);
    await waitFor(() => m.openShift.getCommitData(SHA));
    await idle(m);
    expect(m.cachePeek).toHaveBeenCalledTimes(1);
    expect(m.inventory).toHaveBeenCalledTimes(1);
    expect(m.openShift.getCommitData(SHA)).not.toBeNull();
  });

  test("a pre-suspension log completion cannot write cache after resume", async () => {
    const m = mountOpenShift();
    await settle();
    const pendingLog = deferred<string>();
    let signal: AbortSignal | undefined;
    const log = spyOn(api, "fetchOpenShiftBuildLog").mockImplementation((_s, _t, _ns, _n, reqSignal) => {
      signal = reqSignal;
      return pendingLog.promise;
    });
    cleanup.push(() => log.mockRestore());
    const pending = m.openShift.loadBuildLog(build, true);
    await waitFor(() => signal);
    m.setSuspended(true);
    expect(signal?.aborted).toBe(true);
    m.setSuspended(false);
    pendingLog.resolve("old log");
    expect(await pending).toBe("");
    expect(m.logWrite).not.toHaveBeenCalled();
  });

  test("a late inventory response cannot publish or persist after resume", async () => {
    const m = mountOpenShift();
    await settle();
    const pendingInv = deferred<Awaited<ReturnType<typeof api.fetchOpenShiftInventory>>>();
    m.inventory.mockImplementationOnce(() => pendingInv.promise);
    const pending = m.openShift.refresh();
    await settle();
    m.setSuspended(true);
    m.setSuspended(false);
    await settle();
    const writes = m.cacheSave.mock.calls.length;
    const watches = m.live.mock.calls.length;
    pendingInv.resolve({
      data: new Map([
        [SHA, commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA, status: "fail" }] })],
      ]),
      error: null,
      failures: [],
      successfulRequests: 1,
    });
    await pending;
    expect(m.openShift.getCommitData(SHA)?.namespaces[0].builds[0].status).toBe("pass");
    expect(m.cacheSave.mock.calls.length).toBe(writes);
    expect(m.live.mock.calls.length).toBe(watches);
  });
});

describe("OpenShift cache below the fetch depth and live badges", () => {
  const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
  const older = "b".repeat(40);
  const olderBuild = { ...build, id: "Build:ns:app-0", name: "app-0", commitSha: older };

  test("cached builds of older commits show in the graph and stay through a refresh", async () => {
    const m = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      cached: [{ sha: older, builds: [olderBuild] }],
    });
    await waitFor(() => m.state.graphBadges().has(older));
    expect(m.openShift.getCommitData(older)?.namespaces[0].builds.map(b => b.name)).toEqual(["app-0"]);
    expect(m.openShift.getCommitData(older)?.namespaces[0].builds[0].cacheOnly).toBe(true);
    await waitFor(() => m.openShift.getCommitData(SHA)?.namespaces[0].builds[0].cacheOnly === undefined);
    expect(m.cacheRead.mock.calls.some(call => call[1] === older)).toBe(false);
    await m.openShift.refresh();
    await idle(m);
    expect(m.state.graphBadges().has(older)).toBe(true);
    expect(m.openShift.getCommitData(older)?.namespaces[0].builds.map(b => b.name)).toEqual(["app-0"]);
  });

  test("the commit each namespace runs is marked in the graph, also below the fetch window", async () => {
    const dep = (name: string, commitSha: string, status: OpenShiftResource["status"]) =>
      makeOpenShiftResource({
        id: `Deployment:ns:${name}`,
        kind: "Deployment",
        namespace: "ns",
        name,
        status,
        commitSha,
      });
    const m = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      listedResources: [dep("api", older, "pass"), dep("api-next", SHA, "running")],
    });
    await waitFor(() => m.state.graphBadges().get(older)?.namespaces);
    expect(m.state.graphBadges().get(older)?.namespaces).toEqual([{ namespace: "ns", state: "live" }]);
    expect(m.state.graphBadges().get(SHA)?.namespaces).toEqual([{ namespace: "ns", state: "rolling" }]);
  });

  test("a commit the build list adds after the live list landed shows its live resources at once", async () => {
    const other = "c".repeat(40);
    const gate = deferred();
    const otherBuild = { ...build, id: "Build:ns:app-2", name: "app-2", imageRefs: ["sha256:def"], commitSha: other };
    const otherPod = { ...pod, id: "Pod:ns:app-2", name: "app-2", imageRefs: ["sha256:def"], commitSha: other };
    const m = mountOpenShift(false, true, {
      older: [other],
      seeds: [{ sha: other, builds: [otherBuild] }],
      listedResources: [{ ...pod, commitSha: SHA }, otherPod],
      inventoryGate: gate.promise,
    });
    await waitFor(() => m.watches.length > 0);
    gate.resolve();
    await waitFor(() => m.state.graphBadges().get(other));
    expect(m.state.graphBadges().get(other)?.resourceCount).toBe(2);
  });

  test("a refresh does not save cached older commits again; one the user opened is saved like before", async () => {
    const m = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      cached: [{ sha: older, builds: [olderBuild] }],
    });
    m.inventory.mockResolvedValue({
      data: new Map([
        [SHA, commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA }] })],
        [older, commitDataFromCacheEntry({ sha: older, builds: [olderBuild] })],
      ]),
      error: null,
      failures: [],
      successfulRequests: 1,
    });
    await waitFor(() => m.state.graphBadges().has(older));
    const savedOlder = () => m.cacheSave.mock.calls.some(call => call[1].some(item => item.sha === older));
    await m.openShift.refresh();
    await idle(m);
    expect(savedOlder()).toBe(false);
    await m.openShift.fetchCommitDataForSHA(older);
    await m.openShift.refresh();
    await idle(m);
    expect(savedOlder()).toBe(true);
  });
});

describe("OpenShift failures, recovery, and watches", () => {
  test.each([
    ["total failure", 0, OPENSHIFT_BANNER.inventoryFailed, "error"] as const,
    ["partial failure", 2, OPENSHIFT_BANNER.inventoryPartial, "warning"] as const,
  ])("live list %s keeps visible workloads and reports status", async (_label, ok, message, kind) => {
    const m = mountOpenShift();
    await settle();
    await m.openShift.fetchCommitDataForSHA(SHA);
    expect(pods(m)).toHaveLength(1);
    m.live.mockResolvedValueOnce(failedList(ok, message));
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => m.state.providerStatusFor("openshift").kind === kind);
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind, message });
    expect(pods(m)).toHaveLength(1);
  });

  test("a later successful live list clears the warning its own partial failure set", async () => {
    const m = mountOpenShift();
    await started(m);
    await m.openShift.fetchCommitDataForSHA(SHA);
    m.live.mockResolvedValueOnce(failedList(2, OPENSHIFT_BANNER.inventoryPartial));
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => m.state.providerStatusFor("openshift").kind === "warning");
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await eventually(() => expect(m.state.providerStatusFor("openshift").kind).toBe("idle"));
  });

  test("a successful live list does not clear an error from the build inventory", async () => {
    const m = mountOpenShift();
    await started(m);
    m.inventory.mockResolvedValueOnce(emptyInv(OPENSHIFT_BANNER.inventoryFailed));
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => m.live.mock.calls.length > 1);
    await idle(m);
    expect(m.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.inventoryFailed,
    });
  });

  test("a 401 stops automatic live requests until Reload commit retries and reloads inventory", async () => {
    const m = mountOpenShift();
    await started(m);
    m.live.mockResolvedValueOnce(expiredList);
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => m.state.providerStatusFor("openshift").kind === "error");
    const liveCalls = m.live.mock.calls.length;
    const invCalls = m.inventory.mock.calls.length;
    m.actions.setActiveProviderView("git");
    m.actions.setActiveProviderView("openshift");
    await pause(10);
    expect(m.live.mock.calls.length).toBe(liveCalls);
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => m.inventory.mock.calls.length > invCalls);
    await idle(m);
    expect(m.live.mock.calls.length).toBe(liveCalls + 1);
    expect(m.state.providerStatusFor("openshift").kind).toBe("idle");
  });

  test("a forced Reload without a token does not look busy forever", async () => {
    const m = mountOpenShift(false, false);
    await settle();
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(m);
    expect(m.openShift.isLoading(SHA)).toBe(false);
    expect(m.state.providers.get("openshift")?.activity?.() ?? null).toBeNull();
  });

  test("a 401 from the first build inventory also stops the live watches that started beside it", async () => {
    const m = mountOpenShift();
    m.inventory.mockResolvedValueOnce(emptyInv(OPENSHIFT_BANNER.tokenExpired, "auth"));
    await waitFor(() => m.watches.length > 0);
    await idle(m);
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind: "error", message: OPENSHIFT_BANNER.tokenExpired });
    expect(m.watches.every(w => w.signal.aborted)).toBe(true);
  });

  test("a recovered live list does not clear an inventory error that happens to use the same words", async () => {
    const m = mountOpenShift();
    await started(m);
    m.live.mockResolvedValueOnce({ ...expiredList, error: OPENSHIFT_BANNER.inventoryFailed });
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(m);
    m.inventory.mockResolvedValueOnce(emptyInv(OPENSHIFT_BANNER.inventoryFailed));
    await m.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(m);
    expect(m.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.inventoryFailed,
    });
  });

  test.each([
    ["auth", "error", OPENSHIFT_BANNER.tokenExpired] as const,
    ["forbidden", "warning", OPENSHIFT_BANNER.watchDenied] as const,
  ])("a build inventory that succeeds after live watches hit %s keeps the banner", async (outcome, kind, message) => {
    const m = mountOpenShift();
    const gate = deferred();
    m.inventory.mockImplementationOnce(async () => {
      await gate.promise;
      return emptyInv();
    });
    await waitFor(() => m.watches.length > 0);
    for (const w of m.watches) w.resolve(outcome);
    await waitFor(() => m.state.providerStatusFor("openshift").kind === kind);
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind, message });
    gate.resolve();
    await idle(m);
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind, message });
  });

  test("one of three watches ending ends the others, and the list is read again before they start over", async () => {
    const m = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(m, 3);
    const lists = m.live.mock.calls.length;
    m.watches[0].resolve("end");
    await waitFor(() => m.watches.slice(1).every(w => w.signal.aborted));
    for (const w of m.watches.slice(1)) w.resolve("end");
    await waitFor(() => m.watches.length >= 6);
    await idle(m);
    expect(m.live.mock.calls.length).toBe(lists + 1);
    expect(m.watches).toHaveLength(6);
  });

  test("one of three watches failing stops the others too, and their late events change nothing", async () => {
    const m = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(m, 3);
    m.watches[0].reject(new Error("socket hang up"));
    await waitFor(() => m.watches.slice(1).every(w => w.signal.aborted));
    m.watches[1].onEvent({ type: "DELETED", object: { kind: "Pod", metadata: { name: "app", namespace: "ns" } } });
    expect(pods(m)).toHaveLength(1);
    for (const w of m.watches.slice(1)) w.resolve("end");
    await waitFor(() => m.watches.length >= 6);
    await idle(m);
    expect(m.watches).toHaveLength(6);
  });

  test("one of three watches refused is said at once; the others go on, and it is not asked again", async () => {
    const m = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(m, 3);
    m.watches[1].resolve("forbidden");
    await waitFor(() => m.state.providerStatusFor("openshift").kind === "warning");
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind: "warning", message: OPENSHIFT_BANNER.watchDenied });
    expect([m.watches[0], m.watches[2]].some(w => w.signal.aborted)).toBe(false);
    m.watches[0].resolve("end");
    m.watches[2].resolve("end");
    await waitFor(() => m.watches.length >= 5);
    await idle(m);
    expect(m.watches).toHaveLength(5);
    expect(m.state.providerStatusFor("openshift")).toEqual({ kind: "warning", message: OPENSHIFT_BANNER.watchDenied });
  });

  test("a Reload that the queue merges into a waiting first fetch still restarts the stopped live list", async () => {
    const m = mountOpenShift();
    const gate = deferred();
    m.inventory.mockImplementationOnce(async () => {
      await gate.promise;
      return emptyInv();
    });
    await waitFor(() => m.watches.length > 0);
    m.live.mockResolvedValueOnce(expiredList);
    m.actions.setActiveProviderView("git");
    m.actions.setActiveProviderView("openshift");
    await waitFor(() => m.state.providerStatusFor("openshift").kind === "error");
    const liveCalls = m.live.mock.calls.length;
    const reload = m.openShift.fetchCommitDataForSHA(SHA, true);
    gate.resolve();
    await reload;
    await idle(m);
    expect(m.live.mock.calls.length).toBeGreaterThan(liveCalls);
    expect(m.openShift.liveAge()).toBe("live");
  });

  test("a forced object load asks the API instead of returning the embedded snapshot", async () => {
    const m = mountOpenShift();
    await started(m);
    const fetchObject = spyOn(api, "fetchOpenShiftObject").mockResolvedValue({ fresh: true });
    cleanup.push(() => fetchObject.mockRestore());
    const resource = { ...pod, object: { old: true } };
    expect(await m.openShift.loadResourceObject(resource)).toEqual({ old: true });
    expect(fetchObject).not.toHaveBeenCalled();
    expect(await m.openShift.loadResourceObject(resource, true)).toEqual({ fresh: true });
    expect(fetchObject).toHaveBeenCalledTimes(1);
  });

  test("the dashboard keeps the live list; another view stops it", async () => {
    const m = mountOpenShift();
    m.actions.setActiveProviderView("git");
    m.actions.setActiveProviderView("dashboard");
    await waitFor(() => m.live.mock.calls.length > 0);
    await waitFor(() => pods(m).length);
    expect(pods(m).map(r => r.name)).toEqual(["app"]);
    const lists = m.live.mock.calls.length;
    m.actions.setActiveProviderView("openshift");
    await pause(20);
    expect(m.live.mock.calls.length).toBe(lists);
    m.actions.setActiveProviderView("git");
    await waitFor(() => m.watches.every(w => w.signal.aborted));
    expect(m.watches.every(w => w.signal.aborted)).toBe(true);
  });

  test("one build fetch when dashboard opens while Git view's fetch is in flight", async () => {
    const gate = deferred();
    const m = mountOpenShift(true, true, { inventoryGate: gate.promise });
    m.actions.setActiveProviderView("git");
    m.setSuspended(false);
    await waitFor(() => m.inventory.mock.calls.length > 0);
    expect(m.inventory).toHaveBeenCalledTimes(1);
    m.actions.setActiveProviderView("dashboard");
    gate.resolve();
    await idle(m);
    expect(m.inventory).toHaveBeenCalledTimes(1);
    expect(m.cachePeek).toHaveBeenCalledTimes(1);
  });
});

describe("OpenShift pure commit-data helpers", () => {
  test.each([
    [
      "keeps only annotated SHAs in graph window",
      ["aa".repeat(20), "bb".repeat(20), "cc".repeat(20)],
      ["BB".repeat(20), "dd".repeat(20)],
      undefined,
      ["bb".repeat(20)],
    ],
    [
      "includes selected annotated SHA outside window",
      ["aa".repeat(20)],
      ["dd".repeat(20)],
      "dd".repeat(20),
      ["dd".repeat(20)],
    ],
    ["ignores selected SHA with no build", ["aa".repeat(20)], [], "dd".repeat(20), []],
  ])("selectOpenShiftCandidateSHAs: %s", (_label, graph, annotated, selected, expected) => {
    expect([...selectOpenShiftCandidateSHAs(graph, annotated, selected)]).toEqual(expected);
  });

  test("commitHasDigestSeed distinguishes tag refs from digests", () => {
    expect(
      commitHasDigestSeed(
        makeOpenShiftData(SHA, [{ ...build, imageRefs: ["image-registry/ns/app:latest"] }], { liveFetched: false }),
      ),
    ).toBe(false);
    expect(commitHasDigestSeed(makeOpenShiftData(SHA, [build, ist], { liveFetched: false }))).toBe(true);
  });

  test("commitDataFromCacheEntry and mergeLiveIntoCommit preserve builds, overlay live resources, and track liveFetched", () => {
    const object = { kind: "Build", metadata: { name: build.name } };
    const hydrated = commitDataFromCacheEntry({
      sha: SHA,
      builds: [
        {
          id: build.id,
          name: build.name,
          namespace: build.namespace,
          status: "pass",
          imageRefs: build.imageRefs,
          commitSha: SHA,
          object,
        },
      ],
    });
    expect(hydrated.liveFetched).toBe(false);
    expect(hydrated.namespaces[0].builds[0]).toMatchObject({ kind: "Build", object });
    expect(hydrated.namespaces[0].pods).toEqual([]);
    expect(mergeLiveIntoCommit(hydrated, undefined, SHA).liveFetched).toBe(false);
    expect(mergeLiveIntoCommit(hydrated, undefined, SHA, true).liveFetched).toBe(true);

    const withPod = mergeLiveIntoCommit(makeOpenShiftData(SHA, [build]), makeOpenShiftData(SHA, [pod]), SHA);
    expect(withPod.namespaces[0].builds).toEqual([build]);
    expect(withPod.namespaces[0].pods).toEqual([pod]);

    const older: OpenShiftResource = { ...build, id: "Build:ns:app-0", name: "app-0" };
    const unioned = mergeLiveIntoCommit(
      makeOpenShiftData(SHA, [build], { liveFetched: false }),
      makeOpenShiftData(SHA, [older], { liveFetched: false }),
      SHA,
    );
    expect(unioned.namespaces[0].builds.map(i => i.id).sort()).toEqual([older.id, build.id].sort());

    const liveDroppedIst = mergeLiveIntoCommit(
      makeOpenShiftData(SHA, [build, ist], { liveFetched: false }),
      makeOpenShiftData(SHA, [pod]),
      SHA,
      true,
    );
    expect(liveDroppedIst.namespaces[0]).toMatchObject({ imageStreamTags: [], builds: [build], pods: [pod] });

    const keptSeedIst = mergeLiveIntoCommit(
      makeOpenShiftData(SHA, [build, ist], { liveFetched: false }),
      makeOpenShiftData(SHA, [build, pod]),
      SHA,
    );
    expect(keptSeedIst.namespaces[0].imageStreamTags).toEqual([ist]);

    const cleared = mergeLiveIntoCommit(makeOpenShiftData(SHA, [build, pod]), undefined, SHA, true);
    expect(cleared.namespaces[0]).toMatchObject({ builds: [build], pods: [], deployments: [] });
  });
});
