import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { openShiftAdapters } from "../../../adapters/openshift/adapters";
import * as api from "../../../adapters/openshift/api";
import { OpenShiftCache, type OpenShiftCacheEntry } from "../../../adapters/openshift/cache";
import { buildGraph } from "../../../core/git/graph";
import { OPENSHIFT_BANNER } from "../../../core/openshift/banner";
import {
  commitDataFromCacheEntry,
  commitHasDigestSeed,
  mergeLiveIntoCommit,
  selectOpenShiftCandidateSHAs,
} from "../../../core/openshift/commit-data";
import type {
  OpenShiftCommitData,
  OpenShiftListedInventory,
  OpenShiftResource,
  OpenShiftWatchResult,
} from "../../../core/openshift/types";
import { eventually, pause, settle, waitFor } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { useOpenShift } from "./use-openshift";

const SHA = "a".repeat(40);

const build: OpenShiftResource = {
  id: "Build:ns:app-1",
  kind: "Build",
  namespace: "ns",
  name: "app-1",
  status: "pass",
  imageRefs: ["sha256:abc"],
  commitSha: SHA,
};

const pod: OpenShiftResource = {
  id: "Pod:ns:app",
  kind: "Pod",
  namespace: "ns",
  name: "app",
  status: "running",
  imageRefs: ["sha256:abc"],
};

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const finish of cleanup.splice(0).reverse()) finish();
});

