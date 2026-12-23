/** The Snyk service without Solid: the app is a plain object, the scanner and the cache are fakes. */

import { describe, expect, mock, test } from "bun:test";
import { fixedTokens } from "../../testing/tokens";
import { eventually, settle } from "../../testing/wait";
import { type GraphRow, UNCOMMITTED_HASH } from "../git/types";
import { ProviderAuthError, ProviderError } from "../provider-failure";
import type { GraphBadge } from "../provider-model";
import type { ProviderStatus } from "../provider-status";
import { SNYK_BANNER } from "./banner";
import type { TagCommit } from "./scan-targets";
import { createSnykService, type SnykServicePorts, type SnykSettings } from "./service";
import { type SnykScanOptions, type SnykScanResult, type SnykScanSummary, summarizeSnykScan } from "./types";

const SHA = "c".repeat(40);

function harness(
  view = "snyk",
  tokens = fixedTokens(),
  options: { config?: Partial<SnykSettings>; now?: () => number } = {},
) {
  const app = {
    status: { kind: "idle" } as ProviderStatus,
    badges: new Map<string, GraphBadge>(),
    view,
    /** How often the badges were set. */
    publishes: 0,
  };
  /** Ends the scan on its way: Snyk ran (it asked for the token), or with `fromCache` the cache answered. */
  let finish!: (result: SnykScanResult, answer?: { fromCache: true }) => void;
  let fail!: (error: Error) => void;
  const scan = mock(
    (options: SnykScanOptions) =>
      new Promise<SnykScanResult>((resolve, reject) => {
        finish = (result, answer) => {
          if (!answer?.fromCache) void options.token?.().catch(() => {});
          resolve(result);
        };
        fail = reject;
      }),
  );
  let finishTree!: (result: SnykScanResult) => void;
  const scanWorkingTree = mock(
    (options: Pick<SnykScanOptions, "token">) =>
      new Promise<SnykScanResult>(resolve => {
        finishTree = result => {
          void options.token?.().catch(() => {});
          resolve(result);
        };
      }),
  );
  const readCache = mock(async () => null);
  const readSummaries = mock(async (): Promise<SnykScanSummary[]> => []);
  const latestTag = mock(async (_repoPath: string, _sha: string): Promise<TagCommit | null> => null);
  /** The working tree's dependencies as the fake fingerprint reads them now. */
  const tree: { dependencies: string; reading?: Promise<string> } = { dependencies: "a" };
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
        app.publishes++;
      },
      noteSuccess: () => {},
      suspended: () => false,
      view: () => app.view,
    },
    config: () => ({
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: 50,
      staleAfterDays: 7,
      rescanStale: true,
      ...options.config,
    }),
    token: tokens,
    withheld: () => ["GITHUB_TOKEN", "JENKINS_TOKEN"],
    scan: scan as unknown as SnykServicePorts["scan"],
    scanWorkingTree: scanWorkingTree as unknown as SnykServicePorts["scanWorkingTree"],
    workingTreeFingerprint: async () => (tree.reading ? await tree.reading : tree.dependencies),
    readSummaries,
    readCache: readCache as unknown as SnykServicePorts["readCache"],
    latestTag,
    onResultsChange: () => {},
    onScanningChange: () => {},
    onWorkChange: () => {},
    onBackgroundError: failed => backgroundErrors.push(failed),
    now: options.now,
  });
  return {
    app,
    scan,
    scanWorkingTree,
    readCache,
    readSummaries,
    latestTag,
    tree,
    service,
    backgroundErrors,
    tokens,
    finish: (r: SnykScanResult, answer?: { fromCache: true }) => finish(r, answer),
    finishTree: (r: SnykScanResult) => finishTree(r),
    fail: (e: Error) => fail(e),
  };
}

/** Lets the queue's awaits (the fingerprint, then the scan) run. */
const settleSoon = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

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
  // Its tools run without the providers' token variables.
  expect((h.scan.mock.calls[0] as unknown[])[0]).toMatchObject({ withheld: ["GITHUB_TOKEN", "JENKINS_TOKEN"] });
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

test("a scan that fails in sight keeps its error after the scans queued behind it, until that commit scans", async () => {
  const h = harness();
  const other = "b".repeat(40);
  const failed = h.service.scanCommit(SHA);
  const next = h.service.scanCommit(other);
  await settleSoon();
  h.fail(new Error("Snyk could not resolve any project."));
  expect(await failed).toBeNull();
  await settleSoon();
  expect(h.app.status.kind).toBe("loading");
  h.finish({ ...result(), sha: other });
  await next;
  expect(h.app.status).toMatchObject({ kind: "error", message: "Snyk could not resolve any project." });
  const again = h.service.scanCommit(SHA);
  await settleSoon();
  h.finish(result());
  await again;
  expect(h.app.status.kind).toBe("idle");
});

