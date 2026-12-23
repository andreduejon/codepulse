/**
 * Snyk for one open repository, without any UI framework: one scan at a time from a queue (a second request for the
 * same commit waits for the first), the results per commit and their badges, reading the cache for the graph's
 * commits, scanning configured branch tips once each, and the error of a scan that failed while another view showed.
 * The uncommitted node scans the working tree as it is now: only when asked, never cached, and dropped once its
 * dependencies (HEAD and every changed dependency file's contents) read otherwise than when the scan started.
 *
 * Everything outside comes through ports; the Solid hook (providers/snyk/use-snyk.ts) builds them and tells the
 * service what changed (the graph's commits, the branches, suspension, another repository).
 */

import { type Branch, UNCOMMITTED_HASH } from "../git/types";
import { failureOf } from "../provider-failure";
import type { ProviderAppPort } from "../provider-ports";
import { providerError, providerIdle, providerLoading, providerUnavailable, providerWarning } from "../provider-status";
import type { ToolCheck } from "../requirements";
import { EXACT_SHA } from "../sha-selection";
import type { TokenFrom, TokenPort } from "../token";
import { buildSnykGraphBadges } from "./badges";
import { SNYK_BANNER } from "./banner";
import type { SnykTool } from "./requirements";
import { shouldReplaceSnykResult } from "./results";
import { latestTags, type ScanBranch, type TagCommit } from "./scan-targets";
import { isStaleSnykScan, type SnykStaleDays } from "./stale-scans";
import {
  type SnykCacheLimit,
  type SnykScanOptions,
  type SnykScanResult,
  type SnykScanSummary,
  summarizeSnykScan,
} from "./types";

export { EXACT_SHA };

export interface SnykSettings {
  enabled: boolean;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  autoScanBranches: string[];
  /** The newest tag on each of those branches is scanned as their tips are. */
  scanLatestTag: boolean;
  maxCachedScans: SnykCacheLimit;
  /** A scan older than this many days shows its age in the warning colour: new vulnerabilities may be out since. */
  staleAfterDays: SnykStaleDays;
  /** A configured branch's tip whose scan is stale is scanned again when codepulse opens or reloads. */
  rescanStale: boolean;
}

/** A branch as Snyk reads it: `restored` ones were shown before Git read them again (their tips may have moved). */
export type SnykBranch = ScanBranch & Pick<Branch, "restored">;

/** The local branch tips the settings opt in to scanning (each once). */
export function collectSnykAutoScanTips(
  branches: readonly SnykBranch[],
  configuredBranchNames: readonly string[],
): string[] {
  const configured = new Set(configuredBranchNames);
  return [
    ...new Set(
      branches
        .filter(branch => !branch.isRemote && configured.has(branch.name))
        .map(branch => branch.lastCommitHash.toLowerCase())
        .filter(sha => EXACT_SHA.test(sha)),
    ),
  ];
}

/** The graph's commits whose cached scan wasn't read yet. */
export function selectSnykCacheProbes(
  visibleSHAs: readonly string[],
  loadedSHAs: ReadonlySet<string>,
  probedSHAs: ReadonlySet<string>,
): string[] {
  return visibleSHAs.filter(sha => !loadedSHAs.has(sha) && !probedSHAs.has(sha));
}

/** What the app gives Snyk from outside: scanning, its cache, and whether its token is set. */
export interface SnykAdapters {
  scan: SnykServicePorts["scan"];
  scanWorkingTree: SnykServicePorts["scanWorkingTree"];
  workingTreeFingerprint: SnykServicePorts["workingTreeFingerprint"];
  readCache: SnykServicePorts["readCache"];
  latestTag: SnykServicePorts["latestTag"];
  token: TokenPort;
  /** What the Dashboard shows of every scan its cache holds for an app. */
  storedScans: (app: string) => Promise<SnykScanSummary[]>;
  /** Whether a tool it needs is on this machine and runs, for a repository with these tracked paths (Menu → Providers). */
  checkTool: (tool: SnykTool, files: readonly string[]) => Promise<ToolCheck>;
  /** The same, looked up without running it (the guided setup's). */
  locateTool: (tool: SnykTool, files: readonly string[]) => Promise<ToolCheck>;
}

