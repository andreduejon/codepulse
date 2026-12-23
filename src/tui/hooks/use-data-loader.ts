import { type Accessor, batch, createEffect, onCleanup, untrack } from "solid-js";
import { createGitDataService } from "../../core/git/data-service";
import type { FastForwardResult } from "../../core/git/log";
import type { GitPort } from "../../core/git/port";
import { createRefreshGate, type RefreshGate } from "../../core/git/refresh-gate";
import { monotonicNow } from "../../core/monotonic";
import { RECENT_APPS, rememberRecent } from "../../core/recent";

/** How long after mounting (or a switch) the working tree's watch is set up: off the first frame. */
const WATCH_DELAY_MS = 1_000;

import type { AppActions, AppState } from "../context/state";

interface UseDataLoaderOptions {
  /** Git, through the app's port. */
  git: GitPort;
  /** Absolute path to the git repository. */
  repoPath: Accessor<string>;
  /** Initial branch to scope the log to on mount. */
  initialBranch?: string;
  /** Reactive app state — passed directly to avoid reading from context before the Provider renders. */
  state: AppState;
  /** App actions — passed directly to avoid reading from context before the Provider renders. */
  actions: AppActions;
  /** Menu → Repository → Preferences → Auto fast-forward: `f` and Auto fetch fast-forward too. Off by default. */
  autoFastForward?: Accessor<boolean>;
  /** After a fast-forward: `explicit` for ctrl+f and `:pull`, which always report. */
  onFastForward?: (result: FastForwardResult, explicit: boolean) => void;
}

interface UseDataLoaderResult {
  /** Reload all git data (branches, commits, stashes, working tree). */
  loadData: (branch?: string, stickyHash?: string, silent?: boolean, preserveLoaded?: boolean) => Promise<void>;
  /** Load the next page of commits and append to the existing list. */
  loadMoreData: () => Promise<void>;
  /** Read the next page without showing it, for `loadMoreData` to take at once. */
  readAhead: () => void;
  /** Fetch from the configured remote and reload data; `pull` (ctrl+f, `:pull`) also fast-forwards. */
  handleFetch: (mode?: "fetch" | "pull") => Promise<void>;
}

/**
 * Manages all git data loading for the app:
 * - Initial load on mount
 * - `loadData`: full reload (branches, commits, stashes, working tree)
 * - `loadMoreData`: pagination (next page of commits), `readAhead`: that page read before it is asked for
 * - `handleFetch`: fetch from remote then reload
 * - Local auto-refresh timer (driven by `state.autoRefreshInterval()`)
 * - Remote auto-fetch timer (driven by `state.autoFetchInterval()`)
 *
 * All abort controllers and timers are cleaned up via `onCleanup`.
 *
 * Accepts `state` and `actions` directly rather than calling `useAppState()`, because
 * this hook is called during AppContent's setup phase — before the AppStateContext.Provider
 * is rendered in the JSX return. Reading from context at that point would return undefined.
 */
