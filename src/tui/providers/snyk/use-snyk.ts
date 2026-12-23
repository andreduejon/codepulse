/**
 * Snyk in the app: the Solid side of the Snyk service (core/snyk/service.ts), which runs the scan queue and holds the
 * results. This hook gives it its ports, tells it what changed (the graph's commits, the branches, suspension, the
 * settings), registers the provider, and makes the service's reads reactive.
 */

import type { Accessor } from "solid-js";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { SNYK_BANNER } from "../../../core/snyk/banner";
import { snykProvider } from "../../../core/snyk/definition";
import type { SnykAdapters } from "../../../core/snyk/service";
import { createSnykService, EXACT_SHA, type SnykSettings } from "../../../core/snyk/service";
import type { SnykScanResult, SnykScanSummary } from "../../../core/snyk/types";
import type { AppActions, AppState } from "../../context/state";
import { providerIdle, providerUnavailable } from "../../context/state";
import { providerAppPort } from "../shared/app-port";

export { collectSnykAutoScanTips, selectSnykCacheProbes } from "../../../core/snyk/service";

/** Snyk's settings, merged with the defaults. */
export type SnykProviderConfig = SnykSettings;

/** Snyk's settings when the file has none: its definition's. */
export const DEFAULT_SNYK_PROVIDER_CONFIG: SnykProviderConfig = snykProvider.settings.defaults;

export interface UseSnykResult {
  getCommitData: (sha: string) => SnykScanResult | null;
  /** Whether a commit's stale rescan came back partial, so it keeps its last complete scan. */
  keptComplete: (sha: string) => boolean;
  /** What a commit's badge shows: its scan, or what the cache keeps of it until a tab reads the scan. */
  getSummary: (sha: string) => SnykScanSummary | null;
  isScanning: (sha: string) => boolean;
  /** Whether a commit's cached scan is being read for a tab. */
  isReading: (sha: string) => boolean;
  scanCommit: (sha: string, force?: boolean) => Promise<SnykScanResult | null>;
  isAvailable: () => boolean;
  /** Its command-line tool was missing at the last scan: a commit without a scan can't get one. */
  toolMissing: () => boolean;
  invalidate: () => void;
  /** codepulse reloaded: the configured tips whose scan is stale are scanned again (Rescan stale). */
  rescanStale: () => void;
  /**
   * One commit's cached scan, read without scanning (and without counting as a use): for a tab that shows it, and for a
   * commit the Dashboard shows a scan of.
   */
  readCachedScan: (sha: string) => Promise<void>;
  /** A loaded commit's first parent, to walk back to the scan NEW and FIXED compare with. */
  firstParentOf: (sha: string) => string | undefined;
  /** The error of a scan that failed while another view was open; cleared when the Snyk view opens. */
  backgroundError: () => string | null;
  dismissBackgroundError: () => void;
}