test("Snyk refusing the token forgets a command's token, and a scan asked for runs a failed command again", async () => {
  const h = harness();
  const scanned = h.service.scanCommit(SHA);
  // Asked for: a command that gave no token runs again (signed in since).
  expect(h.tokens.retries).toHaveLength(1);
  await Promise.resolve();
  h.fail(new ProviderAuthError(SNYK_BANNER.authFailed));
  expect(await scanned).toBeNull();
  expect(h.app.status).toEqual({ kind: "error", message: SNYK_BANNER.authFailed });
  expect(h.tokens.refusals).toHaveLength(1);
});

test("Snyk's tool missing is said for every commit until a scan runs again, and a new repository forgets it", async () => {
  const h = harness();
  expect(h.service.toolMissing()).toBe(false);
  const failed = h.service.scanCommit(SHA);
  await Promise.resolve();
  h.fail(new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool"));
  expect(await failed).toBeNull();
  expect(h.service.toolMissing()).toBe(true);
  // Installed since: the next scan that runs says it is there again.
  const again = h.service.scanCommit(SHA);
  await settleSoon();
  h.finish(result());
  await again;
  expect(h.service.toolMissing()).toBe(false);
  const third = h.service.scanCommit(SHA, true);
  await settleSoon();
  h.fail(new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool"));
  await third;
  expect(h.service.toolMissing()).toBe(true);
  h.service.resetForIdentityChange();
  expect(h.service.toolMissing()).toBe(false);
});

test("a partial rescan says Snyk's tool is there again: it ran, though it kept the complete scan", async () => {
  const h = harness();
  const other = "b".repeat(40);
  const failed = h.service.scanCommit(other);
  await Promise.resolve();
  h.fail(new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool"));
  await failed;
  expect(h.service.toolMissing()).toBe(true);
  const partial = h.service.scanCommit(SHA, true);
  await settleSoon();
  h.fail(new ProviderError("Kept the complete scan.", "partial"));
  await partial;
  expect(h.service.toolMissing()).toBe(false);
});

test("a scan the cache answers for a commit it already had says nothing of Snyk's tool", async () => {
  const h = harness();
  h.readSummaries.mockImplementation(async () => [summarizeSnykScan(result())]);
  h.service.readGraphScans("/repo", [SHA]);
  await eventually(() => expect(h.service.getSummary(SHA)).not.toBeNull());
  const other = "b".repeat(40);
  const failed = h.service.scanCommit(other);
  await Promise.resolve();
  h.fail(new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool"));
  await failed;
  const cached = h.service.scanCommit(SHA);
  await settleSoon();
  h.finish(result(), { fromCache: true });
  await cached;
  expect(h.service.toolMissing()).toBe(true);
});

test("a scan the cache answers for a commit it didn't know says nothing of Snyk's tool either", async () => {
  const h = harness();
  const failed = h.service.scanCommit(SHA);
  await Promise.resolve();
  h.fail(new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool"));
  await failed;
  expect(h.service.toolMissing()).toBe(true);
  // Another window scanned it: the cache answers, Snyk doesn't run.
  const other = "b".repeat(40);
  const cached = h.service.scanCommit(other);
  await settleSoon();
  h.finish({ ...result(), sha: other }, { fromCache: true });
  await cached;
  expect(h.service.getSummary(other)).not.toBeNull();
  expect(h.service.toolMissing()).toBe(true);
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
  await settleSoon();
  expect(h.scan).not.toHaveBeenCalled();
  expect(h.scanWorkingTree).toHaveBeenCalledTimes(1);
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  expect((await scanned)?.sha).toBe(UNCOMMITTED_HASH);
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(1);
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(true);
  // A rescan replaces it whatever it found; the graph never reads a cached one for it.
  const again = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH, counts: { critical: 0, high: 0, medium: 0, low: 0 } });
  await again;
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.counts.critical).toBe(0);
  h.service.readGraphScans("/repo", [UNCOMMITTED_HASH]);
  await h.service.readCachedScan(UNCOMMITTED_HASH);
  await settleSoon();
  expect(h.readCache).not.toHaveBeenCalled();
});

test("a working tree scan whose dependencies changed while it ran is dropped with the one before, and says so", async () => {
  const h = harness();
  const first = h.service.scanCommit(UNCOMMITTED_HASH);
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  await first;
  // A rescan while a manifest changes: neither scan is of the files as they are now.
  const running = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await settleSoon();
  h.tree.dependencies = "b";
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  expect(await running).toBeNull();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(false);
  expect(h.service.isScanning(UNCOMMITTED_HASH)).toBe(false);
  expect(h.app.status).toEqual({ kind: "warning", message: SNYK_BANNER.workingTreeChanged });
});

test("a working tree scan queued behind another is of the dependencies when it starts, not when it was queued", async () => {
  const h = harness();
  const commit = h.service.scanCommit(SHA);
  const queued = h.service.scanCommit(UNCOMMITTED_HASH);
  // Changed while it waits: it snapshots the new files, so its result stands.
  h.tree.dependencies = "b";
  await settleSoon();
  h.finish(result());
  await commit;
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  expect((await queued)?.sha).toBe(UNCOMMITTED_HASH);
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).not.toBeNull();
});

test("the shown working tree scan goes when its dependencies read otherwise, and stays while they read the same", async () => {
  const h = harness();
  const scanned = h.service.scanCommit(UNCOMMITTED_HASH);
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH });
  await scanned;
  await h.service.checkWorkingTree();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).not.toBeNull();
  h.tree.dependencies = "b";
  await h.service.checkWorkingTree();
  expect(h.service.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  expect(h.app.badges.has(UNCOMMITTED_HASH)).toBe(false);
});

