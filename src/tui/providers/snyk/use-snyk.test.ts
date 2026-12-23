import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { snykAdapters } from "../../../adapters/snyk/adapters";
import { buildGraph } from "../../../core/git/graph";
import { UNCOMMITTED_HASH } from "../../../core/git/types";
import { ProviderError } from "../../../core/provider-failure";
import { SNYK_BANNER } from "../../../core/snyk/banner";
import type { SnykAdapters } from "../../../core/snyk/service";
import {
  type SnykScanOptions,
  type SnykScanResult,
  type SnykScanSummary,
  summarizeSnykScan,
} from "../../../core/snyk/types";
import { pause, settle, waitFor } from "../../../testing/wait";
import type { AppActions, AppState } from "../../context/state";
import { createAppState } from "../../context/state";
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

type Scan = SnykAdapters["scan"];
type ReadCache = SnykAdapters["readCache"];

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

interface MountedSnyk {
  state: AppState;
  actions: AppActions;
  snyk: UseSnykResult;
  dispose: () => void;
  setSuspended: (value: boolean) => void;
  setConfig: (value: Partial<SnykProviderConfig>) => void;
}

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

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(settle => {
    resolve = settle;
  });
  return { promise, resolve };
}

function result(sha: string, scannedAt = "2026-08-24T10:00:00.000Z"): SnykScanResult {
  return {
    sha,
    scannedAt,
    includesDev: true,
    dependencyProjects: [],
    counts: { critical: 0, high: 0, medium: 0, low: 0 },
    findings: [],
  };
}

const summary = (sha: string): SnykScanSummary => summarizeSnykScan(result(sha));

function graphRows(shas: string[]) {
  return buildGraph(
    shas.map(hash => ({
      hash,
      shortHash: hash.slice(0, 7),
      parents: [],
      subject: "cached commit",
      body: "",
      author: "Author",
      authorEmail: "author@example.com",
      authorDate: "2026-01-01T00:00:00Z",
      committer: "Author",
      committerEmail: "author@example.com",
      commitDate: "2026-01-01T00:00:00Z",
      refs: [],
    })),
  );
}

function mountSnyk(options: {
  scan: Scan;
  scanWorkingTree?: SnykAdapters["scanWorkingTree"];
  workingTreeFingerprint?: SnykAdapters["workingTreeFingerprint"];
  readCache?: ReadCache;
  storedScans?: SnykAdapters["storedScans"];
  latestTag?: SnykAdapters["latestTag"];
  repoPath?: string;
  config?: Partial<SnykProviderConfig>;
  suspended?: boolean;
  setup?: (actions: AppActions) => void;
}): MountedSnyk {
  let mounted!: MountedSnyk;
  createRoot(dispose => {
    disposers.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath(options.repoPath ?? "/repo-a");
    options.setup?.(actions);
    const [config, setConfig] = createSignal<Partial<SnykProviderConfig>>({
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
        ...(options.scan ? { scan: options.scan } : {}),
        ...(options.scanWorkingTree ? { scanWorkingTree: options.scanWorkingTree } : {}),
        ...(options.workingTreeFingerprint ? { workingTreeFingerprint: options.workingTreeFingerprint } : {}),
        readCache: options.readCache ?? (async () => null),
        storedScans: options.storedScans ?? (async () => []),
        latestTag: options.latestTag ?? (async () => null),
      },
    });
    mounted = { state, actions, snyk, dispose, setSuspended, setConfig };
  });
  return mounted;
}