function mountOpenShift(
  suspendedInitially = false,
  withToken = true,
  options: {
    fetchDepth?: 10 | 20 | 50;
    older?: string[];
    cached?: OpenShiftCacheEntry[];
    listedResources?: OpenShiftResource[];
    /** More commits the build inventory returns (beside the cached SHA). */
    seeds?: OpenShiftCacheEntry[];
    /** Holds the build inventory back until it settles. */
    inventoryGate?: Promise<unknown>;
    /** The kinds the live list can watch: Pod alone by default. */
    watchKinds?: string[];
  } = {},
) {
  const tokenEnvVar = "CODEPULSE_TEST_OPENSHIFT_TOKEN";
  const original = process.env[tokenEnvVar];
  if (withToken) process.env[tokenEnvVar] = "test-token";
  else delete process.env[tokenEnvVar];
  cleanup.push(() => {
    if (original === undefined) delete process.env[tokenEnvVar];
    else process.env[tokenEnvVar] = original;
  });
  const entry = { sha: SHA, builds: [{ ...build, commitSha: SHA }] };
  const listed: OpenShiftListedInventory = {
    resources: options.listedResources ?? [{ ...pod, commitSha: SHA }],
    controllers: [],
    failures: [],
    successfulRequests: 1,
    error: null,
    resourceVersions: new Map((options.watchKinds ?? ["Pod"]).map(kind => [`ns:${kind}`, "1"])),
  };
  const cacheList = spyOn(OpenShiftCache.prototype, "list").mockResolvedValue([SHA]);
  const cacheRead = spyOn(OpenShiftCache.prototype, "read").mockResolvedValue(entry);
  const cachePeek = spyOn(OpenShiftCache.prototype, "peekAll").mockResolvedValue([entry, ...(options.cached ?? [])]);
  const cacheWrite = spyOn(OpenShiftCache.prototype, "write").mockResolvedValue(undefined);
  // How a fetch saves its builds: all commits at once.
  const cacheSave = spyOn(OpenShiftCache.prototype, "mergeMany").mockResolvedValue(0);
  const logRead = spyOn(OpenShiftCache.prototype, "readLog").mockResolvedValue(null);
  const logWrite = spyOn(OpenShiftCache.prototype, "writeLog").mockResolvedValue(undefined);
  // What the cluster lists: the entries' builds, fresh from the API (not marked as cache-only).
  const listedCommit = (seed: OpenShiftCacheEntry): OpenShiftCommitData => {
    const data = commitDataFromCacheEntry(seed);
    return {
      ...data,
      namespaces: data.namespaces.map(ns => ({
        ...ns,
        builds: ns.builds.map(({ cacheOnly: _cacheOnly, ...listed }) => listed),
      })),
    };
  };
  const inventory = spyOn(api, "fetchOpenShiftInventory").mockImplementation(async () => {
    await options.inventoryGate;
    return {
      data: new Map([entry, ...(options.seeds ?? [])].map(seed => [seed.sha, listedCommit(seed)])),
      error: null,
      failures: [],
      successfulRequests: 1,
    };
  });
  const live = spyOn(api, "fetchOpenShiftResources").mockResolvedValue(listed);
  const warnings = spyOn(api, "fetchOpenShiftWarnings").mockResolvedValue({ warnings: [], denied: [], failed: [] });
  const watches: Array<{
    signal: AbortSignal;
    onEvent: Parameters<typeof api.watchOpenShiftStream>[5];
    resolve: (result: OpenShiftWatchResult) => void;
    reject: (error: Error) => void;
  }> = [];
  const watch = spyOn(api, "watchOpenShiftStream").mockImplementation(
    (...args) => new Promise((resolve, reject) => watches.push({ signal: args[4], onEvent: args[5], resolve, reject })),
  );
  for (const mock of [
    cacheList,
    cacheRead,
    cachePeek,
    cacheWrite,
    cacheSave,
    logRead,
    logWrite,
    inventory,
    live,
    warnings,
    watch,
  ]) {
    cleanup.push(() => mock.mockRestore());
  }
  cleanup.push(() => {
    for (const watch of watches) watch.resolve("end");
  });
  let mounted!: {
    state: ReturnType<typeof createAppState>["state"];
    actions: ReturnType<typeof createAppState>["actions"];
    openShift: ReturnType<typeof useOpenShift>;
    setSuspended: (value: boolean) => void;
  };
  createRoot(dispose => {
    cleanup.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath("/repo");
    actions.setActiveProviderView("openshift");
    const hashes = [SHA, ...(options.older ?? [])];
    actions.setGraphRows(
      buildGraph(
        hashes.map((hash, index) => ({
          hash,
          shortHash: hash.slice(0, 7),
          parents: hashes[index + 1] ? [hashes[index + 1]] : [],
          subject: "build",
          body: "",
          author: "Author",
          authorEmail: "author@example.com",
          authorDate: "2026-01-01T00:00:00Z",
          committer: "Author",
          committerEmail: "author@example.com",
          commitDate: "2026-01-01T00:00:00Z",
          refs: [],
        })),
      ),
    );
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

/** Until OpenShift fetches nothing (no activity: the build inventory and the live list read), and that has run. */
async function idle(mounted: Mounted) {
  await settle();
  await waitFor(() => !mounted.state.providers.get("openshift")?.activity?.());
  await settle();
}

/** Until the mount's first fetch is done: `watches` live watches started, the lists read. */
async function started(mounted: Mounted, watches = 1) {
  await waitFor(() => mounted.watches.length >= watches);
  await idle(mounted);
}

describe("OpenShift suspension", () => {
  test("preserves memory and badges, stops watches/cache probes, and rejects old watch events after resume", async () => {
    const mounted = mountOpenShift();
    await settle();
    const { openShift, state, setSuspended, watches } = mounted;
    expect(watches).toHaveLength(1);
    await openShift.fetchCommitDataForSHA(SHA);
    const memory = openShift.getCommitData(SHA);
    const badges = state.graphBadges();
    expect(memory?.namespaces[0].pods).toHaveLength(1);
    setSuspended(true);
    expect(watches[0].signal.aborted).toBe(true);
    expect(openShift.getCommitData(SHA)).toEqual(memory);
    expect(state.graphBadges()).toEqual(badges);
    expect(state.activeProviderView()).toBe("openshift");
    const probes = mounted.cacheRead.mock.calls.length;
    const requests = mounted.inventory.mock.calls.length;
    await openShift.refresh();
    await openShift.fetchCommitDataForSHA(SHA, true);
    expect(await openShift.loadBuildLog(build)).toBe("");
    expect(await openShift.loadPodLog(pod)).toBe("");
    expect(await openShift.loadResourceObject(build)).toBeNull();
    expect(mounted.cacheRead.mock.calls.length).toBe(probes);
    expect(mounted.logRead).not.toHaveBeenCalled();
    expect(mounted.inventory.mock.calls.length).toBe(requests);
    expect(mounted.live).toHaveBeenCalledTimes(1);

    setSuspended(false);
    await settle();
    expect(watches).toHaveLength(2);
    watches[0].onEvent({ type: "DELETED", object: { kind: "Pod", metadata: { name: "app", namespace: "ns" } } });
    watches[0].resolve("end");
    await settle();
    expect(openShift.getCommitData(SHA)?.namespaces[0].pods).toHaveLength(1);
    expect(openShift.liveAge()).toBe("live");
  });

  test("explicit invalidation while paused cannot hydrate or fetch until resume", async () => {
    const mounted = mountOpenShift(true);
    const { openShift, setSuspended } = mounted;
    openShift.invalidate();
    await openShift.refresh();
    await openShift.fetchCommitDataForSHA(SHA, true);
    await settle();
    expect(mounted.cachePeek).not.toHaveBeenCalled();
    expect(mounted.cacheRead).not.toHaveBeenCalled();
    expect(mounted.cacheWrite).not.toHaveBeenCalled();
    expect(mounted.cacheSave).not.toHaveBeenCalled();
    expect(mounted.inventory).not.toHaveBeenCalled();
    expect(mounted.live).not.toHaveBeenCalled();
    setSuspended(false);
    // Also a second fetch queued behind the first (the view's and the load's), if there were one.
    await waitFor(() => mounted.openShift.getCommitData(SHA));
    await idle(mounted);
    expect(mounted.cachePeek).toHaveBeenCalledTimes(1);
    expect(mounted.inventory).toHaveBeenCalledTimes(1);
    expect(openShift.getCommitData(SHA)).not.toBeNull();
  });

  test("a pre-suspension log completion cannot write cache after resume", async () => {
    const mounted = mountOpenShift();
    await settle();
    let resolve!: (value: string) => void;
    let signal: AbortSignal | undefined;
    const log = spyOn(api, "fetchOpenShiftBuildLog").mockImplementation(
      (_server, _token, _ns, _name, requestSignal) => {
        signal = requestSignal;
        return new Promise(settle => {
          resolve = settle;
        });
      },
    );
    cleanup.push(() => log.mockRestore());
    const pending = mounted.openShift.loadBuildLog(build, true);
    // Its request on its way (after the token): then the suspension.
    await waitFor(() => signal);
    mounted.setSuspended(true);
    expect(signal?.aborted).toBe(true);
    mounted.setSuspended(false);
    resolve("old log");
    expect(await pending).toBe("");
    expect(mounted.logWrite).not.toHaveBeenCalled();
  });

  test("a late inventory response cannot publish or persist after resume", async () => {
    const mounted = mountOpenShift();
    await settle();
    let resolve!: (value: Awaited<ReturnType<typeof api.fetchOpenShiftInventory>>) => void;
    mounted.inventory.mockImplementationOnce(
      () =>
        new Promise(settle => {
          resolve = settle;
        }),
    );
    const pending = mounted.openShift.refresh();
    await settle();
    mounted.setSuspended(true);
    mounted.setSuspended(false);
    await settle();
    const writes = mounted.cacheSave.mock.calls.length;
    const watches = mounted.live.mock.calls.length;
    resolve({
      data: new Map([
        [SHA, commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA, status: "fail" }] })],
      ]),
      error: null,
      failures: [],
      successfulRequests: 1,
    });
    await pending;
    expect(mounted.openShift.getCommitData(SHA)?.namespaces[0].builds[0].status).toBe("pass");
    expect(mounted.cacheSave.mock.calls.length).toBe(writes);
    expect(mounted.live.mock.calls.length).toBe(watches);
  });
});

