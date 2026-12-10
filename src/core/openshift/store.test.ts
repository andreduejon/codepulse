import { expect, test } from "bun:test";
import type { OpenShiftCachedBuild, OpenShiftCacheEntry } from "./merge";
import { createOpenShiftStore } from "./store";
import type { OpenShiftCommitData, OpenShiftInventoryResult, OpenShiftResource } from "./types";
import type { OpenShiftWarning } from "./warnings";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

const cachedBuild = (sha: string, name: string): OpenShiftCachedBuild => ({
  id: `Build/${name}`,
  name,
  namespace: "ns",
  status: "pass",
  imageRefs: [],
  commitSha: sha,
});
const entry = (sha: string, extra: Partial<OpenShiftCacheEntry> = {}): OpenShiftCacheEntry => ({
  sha,
  builds: [cachedBuild(sha, `app-${sha[0]}`)],
  ...extra,
});
const build = (sha: string, name: string): OpenShiftResource => ({
  id: `Build/${name}`,
  kind: "Build",
  namespace: "ns",
  name,
  status: "pass",
  imageRefs: [],
  commitSha: sha,
});
const commit = (sha: string, builds: OpenShiftResource[]): OpenShiftCommitData => ({
  sha,
  liveFetched: false,
  namespaces: [{ namespace: "ns", builds, imageStreamTags: [], deployments: [], deploymentConfigs: [], pods: [] }],
});
const inventory = (data: [string, OpenShiftCommitData][], failures: OpenShiftInventoryResult["failures"] = []) =>
  ({ data: new Map(data), error: null, failures, successfulRequests: 1 }) as OpenShiftInventoryResult;
const warning = (id: string, name: string, extra: Partial<OpenShiftWarning> = {}): OpenShiftWarning => ({
  id,
  namespace: "ns",
  kind: "Build",
  name,
  reason: "Failed",
  message: "it failed",
  count: 1,
  firstSeen: null,
  lastSeen: null,
  ...extra,
});

test("a cached commit outside the window is only shown from the cache, until it is opened", () => {
  const store = createOpenShiftStore();
  expect(store.adoptCached(entry(A), true)).toBe(true);
  expect(store.adoptCached(entry(B), false)).toBe(true);
  expect(store.adoptCached(entry(A), true)).toBe(false);
  expect(store.isShownFromCache(A)).toBe(false);
  expect(store.isShownFromCache(B)).toBe(true);
  expect(store.commit(B.toUpperCase())?.namespaces[0].builds.map(b => b.name)).toEqual(["app-b"]);
  store.useCommit(B);
  expect(store.isShownFromCache(B)).toBe(false);
});

test("a build list: seeds, candidates, and only commits in the window, candidates, seeds or the cache kept", () => {
  const store = createOpenShiftStore();
  store.noteCached([C]);
  store.adoptCached(entry(C), false);
  store.adoptCached(entry(B), true);
  store.noteCached([C]);
  const result = inventory([[A, commit(A, [build(A, "app-a")])]]);
  store.takeSeeds(result.data);
  const candidates = store.candidates([A]);
  expect([...candidates]).toEqual([A]);
  // B left the window and isn't cached any more: let go. C is cached: kept.
  store.settleBuildList({ candidates, allowed: new Set([A]), asked: [A], failures: [] });
  expect(store.commitShas().sort()).toEqual([A, C]);
  expect(store.commit(A)?.namespaces[0].builds.map(b => b.name)).toEqual(["app-a"]);
});

test("a build the list no longer has is marked pruned, unless its namespace failed to answer", () => {
  const listedOnce = (target: ReturnType<typeof createOpenShiftStore>) => {
    target.takeSeeds(new Map([[A, commit(A, [build(A, "app-a")])]]));
    target.adoptCommit(A);
    target.takeSeeds(new Map());
  };
  const store = createOpenShiftStore();
  listedOnce(store);
  store.settleBuildList({ candidates: new Set(), allowed: new Set([A]), asked: [A], failures: [] });
  const pruned = store.commit(A)?.namespaces[0].builds[0];
  expect(pruned?.cacheOnly).toBe(true);

  const kept = createOpenShiftStore();
  listedOnce(kept);
  kept.settleBuildList({
    candidates: new Set(),
    allowed: new Set([A]),
    asked: [A],
    failures: [{ namespace: "ns", kind: "Build", error: "timeout" }] as OpenShiftInventoryResult["failures"],
  });
  expect(kept.commit(A)?.namespaces[0].builds[0]?.cacheOnly).toBeFalsy();
});