test("a working tree check that ends after a newer scan of the working tree leaves that scan", async () => {
  const h = harness();
  const first = h.service.scanCommit(UNCOMMITTED_HASH);
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH, scannedAt: "2026-03-02T09:00:00Z" });
  await first;
  // A slow check reads the dependencies as they were.
  let finishReading!: (value: string) => void;
  h.tree.reading = new Promise(resolve => {
    finishReading = resolve;
  });
  const check = h.service.checkWorkingTree();
  h.tree.reading = undefined;
  // The dependencies change, and a rescan of them shows before that check ends.
  h.tree.dependencies = "b";
  const rescan = h.service.scanCommit(UNCOMMITTED_HASH, true);
  await settleSoon();
  h.finishTree({ ...result(), sha: UNCOMMITTED_HASH, scannedAt: "2026-03-02T10:00:00Z" });
  await rescan;
  finishReading("a");
  await check;
  expect(h.service.getCommitData(UNCOMMITTED_HASH)?.scannedAt).toBe("2026-03-02T10:00:00Z");
});

test("the graph's cached scans show from their summaries, in one read and one publish", async () => {
  const h = harness();
  const shas = Array.from({ length: 40 }, (_, i) => (i + 1).toString(16).padStart(40, "a"));
  // The cache also holds a commit the graph doesn't show: it stays out.
  const other = "f".repeat(40);
  h.readSummaries.mockImplementation(async () => [...shas, other].map(sha => summarizeSnykScan({ ...result(), sha })));
  h.service.readGraphScans("/repo", shas);
  await eventually(() => expect(h.app.badges.size).toBe(40));
  expect(h.readSummaries).toHaveBeenCalledTimes(1);
  expect(h.readCache).not.toHaveBeenCalled();
  expect(h.app.publishes).toBe(1);
  expect(h.app.badges.has(other)).toBe(false);
  // The badge is there, the scan isn't: a tab reads it.
  expect(h.service.getSummary(shas[0] as string)?.counts).toEqual(result().counts);
  expect(h.service.getCommitData(shas[0] as string)).toBeNull();
  // The same commits again read nothing.
  h.service.readGraphScans("/repo", shas);
  expect(h.readSummaries).toHaveBeenCalledTimes(1);
});

test("cached scans not read at startup (the cache busy a moment) are read on the next look at the graph", async () => {
  const h = harness();
  h.readSummaries.mockImplementation(async () => {
    throw new Error("database is locked");
  });
  h.service.readGraphScans("/repo", [SHA]);
  await eventually(() => expect(h.readSummaries).toHaveBeenCalledTimes(1));
  await settleSoon();
  h.readSummaries.mockImplementation(async () => [summarizeSnykScan(result())]);
  h.service.readGraphScans("/repo", [SHA]);
  await eventually(() => expect(h.app.badges.has(SHA)).toBe(true));
});

test("a commit's whole cached scan is read once a tab asks, and one gone from the cache since shows as not scanned", async () => {
  const h = harness();
  const [kept, gone] = ["1".padStart(40, "a"), "2".padStart(40, "a")] as const;
  h.readSummaries.mockImplementation(async () => [kept, gone].map(sha => summarizeSnykScan({ ...result(), sha })));
  h.service.readGraphScans("/repo", [kept, gone]);
  await eventually(() => expect(h.app.badges.size).toBe(2));
  h.readCache.mockImplementation((async (_repo: string, sha: string) =>
    sha === kept ? { ...result(), sha } : null) as never);
  const reading = h.service.readCachedScan(kept);
  expect(h.service.isReading(kept)).toBe(true);
  await reading;
  expect(h.service.isReading(kept)).toBe(false);
  expect(h.service.getCommitData(kept)?.findings).toEqual(result().findings);
  expect(h.readCache).toHaveBeenCalledWith("/repo", kept, { maxCachedScans: 50, touch: false });
  await h.service.readCachedScan(gone);
  expect(h.service.getSummary(gone)).toBeNull();
  expect(h.app.badges.has(gone)).toBe(false);
  expect(h.app.badges.has(kept)).toBe(true);
});