export interface SnykServicePorts {
  app: ProviderAppPort;
  config: () => SnykSettings;
  token: TokenPort;
  /** The variables a scan's tools run without: every provider's token variable. None: all of them are handed on. */
  withheld?: () => readonly string[];
  /** Scans a commit (or reads its cached scan unless `force`). */
  scan: (options: SnykScanOptions) => Promise<SnykScanResult>;
  /** Scans the working tree as it is now, for the uncommitted node: never cached. */
  scanWorkingTree: (
    options: Pick<SnykScanOptions, "repoPath" | "token" | "withheld" | "signal">,
  ) => Promise<SnykScanResult>;
  /** What a working tree scan is of: HEAD and the contents of the changed dependency files, as one string. */
  workingTreeFingerprint: (repoPath: string, signal?: AbortSignal) => Promise<string>;
  /**
   * What the cache keeps of each of the repository's scans: its counts, without the scan (up to 4 MB each). The graph
   * shows these, and a commit's whole scan is read when a tab shows it.
   */
  readSummaries: (repoPath: string) => Promise<SnykScanSummary[]>;
  /**
   * A commit's cached scan, or null; `touch: false` leaves the eviction order alone. `strict`: a read that failed
   * (reported in Debug) throws instead of reading as no scan.
   */
  readCache: (
    repoPath: string,
    sha: string,
    options?: { maxCachedScans?: SnykCacheLimit; touch?: boolean; strict?: boolean },
  ) => Promise<SnykScanResult | null>;
  /** The newest tag on a commit's history, itself included, or null without one. It throws when Git can't say. */
  latestTag: (repoPath: string, sha: string) => Promise<TagCommit | null>;
  /** Results changed (getCommitData reads again). */
  onResultsChange: () => void;
  /** Which commits scan changed (isScanning, the footer's activity). */
  onScanningChange: () => void;
  /** A new repository or settings: the cache reads and auto scans start again. */
  onWorkChange: () => void;
  /** The error of a scan that failed out of sight, or none. */
  onBackgroundError: (failed: { sha: string; message: string } | null) => void;
  /** The time, for whether a scan is stale: the clock unless a test sets it. */
  now?: () => number;
}

interface ScanQueueEntry {
  sha: string;
  force: boolean;
  /** A rescan the user started: a partial result replaces a complete one. A stale rescan is forced, not this. */
  replace: boolean;
  /** Asked for a configured tip, not by the user: dropped when it is about to run once the tip is no longer one. */
  auto: boolean;
  epoch: number;
  repoPath: string;
  promise: Promise<SnykScanResult | null>;
  resolve: (result: SnykScanResult | null) => void;
}

/** How many scans read from the cache only to be shown are held whole: a commit's tab shows two (its own, NEW's). */
const SHOWN_SCANS_HELD = 4;

/** What the service knows of one repository and token: replaced whole when everything starts over. */
function newSession() {
  return {
    results: new Map<string, SnykScanResult>(),
    /** The graph's commits whose scan only the cache holds: what their badge shows. A commit in `results` has none. */
    summaries: new Map<string, SnykScanSummary>(),
    /** The graph's commits whose cached scan was asked for. */
    cacheProbeAttempted: new Set<string>(),
    /** The commits whose scan in `results` was read from the cache only to be shown, the last shown last. */
    shown: [] as string[],
    /** The configured tips read or scanned once each. */
    autoScanAttempted: new Set<string>(),
    /** The configured branches' tips as last read: an automatic scan of a commit that isn't one any more doesn't run. */
    configuredTips: new Set<string>(),
    /** The commits of the newest tags on the configured branches, with Latest tag on: tips like the branches' own. */
    tagTips: [] as string[],
    /** Which look at the branches is the last, and whether its tags were read once: those are codepulse opening. */
    tagReads: 0,
    tagsRead: false,
    /** The branches were read: tips seen from then on are a branch that moved, not codepulse opening. */
    branchesRead: false,
    /**
     * The stale scan a rescan was asked for, per commit (its `scannedAt`): each once, so a rescan that failed waits for
     * the next open, and the scan it brings is asked again only once it is stale in its turn.
     */
    staleRescansAsked: new Map<string, string>(),
    /**
     * The configured tips whose cached scan is being read, and whether a stale one is scanned again once read:
     * codepulse opening, or a reload while it read.
     */
    tipReads: new Map<string, boolean>(),
    /** The commits whose stale rescan came back partial: they keep their complete scan, and their tab says so. */
    keptComplete: new Set<string>(),
    /** The scans a suspension stopped, asked again when it ends (`resumeWork`). */
    interrupted: [] as { sha: string; force: boolean; replace: boolean; auto: boolean; repoPath: string }[],
    /**
     * A scan that failed in sight, with its commit: the scans queued after it don't take its error away when they end,
     * a scan of that commit without an error does.
     */
    failedInSight: null as { sha: string; message: string } | null,
    /** Its command-line tool was missing at the last scan: no commit without a scan can get one until it is installed. */
    toolMissing: false,
  };
}