describe("OpenShift cache below the fetch depth", () => {
  test("cached builds of older commits show in the graph and stay through a refresh", async () => {
    // Ten newer commits fill the fetch depth of 10; the cached one sits below it.
    const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
    const older = "b".repeat(40);
    const olderBuild = { ...build, id: "Build:ns:app-0", name: "app-0", commitSha: older };
    const mounted = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      cached: [{ sha: older, builds: [olderBuild] }],
    });
    await waitFor(() => mounted.state.graphBadges().has(older));
    expect(mounted.state.graphBadges().has(older)).toBe(true);
    expect(mounted.openShift.getCommitData(older)?.namespaces[0].builds.map(b => b.name)).toEqual(["app-0"]);
    // The cluster did not list it (the inventory asks for the window only): shown as `(cached)`.
    expect(mounted.openShift.getCommitData(older)?.namespaces[0].builds[0].cacheOnly).toBe(true);
    // A cached Build the cluster lists again is fresh, not `(cached)`.
    await waitFor(() => mounted.openShift.getCommitData(SHA)?.namespaces[0].builds[0].cacheOnly === undefined);
    expect(mounted.openShift.getCommitData(SHA)?.namespaces[0].builds[0].cacheOnly).toBeUndefined();
    // Shown, not read: showing an older commit does not count as a use for eviction.
    const read = mounted.cachePeek.mock.calls.map(call => call[1]?.read ?? []);
    expect(read.some(shas => shas.includes(SHA))).toBe(true);
    expect(read.some(shas => shas.includes(older))).toBe(false);
    expect(mounted.cacheRead.mock.calls.some(call => call[1] === older)).toBe(false);
    // The build inventory covers only the window; a refresh keeps the older commit.
    await mounted.openShift.refresh();
    await idle(mounted);
    expect(mounted.state.graphBadges().has(older)).toBe(true);
    expect(mounted.openShift.getCommitData(older)?.namespaces[0].builds.map(b => b.name)).toEqual(["app-0"]);
  });
});

describe("OpenShift live in namespace", () => {
  test("the commit each namespace runs is marked in the graph, also below the fetch window", async () => {
    const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
    const older = "b".repeat(40);
    const deployment = (name: string, commitSha: string, status: OpenShiftResource["status"]): OpenShiftResource => ({
      id: `Deployment:ns:${name}`,
      kind: "Deployment",
      namespace: "ns",
      name,
      status,
      imageRefs: [],
      commitSha,
    });
    const mounted = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      listedResources: [deployment("api", older, "pass"), deployment("api-next", SHA, "running")],
    });
    await waitFor(() => mounted.state.graphBadges().get(older)?.namespaces);
    expect(mounted.state.graphBadges().get(older)?.namespaces).toEqual([{ namespace: "ns", state: "live" }]);
    expect(mounted.state.graphBadges().get(SHA)?.namespaces).toEqual([{ namespace: "ns", state: "rolling" }]);
  });
});