test("what a build list may save: the window's and the held commits, never one only shown from the cache", () => {
  const store = createOpenShiftStore();
  store.adoptCached(entry(B), true);
  store.adoptCached(entry(C), false);
  const data = new Map([
    [A, commit(A, [])],
    [B, commit(B, [])],
    [C, commit(C, [])],
  ]);
  expect([...store.eligible(data, new Set([A])).keys()]).toEqual([A, B]);
  // No window yet: what it lists, without the one only shown.
  expect([...store.eligible(new Map([[C, commit(C, [])]]), new Set()).keys()]).toEqual([]);
});

test("a commit the build list has is adopted on demand; the live list marks the commits asked about", () => {
  const store = createOpenShiftStore();
  expect(store.adoptCommit(A)).toBe(false);
  store.takeSeeds(new Map([[A, commit(A, [build(A, "app-a")])]]));
  expect(store.adoptCommit(A.toUpperCase())).toBe(true);
  store.applyLive({
    resources: [],
    controllers: [],
    failures: [],
    successfulRequests: 1,
    error: null,
    resourceVersions: new Map(),
  });
  expect(store.queriedSHAs.has(A)).toBe(true);
  expect(store.commit(A)?.liveFetched).toBe(true);
});

test("warnings: linked to their commit, saved once, cached when the namespace's list lacks them", () => {
  const store = createOpenShiftStore();
  store.takeSeeds(new Map([[A, commit(A, [build(A, "app-a")])]]));
  store.adoptCommit(A);
  const failed = warning("w1", "app-a");
  store.applyWarningList(["ns"], { warnings: [failed], denied: [], failed: [] });
  expect(store.attachWarnings()).toEqual({ used: [A], shown: [] });
  expect(store.attachWarnings()).toEqual({ used: [], shown: [] });
  expect(store.commit(A)?.warnings).toEqual([failed]);
  expect(store.heldOf(A).warnings).toEqual([failed]);
  expect(store.warningIsCached(failed)).toBe(false);
  expect(store.warningsAboutResource(build(A, "app-a"))).toEqual([failed]);

  // The next list hasn't it: OpenShift deleted it, only the cache has it. The commit keeps it.
  store.applyWarningList(["ns"], { warnings: [], denied: [], failed: [] });
  store.attachWarnings();
  expect(store.warningIsCached(failed)).toBe(true);
  expect(store.commit(A)?.warnings).toEqual([failed]);
});

test("a namespace that didn't answer keeps what it listed, and says so", () => {
  const store = createOpenShiftStore();
  const failed = warning("w1", "app-a");
  store.applyWarningList(["ns"], { warnings: [failed], denied: [], failed: [] });
  store.applyWarningList(["ns"], { warnings: [], denied: ["ns"], failed: [] });
  expect(store.warningsDenied()).toEqual(["ns"]);
  expect(store.warningIsCached(failed)).toBe(false);
  store.takeSeeds(new Map([[A, commit(A, [build(A, "app-a")])]]));
  store.adoptCommit(A);
  store.attachWarnings();
  expect(store.commit(A)?.warnings).toEqual([failed]);
});

test("held entries, badges and clear", () => {
  const store = createOpenShiftStore();
  store.adoptCached(entry(A), true);
  expect(store.heldEntries()).toEqual([{ sha: A, builds: [expect.objectContaining({ name: "app-a" })], warnings: [] }]);
  expect(store.badges(["ns"]).has(A)).toBe(true);
  store.clear();
  expect(store.commitShas()).toEqual([]);
  expect(store.listed()).toBeNull();
  expect(store.badges(["ns"]).size).toBe(0);
});
