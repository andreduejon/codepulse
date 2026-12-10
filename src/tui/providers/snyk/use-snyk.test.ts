import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { snykAdapters } from "../../../adapters/snyk/adapters";
import { UNCOMMITTED_HASH } from "../../../core/git/types";
import { ProviderError } from "../../../core/provider-failure";
import { SNYK_BANNER } from "../../../core/snyk/banner";
import type { SnykAdapters } from "../../../core/snyk/service";
import type { SnykScanOptions, SnykScanResult } from "../../../core/snyk/types";
import { type Deferred, deferred, makeGraphChain, makeSnykScan } from "../../../testing/fixtures";
import { eventually, pause, settle, waitFor } from "../../../testing/wait";
import { type AppActions, type AppState, createAppState } from "../../context/state";
import {
  collectSnykAutoScanTips,
  type SnykProviderConfig,
  selectSnykCacheProbes,
  type UseSnykResult,
  useSnyk,
} from "./use-snyk";

const TOKEN_ENV_VAR = "CODEPULSE_TEST_SNYK_TOKEN";
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const result = (sha: string, scannedAt = "2026-08-24T10:00:00.000Z"): SnykScanResult =>
  makeSnykScan({ sha, scannedAt, findings: [] });
const shasOf = (count: number) => Array.from({ length: count }, (_, i) => (i + 1).toString(16).padStart(40, "0"));

const disposers: Array<() => void> = [];
let originalToken: string | undefined;
beforeEach(() => {
  originalToken = process.env[TOKEN_ENV_VAR];
  process.env[TOKEN_ENV_VAR] = "test-token";
});
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  if (originalToken === undefined) delete process.env[TOKEN_ENV_VAR];
  else process.env[TOKEN_ENV_VAR] = originalToken;
});

function mountSnyk(options: {
  scan: SnykAdapters["scan"];
  scanWorkingTree?: SnykAdapters["scanWorkingTree"];
  workingTreeFingerprint?: SnykAdapters["workingTreeFingerprint"];
  readCache?: SnykAdapters["readCache"];
  repoPath?: string;
  config?: Partial<SnykProviderConfig>;
  suspended?: boolean;
  setup?: (actions: AppActions) => void;
}) {
  let mounted!: {
    state: AppState;
    actions: AppActions;
    snyk: UseSnykResult;
    dispose: () => void;
    setSuspended: (v: boolean) => void;
  };
  createRoot(dispose => {
    disposers.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath(options.repoPath ?? "/repo-a");
    options.setup?.(actions);
    const [config] = createSignal<Partial<SnykProviderConfig>>({
      enabled: true,
      tokenEnvVar: TOKEN_ENV_VAR,
      ...options.config,
    });
    const [suspended, setSuspended] = createSignal(options.suspended ?? false);
    const snyk = useSnyk({
      state,
      actions,
      config,
      suspended,
      adapters: {
        ...snykAdapters(),
        scan: options.scan,
        ...(options.scanWorkingTree && { scanWorkingTree: options.scanWorkingTree }),
        ...(options.workingTreeFingerprint && { workingTreeFingerprint: options.workingTreeFingerprint }),
        readCache: options.readCache ?? (async () => null),
      },
    });
    mounted = { state, actions, snyk, dispose, setSuspended };
  });
  return mounted;
}