export function useSnyk(opts: {
  state: AppState;
  actions: AppActions;
  config: Accessor<Partial<SnykProviderConfig>>;
  suspended?: Accessor<boolean>;
  /** Scanning, its cache and the token check: the root's (src/ports.ts). */
  adapters: SnykAdapters;
  /** Every provider's token variable: a scan's tools run without them. */
  withheld?: Accessor<readonly string[]>;
}): UseSnykResult {
  const { state, actions } = opts;
  const config = (): SnykProviderConfig => {
    const partial = opts.config();
    return { ...DEFAULT_SNYK_PROVIDER_CONFIG, ...partial, autoScanBranches: partial.autoScanBranches ?? [] };
  };
  const tokens = opts.adapters.token;

  const [resultsVersion, setResultsVersion] = createSignal(0);
  const [scanningVersion, setScanningVersion] = createSignal(0);
  const [workVersion, setWorkVersion] = createSignal(0);
  const [failedOutOfSight, setFailedOutOfSight] = createSignal<{ sha: string; message: string } | null>(null);
  const service = createSnykService({
    app: providerAppPort(state, actions, "snyk", opts.suspended),
    // Read untracked: what a scan reads must not become the dependency of the effect that started it.
    config: () => untrack(config),
    token: tokens,
    withheld: () => untrack(() => opts.withheld?.() ?? []),
    scan: opts.adapters.scan,
    scanWorkingTree: opts.adapters.scanWorkingTree,
    workingTreeFingerprint: opts.adapters.workingTreeFingerprint,
    readSummaries: opts.adapters.storedScans,
    readCache: opts.adapters.readCache,
    latestTag: opts.adapters.latestTag,
    onResultsChange: () => setResultsVersion(version => version + 1),
    onScanningChange: () => setScanningVersion(version => version + 1),
    onWorkChange: () => setWorkVersion(version => version + 1),
    onBackgroundError: setFailedOutOfSight,
  });

  // The working tree's scan is of its dependencies and HEAD as they were when it started: each time the working tree
  // is read again (a refresh, its files shown) or the graph is (HEAD moved: a commit, another branch), the service
  // checks them, and drops the scan once they read otherwise. Without a scan the check reads nothing.
  createEffect(() => {
    state.workingTreeReads();
    state.uncommittedDetail();
    state.graphRows();
    void untrack(service.checkWorkingTree);
  });

  // The status follows only what decides it, on and the token: another setting (Stale after) leaves an error or a
  // scan's status as it is.
  let statusBasis = "";
  createEffect(() => {
    const current = config();
    if (current.enabled) {
      state.providers.register({
        id: "snyk",
        displayName: "Snyk",
        isAvailable: service.isAvailable,
        activity: () => {
          scanningVersion();
          return service.scanningCount() > 0 ? "scanning" : null;
        },
      });
      const basis = JSON.stringify({
        set: tokens.isSet(current),
        failure: tokens.failure(current),
        envVar: current.tokenEnvVar,
        from: current.tokenFrom,
      });
      if (basis !== statusBasis || untrack(() => state.providerStatusFor("snyk")).kind === "unavailable")
        actions.setProviderStatus(
          "snyk",
          tokens.isSet(current)
            ? providerIdle()
            : providerUnavailable(SNYK_BANNER.missingToken(current, tokens.failure(current))),
        );
      statusBasis = basis;
    } else {
      statusBasis = "";
      state.providers.unregister("snyk");
      if (untrack(state.activeProviderView) === "snyk") actions.setActiveProviderView("git");
    }
  });

  // Another repository, provider or token: everything starts over. The cache count and the branches scanned are
  // read where they're used (the auto scans below follow them), so a change keeps the scans and lets running ones end.
  let identity = "";
  createEffect(() => {
    const current = config();
    const nextIdentity = JSON.stringify({
      repoPath: state.repoPath(),
      enabled: current.enabled,
      tokenEnvVar: current.tokenEnvVar,
      tokenFrom: current.tokenFrom,
      tokenCommand: current.tokenCommand,
    });
    if (!identity) identity = nextIdentity;
    else if (nextIdentity !== identity) {
      identity = nextIdentity;
      untrack(service.resetForIdentityChange);
    }
  });

  // Suspended (the cache screen open), the scans stop. Then they run again.
  createEffect(() => {
    if (opts.suspended?.()) untrack(service.cancelWork);
    else untrack(service.resumeWork);
  });

  // Opening the Snyk view shows the error there, so the background banner has done its job.
  createEffect(() => {
    if (state.activeProviderView() === "snyk") untrack(service.clearBackgroundError);
  });

  // The graph's commits: their cached scans show.
  createEffect(() => {
    workVersion();
    if (opts.suspended?.()) return;
    // Off, the graph's commits aren't read at all: the effect then waits for the switch, not for every graph change.
    if (!config().enabled) return;
    const repoPath = state.repoPath();
    const visibleSHAs = [
      ...new Set(
        state
          .graphRows()
          .map(row => row.commit.hash.toLowerCase())
          .filter(sha => EXACT_SHA.test(sha)),
      ),
    ];
    untrack(() => service.readGraphScans(repoPath, visibleSHAs));
  });

  // On every view, from when the repository loads: the configured branch tips are opted in per repository, and each
  // new tip is scanned once.
  createEffect(() => {
    workVersion();
    if (opts.suspended?.()) return;
    // With Latest tag on, a new tag is looked for too: one can come without a branch moving.
    if (config().scanLatestTag) state.tagDetails();
    const repoPath = state.repoPath();
    const branches = state.branches();
    untrack(() => service.autoScanTips(repoPath, branches));
  });

  onCleanup(() => {
    service.dispose();
    state.providers.unregister("snyk");
  });

  // Built when a tab or a legend first asks, and again only when the graph's rows change. Keyed weakly: a graph replaced
  // (a reload, another branch or repository) is let go even when no tab asks again.
  const parents = new WeakMap<object, Map<string, string | undefined>>();
  const firstParentOf = (sha: string) => {
    const rows = state.graphRows();
    let map = parents.get(rows);
    if (!map) {
      map = new Map(rows.map(row => [row.commit.hash, row.commit.parents[0]] as const));
      parents.set(rows, map);
    }
    return map.get(sha);
  };

  return {
    firstParentOf,
    getCommitData: sha => {
      resultsVersion();
      return service.getCommitData(sha);
    },
    keptComplete: sha => {
      resultsVersion();
      return service.keptComplete(sha);
    },
    getSummary: sha => {
      resultsVersion();
      return service.getSummary(sha);
    },
    isScanning: sha => {
      scanningVersion();
      return service.isScanning(sha);
    },
    isReading: sha => {
      scanningVersion();
      return service.isReading(sha);
    },
    scanCommit: service.scanCommit,
    readCachedScan: service.readCachedScan,
    isAvailable: service.isAvailable,
    toolMissing: () => {
      resultsVersion();
      return service.toolMissing();
    },
    invalidate: service.resetForIdentityChange,
    rescanStale: () => untrack(() => service.rescanStaleTips(state.repoPath(), state.branches())),
    backgroundError: () => failedOutOfSight()?.message ?? null,
    dismissBackgroundError: service.clearBackgroundError,
  };
}