describe("OpenShift live list before the build list", () => {
  test("a commit the build list adds after the live list landed shows its live resources at once", async () => {
    const other = "c".repeat(40);
    let releaseInventory!: () => void;
    const inventoryGate = new Promise<void>(resolve => {
      releaseInventory = resolve;
    });
    const otherBuild = { ...build, id: "Build:ns:app-2", name: "app-2", imageRefs: ["sha256:def"], commitSha: other };
    const otherPod = { ...pod, id: "Pod:ns:app-2", name: "app-2", imageRefs: ["sha256:def"], commitSha: other };
    const mounted = mountOpenShift(false, true, {
      older: [other],
      seeds: [{ sha: other, builds: [otherBuild] }],
      listedResources: [{ ...pod, commitSha: SHA }, otherPod],
      inventoryGate,
    });
    // The live list lands first: its watches start while the build list is still on its way.
    await waitFor(() => mounted.watches.length > 0);
    expect(mounted.watches.length).toBeGreaterThan(0);
    releaseInventory();
    await waitFor(() => mounted.state.graphBadges().get(other));
    // The Build from the build list and the Pod from the live list, without selecting the commit first.
    expect(mounted.state.graphBadges().get(other)?.resourceCount).toBe(2);
  });
});

describe("OpenShift cache below the fetch depth, saving", () => {
  test("a refresh does not save cached older commits again; one the user opened is saved like before", async () => {
    const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
    const older = "b".repeat(40);
    const olderBuild = { ...build, id: "Build:ns:app-0", name: "app-0", commitSha: older };
    const mounted = mountOpenShift(false, true, {
      fetchDepth: 10,
      older: [...newer, older],
      cached: [{ sha: older, builds: [olderBuild] }],
    });
    // The cluster still lists the older commit's Build: the inventory returns it beside the window's.
    mounted.inventory.mockResolvedValue({
      data: new Map([
        [SHA, commitDataFromCacheEntry({ sha: SHA, builds: [{ ...build, commitSha: SHA }] })],
        [older, commitDataFromCacheEntry({ sha: older, builds: [olderBuild] })],
      ]),
      error: null,
      failures: [],
      successfulRequests: 1,
    });
    await waitFor(() => mounted.state.graphBadges().has(older));
    const savedOlder = () => mounted.cacheSave.mock.calls.some(call => call[1].some(item => item.sha === older));
    await mounted.openShift.refresh();
    await idle(mounted);
    // Only shown: saving it again on every refresh would mark it as used.
    expect(savedOlder()).toBe(false);
    await mounted.openShift.fetchCommitDataForSHA(older);
    await mounted.openShift.refresh();
    await idle(mounted);
    expect(savedOlder()).toBe(true);
  });
});

describe("OpenShift live list failures", () => {
  const failedList = (successfulRequests: number, error: string): OpenShiftListedInventory => ({
    resources: [],
    controllers: [],
    failures: [{ namespace: "ns", kind: "Pod", path: "/api/v1/namespaces/ns/pods", error: "boom" }],
    successfulRequests,
    error,
    resourceVersions: new Map(),
  });
  const pods = (mounted: ReturnType<typeof mountOpenShift>) =>
    mounted.openShift.getCommitData(SHA)?.namespaces[0]?.pods ?? [];

  test("a live list where every request failed keeps the visible workloads and reports the error", async () => {
    const mounted = mountOpenShift();
    await settle();
    await mounted.openShift.fetchCommitDataForSHA(SHA);
    expect(pods(mounted)).toHaveLength(1);
    mounted.live.mockResolvedValueOnce(failedList(0, OPENSHIFT_BANNER.inventoryFailed));
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "error");
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.inventoryFailed,
    });
    expect(pods(mounted)).toHaveLength(1);
  });

  test("a partially failed live list keeps the failed kind's workloads and shows a warning", async () => {
    const mounted = mountOpenShift();
    await settle();
    await mounted.openShift.fetchCommitDataForSHA(SHA);
    expect(pods(mounted)).toHaveLength(1);
    mounted.live.mockResolvedValueOnce(failedList(2, OPENSHIFT_BANNER.inventoryPartial));
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "warning");
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "warning",
      message: OPENSHIFT_BANNER.inventoryPartial,
    });
    expect(pods(mounted)).toHaveLength(1);
  });
});