export function createSnykService(ports: SnykServicePorts) {
  const { app } = ports;
  const isAvailable = (): boolean => {
    const current = ports.config();
    return current.enabled && ports.token.isSet(current);
  };
  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => SNYK_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));
  /** The token as a scan asks for it, when Snyk runs: why there is none, thrown. */
  const scanToken = async (): Promise<string> => {
    const token = await ports.token.get(ports.config());
    if (!token) throw new Error(missingToken());
    return token;
  };

  let session = newSession();
  /** Commits whose whole cached scan is being read for a tab. */
  const readingSHAs = new Set<string>();
  const scanningSHAs = new Set<string>();
  const queue: ScanQueueEntry[] = [];
  const queuedBySHA = new Map<string, ScanQueueEntry>();
  let activeEntry: ScanQueueEntry | null = null;
  let activeController: AbortController | null = null;
  let epoch = 0;
  /** The dependencies the shown working tree scan is of (`workingTreeFingerprint`): another reading drops it. */
  let workingTreeBasis: string | null = null;
  let disposed = false;
  /**
   * A scan that failed out of sight, with its commit: a scan of that commit without an error takes it away. Finished
   * scans need no message, the footer hint just goes away.
   */
  let failedOutOfSight: { sha: string; message: string } | null = null;
  const setFailedOutOfSight = (failed: { sha: string; message: string } | null) => {
    failedOutOfSight = failed;
    ports.onBackgroundError(failed);
  };
  const clearBackgroundError = () => setFailedOutOfSight(null);
  const setToolMissing = (missing: boolean) => {
    if (session.toolMissing === missing) return;
    session.toolMissing = missing;
    ports.onResultsChange();
  };
  /** What the status is once the queue is done: the error of a scan that failed in sight, else idle. */
  const settledStatus = () => (session.failedInSight ? providerError(session.failedInSight.message) : providerIdle());
  const current = (expectedEpoch: number, repoPath: string) =>
    expectedEpoch === epoch && repoPath === app.repoPath() && !disposed && !app.suspended();

  function publishResults(): void {
    ports.onResultsChange();
    app.setBadges(buildSnykGraphBadges([...session.summaries.values(), ...session.results.values()]));
  }

  function mergeResult(result: SnykScanResult, expectedEpoch: number, rescan = false): void {
    if (keepResult(result, expectedEpoch, rescan)) publishResults();
  }

  /** Keeps a result that replaces what is held, without publishing it: whether it did. */
  function keepResult(result: SnykScanResult, expectedEpoch: number, rescan = false): boolean {
    if (disposed || app.suspended() || expectedEpoch !== epoch) return false;
    const sha = result.sha.toLowerCase();
    const existing = session.results.get(sha);
    if (!shouldReplaceSnykResult(existing, result, rescan)) return false;
    session.results.set(sha, result);
    session.summaries.delete(sha);
    session.shown = session.shown.filter(held => held !== sha);
    return true;
  }

  /**
   * A scan read from the cache only to be shown: the last few such are held whole, an earlier one as its badge's
   * summary (read again when shown). One kept otherwise since (a scan, a configured tip's read) is no longer such.
   */
  function holdShown(sha: string): void {
    session.shown.push(sha);
    while (session.shown.length > SHOWN_SCANS_HELD) {
      const earlier = session.shown.shift() as string;
      const scan = session.results.get(earlier);
      if (!scan) continue;
      session.results.delete(earlier);
      session.summaries.set(earlier, summarizeSnykScan(scan));
    }
  }

  function clearQueuedScans(): void {
    for (const entry of queue.splice(0)) entry.resolve(null);
    queuedBySHA.clear();
    scanningSHAs.clear();
    ports.onScanningChange();
  }

  /** Suspension: the running scan stops, the queue empties; results stay. What was asked for runs once it ends. */
  function cancelWork(): void {
    const stopped = [...(activeEntry?.epoch === epoch ? [activeEntry] : []), ...queue.filter(e => e.epoch === epoch)];
    session.interrupted = [
      ...session.interrupted,
      ...stopped.map(({ sha, force, replace, auto, repoPath }) => ({ sha, force, replace, auto, repoPath })),
    ];
    // Nothing scans now: the footer's spinner stops.
    if (app.status().kind === "loading") app.setStatus(settledStatus());
    epoch++;
    activeController?.abort();
    activeController = null;
    clearQueuedScans();
    session.cacheProbeAttempted.clear();
    if (readingSHAs.size > 0) {
      readingSHAs.clear();
      ports.onScanningChange();
    }
    for (const sha of session.autoScanAttempted) if (!session.results.has(sha)) session.autoScanAttempted.delete(sha);
  }

  /** The suspension ended: the scans it stopped are asked again, in their order, for the repository still open. */
  function resumeWork(): void {
    if (disposed || app.suspended()) return;
    const again = session.interrupted;
    session.interrupted = [];
    for (const { sha, force, replace, auto, repoPath } of again)
      if (repoPath === app.repoPath()) void enqueueScan(sha, force, replace, auto);
  }

  /** Another repository, provider switch or token: everything starts over. */
  function resetForIdentityChange(): void {
    cancelWork();
    session = newSession();
    clearBackgroundError();
    publishResults();
    const settings = ports.config();
    app.setStatus(
      settings.enabled && !ports.token.isSet(settings) ? providerUnavailable(missingToken()) : providerIdle(),
    );
    ports.onWorkChange();
  }

  function createQueueEntry(sha: string, force: boolean, replace: boolean, auto: boolean): ScanQueueEntry {
    let resolve!: (result: SnykScanResult | null) => void;
    const promise = new Promise<SnykScanResult | null>(settle => {
      resolve = settle;
    });
    return { sha, force, replace, auto, epoch, repoPath: app.repoPath(), promise, resolve };
  }

  /**
   * The next scan to run. An automatic one whose commit is no longer a configured tip (the branch taken out of the
   * setting, moved or deleted), or a stale rescan the settings no longer ask for (Rescan stale off, Stale after
   * raised), is dropped, and read again if it comes back; a scan the user asked for always runs.
   */
  function nextEntry(): ScanQueueEntry | undefined {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      queuedBySHA.delete(entry.sha);
      if (!entry.auto) return entry;
      const staleScan = session.staleRescansAsked.get(entry.sha);
      const wanted = !entry.force || (staleScan !== undefined && staleRescanWanted(staleScan));
      if (session.configuredTips.has(entry.sha) && wanted) return entry;
      session.autoScanAttempted.delete(entry.sha);
      session.staleRescansAsked.delete(entry.sha);
      entry.resolve(null);
      scanningSHAs.delete(entry.sha);
      ports.onScanningChange();
    }
    // The last one was dropped: nothing scans now.
    if (app.status().kind === "loading") app.setStatus(settledStatus());
    return undefined;
  }

  /**
   * Whether a queued stale rescan still runs, its cached scan read again as it starts: one fresh since (another
   * window's) is taken instead, and a cache that can't be read runs nothing (each scan can cost a Snyk test; a reload
   * asks again). The settings and the tip are checked again once read.
   */
  async function staleRescanStillWanted(entry: ScanQueueEntry, signal: AbortSignal): Promise<boolean> {
    const s = session;
    let cached: SnykScanResult | null = null;
    let read = true;
    try {
      cached = await ports.readCache(entry.repoPath, entry.sha, {
        maxCachedScans: ports.config().maxCachedScans,
        touch: false,
        strict: true,
      });
    } catch {
      read = false;
    }
    if (signal.aborted || !current(entry.epoch, entry.repoPath)) return false;
    if (cached) mergeResult(cached, entry.epoch);
    const scannedAt = cached?.scannedAt ?? s.staleRescansAsked.get(entry.sha);
    if (read && s.configuredTips.has(entry.sha) && scannedAt !== undefined && staleRescanWanted(scannedAt)) return true;
    s.autoScanAttempted.delete(entry.sha);
    s.staleRescansAsked.delete(entry.sha);
    return false;
  }

  async function drainQueue(): Promise<void> {
    if (disposed || app.suspended() || activeEntry || queue.length === 0) return;
    const entry = nextEntry();
    if (!entry) return;
    activeEntry = entry;
    const controller = new AbortController();
    activeController = controller;
    let scanResult: SnykScanResult | null = null;
    // The token gave none: Snyk never ran, so no test of the quota was spent.
    let noToken = false;

    if (entry.epoch === epoch) app.setStatus(providerLoading());
    try {
      const settings = ports.config();
      const ofWorkingTree = entry.sha === UNCOMMITTED_HASH;
      let basis: string | null = null;
      // Snyk asks for its token only when it runs: a scan that never asked was the cache's answer.
      let ran = false;
      const token = () => {
        ran = true;
        return scanToken().catch(error => {
          noToken = true;
          throw error;
        });
      };
      if (ofWorkingTree) {
        // Read when it starts, not when it was queued: it snapshots the files as they are then.
        basis = await ports.workingTreeFingerprint(entry.repoPath, controller.signal);
        scanResult = await ports.scanWorkingTree({
          repoPath: entry.repoPath,
          token,
          withheld: ports.withheld?.(),
          signal: controller.signal,
        });
        // Its dependencies changed while it scanned: what it found may be of files that are gone.
        if ((await ports.workingTreeFingerprint(entry.repoPath, controller.signal)) !== basis) scanResult = null;
      } else if (!entry.auto || !entry.force || (await staleRescanStillWanted(entry, controller.signal))) {
        scanResult = await ports.scan({
          repoPath: entry.repoPath,
          sha: entry.sha,
          token,
          withheld: ports.withheld?.(),
          signal: controller.signal,
          force: entry.force,
          replace: entry.replace,
          maxCachedScans: settings.maxCachedScans,
        });
      }
      const current = !controller.signal.aborted && !app.suspended() && entry.epoch === epoch;
      if (
        scanResult &&
        !controller.signal.aborted &&
        !app.suspended() &&
        entry.epoch === epoch &&
        entry.repoPath === app.repoPath()
      ) {
        // Only a scan Snyk ran says the tool is there: a cached one (this window's or another's) says nothing of it.
        // The working tree's scan replaces the last whatever it found: it is of other files.
        mergeResult(scanResult, entry.epoch, entry.replace || ofWorkingTree);
        if (ofWorkingTree) workingTreeBasis = basis;
        if (failedOutOfSight?.sha === entry.sha) clearBackgroundError();
        if (session.failedInSight?.sha === entry.sha) session.failedInSight = null;
        // A partial result that lost to the complete scan shown here (the cache had none left to keep) says so too.
        const shown = session.results.get(entry.sha);
        const keptComplete = Boolean(scanResult.partial && shown && !shown.partial);
        if (keptComplete !== session.keptComplete.has(entry.sha)) {
          if (keptComplete) session.keptComplete.add(entry.sha);
          else session.keptComplete.delete(entry.sha);
          ports.onResultsChange();
        }
        if (ran) setToolMissing(false);
        app.noteSuccess();
        // Coverage gaps (failed or skipped projects) show in the Dependencies tab, not the banner.
        if (queue.length === 0) app.setStatus(settledStatus());
      } else if (current && entry.repoPath === app.repoPath()) {
        // Dropped: its dependencies changed while it scanned. The scan before it is of older files still, so it goes
        // too, and the tab says why nothing shows.
        if (ofWorkingTree && session.results.delete(UNCOMMITTED_HASH)) publishResults();
        app.setStatus(ofWorkingTree ? providerWarning(SNYK_BANNER.workingTreeChanged) : settledStatus());
      }
    } catch (error) {
      if (
        !controller.signal.aborted &&
        !app.suspended() &&
        entry.epoch === epoch &&
        entry.repoPath === app.repoPath()
      ) {
        const message = error instanceof Error ? error.message : String(error);
        // Snyk refused the token: a command's is forgotten, so the next scan runs the command again.
        if (failureOf(error) === "auth") ports.token.refused(ports.config());
        // A partial rescan kept the complete scan: Snyk still works, so the commit's tab notice says so, not the status.
        const partial = failureOf(error) === "partial";
        if (failureOf(error) === "tool") setToolMissing(true);
        // A partial rescan ran the tool: it is there.
        else if (partial) setToolMissing(false);
        if (partial) {
          session.keptComplete.add(entry.sha);
          ports.onResultsChange();
          if (queue.length === 0) app.setStatus(settledStatus());
        } else {
          app.setStatus(providerError(message));
          if (app.view() !== "snyk") setFailedOutOfSight({ sha: entry.sha, message });
          else session.failedInSight = { sha: entry.sha, message };
        }
        // Signed in since, a Reload asks for its stale rescan again.
        if (noToken) session.staleRescansAsked.delete(entry.sha);
      }
    } finally {
      entry.resolve(controller.signal.aborted || entry.epoch !== epoch ? null : scanResult);
      activeEntry = null;
      if (activeController === controller) activeController = null;
      if (!queuedBySHA.has(entry.sha)) {
        scanningSHAs.delete(entry.sha);
        ports.onScanningChange();
      }
      void drainQueue();
    }
  }

  function enqueueScan(sha: string, force: boolean, replace = force, auto = false): Promise<SnykScanResult | null> {
    if (disposed || app.suspended()) return Promise.resolve(null);
    const normalizedSHA = sha.trim().toLowerCase();
    if (!EXACT_SHA.test(normalizedSHA)) {
      app.setStatus(providerError(SNYK_BANNER.exactCommit));
      return Promise.resolve(null);
    }
    if (!isAvailable()) {
      const settings = ports.config();
      app.setStatus(providerUnavailable(settings.enabled ? missingToken() : SNYK_BANNER.disabled));
      return Promise.resolve(null);
    }
    if (activeEntry?.epoch === epoch && activeEntry.sha === normalizedSHA) {
      if ((!force || activeEntry.force) && (!replace || activeEntry.replace)) return activeEntry.promise;
    }
    const queued = queuedBySHA.get(normalizedSHA);
    if (queued) {
      if (force) queued.force = true;
      if (replace) queued.replace = true;
      if (!auto) queued.auto = false;
      return queued.promise;
    }
    const entry = createQueueEntry(normalizedSHA, force, replace, auto);
    queue.push(entry);
    queuedBySHA.set(normalizedSHA, entry);
    if (!scanningSHAs.has(normalizedSHA)) {
      scanningSHAs.add(normalizedSHA);
      ports.onScanningChange();
    }
    void drainQueue();
    return entry.promise;
  }

  /**
   * The graph's commits: their cached scans show. Only what the badges need is read, for all of them at once; a
   * commit's whole scan is read when a tab shows it (`readCachedScan`). Neither counts as a use.
   */
  function readGraphScans(repoPath: string, visibleSHAs: readonly string[]): void {
    const settings = ports.config();
    if (!settings.enabled || !repoPath || visibleSHAs.length === 0) return;
    const { results, summaries, cacheProbeAttempted } = session;
    const held = new Set([...results.keys(), ...summaries.keys()]);
    const toRead = selectSnykCacheProbes(visibleSHAs, held, cacheProbeAttempted);
    if (toRead.length === 0) return;
    for (const sha of toRead) cacheProbeAttempted.add(sha);
    // The working tree is never cached.
    const wanted = new Set(toRead.filter(sha => sha !== UNCOMMITTED_HASH));
    if (wanted.size === 0) return;
    const expectedEpoch = epoch;
    void (async () => {
      const stored = await ports.readSummaries(repoPath).catch(() => null);
      if (!current(expectedEpoch, repoPath)) return;
      // Not read (the cache busy a moment): the next look at the graph asks again.
      if (stored === null) {
        for (const sha of toRead) cacheProbeAttempted.delete(sha);
        return;
      }
      let kept = false;
      for (const summary of stored) {
        const sha = summary.sha.toLowerCase();
        if (!wanted.has(sha) || results.has(sha)) continue;
        summaries.set(sha, summary);
        kept = true;
      }
      // One publish: each rebuilds every badge and wakes the rows showing them.
      if (kept) publishResults();
    })();
  }

  /** The configured branches' tips, and with Latest tag on their newest tags: each new one's cached scan, else a scan. */
  function autoScanTips(repoPath: string, branches: readonly SnykBranch[]): void {
    // A tag Git still looks for is of the branches as they were.
    const tagRead = ++session.tagReads;
    // Branches shown before Git read them again (a repository shown again, a reload) may have moved since. A Git read
    // that fails keeps the mark: no automatic scan until the next read succeeds, as intended. Their tips count as
    // configured no longer: a queued automatic scan of one is dropped, and Git's read asks again for what is still wanted.
    if (branches.some(branch => branch.restored)) {
      session.configuredTips = new Set();
      return;
    }
    const settings = ports.config();
    const s = session;
    // Only the tips codepulse opens on have a stale scan scanned again: a branch that moves to one waits for a reload.
    const opening = !s.branchesRead;
    const tips = collectSnykAutoScanTips(branches, settings.autoScanBranches);
    if (!settings.scanLatestTag || settings.autoScanBranches.length === 0) s.tagTips = [];
    s.configuredTips = new Set([...tips, ...s.tagTips]);
    if (!repoPath || !isAvailable()) return;
    // Without a token the branches don't count as read: the first read with one is Snyk opening.
    if (branches.length > 0) s.branchesRead = true;
    if (settings.autoScanBranches.length === 0) return;
    readTips(repoPath, tips, opening);
    if (settings.scanLatestTag) void autoScanTags(repoPath, branches, tips, tagRead);
  }

  /** The newest tag on each configured branch: scanned as the branches' tips are. */
  async function autoScanTags(
    repoPath: string,
    branches: readonly SnykBranch[],
    tips: readonly string[],
    read: number,
  ): Promise<void> {
    const s = session;
    const expectedEpoch = epoch;
    const tags = await latestTags(branches, ports.config().autoScanBranches, sha =>
      ports.latestTag(repoPath, sha),
    ).catch(
      // Git can't say (told in Debug): the tags it said last stay, and the next look at the branches asks again.
      () => null,
    );
    // The branches were shown or read again since (one moved, a new tag), another repository, or turned off.
    if (!tags || read !== s.tagReads || !current(expectedEpoch, repoPath) || !ports.config().scanLatestTag) return;
    const opening = !s.tagsRead;
    s.tagsRead = true;
    s.tagTips = tags.map(tag => tag.sha);
    s.configuredTips = new Set([...tips, ...s.tagTips]);
    readTips(repoPath, s.tagTips, opening);
  }

  /** Each tip not asked for yet: its cached scan, else a scan. `opening`: a stale one is scanned again. */
  function readTips(repoPath: string, tips: readonly string[], opening: boolean): void {
    const settings = ports.config();
    const s = session;
    const expectedEpoch = epoch;
    for (const sha of tips) {
      if (s.autoScanAttempted.has(sha)) continue;
      s.autoScanAttempted.add(sha);
      s.tipReads.set(sha, opening || s.tipReads.get(sha) === true);
      // Strict: a cache that can't be read is no reason to scan (each scan can cost a Snyk test).
      void ports.readCache(repoPath, sha, { maxCachedScans: settings.maxCachedScans, strict: true }).then(
        cached => {
          if (!current(expectedEpoch, repoPath)) return;
          const checkStale = s.tipReads.get(sha) === true;
          s.tipReads.delete(sha);
          if (cached) mergeResult(cached, expectedEpoch);
          // Taken out of the configured branches, moved or deleted while it read: nothing runs for it, and it is read
          // again if put back.
          if (!s.configuredTips.has(sha)) {
            s.autoScanAttempted.delete(sha);
            return;
          }
          if (cached) {
            if (checkStale) rescanIfStale(sha, cached);
            return;
          }
          // A scan that failed isn't asked again on the next branch change: each would cost a test of the quota, and
          // bring back the banner. Scan commit asks again, as do another token, another repository and the cache screen.
          void enqueueScan(sha, false, false, true);
        },
        // Not read (the cache busy a moment, or unreadable: said in Debug): nothing scans, and the next look at the
        // branches asks again.
        () => {
          s.tipReads.delete(sha);
          s.autoScanAttempted.delete(sha);
        },
      );
    }
  }

  /**
   * A configured tip's scan past Stale after is scanned again, with Rescan stale on: Snyk publishes new
   * vulnerabilities every day. Once per stale scan, and the old one shows until the new one is in. A partial result
   * doesn't replace a complete one: only a rescan the user started does.
   */
  function rescanIfStale(sha: string, scan: Pick<SnykScanResult, "scannedAt">): void {
    if (!staleRescanWanted(scan.scannedAt)) return;
    if (session.staleRescansAsked.get(sha) === scan.scannedAt) return;
    session.staleRescansAsked.set(sha, scan.scannedAt);
    void enqueueScan(sha, true, false, true);
  }

  /** Whether the settings, as they are now, ask for a scan made then to be scanned again. */
  function staleRescanWanted(scannedAt: string): boolean {
    const settings = ports.config();
    return settings.rescanStale && isStaleSnykScan(scannedAt, ports.now?.() ?? Date.now(), settings.staleAfterDays);
  }

  /**
   * Reload: a token command that gave none runs again (signed in since), and the configured tips whose scan went stale
   * since codepulse opened are scanned again.
   */
  function rescanStaleTips(repoPath: string, branches: readonly SnykBranch[]): void {
    const settings = ports.config();
    ports.token.retry(settings);
    if (!repoPath || repoPath !== app.repoPath() || !isAvailable() || app.suspended()) return;
    // Git hasn't read them yet: its first read is the repository opening, which rescans what is stale.
    if (branches.some(branch => branch.restored)) {
      session.configuredTips = new Set();
      session.tagReads++;
      return;
    }
    const tips = new Set([...collectSnykAutoScanTips(branches, settings.autoScanBranches), ...session.tagTips]);
    session.configuredTips = tips;
    for (const sha of tips) {
      const scan = session.results.get(sha);
      if (scan) rescanIfStale(sha, scan);
      // Its cached scan is still being read: checked once it is in.
      else if (session.tipReads.has(sha)) session.tipReads.set(sha, true);
    }
  }

  return {
    /** A commit's scan, or null. Not reactive: the adapter makes it so. */
    getCommitData: (sha: string) => session.results.get(sha.toLowerCase()) ?? null,
    /** Whether a commit's stale rescan came back partial and its complete scan was kept. Not reactive. */
    keptComplete: (sha: string) => session.keptComplete.has(sha.toLowerCase()),
    /** Whether a commit is being scanned or waits for it. Not reactive: the adapter makes it so. */
    isScanning: (sha: string) => scanningSHAs.has(sha.toLowerCase()),
    /** How many commits scan or wait. */
    scanningCount: () => scanningSHAs.size,
    /** Scan or Rescan, asked for: a command that gave no token runs again (signed in since). */
    scanCommit: (sha: string, force = false) => {
      ports.token.retry(ports.config());
      return enqueueScan(sha, force);
    },
    /**
     * One commit's cached scan, read without scanning (and without counting as a use): for a tab that shows it, the
     * graph's commits holding only what their badge needs, and for a commit the Dashboard shows a scan of.
     */
    readCachedScan: async (sha: string) => {
      const key = sha.toLowerCase();
      const repoPath = app.repoPath();
      if (session.results.has(key) || readingSHAs.has(key) || key === UNCOMMITTED_HASH || !repoPath || app.suspended())
        return;
      const expectedEpoch = epoch;
      readingSHAs.add(key);
      ports.onScanningChange();
      try {
        const cached = await ports.readCache(repoPath, key, {
          maxCachedScans: ports.config().maxCachedScans,
          touch: false,
        });
        if (expectedEpoch !== epoch || repoPath !== app.repoPath() || disposed) return;
        // Gone from the cache since its summary was read (evicted, damaged): the commit shows as not scanned.
        if (!cached) {
          if (session.summaries.delete(key)) publishResults();
        } else if (keepResult(cached, epoch)) {
          holdShown(key);
          publishResults();
        }
      } finally {
        if (expectedEpoch === epoch && readingSHAs.delete(key)) ports.onScanningChange();
      }
    },
    /** What a commit's badge shows: its scan, or what the cache keeps of it. Not reactive: the adapter makes it so. */
    getSummary: (sha: string): SnykScanSummary | null => {
      const key = sha.toLowerCase();
      return session.results.get(key) ?? session.summaries.get(key) ?? null;
    },
    /** Whether a commit's whole cached scan is being read for a tab. Not reactive: the adapter makes it so. */
    isReading: (sha: string) => readingSHAs.has(sha.toLowerCase()),
    /**
     * The working tree was read again: its scan goes once its dependencies read otherwise than when it started (a
     * manifest's contents, a new one, another HEAD). Other files changing keep it.
     */
    checkWorkingTree: async () => {
      const repoPath = app.repoPath();
      const scan = session.results.get(UNCOMMITTED_HASH);
      if (!scan || !repoPath || disposed) return;
      const expectedEpoch = epoch;
      const basis = workingTreeBasis;
      const now = await ports.workingTreeFingerprint(repoPath).catch(() => null);
      if (expectedEpoch !== epoch || repoPath !== app.repoPath() || disposed) return;
      // Only the scan it checked: a rescan that showed while it read is of newer dependencies than it read.
      if (session.results.get(UNCOMMITTED_HASH) !== scan || now === basis) return;
      session.results.delete(UNCOMMITTED_HASH);
      publishResults();
    },
    isAvailable,
    /** Its command-line tool was missing at the last scan (the failure kind `tool`). */
    toolMissing: () => session.toolMissing,
    cancelWork,
    resumeWork,
    resetForIdentityChange,
    clearBackgroundError,
    readGraphScans,
    autoScanTips,
    rescanStaleTips,
    /** The adapter's owner is gone: nothing runs on. */
    dispose: () => {
      disposed = true;
      session.interrupted = [];
      epoch++;
      activeController?.abort();
      activeController = null;
      clearQueuedScans();
    },
  };
}
