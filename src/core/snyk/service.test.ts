/** The Snyk service without Solid: the app is a plain object, the scanner and the cache are fakes. */
import { expect, mock, test } from "bun:test";
import { type GraphRow, UNCOMMITTED_HASH } from "../git/types";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
import { createSnykService, type SnykServicePorts } from "./service";
import type { SnykScanResult } from "./types";

const SHA = "c".repeat(40);

function harness(view = "snyk") {
  const app = {
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
    view,
  };
  let finish!: (result: SnykScanResult) => void;
  let fail!: (error: Error) => void;
  const scan = mock(
    () =>
      new Promise<SnykScanResult>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  let finishTree!: (result: SnykScanResult) => void;
  const scanWorkingTree = mock(
    () =>
      new Promise<SnykScanResult>(resolve => {
        finishTree = resolve;
      }),
  );
  const readCache = mock(async () => null);
  const backgroundErrors: ({ sha: string; message: string } | null)[] = [];
  const service = createSnykService({
    app: {
      repoPath: () => "/repo",
      graphRows: () => [] as GraphRow[],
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
      view: () => app.view,
    },
    config: () => ({ enabled: true, tokenEnvVar: "SNYK_TOKEN", autoScanBranches: [], maxCachedScans: 50 }),
    hasToken: () => true,
    scan: scan as unknown as SnykServicePorts["scan"],
    scanWorkingTree: scanWorkingTree as unknown as SnykServicePorts["scanWorkingTree"],
    readCache: readCache as unknown as SnykServicePorts["readCache"],
    onResultsChange: () => {},
    onScanningChange: () => {},
    onWorkChange: () => {},
    onBackgroundError: failed => backgroundErrors.push(failed),
  });
  return {
    app,
    scan,
    scanWorkingTree,
    readCache,
    service,
    backgroundErrors,
    finish: (r: SnykScanResult) => finish(r),
    finishTree: (r: SnykScanResult) => finishTree(r),
    fail: (e: Error) => fail(e),
  };
}

const result = (): SnykScanResult => ({
  sha: SHA,
  scannedAt: "2026-03-02T09:00:00Z",
  includesDev: true,
  dependencyProjects: [],
  counts: { critical: 1, high: 0, medium: 0, low: 0 },
  findings: [],
});

test("a second request for the same commit waits for the first scan, and its result shows", async () => {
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
});

test("a scan that fails while another view shows keeps its error until that commit scans", async () => {
  const h = harness("git");
  const failed = h.service.scanCommit(SHA);
  await Promise.resolve();
  h.fail(new Error("Snyk failed"));
  expect(await failed).toBeNull();
  expect(h.backgroundErrors.at(-1)).toEqual({ sha: SHA, message: "Snyk failed" });
  const again = h.service.scanCommit(SHA);
  await Promise.resolve();
  h.finish(result());
  await again;
  expect(h.backgroundErrors.at(-1)).toBeNull();
});

test("a commit that isn't a full hash is refused without scanning", async () => {
  const h = harness();
  expect(await h.service.scanCommit("abc123")).toBeNull();
  expect(h.scan).not.toHaveBeenCalled();
  expect(h.app.status.kind).toBe("error");
});

test("the uncommitted node scans the working tree: its own scan, never the cache, and its result is the node's", async () => {
  const h = harness();
  const scanned = h.service.scanCommit(UNCOMMITTED_HASH);
  expect(h.service.isScanning(UNCOMMITTED_HASH)).toBe(true);
  await Promise.resolve();
  expect(h.scan).not.toHaveBeenCalled();
  expect(h.scanWorkingTree).toHaveBeenCalledTimes(1);
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  expect((await scanned)?.sha).toBe(UNCOMMITTED_HASH);
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(1);
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(true);
  // A rescan replaces it whatever it found; the graph never reads a cached one for it.
  const again = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await Promise.resolve();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH, counts: { critical: 0, high: 0, medium: 0, low: 0 } });
  await again;
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(0);
  h.service.readGraphScans("/repo", [UNCOMMITTED_HASH]);
  await h.service.readCachedScan(UNCOMMITTED_HASH);
  await Promise.resolve();
  expect(h.readCache).not.toHaveBeenCalled();
});

test("a change to the working tree's dependencies drops its scan, and a scan that was running when they changed", async () => {
  const h = harness();
  const first = h.service.scanCommit(UNCOMMITTED_HASH);
  await Promise.resolve();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  await first;
  h.service.workingTreeChanged();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(false);

  const running = h.service.scanCommit(UNCOMMITTED_HASH);
  await Promise.resolve();
  h.service.workingTreeChanged();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  await running;
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.service.isScanning(UNCOMMITTED_HASH)).toBe(false);
});