describe("OpenShift live list recovery", () => {
  test("a later successful live list clears the warning its own partial failure set", async () => {
    const mounted = mountOpenShift();
    // Let the mount's build inventory settle first, so only live lists change the status below.
    await started(mounted);
    await mounted.openShift.fetchCommitDataForSHA(SHA);
    mounted.live.mockResolvedValueOnce({
      resources: [],
      controllers: [],
      failures: [{ namespace: "ns", kind: "Pod", path: "/api/v1/namespaces/ns/pods", error: "boom" }],
      successfulRequests: 2,
      error: OPENSHIFT_BANNER.inventoryPartial,
      resourceVersions: new Map(),
    });
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "warning");
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("warning");
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await eventually(() => expect(mounted.state.providerStatusFor("openshift").kind).toBe("idle"));
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("idle");
  });

  test("a successful live list does not clear an error from the build inventory", async () => {
    const mounted = mountOpenShift();
    await started(mounted);
    // Reload: the inventory fails, then the live list (restarted by the same reload) succeeds.
    mounted.inventory.mockResolvedValueOnce({
      data: new Map(),
      error: OPENSHIFT_BANNER.inventoryFailed,
      failures: [],
      successfulRequests: 0,
    });
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.live.mock.calls.length > 1);
    await idle(mounted);
    expect(mounted.live.mock.calls.length).toBeGreaterThan(1);
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.inventoryFailed,
    });
  });
});

describe("OpenShift expired token", () => {
  test("a 401 stops automatic live requests until Reload commit retries", async () => {
    const mounted = mountOpenShift();
    await settle();
    const expired: OpenShiftListedInventory = {
      resources: [],
      controllers: [],
      failures: [],
      successfulRequests: 0,
      error: OPENSHIFT_BANNER.tokenExpired,
      failure: "auth" as const,
      resourceVersions: new Map(),
    };
    mounted.live.mockResolvedValueOnce(expired);
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "error");
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("error");
    const calls = mounted.live.mock.calls.length;
    // Leaving and re-entering the view is automatic: no new live list while frozen.
    mounted.actions.setActiveProviderView("git");
    mounted.actions.setActiveProviderView("openshift");
    await pause(10);
    expect(mounted.live.mock.calls.length).toBe(calls);
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.live.mock.calls.length !== calls);
    expect(mounted.live.mock.calls.length).toBe(calls + 1);
  });
});

describe("OpenShift without setup", () => {
  test("a forced Reload without a token does not look busy forever", async () => {
    const mounted = mountOpenShift(false, false);
    await settle();
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(mounted);
    expect(mounted.openShift.isLoading(SHA)).toBe(false);
    expect(mounted.state.providers.get("openshift")?.activity?.() ?? null).toBeNull();
  });
});

describe("OpenShift auth recovery", () => {
  const expiredList: OpenShiftListedInventory = {
    resources: [],
    controllers: [],
    failures: [],
    successfulRequests: 0,
    error: OPENSHIFT_BANNER.tokenExpired,
    failure: "auth" as const,
    resourceVersions: new Map(),
  };

  test("Reload commit after a live 401 also reloads the build inventory and clears the expired banner", async () => {
    const mounted = mountOpenShift();
    await started(mounted);
    mounted.live.mockResolvedValueOnce(expiredList);
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "error");
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("error");
    const inventoryCalls = mounted.inventory.mock.calls.length;
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await waitFor(() => mounted.inventory.mock.calls.length > inventoryCalls);
    await idle(mounted);
    expect(mounted.inventory.mock.calls.length).toBeGreaterThan(inventoryCalls);
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("idle");
  });

  test("a 401 from the first build inventory also stops the live watches that started beside it", async () => {
    const mounted = mountOpenShift();
    // The view-entry inventory reaches the API after reading the disk cache, so this answer is the first one.
    mounted.inventory.mockResolvedValueOnce({
      data: new Map(),
      error: OPENSHIFT_BANNER.tokenExpired,
      failure: "auth" as const,
      failures: [],
      successfulRequests: 0,
    });
    await waitFor(() => mounted.watches.length > 0);
    await idle(mounted);
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.tokenExpired,
    });
    expect(mounted.watches.length).toBeGreaterThan(0);
    expect(mounted.watches.every(watch => watch.signal.aborted)).toBe(true);
  });

  test("a recovered live list does not clear an inventory error that happens to use the same words", async () => {
    const mounted = mountOpenShift();
    await started(mounted);
    // 1. The live list fails with inventoryFailed: that status is the live list's own.
    mounted.live.mockResolvedValueOnce({ ...expiredList, error: OPENSHIFT_BANNER.inventoryFailed });
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(mounted);
    // 2. Reload: the inventory fails with the same words, then the live list recovers.
    mounted.inventory.mockResolvedValueOnce({
      data: new Map(),
      error: OPENSHIFT_BANNER.inventoryFailed,
      failures: [],
      successfulRequests: 0,
    });
    await mounted.openShift.fetchCommitDataForSHA(SHA, true);
    await idle(mounted);
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.inventoryFailed,
    });
  });
});