describe("useSnyk", () => {
  test("the working tree's scan is checked each time the working tree is read, and goes once its dependencies differ", async () => {
    let dependencies = "package.json a";
    const { actions, snyk } = mountSnyk({
      scan: async () => result(SHA_A),
      scanWorkingTree: async () => ({ ...result(SHA_A), sha: UNCOMMITTED_HASH }),
      workingTreeFingerprint: async () => dependencies,
    });
    await snyk.scanCommit(UNCOMMITTED_HASH);
    expect(snyk.getCommitData(UNCOMMITTED_HASH)?.sha).toBe(UNCOMMITTED_HASH);
    // A refresh read the working tree: the same dependencies, the scan stays.
    actions.noteWorkingTreeRead();
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)?.sha).toBe(UNCOMMITTED_HASH);
    // A manifest changed, also while another commit was selected: the next read drops it.
    dependencies = "package.json b";
    actions.noteWorkingTreeRead();
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  });

  test("the working tree's scan goes when HEAD moves: a commit or another branch reads the graph again", async () => {
    let dependencies = "head a";
    const { actions, snyk } = mountSnyk({
      scan: async () => result(SHA_A),
      scanWorkingTree: async () => ({ ...result(SHA_A), sha: UNCOMMITTED_HASH }),
      workingTreeFingerprint: async () => dependencies,
    });
    await snyk.scanCommit(UNCOMMITTED_HASH);
    // The refresh that finds HEAD moved builds the graph again, and notes no working tree read of its own.
    dependencies = "head b";
    actions.setGraphRows(graphRows([SHA_B]));
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)).toBeNull();
  });

  test("a graph replaced after a tab looked up a parent is let go", async () => {
    const { actions, snyk } = mountSnyk({ scan: async () => result(SHA_A) });
    const looked = (() => {
      const rows = graphRows([SHA_A]);
      actions.setGraphRows(rows);
      snyk.firstParentOf(SHA_A);
      return new WeakRef(rows);
    })();
    // A reload, another branch or another repository: the tab isn't open to look up again.
    actions.setGraphRows(graphRows([SHA_B]));
    await settle();
    Bun.gc(true);
    expect(looked.deref()).toBeUndefined();
  });

  test("scans without supported dependency projects keep the banner clear while retaining findings", async () => {
    const { state, snyk } = mountSnyk({
      scan: async () => result(SHA_A),
      setup: actions => {
        actions.setActiveProviderView("snyk");
        actions.setGraphRows(graphRows([SHA_A]));
      },
    });
    await snyk.scanCommit(SHA_A);
    expect(snyk.getCommitData(SHA_A)).not.toBeNull();
    expect(state.providerStatusFor("snyk")).toEqual({ kind: "idle" });
  });

  test("failed and skipped graphs stay in the Dependencies tab without discarding valid findings", async () => {
    const scan = result(SHA_A);
    scan.dependencyProjects = [
      { targetFile: "pnpm-lock.yaml", packageManager: "pnpm", status: "scanned", graphs: [], reason: null },
      { targetFile: "web/bun.lock", packageManager: "bun", status: "skipped", graphs: [], reason: "Bun not found." },
      { targetFile: "api/yarn.lock", packageManager: "yarn", status: "failed", graphs: [], reason: "Graph failed." },
    ];
    const { state, snyk } = mountSnyk({ scan: async () => scan });
    await snyk.scanCommit(SHA_A);
    expect(snyk.getCommitData(SHA_A)).toEqual(scan);
    expect(state.providerStatusFor("snyk")).toEqual({ kind: "idle" });
  });

  test("scan failures stay errors", async () => {
    const { state, snyk } = mountSnyk({
      scan: async () => {
        throw new Error("Snyk CLI not found on PATH. Install Snyk CLI to scan.");
      },
    });
    await snyk.scanCommit(SHA_A);
    expect(state.providerStatusFor("snyk")).toEqual({
      kind: "error",
      message: "Snyk CLI not found on PATH. Install Snyk CLI to scan.",
    });
  });

  test("changing Stale after leaves a failed scan's error, and a running scan's status, as they are", async () => {
    const running = deferred<SnykScanResult>();
    let calls = 0;
    const { state, snyk, setConfig } = mountSnyk({
      scan: async () => {
        calls++;
        if (calls === 1) throw new Error("Snyk CLI not found on PATH. Install Snyk CLI to scan.");
        return running.promise;
      },
    });
    await snyk.scanCommit(SHA_A);
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR, staleAfterDays: 7 });
    expect(state.providerStatusFor("snyk")).toMatchObject({ kind: "error" });
    const scanning = snyk.scanCommit(SHA_B);
    await waitFor(() => calls === 2);
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR, staleAfterDays: 14 });
    expect(state.providerStatusFor("snyk").kind).toBe("loading");
    running.resolve(result(SHA_B));
    await scanning;
  });

  test("changing Cache count or the branches scanned keeps the working tree's scan and lets a running scan end", async () => {
    const running = deferred<SnykScanResult>();
    let aborted = false;
    const { snyk, setConfig } = mountSnyk({
      scan: async ({ signal }) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return running.promise;
      },
      scanWorkingTree: async () => ({ ...result(SHA_A), sha: UNCOMMITTED_HASH }),
      workingTreeFingerprint: async () => "package.json a",
    });
    await snyk.scanCommit(UNCOMMITTED_HASH);
    const scanning = snyk.scanCommit(SHA_B);
    await waitFor(() => snyk.isScanning(SHA_B));
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR, maxCachedScans: 50 });
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR, maxCachedScans: 50, autoScanBranches: ["release"] });
    await settle();
    expect(snyk.getCommitData(UNCOMMITTED_HASH)?.sha).toBe(UNCOMMITTED_HASH);
    expect(aborted).toBe(false);
    running.resolve(result(SHA_B));
    await scanning;
    expect(snyk.getCommitData(SHA_B)?.sha).toBe(SHA_B);
  });

  test("a partial rescan that kept the complete scan is that commit's tab notice, not the status", async () => {
    const { state, snyk } = mountSnyk({
      scan: async () => {
        throw new ProviderError(SNYK_BANNER.partialRescan, "partial");
      },
    });
    await snyk.scanCommit(SHA_A);
    expect(state.providerStatusFor("snyk").kind).toBe("idle");
    expect(snyk.keptComplete(SHA_A)).toBe(true);
    expect(snyk.keptComplete(SHA_B)).toBe(false);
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

  test("only a scan that fails in another view leaves an error, until dismissed or the Snyk view opens", async () => {
    const { actions, snyk } = mountSnyk({
      setup: actions => actions.setActiveProviderView("snyk"),
      scan: async options => {
        if (options.sha !== SHA_B) throw new Error("Snyk scan failed.");
        return result(options.sha);
      },
    });
    // In the Snyk view the provider status shows the error itself.
    await snyk.scanCommit(SHA_A);
    expect(snyk.backgroundError()).toBeNull();
    actions.setActiveProviderView("git");
    await snyk.scanCommit(SHA_B);
    expect(snyk.backgroundError()).toBeNull();
    await snyk.scanCommit(SHA_C);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    // A later success keeps the failure visible.
    await snyk.scanCommit(SHA_B, true);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    snyk.dismissBackgroundError();
    expect(snyk.backgroundError()).toBeNull();
    await snyk.scanCommit(SHA_C, true);
    actions.setActiveProviderView("snyk");
    expect(snyk.backgroundError()).toBeNull();
  });

  test("a failed scan's error goes when that commit scans without an error, not when another one does", async () => {
    let failing = true;
    const { snyk } = mountSnyk({
      setup: actions => actions.setActiveProviderView("git"),
      scan: async options => {
        if (options.sha === SHA_C && failing) throw new Error("Snyk scan failed.");
        return result(options.sha);
      },
    });
    await snyk.scanCommit(SHA_C);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    await snyk.scanCommit(SHA_B, true);
    expect(snyk.backgroundError()).toBe("Snyk scan failed.");
    failing = false;
    await snyk.scanCommit(SHA_C, true);
    expect(snyk.backgroundError()).toBeNull();
  });

  test("suspension preserves results and badges, aborts scans, and runs what it stopped again once it ends", async () => {
    const pending = deferred<SnykScanResult>();
    const calls: SnykScanOptions[] = [];
    const { state, snyk, setSuspended } = mountSnyk({
      setup: actions => actions.setActiveProviderView("snyk"),
      scan: options => {
        calls.push(options);
        return options.sha === SHA_B ? pending.promise : Promise.resolve(result(options.sha));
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
    // The stopped scan's own answer is not taken: it is asked again, and the queued one after it.
    expect(await active).toBeNull();
    await waitFor(() => snyk.getCommitData(SHA_C));
    expect(snyk.getCommitData(SHA_B)).toEqual(result(SHA_B));
    expect(calls.slice(2).map(call => call.sha)).toEqual([SHA_B, SHA_C]);
  });

  test("suspension keeps the badges read, and a read that ends while suspended is read again after", async () => {
    const pending = deferred<SnykScanSummary[]>();
    let reads = 0;
    const { snyk, actions, setSuspended } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      storedScans: async () => (++reads === 1 ? [summary(SHA_A)] : reads === 2 ? pending.promise : [summary(SHA_B)]),
      scan: async options => result(options.sha),
    });
    await waitFor(() => snyk.getSummary(SHA_A));
    actions.setGraphRows(graphRows([SHA_A, SHA_B]));
    await waitFor(() => reads === 2);
    setSuspended(true);
    pending.resolve([summary(SHA_B)]);
    await settle();
    expect(snyk.getSummary(SHA_B)).toBeNull();
    expect(snyk.getSummary(SHA_A)).toEqual(summary(SHA_A));
    setSuspended(false);
    await waitFor(() => snyk.getSummary(SHA_B));
    expect(snyk.getSummary(SHA_A)).toEqual(summary(SHA_A));
  });

  test("a scan the cache screen stopped stops its spinner, and runs again once the screen closes", async () => {
    const calls: SnykScanOptions[] = [];
    const { snyk, state, setSuspended } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      scan: options => {
        calls.push(options);
        if (calls.length > 1) return Promise.resolve(result(options.sha));
        // The first runs until it is stopped.
        return new Promise((_, reject) =>
          options.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        );
      },
    });
    void snyk.scanCommit(SHA_A, true);
    await waitFor(() => calls.length === 1);
    expect(state.providerStatusFor("snyk").kind).toBe("loading");
    setSuspended(true);
    await settle();
    expect(state.providerStatusFor("snyk").kind).toBe("idle");
    expect(state.providers.get("snyk")?.activity?.()).toBeNull();
    setSuspended(false);
    await waitFor(() => snyk.getCommitData(SHA_A));
    expect(calls.map(call => [call.sha, call.force])).toEqual([
      [SHA_A, true],
      [SHA_A, true],
    ]);
  });

  test("ignores a summary read from before suspension even after resume", async () => {
    const pending = deferred<SnykScanSummary[]>();
    let reads = 0;
    const { snyk, setSuspended } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      storedScans: () => (++reads === 1 ? pending.promise : Promise.resolve([])),
      scan: async options => result(options.sha),
    });
    setSuspended(true);
    setSuspended(false);
    pending.resolve([summary(SHA_A)]);
    await settle();
    expect(reads).toBe(2);
    expect(snyk.getSummary(SHA_A)).toBeNull();
  });

  test("paused auto scans and explicit invalidation wait for resume without duplicating completed scans", async () => {
    let reads = 0;
    const calls: SnykScanOptions[] = [];
    const { snyk, setSuspended } = mountSnyk({
      suspended: true,
      config: { autoScanBranches: ["main"] },
      setup: actions => {
        actions.setActiveProviderView("snyk");
        actions.setGraphRows(graphRows([SHA_A]));
        actions.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
      readCache: async () => {
        reads++;
        return null;
      },
      scan: async options => {
        calls.push(options);
        return result(options.sha);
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
      setup: actions => {
        actions.setActiveProviderView("snyk");
        actions.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
      readCache: () => (++reads === 1 ? pending.promise : Promise.resolve(null)),
      scan: async options => {
        scans++;
        return result(options.sha);
      },
    });
    setSuspended(true);
    setSuspended(false);
    await settle();
    pending.resolve(null);
    await settle();
    expect(scans).toBe(1);
  });

  test("deduplicates concurrent scans for the same SHA", async () => {
    const pending = deferred<SnykScanResult>();
    const calls: SnykScanOptions[] = [];
    const scan: Scan = options => {
      calls.push(options);
      return pending.promise;
    };
    const { snyk } = mountSnyk({ scan });

    const first = snyk.scanCommit(SHA_A);
    const second = snyk.scanCommit(SHA_A.toUpperCase());

    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
    expect(snyk.isScanning(SHA_A)).toBe(true);

    const scanResult = result(SHA_A);
    pending.resolve(scanResult);
    expect(await first).toEqual(scanResult);
    expect(await second).toEqual(scanResult);
    expect(snyk.isScanning(SHA_A)).toBe(false);
    expect(snyk.getCommitData(SHA_A)).toEqual(scanResult);
  });

  test("executes distinct scans sequentially", async () => {
    const calls: Array<{ options: SnykScanOptions; pending: Deferred<SnykScanResult> }> = [];
    const scan: Scan = options => {
      const pending = deferred<SnykScanResult>();
      calls.push({ options, pending });
      return pending.promise;
    };
    const { snyk } = mountSnyk({ scan });

    const first = snyk.scanCommit(SHA_A);
    const second = snyk.scanCommit(SHA_B);

    expect(calls.map(call => call.options.sha)).toEqual([SHA_A]);
    expect(snyk.isScanning(SHA_A)).toBe(true);
    expect(snyk.isScanning(SHA_B)).toBe(true);

    calls[0].pending.resolve(result(SHA_A));
    await first;
    expect(calls.map(call => call.options.sha)).toEqual([SHA_A, SHA_B]);

    calls[1].pending.resolve(result(SHA_B));
    await second;
    expect(snyk.isScanning(SHA_A)).toBe(false);
    expect(snyk.isScanning(SHA_B)).toBe(false);
  });

  test("upgrades a queued same-SHA scan to force", async () => {
    const calls: Array<{ options: SnykScanOptions; pending: Deferred<SnykScanResult> }> = [];
    const scan: Scan = options => {
      const pending = deferred<SnykScanResult>();
      calls.push({ options, pending });
      return pending.promise;
    };
    const { snyk } = mountSnyk({ scan });

    const active = snyk.scanCommit(SHA_A);
    const queued = snyk.scanCommit(SHA_B);
    const forced = snyk.scanCommit(SHA_B, true);

    expect(forced).toBe(queued);
    expect(calls).toHaveLength(1);

    calls[0].pending.resolve(result(SHA_A));
    await active;
    expect(calls).toHaveLength(2);
    expect(calls[1].options).toMatchObject({ sha: SHA_B, force: true });

    calls[1].pending.resolve(result(SHA_B));
    expect(await queued).toEqual(result(SHA_B));
  });

  test("probes only unseen cache SHAs", () => {
    expect(selectSnykCacheProbes([SHA_A, SHA_B, SHA_C], new Set([SHA_A]), new Set([SHA_C]))).toEqual([SHA_B]);
  });

  test("the graph's 500 cached scans show from one read of their summaries, without reading a scan or scanning", async () => {
    const shas = Array.from({ length: 500 }, (_, index) => (index + 1).toString(16).padStart(40, "0"));
    let reads = 0;
    let scans = 0;
    const { snyk } = mountSnyk({
      config: { maxCachedScans: 500 },
      setup: actions => actions.setGraphRows(graphRows(shas)),
      storedScans: async () => {
        reads++;
        return shas.map(summary);
      },
      readCache: async () => {
        throw new Error("The graph reads no scan.");
      },
      scan: async options => {
        scans++;
        return result(options.sha);
      },
    });
    await waitFor(() => snyk.getSummary(shas[499]));
    expect(reads).toBe(1);
    expect(snyk.getSummary(shas[0])).toEqual(summary(shas[0]));
    expect(snyk.getCommitData(shas[0])).toBeNull();
    expect(scans).toBe(0);
  });

  test("off, the graph's cached scans aren't read, and turned on they are", async () => {
    let reads = 0;
    const { snyk, setConfig } = mountSnyk({
      config: { enabled: false },
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      storedScans: async () => {
        reads++;
        return [summary(SHA_A)];
      },
      scan: async options => result(options.sha),
    });
    await pause(0);
    expect(reads).toBe(0);
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR });
    await waitFor(() => snyk.getSummary(SHA_A));
    expect(reads).toBe(1);
  });

  test("a scan the graph has the counts of is read whole for a tab, without marking it as used", async () => {
    const touches: (boolean | undefined)[] = [];
    const { snyk } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      storedScans: async () => [summary(SHA_A)],
      readCache: async (_repo, sha, options) => {
        touches.push(options?.touch);
        return result(sha);
      },
      scan: async options => result(options.sha),
    });
    await waitFor(() => snyk.getSummary(SHA_A));
    expect(touches).toEqual([]);
    await snyk.readCachedScan(SHA_A);
    expect(snyk.getCommitData(SHA_A)).toEqual(result(SHA_A));
    expect(touches).toEqual([false]);
  });

  test("a summary read that ends after disposal changes nothing", async () => {
    const pending = deferred<SnykScanSummary[]>();
    const { snyk, dispose } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      storedScans: () => pending.promise,
      scan: async options => result(options.sha),
    });
    await settle();
    dispose();
    pending.resolve([summary(SHA_A)]);
    await settle();
    expect(snyk.getSummary(SHA_A)).toBeNull();
  });

  test("auto-scans configured branch tips on the Git view too, once the repository loads", async () => {
    const calls: SnykScanOptions[] = [];
    const scan: Scan = options => {
      calls.push(options);
      return Promise.resolve(result(options.sha));
    };
    mountSnyk({
      scan,
      config: { autoScanBranches: ["main"] },
      setup: next => {
        next.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.map(call => call.sha)).toEqual([SHA_A]);
  });

  test("auto-scans configured branch tips on the dashboard, as on the Snyk view", async () => {
    const calls: SnykScanOptions[] = [];
    mountSnyk({
      scan: options => {
        calls.push(options);
        return Promise.resolve(result(options.sha));
      },
      config: { autoScanBranches: ["main"] },
      setup: next => {
        next.setActiveProviderView("dashboard");
        next.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]);
      },
    });
    await settle();
    expect(calls.map(call => call.sha)).toEqual([SHA_A]);
  });

  test("a branch tip whose automatic scan failed isn't scanned again on the next branch change", async () => {
    const calls: SnykScanOptions[] = [];
    const main = { name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A };
    const { actions } = mountSnyk({
      scan: options => {
        calls.push(options);
        return Promise.reject(new Error("Snyk said no."));
      },
      config: { autoScanBranches: ["main"] },
      setup: next => next.setBranches([main]),
    });
    await waitFor(() => calls.length === 1);
    await settle();
    actions.setBranches([main, { name: "feature", isCurrent: false, isRemote: false, lastCommitHash: SHA_B }]);
    await settle();
    expect(calls.map(call => call.sha)).toEqual([SHA_A]);
  });

  test("with Latest tag on, a tag that comes without a branch moving is scanned", async () => {
    const calls: string[] = [];
    let tag = { name: "v1.0.0", sha: SHA_B };
    const { actions, setConfig } = mountSnyk({
      scan: async options => {
        calls.push(options.sha);
        return result(options.sha);
      },
      latestTag: async () => tag,
      config: { autoScanBranches: ["main"] },
      setup: next => next.setBranches([{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: SHA_A }]),
    });
    await waitFor(() => calls.length === 1);
    await settle();
    expect(calls).toEqual([SHA_A]);
    setConfig({ enabled: true, tokenEnvVar: TOKEN_ENV_VAR, autoScanBranches: ["main"], scanLatestTag: true });
    await waitFor(() => calls.length === 2);
    tag = { name: "v1.1.0", sha: SHA_C };
    actions.setTagDetails(new Map([["v1.1.0", { name: "v1.1.0", type: "lightweight" as const }]]));
    await waitFor(() => calls.length === 3);
    expect(calls).toEqual([SHA_A, SHA_B, SHA_C]);
  });

  test("selects unique configured local branch tips", () => {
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

  test("reports unavailable and does not scan when the token is missing", async () => {
    delete process.env[TOKEN_ENV_VAR];
    const calls: SnykScanOptions[] = [];
    const scan: Scan = async options => {
      calls.push(options);
      return result(options.sha);
    };
    const { state, snyk } = mountSnyk({ scan });

    expect(snyk.isAvailable()).toBe(false);
    expect(await snyk.scanCommit(SHA_A)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(state.providerStatusFor("snyk")).toEqual({
      kind: "unavailable",
      message: `Snyk unavailable. Missing ${TOKEN_ENV_VAR}.`,
    });
  });

  test("aborts the active scan and ignores its result after disposal", async () => {
    const pending = deferred<SnykScanResult>();
    let signal: AbortSignal | undefined;
    const scan: Scan = options => {
      signal = options.signal;
      return pending.promise;
    };
    const { dispose, snyk } = mountSnyk({ scan });

    const active = snyk.scanCommit(SHA_A);
    expect(signal?.aborted).toBe(false);

    dispose();
    expect(signal?.aborted).toBe(true);
    expect(snyk.isScanning(SHA_A)).toBe(false);

    pending.resolve(result(SHA_A));
    await active;
    expect(snyk.getCommitData(SHA_A)).toBeNull();
  });

  test("uses captured repository path and ignores result after invalidation", async () => {
    const pending = deferred<SnykScanResult>();
    const calls: SnykScanOptions[] = [];
    const scan: Scan = options => {
      calls.push(options);
      return pending.promise;
    };
    const { actions, snyk } = mountSnyk({ scan, repoPath: "/repo-a" });

    const active = snyk.scanCommit(SHA_A);
    actions.setRepoPath("/repo-b");
    snyk.invalidate();
    pending.resolve(result(SHA_A));
    await active;

    expect(calls[0].repoPath).toBe("/repo-a");
    expect(snyk.getCommitData(SHA_A)).toBeNull();
  });
});

describe("readCachedScan", () => {
  test("reads one commit's cached scan, also one the graph doesn't hold, without scanning", async () => {
    const reads: string[] = [];
    const calls: SnykScanOptions[] = [];
    const { snyk } = mountSnyk({
      setup: actions => actions.setGraphRows(graphRows([SHA_A])),
      readCache: async (_repo, sha) => {
        reads.push(sha);
        return sha === SHA_C ? result(SHA_C) : null;
      },
      scan: async options => {
        calls.push(options);
        return result(options.sha);
      },
    });
    expect(snyk.getCommitData(SHA_C)).toBeNull();
    await snyk.readCachedScan(SHA_C);
    expect(snyk.getCommitData(SHA_C)?.sha).toBe(SHA_C);
    expect(reads).toContain(SHA_C);
    expect(calls).toEqual([]);
  });
});
