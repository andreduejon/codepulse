import { expect, mock, test } from "bun:test";
import { deferred, makeServiceHarness, makeSnykScan } from "../../testing/fixtures";
import { fixedTokens } from "../../testing/tokens";
import { UNCOMMITTED_HASH } from "../git/types";
import { ProviderAuthError } from "../provider-failure";
import { SNYK_BANNER } from "./banner";
import { createSnykService, type SnykServicePorts } from "./service";
import type { SnykScanResult } from "./types";

const SHA = "c".repeat(40);
const result = (overrides: Partial<SnykScanResult> = {}): SnykScanResult =>
  makeSnykScan({
    sha: SHA,
    scannedAt: "2026-03-02T09:00:00Z",
    findings: [],
    counts: { critical: 1, high: 0, medium: 0, low: 0 },
    ...overrides,
  });
const settleSoon = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function harness(view = "snyk", tokens = fixedTokens()) {
  const { app, appPort } = makeServiceHarness("snyk", []);
  let current = deferred<SnykScanResult>();
  let currentTree = deferred<SnykScanResult>();
  const scan = mock(() => {
    current = deferred<SnykScanResult>();
    return current.promise;
  });
  const scanWorkingTree = mock(() => {
    currentTree = deferred<SnykScanResult>();
    return currentTree.promise;
  });
  const readCache = mock(async () => null);
  const tree = { dependencies: "a" };
  const backgroundErrors: ({ sha: string; message: string } | null)[] = [];
  const service = createSnykService({
    app: { ...appPort, view: () => view },
    config: () => ({
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      maxCachedScans: 50,
      staleAfterDays: 7,
    }),
    token: tokens,
    scan: scan as unknown as SnykServicePorts["scan"],
    scanWorkingTree: scanWorkingTree as unknown as SnykServicePorts["scanWorkingTree"],
    workingTreeFingerprint: async () => tree.dependencies,
    readCache: readCache as unknown as SnykServicePorts["readCache"],
    onResultsChange: () => {},
    onScanningChange: () => {},
    onWorkChange: () => {},
    onBackgroundError: f => backgroundErrors.push(f),
  });
  return {
    app,
    scan,
    scanWorkingTree,
    readCache,
    tree,
    service,
    backgroundErrors,
    tokens,
    finish: (r: SnykScanResult) => current.resolve(r),
    finishTree: (r: SnykScanResult) => currentTree.resolve(r),
    fail: (e: Error) => current.reject(e),
  };
}

test("deduplicates concurrent scans, refuses short hashes, and reports auth refusal/background errors", async () => {
  const h = harness();
  const first = h.service.scanCommit(SHA);
  const second = h.service.scanCommit(SHA.toUpperCase());
  expect(h.service.isScanning(SHA)).toBe(true);
  expect(h.app.status.kind).toBe("loading");
  await Promise.resolve();
  h.finish(result());
  expect(await first).toEqual(await second);
  expect(h.scan).toHaveBeenCalledTimes(1);
  expect(h.service.getCommitData(SHA)?.sha).toBe(SHA);
  expect(h.app.badges.has(SHA)).toBe(true);
  expect(h.service.isScanning(SHA)).toBe(false);
  expect(h.app.status.kind).toBe("idle");

  expect(await h.service.scanCommit("abc123")).toBeNull();
  expect(h.scan).toHaveBeenCalledTimes(1);
  expect(h.app.status.kind).toBe("error");

  const auth = harness();
  const req = auth.service.scanCommit(SHA);
  expect(auth.tokens.retries).toHaveLength(1);
  await Promise.resolve();
  auth.fail(new ProviderAuthError(SNYK_BANNER.authFailed));
  expect(await req).toBeNull();
  expect(auth.app.status).toEqual({ kind: "error", message: SNYK_BANNER.authFailed });
  expect(auth.tokens.refusals).toHaveLength(1);

  const bg = harness("git");
  const failed = bg.service.scanCommit(SHA);
  await Promise.resolve();
  bg.fail(new Error("Snyk failed"));
  expect(await failed).toBeNull();
  expect(bg.backgroundErrors.at(-1)).toEqual({ sha: SHA, message: "Snyk failed" });
  const again = bg.service.scanCommit(SHA);
  await Promise.resolve();
  bg.finish(result());
  await again;
  expect(bg.backgroundErrors.at(-1)).toBeNull();
});

test("working tree scans bypass cache, detect mid-scan/post-scan dependency changes, and snapshot at start time", async () => {
  const h = harness();
  const s1 = h.service.scanCommit(UNCOMMITTED_HASH);
  expect(h.service.isScanning(UNCOMMITTED_HASH)).toBe(true);
  await settleSoon();
  expect(h.scan).not.toHaveBeenCalled();
  expect(h.scanWorkingTree).toHaveBeenCalledTimes(1);
  h.finishTree(result({ sha: UNCOMMITTED_HASH }));
  expect((await s1)?.sha).toBe(UNCOMMITTED_HASH);
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(1);
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(true);
  await h.service.checkWorkingTree();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).not.toBeNull();

  const rescan = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await settleSoon();
  h.finishTree(result({ sha: UNCOMMITTED_HASH, counts: { critical: 0, high: 0, medium: 0, low: 0 } }));
  await rescan;
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(0);
  h.service.readGraphScans("/repo", [UNCOMMITTED_HASH]);
  await h.service.readCachedScan(UNCOMMITTED_HASH);
  await settleSoon();
  expect(h.readCache).not.toHaveBeenCalled();

  // Mid-scan change drops both old and new scan with warning
  const mid = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await settleSoon();
  h.tree.dependencies = "b";
  h.finishTree(result({ sha: UNCOMMITTED_HASH }));
  expect(await mid).toBeNull();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(false);
  expect(h.service.isScanning(UNCOMMITTED_HASH)).toBe(false);
  expect(h.app.status).toEqual({ kind: "warning", message: SNYK_BANNER.workingTreeChanged });

  // Queued behind another scan snapshots dependencies when it starts; later change drops it on checkWorkingTree
  const c = h.service.scanCommit(SHA);
  const q = h.service.scanCommit(UNCOMMITTED_HASH);
  h.tree.dependencies = "c";
  await settleSoon();
  h.finish(result());
  await c;
  await settleSoon();
  h.finishTree(result({ sha: UNCOMMITTED_HASH }));
  expect((await q)?.sha).toBe(UNCOMMITTED_HASH);
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).not.toBeNull();
  h.tree.dependencies = "d";
  await h.service.checkWorkingTree();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(false);
});