export function useDataLoader({
  repoPath,
  git,
  initialBranch,
  state,
  actions,
  autoFastForward,
  onFastForward,
}: UseDataLoaderOptions): UseDataLoaderResult {
  const initialRepoPath = repoPath();
  let initialBranchShown = false;
  const service = createGitDataService({
    git,
    repoPath,
    state,
    actions,
    batch,
    autoFastForward,
    onFastForward,
  });
  const { loadData, handleFetch } = service;

  // ── Initial load on mount ─────────────────────────────────────────
  createEffect(() => {
    const path = repoPath();
    service.newRepository();
    untrack(() => {
      const stickyHash = state.selectedCommit()?.hash;
      // The configured branch is the graph's branch view, so paging, refreshes and path filters keep to it too. At
      // startup: a switch to a repository sets its own (repo-session.ts).
      if (path === initialRepoPath && initialBranch && !initialBranchShown) {
        initialBranchShown = true;
        actions.setViewingBranch(initialBranch);
      }
      // A repository shown before comes back with its graph (repo-session.ts): it stays on screen while it is read
      // again, as a refresh is, instead of blanking until the read ends. Only its working tree when its Git folders
      // are as its last read left them.
      const restored = state.graphRows().length > 0 && !state.loading();
      void (restored ? readDue(path, false, true) : loadData(undefined, stickyHash));
    });
    // Load initial fetch time
    git.getLastFetchTime(path).then(time => {
      if (repoPath() === path) actions.setLastFetchTime(time);
    });
  });

  // ── Local auto-refresh timer ──────────────────────────────────────
  // It reads only when something changed: the repository's fingerprint (refs, HEAD, the index…, no Git process) or a
  // file of the working tree (a watch), with a full read every few minutes as a net. Idle, it starts no Git process.
  let autoRefreshTimer: ReturnType<typeof setInterval> | null = null;
  /** The last few repositories' gates: back in one, what its last read saw is still known. */
  let gates = new Map<string, RefreshGate>();
  // The monotonic clock: the wall clock jumping back (a sleep, a time sync) would put off the full read.
  const gateOf = (path: string) => {
    const gate = gates.get(path) ?? createRefreshGate(monotonicNow);
    gates = rememberRecent(gates, path, gate, RECENT_APPS);
    return gate;
  };
  /** The repository the timer's effect last ran for: run again for it, the settings changed. */
  let gatePath: string | null = null;
  let watch: ReturnType<NonNullable<GitPort["watchWorkTree"]>> = null;
  let watchTimer: ReturnType<typeof setTimeout> | null = null;
  const stopWatch = () => {
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = null;
    watch?.stop();
    watch = null;
  };
  let reading = false;
  /** The hook's owner is gone: a tick whose fingerprint answers now starts nothing. */
  let disposed = false;
  createEffect(() => {
    const interval = state.autoRefreshInterval();
    const path = repoPath();
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }
    stopWatch();
    const gate = gateOf(path);
    if (path === gatePath) gate.reset();
    gatePath = path;
    if (interval > 0) {
      // Set up off the first frame. What changed before it watched is read: its start counts as a change.
      watchTimer = setTimeout(() => {
        watchTimer = null;
        watch = git.watchWorkTree?.(path, gate.treeChanged) ?? null;
        gate.treeChanged();
      }, WATCH_DELAY_MS);
      autoRefreshTimer = setInterval(() => {
        // Not over a load that runs (the first, an `r`): it would cancel it.
        if (state.fetching() || state.loading() || reading) return;
        reading = true;
        void readDue(path, watch?.watching() ?? false).finally(() => {
          reading = false;
        });
      }, interval);
    }
  });

  /**
   * What the repository's gate says is due, read: nothing, its working tree, or everything. `restored`: shown again
   * from before, its graph is read again in full when it was read in another view (a branch viewed then).
   */
  async function readDue(path: string, watching: boolean, restored = false): Promise<void> {
    const gate = gateOf(path);
    const fingerprint = () => git.repoFingerprint?.(path).catch(() => null) ?? Promise.resolve(null);
    const before = await fingerprint();
    if (disposed || repoPath() !== path) return;
    const due = gate.due(before, watching);
    const kind = restored && due === "worktree" && !service.showsLoadedView() ? "full" : due;
    if (kind === "none") return;
    gate.begin();
    // Shown again from before (repo-session.ts), its refs as they were: Snyk need not wait for Git to read them.
    if (kind === "worktree" && state.branches().some(branch => branch.restored))
      actions.setBranches(state.branches().map(({ restored: _, ...branch }) => branch));
    const stickyHash = state.selectedCommit()?.hash;
    const read =
      kind === "worktree" ? await service.refreshWorkTree() : await loadData(undefined, stickyHash, true, true);
    if (disposed || repoPath() !== path) return;
    // A failed read (Git busy, the working tree unreadable) is read again next time. A working-tree read that
    // fell back to a full one (nothing shown yet, a load running) still counts as a working-tree read: the
    // safety net isn't put off, so one extra full read may follow. Harmless, and simpler than telling them apart.
    if (read) gate.read(before, await fingerprint(), kind);
    else gate.reset();
  }

  // ── Remote auto-fetch timer ───────────────────────────────────────
  let autoFetchTimer: ReturnType<typeof setInterval> | null = null;
  createEffect(() => {
    const interval = state.autoFetchInterval();
    if (autoFetchTimer) {
      clearInterval(autoFetchTimer);
      autoFetchTimer = null;
    }
    if (interval > 0) {
      autoFetchTimer = setInterval(() => {
        void handleFetch();
      }, interval);
    }
  });
  onCleanup(() => {
    disposed = true;
    if (autoRefreshTimer) clearInterval(autoRefreshTimer);
    if (autoFetchTimer) clearInterval(autoFetchTimer);
    stopWatch();
    // Stop in-flight git work so it cannot write into state after disposal.
    service.dispose();
  });

  return {
    loadData: async (...args: Parameters<typeof loadData>) => {
      await loadData(...args);
    },
    loadMoreData: service.loadMoreData,
    readAhead: service.readAhead,
    handleFetch,
  };
}