test("of the scans read from the cache to show, only the last few are held whole; an earlier one is read again", async () => {
  const h = harness();
  const shas = Array.from({ length: 12 }, (_, n) => String(n).padStart(40, "a"));
  h.readCache.mockImplementation((async (_repo: string, sha: string) => ({ ...result(), sha })) as never);
  // One scanned here: the cache may not have it, so it is held whatever is shown after.
  const scanned = "f".repeat(40);
  const scanning = h.service.scanCommit(scanned);
  await eventually(() => expect(h.scan).toHaveBeenCalled());
  h.finish({ ...result(), sha: scanned });
  await scanning;
  for (const sha of shas) await h.service.readCachedScan(sha);
  expect(shas.filter(sha => h.service.getCommitData(sha))).toEqual(shas.slice(-4));
  expect(h.service.getCommitData(scanned)?.sha).toBe(scanned);
  // Its badge stays.
  expect(shas.every(sha => h.service.getSummary(sha)?.sha === sha)).toBe(true);
  expect(shas.every(sha => h.app.badges.has(sha))).toBe(true);
  const reads = h.readCache.mock.calls.length;
  await h.service.readCachedScan(shas[0] as string);
  expect(h.readCache.mock.calls.length).toBe(reads + 1);
  expect(h.service.getCommitData(shas[0] as string)?.sha).toBe(shas[0]);
});

describe("Latest tag", () => {
  const TAGGED = "d".repeat(40);
  const NEWER = "e".repeat(40);
  const branches = [{ name: "main", isRemote: false, lastCommitHash: SHA }];
  const scanOf = (sha: string, scannedAt = "2026-12-20T10:00:00.000Z"): SnykScanResult => ({
    sha,
    scannedAt,
    includesDev: true,
    dependencyProjects: [],
    counts: { critical: 0, high: 0, medium: 0, low: 0 },
    findings: [],
  });
  const now = () => Date.parse("2026-12-21T10:00:00.000Z");
  const opened = (config: Partial<SnykSettings> = {}) =>
    harness("snyk", fixedTokens(), { config: { autoScanBranches: ["main"], scanLatestTag: true, ...config }, now });
  const scanned = (h: ReturnType<typeof opened>) => h.scan.mock.calls.map(([call]) => call.sha);

  test("the newest tag on a branch scans after its tip, once, and a new tag when it comes", async () => {
    const h = opened();
    h.latestTag.mockResolvedValue({ name: "v1.0.0", sha: TAGGED });
    h.service.autoScanTips("/repo", branches);
    await settle();
    h.finish(scanOf(SHA));
    await eventually(() => expect(scanned(h)).toEqual([SHA, TAGGED]));
    expect(h.latestTag.mock.calls).toEqual([["/repo", SHA]]);
    h.finish(scanOf(TAGGED));
    await eventually(() => expect(h.service.getCommitData(TAGGED)).not.toBeNull());
    // The branches read again: the same tag, nothing scanned.
    h.service.autoScanTips("/repo", [...branches]);
    await settle();
    expect(h.scan).toHaveBeenCalledTimes(2);
    h.latestTag.mockResolvedValue({ name: "v1.1.0", sha: NEWER });
    h.service.autoScanTips("/repo", [...branches]);
    await eventually(() => expect(scanned(h)).toEqual([SHA, TAGGED, NEWER]));
  });

  test("off, or without a tag, only the tips scan, and off Git isn't asked", async () => {
    const off = opened({ scanLatestTag: false });
    off.service.autoScanTips("/repo", branches);
    await settle();
    expect(off.latestTag).not.toHaveBeenCalled();
    const none = opened();
    none.service.autoScanTips("/repo", branches);
    await settle();
    none.finish(scanOf(SHA));
    await settle();
    expect(scanned(none)).toEqual([SHA]);
  });

  test("a tag's stale scan is scanned again as codepulse opens, and on reload", async () => {
    const time = { now: Date.parse("2026-12-21T10:00:00.000Z") };
    const h = harness("snyk", fixedTokens(), {
      config: { autoScanBranches: ["main"], scanLatestTag: true },
      now: () => time.now,
    });
    h.latestTag.mockResolvedValue({ name: "v1.0.0", sha: TAGGED });
    h.readCache.mockImplementation((async (_repo: string, sha: string) =>
      sha === SHA
        ? scanOf(SHA, new Date(time.now).toISOString())
        : scanOf(TAGGED, "2026-12-01T10:00:00.000Z")) as never);
    h.service.autoScanTips("/repo", branches);
    await eventually(() => expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[TAGGED, true]]));
    h.finish(scanOf(TAGGED, new Date(time.now).toISOString()));
    await settle();
    time.now += 8 * 24 * 60 * 60 * 1000;
    h.readCache.mockImplementation((async (_repo: string, sha: string) => scanOf(sha)) as never);
    h.service.rescanStaleTips("/repo", branches);
    await eventually(() => expect(scanned(h).slice(1)).toEqual([SHA]));
    h.finish(scanOf(SHA, new Date(time.now).toISOString()));
    await eventually(() => expect(scanned(h).slice(1)).toEqual([SHA, TAGGED]));
  });

  test("turned off or read again while Git looks for it, the earlier answer scans nothing", async () => {
    const config = { autoScanBranches: ["main"], scanLatestTag: true };
    const h = harness("snyk", fixedTokens(), { config, now });
    const answers: ((tag: TagCommit | null) => void)[] = [];
    h.latestTag.mockImplementation(() => new Promise(resolve => answers.push(resolve)));
    h.readCache.mockImplementation((async (_repo: string, sha: string) => (sha === SHA ? scanOf(SHA) : null)) as never);
    h.service.autoScanTips("/repo", branches);
    h.service.autoScanTips("/repo", [...branches]);
    answers[1]?.({ name: "v1.1.0", sha: NEWER });
    answers[0]?.({ name: "v1.0.0", sha: TAGGED });
    await eventually(() => expect(scanned(h)).toEqual([NEWER]));
    h.service.autoScanTips("/repo", [...branches]);
    config.scanLatestTag = false;
    answers[2]?.({ name: "v1.0.0", sha: TAGGED });
    await settle();
    expect(scanned(h)).toEqual([NEWER]);
  });

  test("a tag found after the branches show unread again (a repository shown again, a reload) scans nothing", async () => {
    const restored = branches.map(branch => ({ ...branch, restored: true as const }));
    for (const method of ["autoScanTips", "rescanStaleTips"] as const) {
      const h = opened();
      let answer!: (tag: TagCommit) => void;
      h.latestTag.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
      h.readCache.mockImplementation((async (_repo: string, sha: string) =>
        sha === SHA ? scanOf(SHA) : null) as never);
      h.service.autoScanTips("/repo", branches);
      h.service[method]("/repo", restored);
      answer({ name: "v1.0.0", sha: TAGGED });
      await settle();
      expect(scanned(h)).toEqual([]);
      // Git read them: its tag scans.
      h.latestTag.mockResolvedValue({ name: "v1.0.0", sha: TAGGED });
      h.service.autoScanTips("/repo", [...branches]);
      await eventually(() => expect(scanned(h)).toEqual([TAGGED]));
    }
  });

  test("a tag Git can't read scans no tag and keeps the tips, and the next look asks again", async () => {
    const h = opened();
    h.latestTag.mockRejectedValueOnce(new Error("bad object"));
    h.latestTag.mockResolvedValue({ name: "v1.0.0", sha: TAGGED });
    h.service.autoScanTips("/repo", branches);
    await settle();
    h.finish(scanOf(SHA));
    await settle();
    expect(scanned(h)).toEqual([SHA]);
    h.service.autoScanTips("/repo", [...branches]);
    await eventually(() => expect(scanned(h)).toEqual([SHA, TAGGED]));
  });
});