describe("OpenShift auth recovery across inventory and live list", () => {
  const expiredList: OpenShiftListedInventory = {
    resources: [],
    controllers: [],
    failures: [],
    successfulRequests: 0,
    error: OPENSHIFT_BANNER.tokenExpired,
    failure: "auth" as const,
    resourceVersions: new Map(),
  };
  const fine = { data: new Map(), error: null, failures: [], successfulRequests: 1 };

  test("a build inventory that succeeds after a live 401 keeps the expired-token banner", async () => {
    const mounted = mountOpenShift();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    mounted.inventory.mockImplementationOnce(async () => {
      await gate;
      return fine;
    });
    await waitFor(() => mounted.watches.length > 0);
    expect(mounted.watches.length).toBeGreaterThan(0);
    // The live watches hit a 401 while the first inventory is still out.
    for (const watch of mounted.watches) watch.resolve("auth");
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "error");
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.tokenExpired,
    });
    release();
    await idle(mounted);
    // Live requests stay frozen, so the banner must stay until a retry.
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "error",
      message: OPENSHIFT_BANNER.tokenExpired,
    });
  });

  test("one of three watches ending ends the others, and the list is read again before they start over", async () => {
    const mounted = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(mounted, 3);
    expect(mounted.watches).toHaveLength(3);
    const lists = mounted.live.mock.calls.length;
    mounted.watches[0].resolve("end");
    await waitFor(() => mounted.watches.slice(1).every(watch => watch.signal.aborted));
    expect(mounted.watches.slice(1).every(watch => watch.signal.aborted)).toBe(true);
    for (const watch of mounted.watches.slice(1)) watch.resolve("end");
    await waitFor(() => mounted.watches.length >= 6);
    await idle(mounted);
    expect(mounted.live.mock.calls.length).toBe(lists + 1);
    expect(mounted.watches).toHaveLength(6);
  });

  test("one of three watches failing (a reset connection) stops the others too, and their late events change nothing", async () => {
    const mounted = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(mounted, 3);
    expect(mounted.watches).toHaveLength(3);
    mounted.watches[0].reject(new Error("socket hang up"));
    await waitFor(() => mounted.watches.slice(1).every(watch => watch.signal.aborted));
    expect(mounted.watches.slice(1).every(watch => watch.signal.aborted)).toBe(true);
    // A late event from a stopped watch: the Pod stays.
    mounted.watches[1].onEvent({
      type: "DELETED",
      object: { kind: "Pod", metadata: { name: "app", namespace: "ns" } },
    });
    expect(mounted.openShift.getCommitData(SHA)?.namespaces[0].pods).toHaveLength(1);
    for (const watch of mounted.watches.slice(1)) watch.resolve("end");
    await waitFor(() => mounted.watches.length >= 6);
    await idle(mounted);
    // One new session: three watches more, not six.
    expect(mounted.watches).toHaveLength(6);
  });

  test("one of three watches refused is said at once; the others go on, and it is not asked again", async () => {
    const mounted = mountOpenShift(false, true, { watchKinds: ["Pod", "Deployment", "DeploymentConfig"] });
    await started(mounted, 3);
    expect(mounted.watches).toHaveLength(3);
    mounted.watches[1].resolve("forbidden");
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "warning");
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "warning",
      message: OPENSHIFT_BANNER.watchDenied,
    });
    expect([mounted.watches[0], mounted.watches[2]].some(watch => watch.signal.aborted)).toBe(false);
    // Another one ends: the list is read again, the refused watch stays out and its warning stays.
    mounted.watches[0].resolve("end");
    mounted.watches[2].resolve("end");
    await waitFor(() => mounted.watches.length >= 5);
    await idle(mounted);
    expect(mounted.watches).toHaveLength(5);
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "warning",
      message: OPENSHIFT_BANNER.watchDenied,
    });
  });

  test("a build inventory that succeeds after the watches were denied keeps the watch warning", async () => {
    const mounted = mountOpenShift();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    mounted.inventory.mockImplementationOnce(async () => {
      await gate;
      return fine;
    });
    await waitFor(() => mounted.watches.length > 0);
    expect(mounted.watches.length).toBeGreaterThan(0);
    // The cluster lists but does not watch, while the first inventory is still out.
    for (const watch of mounted.watches) watch.resolve("forbidden");
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "warning");
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "warning",
      message: OPENSHIFT_BANNER.watchDenied,
    });
    release();
    await idle(mounted);
    // The watches stay stopped, so the data can go stale: the warning must stay until a reload.
    expect(mounted.state.providerStatusFor("openshift")).toEqual({
      kind: "warning",
      message: OPENSHIFT_BANNER.watchDenied,
    });
  });

  test("a Reload that the queue merges into a waiting first fetch still restarts the stopped live list", async () => {
    const mounted = mountOpenShift();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    mounted.inventory.mockImplementationOnce(async () => {
      await gate;
      return fine;
    });
    await waitFor(() => mounted.watches.length > 0);
    // Leave and come back while the first inventory is out: the view entry queues another first fetch, and the
    // live list it restarts answers 401.
    mounted.live.mockResolvedValueOnce(expiredList);
    mounted.actions.setActiveProviderView("git");
    mounted.actions.setActiveProviderView("openshift");
    await waitFor(() => mounted.state.providerStatusFor("openshift").kind === "error");
    expect(mounted.state.providerStatusFor("openshift").kind).toBe("error");
    const liveCalls = mounted.live.mock.calls.length;
    const reload = mounted.openShift.fetchCommitDataForSHA(SHA, true);
    release();
    await reload;
    await idle(mounted);
    expect(mounted.live.mock.calls.length).toBeGreaterThan(liveCalls);
    expect(mounted.openShift.liveAge()).toBe("live");
  });
});