describe("useSnyk", () => {
  test("working tree scan drops when dependencies change or HEAD moves", async () => {
    let dependencies = "package.json a";
    const { actions, snyk } = mountSnyk({
      scan: async () => result(SHA_A),
      scanWorkingTree: async () => ({ ...result(SHA_A), sha: UNCOMMITTED_HASH }),
      workingTreeFingerprint: async () => dependencies,
    });
    await snyk.scanCommit(UNCOMMITTED_HASH);
    expect(snyk.getCommitData(UNCOMMITTED_HASH)?.sha).toBe(UNCOMMITTED_HASH);
    actions.noteWorkingTreeRead();
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)?.sha).toBe(UNCOMMITTED_HASH);
    dependencies = "package.json b";
    actions.noteWorkingTreeRead();
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)).toBeNull();
    // HEAD movement also invalidates working tree scan.
    await snyk.scanCommit(UNCOMMITTED_HASH);
    dependencies = "head b";
    actions.setGraphRows(makeGraphChain([SHA_B]));
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  });

  test("empty/failed/skipped dependency projects keep banner idle; errors and partial warnings surface in status", async () => {
    const empty = mountSnyk({
      scan: async () => result(SHA_A),
      setup: a => {
        a.setActiveProviderView("snyk");
        a.setGraphRows(makeGraphChain([SHA_A]));
      },
    });
    await empty.snyk.scanCommit(SHA_A);
    expect(empty.snyk.getCommitData(SHA_A)).not.toBeNull();
    expect(empty.state.providerStatusFor("snyk")).toEqual({ kind: "idle" });

    const mixed = {
      ...result(SHA_A),
      dependencyProjects: [
        {
          targetFile: "pnpm-lock.yaml",
          packageManager: "pnpm" as const,
          status: "scanned" as const,
          graphs: [],
          reason: null,
        },
        {
          targetFile: "web/bun.lock",
          packageManager: "bun" as const,
          status: "skipped" as const,
          graphs: [],
          reason: "Bun not found.",
        },
        {
          targetFile: "api/yarn.lock",
          packageManager: "yarn" as const,
          status: "failed" as const,
          graphs: [],
          reason: "Graph failed.",
        },
      ],
    };
    const m2 = mountSnyk({ scan: async () => mixed });
    await m2.snyk.scanCommit(SHA_A);
    expect(m2.snyk.getCommitData(SHA_A)).toEqual(mixed);
    expect(m2.state.providerStatusFor("snyk")).toEqual({ kind: "idle" });

    const err = mountSnyk({
      scan: async () => {
        throw new Error("Snyk CLI not found on PATH. Install Snyk CLI to scan.");
      },
    });
    await err.snyk.scanCommit(SHA_A);
    expect(err.state.providerStatusFor("snyk")).toEqual({
      kind: "error",
      message: "Snyk CLI not found on PATH. Install Snyk CLI to scan.",
    });

    const warn = mountSnyk({
      scan: async () => {
        throw new ProviderError(SNYK_BANNER.partialRescan, "partial");
      },
    });
    await warn.snyk.scanCommit(SHA_A);
    expect(warn.state.providerStatusFor("snyk")).toEqual({ kind: "warning", message: SNYK_BANNER.partialRescan });
  });

  test("reports scanning as background activity while scans run or wait", async () => {
    const pending = deferred<SnykScanResult>();
    const { state, snyk } = mountSnyk({ scan: () => pending.promise });
    const activity = () => state.providers.get("snyk")?.activity?.();
    expect(activity()).toBeNull();
    const scan = snyk.scanCommit(SHA_A);
    expect(activity()).toBe("scanning");
    pending.resolve(result(SHA_A));
    await scan;
    expect(activity()).toBeNull();
  });

  test("background error appears only outside Snyk view and clears on dismiss, view switch, or same-commit success", async () => {
    let failing = true;
    const { actions, snyk } = mountSnyk({
      setup: a => a.setActiveProviderView("snyk"),
      scan: async o => {
        if (o.sha !== SHA_B && failing) throw new Error("Snyk scan failed.");
        return result(o.sha);
      },
    });
    await snyk.scanCommit(SHA_A);
    expect(snyk.backgroundError()).toBeNull();
    actions.setActiveProviderView("git");
    await snyk.scanCommit(SHA_B);
    expect(snyk.backgroundError()).toBeNull();
    await snyk.scanCommit(SHA_C);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    await snyk.scanCommit(SHA_B, true);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    snyk.dismissBackgroundError();
    expect(snyk.backgroundError()).toBeNull();
    await snyk.scanCommit(SHA_C, true);
    actions.setActiveProviderView("snyk");
    expect(snyk.backgroundError()).toBeNull();
    actions.setActiveProviderView("git");
    await snyk.scanCommit(SHA_C, true);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    await snyk.scanCommit(SHA_B, true);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    failing = false;
    await snyk.scanCommit(SHA_C, true);
    expect(snyk.backgroundError()).toBeNull();
  });

  test("suspension preserves results/badges, aborts scans, drops queued work, and ignores late completions", async () => {
    const pending = deferred<SnykScanResult>();
    const calls: SnykScanOptions[] = [];
    const { state, snyk, setSuspended } = mountSnyk({
      setup: a => a.setActiveProviderView("snyk"),
      scan: o => {
        calls.push(o);
        return o.sha === SHA_B ? pending.promise : Promise.resolve(result(o.sha));
      },
    });
    await snyk.scanCommit(SHA_A);
    const badges = state.graphBadges();
    const active = snyk.scanCommit(SHA_B);
    const queued = snyk.scanCommit(SHA_C);
    setSuspended(true);
    expect(calls[1].signal?.aborted).toBe(true);
    expect(await queued).toBeNull();
    expect(snyk.isScanning(SHA_B)).toBe(false);
    expect(snyk.isScanning(SHA_C)).toBe(false);
    expect(snyk.getCommitData(SHA_A)).toEqual(result(SHA_A));
    expect(state.graphBadges()).toEqual(badges);
    expect(snyk.isAvailable()).toBe(true);
    expect(await snyk.scanCommit(SHA_C, true)).toBeNull();
    expect(calls).toHaveLength(2);
    setSuspended(false);
    pending.resolve(result(SHA_B));
    expect(await active).toBeNull();
    expect(snyk.getCommitData(SHA_B)).toBeNull();
    expect(calls).toHaveLength(2);
    await snyk.scanCommit(SHA_C);
    expect(snyk.getCommitData(SHA_C)).toEqual(result(SHA_C));
  });

  test("suspension stops pending hydration batches without clearing already loaded scans", async () => {
    const shas = shasOf(80);
    const reads: string[] = [];
    const { snyk, actions, setSuspended } = mountSnyk({
      setup: a => a.setGraphRows(makeGraphChain(shas)),
      readCache: async (_r, sha) => {
        reads.push(sha);
        return result(sha);
      },
      scan: async o => result(o.sha),
    });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(snyk.getCommitData(shas[0])).toEqual(result(shas[0]));
    setSuspended(true);
    actions.setGraphRows(makeGraphChain([...shas, SHA_A]));
    await pause(10);
    expect(reads).toHaveLength(20);
    expect(snyk.getCommitData(shas[0])).toEqual(result(shas[0]));
    setSuspended(false);
    await eventually(() => {
      expect(snyk.getCommitData(shas[79])).toEqual(result(shas[79]));
      expect(snyk.getCommitData(SHA_A)).toEqual(result(SHA_A));
    });
  });

  test("ignores hydration completions from before suspension even after resume", async () => {
    const pending = deferred<SnykScanResult | null>();
    let reads = 0;
    const { snyk, setSuspended } = mountSnyk({
      setup: a => a.setGraphRows(makeGraphChain([SHA_A])),
      readCache: () => (++reads === 1 ? pending.promise : Promise.resolve(null)),
      scan: async o => result(o.sha),
    });
    setSuspended(true);
    setSuspended(false);
    pending.resolve(result(SHA_A));
    await settle();
    expect(reads).toBe(2);
    expect(snyk.getCommitData(SHA_A)).toBeNull();
  });

  test("paused auto scans and explicit invalidation wait for resume without duplicating completed scans", async () => {
    let reads = 0;
    const calls: SnykScanOptions[] = [];
    const { snyk, setSuspended } = mountSnyk({
      suspended: true,
      config: { autoScanBranches: ["main"] },
      setup: a => {
        a.setActiveProviderView("snyk");
        a.setGraphRows(makeGraphChain([SHA_A]));
        a.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
      readCache: async () => {
        reads++;
        return null;
      },
      scan: async o => {
        calls.push(o);
        return result(o.sha);
      },
    });
    await settle();
    expect(reads).toBe(0);
    expect(calls).toHaveLength(0);
    setSuspended(false);
    await settle();
    expect(calls).toHaveLength(1);
    setSuspended(true);
    setSuspended(false);
    await settle();
    expect(calls).toHaveLength(1);
    setSuspended(true);
    const before = reads;
    snyk.invalidate();
    expect(snyk.getCommitData(SHA_A)).toBeNull();
    await settle();
    expect(reads).toBe(before);
    expect(calls).toHaveLength(1);
    setSuspended(false);
    await settle();
    expect(calls).toHaveLength(2);
  });

  test("a late auto-scan cache miss cannot enqueue a duplicate scan after resume", async () => {
    const pending = deferred<SnykScanResult | null>();
    let reads = 0;
    let scans = 0;
    const { setSuspended } = mountSnyk({
      config: { autoScanBranches: ["main"] },
      setup: a => {
        a.setActiveProviderView("snyk");
        a.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
      readCache: () => (++reads === 1 ? pending.promise : Promise.resolve(null)),
      scan: async o => {
        scans++;
        return result(o.sha);
      },
    });
    setSuspended(true);
    setSuspended(false);
    await settle();
    pending.resolve(null);
    await settle();
    expect(scans).toBe(1);
  });

  test("deduplicates concurrent scans, runs distinct scans sequentially, and upgrades queued scan to force", async () => {
    const calls: Array<{ options: SnykScanOptions; pending: Deferred<SnykScanResult> }> = [];
    const { snyk } = mountSnyk({
      scan: options => {
        const pending = deferred<SnykScanResult>();
        calls.push({ options, pending });
        return pending.promise;
      },
    });
    const first = snyk.scanCommit(SHA_A);
    expect(snyk.scanCommit(SHA_A.toUpperCase())).toBe(first);
    const second = snyk.scanCommit(SHA_B);
    expect(snyk.scanCommit(SHA_B, true)).toBe(second);
    expect(calls.map(c => c.options.sha)).toEqual([SHA_A]);
    expect(snyk.isScanning(SHA_A)).toBe(true);
    expect(snyk.isScanning(SHA_B)).toBe(true);
    calls[0].pending.resolve(result(SHA_A));
    expect(await first).toEqual(result(SHA_A));
    expect(calls.map(c => c.options.sha)).toEqual([SHA_A, SHA_B]);
    expect(calls[1].options).toMatchObject({ sha: SHA_B, force: true });
    calls[1].pending.resolve(result(SHA_B));
    expect(await second).toEqual(result(SHA_B));
    expect(snyk.isScanning(SHA_A)).toBe(false);
    expect(snyk.isScanning(SHA_B)).toBe(false);
    expect(snyk.getCommitData(SHA_A)).toEqual(result(SHA_A));
  });

  test("selectSnykCacheProbes and collectSnykAutoScanTips pure helpers", () => {
    expect(selectSnykCacheProbes([SHA_A, SHA_B, SHA_C], new Set([SHA_A]), new Set([SHA_C]))).toEqual([SHA_B]);
    expect(
      collectSnykAutoScanTips(
        [
          { name: "main", isRemote: false, lastCommitHash: SHA_A },
          { name: "release", isRemote: false, lastCommitHash: SHA_B },
          { name: "duplicate", isRemote: false, lastCommitHash: SHA_A },
          { name: "main", isRemote: true, lastCommitHash: SHA_C },
        ],
        ["main", "release", "duplicate"],
      ),
    ).toEqual([SHA_A, SHA_B]);
  });

  test("hydrates 500 cached scans in yielding batches without touching LRU or remote scans, and stops on disposal", async () => {
    const shas = shasOf(500);
    const reads: string[] = [];
    const touches: (boolean | undefined)[] = [];
    let scans = 0;
    const { snyk } = mountSnyk({
      config: { maxCachedScans: 500 },
      setup: a => a.setGraphRows(makeGraphChain(shas)),
      readCache: async (_r, sha, opts) => {
        reads.push(sha);
        touches.push(opts?.touch);
        return result(sha);
      },
      scan: async o => {
        scans++;
        return result(o.sha);
      },
    });
    await pause(0);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.length).toBeLessThan(500);
    await waitFor(() => snyk.getCommitData(shas[499]));
    expect(reads).toHaveLength(500);
    expect(touches.every(t => t === false)).toBe(true);
    expect(snyk.getCommitData(shas[0])).toEqual(result(shas[0]));
    expect(snyk.getCommitData(shas[499])).toEqual(result(shas[499]));
    expect(scans).toBe(0);

    const shortReads: string[] = [];
    const { dispose } = mountSnyk({
      setup: a => a.setGraphRows(makeGraphChain(shasOf(80))),
      readCache: async (_r, sha) => {
        shortReads.push(sha);
        return result(sha);
      },
      scan: async o => result(o.sha),
    });
    await Promise.resolve();
    await Promise.resolve();
    dispose();
    await pause(10);
    expect(shortReads).toHaveLength(20);
  });

  test.each(["git", "dashboard"] as const)("auto-scans configured branch tips on the %s view", async view => {
    const calls: SnykScanOptions[] = [];
    mountSnyk({
      scan: async o => {
        calls.push(o);
        return result(o.sha);
      },
      config: { autoScanBranches: ["main"] },
      setup: a => {
        a.setActiveProviderView(view);
        a.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
    });
    await settle();
    expect(calls.map(c => c.sha)).toEqual([SHA_A]);
  });

  test("reports unavailable and does not scan when the token is missing", async () => {
    delete process.env[TOKEN_ENV_VAR];
    const calls: SnykScanOptions[] = [];
    const { state, snyk } = mountSnyk({
      scan: async o => {
        calls.push(o);
        return result(o.sha);
      },
    });
    expect(snyk.isAvailable()).toBe(false);
    expect(await snyk.scanCommit(SHA_A)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(state.providerStatusFor("snyk")).toEqual({
      kind: "unavailable",
      message: `Snyk unavailable. Missing ${TOKEN_ENV_VAR}.`,
    });
  });

  test("aborts active scan on disposal and ignores result after disposal or invalidation", async () => {
    const p1 = deferred<SnykScanResult>();
    let signal: AbortSignal | undefined;
    const m1 = mountSnyk({
      scan: o => {
        signal = o.signal;
        return p1.promise;
      },
    });
    const active1 = m1.snyk.scanCommit(SHA_A);
    expect(signal?.aborted).toBe(false);
    m1.dispose();
    expect(signal?.aborted).toBe(true);
    expect(m1.snyk.isScanning(SHA_A)).toBe(false);
    p1.resolve(result(SHA_A));
    await active1;
    expect(m1.snyk.getCommitData(SHA_A)).toBeNull();

    const p2 = deferred<SnykScanResult>();
    const calls: SnykScanOptions[] = [];
    const m2 = mountSnyk({
      scan: o => {
        calls.push(o);
        return p2.promise;
      },
      repoPath: "/repo-a",
    });
    const active2 = m2.snyk.scanCommit(SHA_A);
    m2.actions.setRepoPath("/repo-b");
    m2.snyk.invalidate();
    p2.resolve(result(SHA_A));
    await active2;
    expect(calls[0].repoPath).toBe("/repo-a");
    expect(m2.snyk.getCommitData(SHA_A)).toBeNull();
  });

  test("readCachedScan reads one commit's cached scan, even outside the graph, without scanning", async () => {
    const reads: string[] = [];
    const calls: SnykScanOptions[] = [];
    const { snyk } = mountSnyk({
      setup: a => a.setGraphRows(makeGraphChain([SHA_A])),
      readCache: async (_r, sha) => {
        reads.push(sha);
        return sha === SHA_C ? result(SHA_C) : null;
      },
      scan: async o => {
        calls.push(o);
        return result(o.sha);
      },
    });
    expect(snyk.getCommitData(SHA_C)).toBeNull();
    await snyk.readCachedScan(SHA_C);
    expect(snyk.getCommitData(SHA_C)?.sha).toBe(SHA_C);
    expect(reads).toContain(SHA_C);
    expect(calls).toEqual([]);
  });
});