describe("Rescan stale", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const scannedAt = Date.parse(result().scannedAt);
  const branches = [{ name: "main", isRemote: false, lastCommitHash: SHA }];
  /** A repository whose `main` is set to scan, its tip's cached scan `result()`, the clock at `now`. */
  function opened(clock: { now: number }, config: Partial<SnykSettings> = {}) {
    const h = harness("snyk", fixedTokens(), {
      config: { autoScanBranches: ["main"], ...config },
      now: () => clock.now,
    });
    h.readCache.mockImplementation((async () => result()) as never);
    return h;
  }

  test("a configured tip's stale scan is scanned again as codepulse opens, and shows until the new one is in", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[SHA, true]]);
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(result().scannedAt);
    const fresh = new Date(clock.now).toISOString();
    h.finish({ ...result(), scannedAt: fresh });
    await settleSoon();
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(fresh);
    // Fresh, a reload asks nothing: no test of the quota.
    h.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(h.scan).toHaveBeenCalledTimes(1);
    // Stale again a week later: the next reload scans it.
    clock.now += 8 * DAY;
    h.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(h.scan).toHaveBeenCalledTimes(2);
  });

  test("a scan that went stale while codepulse was open is scanned again only on reload", async () => {
    const clock = { now: scannedAt + 6 * DAY };
    const h = opened(clock);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
    clock.now += 2 * DAY;
    // The branches read again (a refresh): no reload, nothing scanned.
    h.service.autoScanTips("/repo", [...branches]);
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
    h.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(h.scan).toHaveBeenCalledTimes(1);
  });

  test("a rescan that failed isn't asked again on the next reload", async () => {
    const h = opened({ now: scannedAt + 8 * DAY });
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    h.fail(new Error("Snyk said no."));
    await settleSoon();
    h.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(h.scan).toHaveBeenCalledTimes(1);
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(result().scannedAt);
  });

  test("with Rescan stale off, or on a branch that isn't set to scan, a stale scan is only marked", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const off = opened(clock, { rescanStale: false });
    off.service.autoScanTips("/repo", branches);
    await settleSoon();
    off.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(off.scan).not.toHaveBeenCalled();
    const other = opened(clock);
    other.service.autoScanTips("/repo", [{ name: "feature", isRemote: false, lastCommitHash: SHA }]);
    await settleSoon();
    other.service.rescanStaleTips("/repo", [{ name: "feature", isRemote: false, lastCommitHash: SHA }]);
    await settleSoon();
    expect(other.scan).not.toHaveBeenCalled();
  });

  test("a stale rescan that comes back partial keeps the complete scan; Rescan commit replaces it", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.force, call.replace])).toEqual([[true, false]]);
    const partial = { ...result(), scannedAt: new Date(clock.now).toISOString(), partial: true, failedProjects: 1 };
    h.finish(partial);
    await settleSoon();
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(result().scannedAt);
    const manual = h.service.scanCommit(SHA, true);
    await settleSoon();
    expect((h.scan.mock.calls[1] as unknown[])[0]).toMatchObject({ force: true, replace: true });
    h.finish(partial);
    await manual;
    expect(h.service.getCommitData(SHA)?.partial).toBe(true);
  });

  test("a branch that moves to a commit with a stale scan waits for a reload; one without a scan scans", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    const moved = "d".repeat(40);
    const uncached = "e".repeat(40);
    const fresh = { ...result(), scannedAt: new Date(clock.now).toISOString() };
    h.readCache.mockImplementation((async (_repo: string, sha: string) =>
      sha === SHA ? fresh : sha === moved ? { ...result(), sha: moved } : null) as never);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
    // A refresh reads `main` at a commit whose cached scan is stale: no test of the quota.
    const movedTo = [{ name: "main", isRemote: false, lastCommitHash: moved }];
    h.service.autoScanTips("/repo", movedTo);
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
    expect(h.service.getCommitData(moved)?.scannedAt).toBe(result().scannedAt);
    // A commit the cache doesn't know is scanned as before.
    h.service.autoScanTips("/repo", [{ name: "main", isRemote: false, lastCommitHash: uncached }]);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[uncached, false]]);
    h.finish({ ...result(), sha: uncached });
    await settleSoon();
    h.service.rescanStaleTips("/repo", movedTo);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([
      [uncached, false],
      [moved, true],
    ]);
  });

  test("a reload while a moved tip's cached scan is still being read rescans it once read", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    const moved = "d".repeat(40);
    let read!: () => void;
    const gate = new Promise<void>(resolve => {
      read = resolve;
    });
    h.readCache.mockImplementation((async (_repo: string, sha: string) =>
      sha === SHA
        ? { ...result(), scannedAt: new Date(clock.now).toISOString() }
        : gate.then(() => ({ ...result(), sha: moved }))) as never);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    const movedTo = [{ name: "main", isRemote: false, lastCommitHash: moved }];
    h.service.autoScanTips("/repo", movedTo);
    h.service.rescanStaleTips("/repo", movedTo);
    read();
    await eventually(() => expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[moved, true]]));
  });

  test("a stale rescan that comes back partial keeps the complete scan for that commit only", async () => {
    const other = "d".repeat(40);
    const both = [...branches, { name: "dev", isRemote: false, lastCommitHash: other }];
    const partial = new ProviderError(SNYK_BANNER.partialRescan, "partial");
    for (const partialSHA of [SHA, other]) {
      const clock = { now: scannedAt + 8 * DAY };
      const h = opened(clock, { autoScanBranches: ["main", "dev"] });
      h.readCache.mockImplementation((async (_repo: string, sha: string) => ({ ...result(), sha })) as never);
      h.service.autoScanTips("/repo", both);
      await settleSoon();
      for (const sha of [SHA, other]) {
        if (sha === partialSHA) h.fail(partial);
        else h.finish({ ...result(), sha, scannedAt: new Date(clock.now).toISOString() });
        await settleSoon();
      }
      expect(h.scan).toHaveBeenCalledTimes(2);
      expect(h.service.keptComplete(partialSHA)).toBe(true);
      expect(h.service.keptComplete(partialSHA === SHA ? other : SHA)).toBe(false);
      expect(h.app.status.kind).toBe("idle");
      // A scan of it that succeeds takes the notice away.
      const manual = h.service.scanCommit(partialSHA, true);
      await settleSoon();
      h.finish({ ...result(), sha: partialSHA, scannedAt: new Date(clock.now).toISOString() });
      await manual;
      expect(h.service.keptComplete(partialSHA)).toBe(false);
    }
  });

  test("a stale rescan that comes back partial after the cached scan was evicted keeps the complete scan it showed", async () => {
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    // Read as it opens, then gone from the cache when the rescan reads it again.
    h.readCache.mockImplementationOnce((async () => result()) as never).mockImplementation((async () => null) as never);
    h.service.autoScanTips("/repo", branches);
    await eventually(() => expect(h.scan).toHaveBeenCalledTimes(1));
    h.finish({ ...result(), partial: true, failedProjects: 1, scannedAt: new Date(clock.now).toISOString() });
    await eventually(() => expect(h.service.keptComplete(SHA)).toBe(true));
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(result().scannedAt);
  });

  test("branches read before the token is set don't count: the first read with one rescans a stale tip", async () => {
    const token = { set: false };
    const h = harness(
      "snyk",
      { ...fixedTokens(), isSet: () => token.set },
      {
        config: { autoScanBranches: ["main"] },
        now: () => scannedAt + 8 * DAY,
      },
    );
    h.readCache.mockImplementation((async () => result()) as never);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    token.set = true;
    h.service.autoScanTips("/repo", [...branches]);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[SHA, true]]);
  });

  test("a tip whose cached scan can't be read is read again on the next look at the branches", async () => {
    const h = opened({ now: scannedAt + 8 * DAY });
    h.readCache.mockImplementationOnce((async () => {
      throw new Error("database is locked");
    }) as never);
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    h.service.autoScanTips("/repo", [...branches]);
    await settleSoon();
    expect(h.readCache).toHaveBeenCalledTimes(2);
  });

  test("a branch taken out of the scanned ones while its cached scan is read starts nothing", async () => {
    const settings: Partial<SnykSettings> = { autoScanBranches: ["main"] };
    const h = harness("snyk", fixedTokens(), { config: settings, now: () => scannedAt + 8 * DAY });
    let read!: (scan: SnykScanResult) => void;
    h.readCache.mockImplementation(
      (() =>
        new Promise<SnykScanResult>(resolve => {
          read = resolve;
        })) as never,
    );
    h.service.autoScanTips("/repo", branches);
    settings.autoScanBranches = [];
    h.service.autoScanTips("/repo", [...branches]);
    read(result());
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
    // Put back, its tip is read again.
    settings.autoScanBranches = ["main"];
    h.service.autoScanTips("/repo", [...branches]);
    expect(h.readCache).toHaveBeenCalledTimes(2);
  });

  test("an automatic scan queued behind another doesn't run once its branch is taken out or deleted", async () => {
    const other = "d".repeat(40);
    for (const change of ["setting", "deleted"] as const) {
      const settings: Partial<SnykSettings> = { autoScanBranches: ["main"] };
      const h = harness("snyk", fixedTokens(), { config: settings });
      // A scan the user asked for runs first: the tip's scan waits behind it.
      const manual = h.service.scanCommit(other);
      await settleSoon();
      h.service.autoScanTips("/repo", branches);
      await settleSoon();
      expect(h.service.isScanning(SHA)).toBe(true);
      if (change === "setting") {
        settings.autoScanBranches = [];
        h.service.autoScanTips("/repo", [...branches]);
      } else h.service.autoScanTips("/repo", []);
      h.finish({ ...result(), sha: other });
      await manual;
      await settleSoon();
      expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual([other]);
      expect(h.service.isScanning(SHA)).toBe(false);
      expect(h.app.status.kind).toBe("idle");
      // Back, its tip is read again.
      settings.autoScanBranches = ["main"];
      h.service.autoScanTips("/repo", branches);
      expect(h.readCache).toHaveBeenCalledTimes(2);
    }
  });

  test("an automatic scan queued behind another doesn't run once a reload marks the branches for Git to read again", async () => {
    const other = "d".repeat(40);
    for (const method of ["autoScanTips", "rescanStaleTips"] as const) {
      const h = harness("snyk", fixedTokens(), { config: { autoScanBranches: ["main"] } });
      const manual = h.service.scanCommit(other);
      await settleSoon();
      h.service.autoScanTips("/repo", branches);
      await settleSoon();
      expect(h.service.isScanning(SHA)).toBe(true);
      h.service[method]("/repo", [{ ...branches[0], restored: true as const }]);
      h.finish({ ...result(), sha: other });
      await manual;
      await settleSoon();
      expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual([other]);
      expect(h.service.isScanning(SHA)).toBe(false);
    }
  });

  test("a branch Git deletes while its tip's cached scan is read starts nothing", async () => {
    const h = harness("snyk", fixedTokens(), { config: { autoScanBranches: ["main"] } });
    let read!: (scan: SnykScanResult | null) => void;
    h.readCache.mockImplementation(
      (() =>
        new Promise<SnykScanResult | null>(resolve => {
          read = resolve;
        })) as never,
    );
    h.service.autoScanTips("/repo", branches);
    h.service.autoScanTips("/repo", []);
    read(null);
    await settleSoon();
    expect(h.scan).not.toHaveBeenCalled();
  });

  test("a queued stale rescan doesn't run once the settings no longer ask for it; one the user asks for does", async () => {
    const other = "d".repeat(40);
    for (const change of ["off", "days", "manual"] as const) {
      const settings: Partial<SnykSettings> = { autoScanBranches: ["main"], rescanStale: true, staleAfterDays: 7 };
      const h = harness("snyk", fixedTokens(), { config: settings, now: () => scannedAt + 8 * DAY });
      h.readCache.mockImplementation((async () => result()) as never);
      // A scan the user asked for runs first: the stale rescan waits behind it.
      const first = h.service.scanCommit(other);
      await settleSoon();
      h.service.autoScanTips("/repo", branches);
      await settleSoon();
      expect(h.service.isScanning(SHA)).toBe(true);
      if (change === "off") settings.rescanStale = false;
      if (change === "days") settings.staleAfterDays = 14;
      if (change === "manual") {
        settings.rescanStale = false;
        void h.service.scanCommit(SHA, true);
      }
      h.finish({ ...result(), sha: other });
      await first;
      await settleSoon();
      expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual(change === "manual" ? [other, SHA] : [other]);
      if (change !== "manual") {
        expect(h.service.isScanning(SHA)).toBe(false);
        expect(h.app.status.kind).toBe("idle");
      }
    }
  });

  test("a queued stale rescan adopts the fresh scan another window stored meanwhile, and scans nothing", async () => {
    const other = "d".repeat(40);
    const clock = { now: scannedAt + 8 * DAY };
    const h = opened(clock);
    // A scan the user asked for runs first: the stale rescan waits behind it.
    const first = h.service.scanCommit(other);
    await settleSoon();
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    expect(h.service.isScanning(SHA)).toBe(true);
    const fresh = { ...result(), scannedAt: new Date(clock.now).toISOString() };
    h.readCache.mockImplementation((async () => fresh) as never);
    h.finish({ ...result(), sha: other });
    await first;
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual([other]);
    expect(h.service.getCommitData(SHA)?.scannedAt).toBe(fresh.scannedAt);
    expect(h.service.isScanning(SHA)).toBe(false);
    expect(h.app.status.kind).toBe("idle");
    // Read without counting as a use, and strictly.
    expect(h.readCache.mock.calls.at(-1)).toEqual([
      "/repo",
      SHA,
      { maxCachedScans: 50, touch: false, strict: true },
    ] as never);
  });

  test("a queued stale rescan whose cache can't be read when it starts scans nothing; a reload asks again", async () => {
    const other = "d".repeat(40);
    const h = opened({ now: scannedAt + 8 * DAY });
    const first = h.service.scanCommit(other);
    await settleSoon();
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    h.readCache.mockImplementationOnce((async () => {
      throw new Error("database disk image is malformed");
    }) as never);
    h.finish({ ...result(), sha: other });
    await first;
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual([other]);
    expect(h.service.isScanning(SHA)).toBe(false);
    expect(h.app.status.kind).toBe("idle");
    h.service.rescanStaleTips("/repo", branches);
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([
      [other, false],
      [SHA, true],
    ]);
  });

  test("a repository shown again scans nothing for the branches it kept until Git reads them", async () => {
    const moved = "d".repeat(40);
    const h = opened({ now: scannedAt + 8 * DAY });
    h.readCache.mockImplementation((async (_repo: string, sha: string) => ({ ...result(), sha })) as never);
    const restored = [{ ...branches[0], restored: true as const }];
    h.service.autoScanTips("/repo", restored);
    h.service.rescanStaleTips("/repo", restored);
    await settleSoon();
    expect(h.readCache).not.toHaveBeenCalled();
    // Git's read: `main` moved since. Its tip is the one read (and read again as its rescan starts), and its stale scan
    // the one rescanned.
    h.service.autoScanTips("/repo", [{ name: "main", isRemote: false, lastCommitHash: moved }]);
    await settleSoon();
    expect(h.readCache.mock.calls.map(call => (call as unknown[])[1])).toEqual([moved, moved]);
    expect(h.scan.mock.calls.map(([call]) => [call.sha, call.force])).toEqual([[moved, true]]);
  });

  test("a scan the user asked for runs though its commit is no longer a configured tip", async () => {
    const h = harness("snyk", fixedTokens(), { config: { autoScanBranches: ["main"] } });
    const other = "d".repeat(40);
    const first = h.service.scanCommit(other);
    await settleSoon();
    h.service.autoScanTips("/repo", branches);
    await settleSoon();
    // Asked for while the automatic scan of it waits: it is the user's now.
    void h.service.scanCommit(SHA);
    h.service.autoScanTips("/repo", []);
    h.finish({ ...result(), sha: other });
    await first;
    await settleSoon();
    expect(h.scan.mock.calls.map(([call]) => call.sha)).toEqual([other, SHA]);
  });

  test("a stale rescan the token command gave no token for is asked again on Reload, once signed in", async () => {
    const signedIn = { now: false };
    const tokens = { ...fixedTokens(), get: async () => (signedIn.now ? "token" : null) };
    const h = harness("snyk", tokens, { config: { autoScanBranches: ["main"] }, now: () => scannedAt + 8 * DAY });
    h.readCache.mockImplementation((async () => result()) as never);
    h.scan.mockImplementation((async (options: SnykScanOptions) => {
      await options.token?.();
      return { ...result(), scannedAt: new Date(scannedAt + 8 * DAY).toISOString() };
    }) as never);
    h.service.autoScanTips("/repo", branches);
    await eventually(() => expect(h.app.status.kind).toBe("error"));
    signedIn.now = true;
    h.service.rescanStaleTips("/repo", branches);
    expect(tokens.retries).toHaveLength(1);
    await eventually(() => expect(h.service.getCommitData(SHA)?.scannedAt).not.toBe(result().scannedAt));
    expect(h.scan).toHaveBeenCalledTimes(2);
  });
});