describe("OpenShift object refresh", () => {
  test("a forced object load asks the API instead of returning the embedded snapshot", async () => {
    const mounted = mountOpenShift();
    await started(mounted);
    const fetchObject = spyOn(api, "fetchOpenShiftObject").mockResolvedValue({ fresh: true });
    cleanup.push(() => fetchObject.mockRestore());
    const resource = { ...pod, object: { old: true } };
    expect(await mounted.openShift.loadResourceObject(resource)).toEqual({ old: true });
    expect(fetchObject).not.toHaveBeenCalled();
    expect(await mounted.openShift.loadResourceObject(resource, true)).toEqual({ fresh: true });
    expect(fetchObject).toHaveBeenCalledTimes(1);
  });

  test("a pod replaced under its name is not shown as the one opened: the refresh says it was replaced", async () => {
    const mounted = mountOpenShift();
    await started(mounted);
    const fetchObject = spyOn(api, "fetchOpenShiftObject").mockResolvedValue({ metadata: { name: "app", uid: "new" } });
    cleanup.push(() => fetchObject.mockRestore());
    await expect(mounted.openShift.loadResourceObject({ ...pod, uid: "old" }, true)).rejects.toThrow(
      OPENSHIFT_BANNER.replaced("Pod", "app"),
    );
    expect(await mounted.openShift.loadResourceObject({ ...pod, uid: "new" }, true)).toEqual({
      metadata: { name: "app", uid: "new" },
    });
  });
});

describe("selectOpenShiftCandidateSHAs", () => {
  test("keeps only annotated SHAs that sit in the graph window", () => {
    const graph = ["aa".repeat(20), "bb".repeat(20), "cc".repeat(20)];
    const annotated = ["BB".repeat(20), "dd".repeat(20)];
    expect([...selectOpenShiftCandidateSHAs(graph, annotated)]).toEqual(["bb".repeat(20)]);
  });

  test("includes a selected annotated SHA outside the window", () => {
    const selected = "dd".repeat(20);
    const out = selectOpenShiftCandidateSHAs(["aa".repeat(20)], ["dd".repeat(20)], selected);
    expect(out.has(selected)).toBe(true);
  });

  test("ignores a selected SHA with no OpenShift build", () => {
    expect(selectOpenShiftCandidateSHAs(["aa".repeat(20)], [], "dd".repeat(20)).size).toBe(0);
  });
});

describe("commitHasDigestSeed", () => {
  test("is false when only a tag ref exists", () => {
    expect(
      commitHasDigestSeed({
        sha: SHA,
        liveFetched: false,
        namespaces: [
          {
            namespace: "ns",
            builds: [{ ...build, imageRefs: ["image-registry/ns/app:latest"] }],
            imageStreamTags: [],
            deployments: [],
            deploymentConfigs: [],
            pods: [],
          },
        ],
      }),
    ).toBe(false);
  });

  test("is true when an IST carries a digest", () => {
    expect(
      commitHasDigestSeed({
        sha: SHA,
        liveFetched: false,
        namespaces: [
          {
            namespace: "ns",
            builds: [build],
            imageStreamTags: [
              { ...build, kind: "ImageStreamTag", id: "ImageStreamTag:ns:app:latest", name: "app:latest" },
            ],
            deployments: [],
            deploymentConfigs: [],
            pods: [],
          },
        ],
      }),
    ).toBe(true);
  });
});

describe("OpenShift commit merge", () => {
  test("hydrates cached builds and keeps the API object", () => {
    const object = { kind: "Build", metadata: { name: build.name } };
    const data = commitDataFromCacheEntry({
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
    expect(data.namespaces[0].builds[0].kind).toBe("Build");
    expect(data.namespaces[0].builds[0].object).toEqual(object);
    expect(data.namespaces[0].pods).toEqual([]);
  });

  test("keeps cached builds and overlays live pods", () => {
    const cached: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    };
    const live: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "ns",
          builds: [],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [pod],
        },
      ],
    };
    const merged = mergeLiveIntoCommit(cached, live, SHA);
    expect(merged.namespaces[0].builds).toEqual([build]);
    expect(merged.namespaces[0].pods).toEqual([pod]);
  });

  test("unions cache-only builds with live builds", () => {
    const older: OpenShiftResource = { ...build, id: "Build:ns:app-0", name: "app-0" };
    const cached: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: false,
      namespaces: [
        {
          namespace: "ns",
          builds: [older],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    };
    const live: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: false,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    };
    const merged = mergeLiveIntoCommit(live, cached, SHA);
    expect(merged.namespaces[0].builds.map(item => item.id).sort()).toEqual([older.id, build.id].sort());
  });

  test("drops ImageStreamTags when a live overlay has none", () => {
    const ist: OpenShiftResource = {
      ...build,
      kind: "ImageStreamTag",
      id: "ImageStreamTag:ns:app:latest",
      name: "app:latest",
    };
    const cached: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: false,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [ist],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    };
    const live: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "ns",
          builds: [],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [pod],
        },
      ],
    };
    const merged = mergeLiveIntoCommit(cached, live, SHA, true);
    expect(merged.namespaces[0].imageStreamTags).toEqual([]);
    expect(merged.namespaces[0].builds).toEqual([build]);
    expect(merged.namespaces[0].pods).toEqual([pod]);
  });

  test("keeps seed ImageStreamTags when overlay is not a live fetch", () => {
    const ist: OpenShiftResource = {
      ...build,
      kind: "ImageStreamTag",
      id: "ImageStreamTag:ns:app:latest",
      name: "app:latest",
    };
    const seeds: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: false,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [ist],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    };
    const previous: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [pod],
        },
      ],
    };
    expect(mergeLiveIntoCommit(seeds, previous, SHA).namespaces[0].imageStreamTags).toEqual([ist]);
  });

  test("clears live pods and deploys when a later live overlay omits that SHA", () => {
    const cached: OpenShiftCommitData = {
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "ns",
          builds: [build],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [pod],
        },
      ],
    };
    const merged = mergeLiveIntoCommit(cached, undefined, SHA, true);
    expect(merged.namespaces[0].builds).toEqual([build]);
    expect(merged.namespaces[0].pods).toEqual([]);
    expect(merged.namespaces[0].deployments).toEqual([]);
  });

  test("build snapshot stays not liveFetched until live merge", () => {
    const cached = commitDataFromCacheEntry({
      sha: SHA,
      builds: [
        {
          id: build.id,
          name: build.name,
          namespace: build.namespace,
          status: "pass",
          imageRefs: build.imageRefs,
          commitSha: SHA,
        },
      ],
    });
    expect(cached.liveFetched).toBe(false);
    expect(mergeLiveIntoCommit(cached, undefined, SHA).liveFetched).toBe(false);
    expect(mergeLiveIntoCommit(cached, undefined, SHA, true).liveFetched).toBe(true);
  });
});

describe("OpenShift live list on the dashboard", () => {
  test("the dashboard keeps the live list, so its details show the deployments and pods; another view stops it", async () => {
    const mounted = mountOpenShift();
    mounted.actions.setActiveProviderView("git");
    mounted.actions.setActiveProviderView("dashboard");
    await waitFor(() => mounted.live.mock.calls.length > 0);
    expect(mounted.live).toHaveBeenCalled();
    await waitFor(() => mounted.openShift.getCommitData(SHA)?.namespaces[0]?.pods.length);
    expect(mounted.openShift.getCommitData(SHA)?.namespaces[0]?.pods.map(resource => resource.name)).toEqual(["app"]);

    // To the OpenShift view: the same session goes on (no second list).
    const lists = mounted.live.mock.calls.length;
    mounted.actions.setActiveProviderView("openshift");
    await pause(20);
    expect(mounted.live.mock.calls.length).toBe(lists);
    // Another view: the watches stop.
    mounted.actions.setActiveProviderView("git");
    await waitFor(() => mounted.watches.every(watch => watch.signal.aborted));
    expect(mounted.watches.every(watch => watch.signal.aborted)).toBe(true);
  });
});

describe("OpenShift build list once the repository loads", () => {
  test("one fetch, also when the dashboard opens while the list the Git view started is still fetching", async () => {
    let release!: () => void;
    const inventoryGate = new Promise<void>(resolve => {
      release = resolve;
    });
    const mounted = mountOpenShift(true, true, { inventoryGate });
    mounted.actions.setActiveProviderView("git");
    mounted.setSuspended(false);
    await waitFor(() => mounted.inventory.mock.calls.length > 0);
    expect(mounted.inventory).toHaveBeenCalledTimes(1);
    mounted.actions.setActiveProviderView("dashboard");
    release();
    await idle(mounted);
    expect(mounted.inventory).toHaveBeenCalledTimes(1);
    expect(mounted.cachePeek).toHaveBeenCalledTimes(1);
  });
});
