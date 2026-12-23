/**
 * The repository's Git data for the graph, without any UI framework: the first load and reloads (history, branches,
 * tags, stashes, the working tree; HEAD found past the first page), pages of older history, and fetching (with
 * fast-forward). A reload that brings the same commits and refs keeps the rows and updates only what changed beside
 * them. A newer load supersedes an older one, and nothing from another repository is written.
 *
 * The Solid hook (hooks/use-data-loader.ts) gives it the app's state as ports and runs its timers.
 */
import { BANNER, bannerOrFallback, debugError } from "../banner";
import { RECENT_APPS, rememberRecent } from "../recent";
import { buildGraph, getMaxGraphColumns } from "./graph";
import {
  buildStashByParent,
  computeSilentMaxCount,
  computeTargetIndex,
  findCurrentHeadHash,
  headIsUnborn,
  injectUncommittedNode,
  isStaleResult,
} from "./loading";
import { currentBranchOf, type FastForwardResult } from "./log";
import { mergeCommitPages } from "./merge-pages";
import type { GitPort } from "./port";
import type { Branch, Commit, GraphRow, TagInfo } from "./types";
import { isUncommittedHash } from "./types";

/** What the loader reads of the app's state. */
export interface GitDataState {
  commits: () => Commit[];
  branches: () => Branch[];
  tagDetails: () => Map<string, TagInfo>;
  stashByParent: () => Map<string, Commit[]>;
  cursorIndex: () => number;
  selectedCommit: () => Commit | null;
  /** The branch the graph shows on its own, or null for the usual view. */
  viewingBranch: () => string | null;
  showAllBranches: () => boolean;
  /** The page size. */
  maxCount: () => number;
  fetching: () => boolean;
  hasMore: () => boolean;
  /** The error shown: a working tree readable again clears its own. */
  error: () => string | null;
}

/** What the loader changes in the app's state. */
export interface GitDataActions {
  setCommits: (commits: Commit[]) => void;
  setGraphRows: (rows: GraphRow[]) => void;
  setMaxGraphColumns: (columns: number) => void;
  setBranches: (branches: Branch[]) => void;
  setCurrentBranch: (branch: string) => void;
  setRepoPath: (path: string) => void;
  setRemoteUrl: (url: string) => void;
  setTagDetails: (tags: Map<string, TagInfo>) => void;
  setStashByParent: (map: Map<string, Commit[]>) => void;
  setCursorIndex: (index: number) => void;
  setScrollTargetIndex: (index: number) => void;
  /** The working tree was read again: the selected Uncommitted row reloads its files. */
  noteWorkingTreeRead: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setLastFetchTime: (time: Date | null) => void;
  setFetching: (fetching: boolean, history?: boolean) => void;
  setHasMore: (hasMore: boolean) => void;
  setHistoryError: (failed: boolean) => void;
  /** The branch the graph shows on its own, or null for the usual view. */
  setViewingBranch: (branch: string | null) => void;
}

export interface GitDataPorts {
  git: GitPort;
  /** The repository shown now: a load for another one is dropped. */
  repoPath: () => string;
  state: GitDataState;
  actions: GitDataActions;
  /** Applies several changes as one (Solid's batch); calling `fn` will do. */
  batch: (fn: () => void) => void;
  /** Menu → Repository → Preferences → Auto fast-forward: a fetch fast-forwards too. */
  autoFastForward?: () => boolean;
  /** After a fast-forward: `explicit` for ctrl+f and `:pull`, which always report. */
  onFastForward?: (result: FastForwardResult, explicit: boolean) => void;
}

export function createGitDataService(ports: GitDataPorts) {
  const { git, repoPath, state, actions, batch, autoFastForward, onFastForward } = ports;

  let loadAbortCtrl: AbortController | null = null;
  /** The stashes the last load read, every one: a stash is shown once the commit it is based on is loaded. */
  let loadedStashes: Commit[] = [];
  /** Whether the running load shows its loading (not a quiet one). */
  let loadVisible = false;
  let loadMoreAbortCtrl: AbortController | null = null;
  /**
   * The next page, read before the graph asks for it (`readAhead`): the page it reads (`key`), its Git read, and what
   * stops it. Only its commits are kept; the graph takes them as it asks, so nothing moves on screen as it lands.
   */
  let ahead: { key: string; page: Promise<Commit[]>; ctrl: AbortController } | null = null;
  const dropAhead = () => {
    ahead?.ctrl.abort();
    ahead = null;
  };
  /** The fetch under way: another repository or `dispose` stops it. A fast-forward isn't stopped halfway; it is short. */
  let fetchAbortCtrl: AbortController | null = null;
  /** The owner is gone: nothing starts any more. */
  let disposed = false;
  /** The view each recent repository's graph was last read in: one shown again in another must be read again. */
  let loadedViews: ReadonlyMap<string, string> = new Map();
  const viewNow = () => JSON.stringify([state.viewingBranch(), state.showAllBranches(), state.maxCount()]);

  async function loadData(
    branch?: string,
    stickyHash?: string,
    silent = false,
    preserveLoaded = false,
  ): Promise<boolean> {
    if (disposed) return false;
    const path = repoPath();
    // A quiet load that takes over a shown one shows, and ends, its loading: else nothing clears it and the graph stays
    // hidden.
    if (loadAbortCtrl && loadVisible) silent = false;
    // Cancel any in-flight load — user-initiated actions take priority. A page of older history belongs to the
    // previous load (another branch or view), so it must not merge into this one.
    if (loadAbortCtrl) loadAbortCtrl.abort();
    loadVisible = !silent;
    const ctrl = new AbortController();
    loadAbortCtrl = ctrl;
    // Installed first: clearing `fetching` lets the graph ask for a page right away, and `loadAbortCtrl` is what
    // turns that request down (it would use the old graph's offset on the new branch).
    if (loadMoreAbortCtrl) {
      loadMoreAbortCtrl.abort();
      loadMoreAbortCtrl = null;
      actions.setFetching(false);
    }
    dropAhead();

    if (!silent) actions.setLoading(true);
    const view = viewNow();
    // The end of history as loaded: a read that ends on the same commit has no more either.
    const loadedEnd = state.hasMore() ? undefined : state.commits().at(-1)?.hash;
    // Reset pagination on every fresh load, including a failed older page from before (or another repository)
    actions.setHasMore(true);
    actions.setHistoryError(false);
    try {
      actions.setRepoPath(path);

      // When viewing a specific branch perspective, scope the log to that branch
      const viewBranch = state.viewingBranch();
      const effectiveBranch = viewBranch ?? branch;
      const effectiveAll = viewBranch ? false : state.showAllBranches();

      // Preserve scroll depth when reloading due to settings changes or manual refresh:
      // fetch at least as many commits as are currently loaded so the user doesn't
      // lose history they've already paged through.
      const pageSize = state.maxCount();
      const silentMaxCount = computeSilentMaxCount(pageSize, state.commits(), silent, preserveLoaded);

      const logOptions = { branch: effectiveBranch, all: effectiveAll };
      let statusError: unknown = null;
      let [commits, branches, remoteUrl, tagDetails, stashes, wtStatus] = await Promise.all([
        git.getCommits(path, { ...logOptions, maxCount: silentMaxCount }, ctrl.signal),
        git.getBranches(path, ctrl.signal),
        git.getRemoteUrl(path, ctrl.signal),
        git.getTagDetails(path, ctrl.signal),
        git.getStashList(path, ctrl.signal),
        // A failed status still shows the history, and says so instead of looking clean.
        git.getWorkingTreeStatus(path, ctrl.signal).catch(err => {
          statusError = err;
          return null;
        }),
      ]);

      // If we were superseded by a newer loadData call, discard results
      if (ctrl.signal.aborted || repoPath() !== path) return false;
      const currentBranch = currentBranchOf(branches);

      // HEAD can sit past the first page (an old branch checked out while --all shows newer work).
      // Without it there is no selection anchor and no uncommitted row, so widen the page a few times.
      const logIncludesHead = effectiveAll || !effectiveBranch;
      const unborn = logIncludesHead && headIsUnborn(branches);
      for (
        let count = silentMaxCount;
        !silent &&
        logIncludesHead &&
        !unborn &&
        !findCurrentHeadHash(commits) &&
        commits.length >= count &&
        count < pageSize * 16;
      ) {
        count *= 2;
        commits = await git.getCommits(path, { ...logOptions, maxCount: count }, ctrl.signal);
        if (ctrl.signal.aborted || repoPath() !== path) return false;
      }

      // Detect whether more commits exist beyond this page.
      // Compare raw git result count against the requested page size (not silentMaxCount,
      // which may be larger — we only care about the configured page size for hasMore).
      const rawCount = commits.length;
      actions.setHasMore(rawCount >= pageSize && commits.at(-1)?.hash !== loadedEnd);

      // Capture the HEAD commit hash before any synthetic commits are injected.
      const headHash = findCurrentHeadHash(commits);

      // Build stash-by-parent map and inject stash badges onto parent commits.
      const stashByParent = buildStashByParent(stashes, commits);
      // Every stash, also those based on a commit further back: a page loaded later shows theirs.
      loadedStashes = stashes;

      // Inject a synthetic "uncommitted changes" node at index 0 when the
      // working tree is dirty. Its parent is the current HEAD commit so
      // buildGraph draws it as a side branch off the tip.
      if (wtStatus && (headHash || unborn)) {
        injectUncommittedNode(commits, headHash);
      }

      // The same commits and refs: the rows stay as they are (no rebuild, no flicker). What can change beside them still
      // shows: the remote, the branches' tracking, a tag's message, a stash replaced by another, the working tree.
      if (silent && isStaleResult(state.commits(), commits)) {
        const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
        batch(() => {
          actions.setRemoteUrl(remoteUrl);
          actions.setCurrentBranch(currentBranch);
          if (!same(state.branches(), branches)) actions.setBranches(branches);
          if (!same([...state.tagDetails()], [...tagDetails])) actions.setTagDetails(tagDetails);
          if (!same([...state.stashByParent()], [...stashByParent])) actions.setStashByParent(stashByParent);
          if (wtStatus) actions.noteWorkingTreeRead();
          // The working tree's read says how it went here too: failed, or readable again.
          if (statusError) actions.setError(bannerOrFallback(statusError, BANNER.git.statusFailed, "Git"));
          else if (state.error() === BANNER.git.statusFailed) actions.setError(null);
        });
        loadedViews = rememberRecent(loadedViews, path, view, RECENT_APPS);
        return !statusError;
      }

      const rows = buildGraph(commits);

      // Selection priority: sticky hash > current branch tip > 0. A quiet load keeps what is selected as it ends: it
      // took the selection when it began, and the user may have moved since (a refresh read in the background put the
      // cursor back where it was).
      const selectedNow = silent ? state.selectedCommit()?.hash : undefined;
      const keep = selectedNow && rows.some(row => row.commit.hash === selectedNow) ? selectedNow : stickyHash;
      const targetIndex = computeTargetIndex(rows, keep);
      // The Uncommitted row stays selected on new rows (HEAD moved): the selection is the same, so its files are read
      // here. Another selection reads its own.
      const selected = state.selectedCommit()?.hash;
      const rereadWorkingTree =
        !!selected && isUncommittedHash(selected) && rows[targetIndex]?.commit.hash === selected;

      // Batch all signal updates to avoid intermediate reactive cascades
      batch(() => {
        actions.setCommits(commits);
        actions.setGraphRows(rows);
        actions.setMaxGraphColumns(getMaxGraphColumns(rows));
        actions.setBranches(branches);
        actions.setCurrentBranch(currentBranch);
        actions.setRemoteUrl(remoteUrl);
        actions.setTagDetails(tagDetails);
        actions.setStashByParent(stashByParent);
        actions.setError(statusError ? bannerOrFallback(statusError, BANNER.git.statusFailed, "Git") : null);
        actions.setCursorIndex(targetIndex);
        actions.setScrollTargetIndex(targetIndex);
        if (rereadWorkingTree) actions.noteWorkingTreeRead();
      });
      loadedViews = rememberRecent(loadedViews, path, view, RECENT_APPS);
      return !statusError;
    } catch (err) {
      if (ctrl.signal.aborted) return false; // superseded — ignore
      // The branch viewed on its own was deleted: the usual graph, instead of its last one under an error.
      const viewed = state.viewingBranch();
      if (viewed && repoPath() === path) {
        const branches = await git.getBranches(path, ctrl.signal).catch(() => null);
        if (ctrl.signal.aborted || repoPath() !== path) return false;
        if (branches && !branches.some(branch => branch.name === viewed)) {
          actions.setViewingBranch(null);
          return loadData(undefined, stickyHash, silent, preserveLoaded);
        }
      }
      actions.setError(bannerOrFallback(err, BANNER.git.logFailed, "Git"));
      return false;
    } finally {
      // Only clear loading/controller if we're still the active load
      if (loadAbortCtrl === ctrl) {
        loadAbortCtrl = null;
        if (!silent) actions.setLoading(false);
      }
    }
  }

  /** Cheap refresh when only the working tree changed (`.git` fingerprint unchanged): checks status without reloading history. */
  async function refreshWorkTree(): Promise<boolean> {
    const path = repoPath();
    if (loadAbortCtrl !== null || state.commits().length === 0) {
      return loadData(undefined, state.selectedCommit()?.hash, true, true);
    }
    const ctrl = new AbortController();
    loadAbortCtrl = ctrl;
    loadVisible = false;
    try {
      let statusError: unknown = null;
      const wtStatus = await git.getWorkingTreeStatus(path, ctrl.signal).catch(err => {
        statusError = err;
        return null;
      });
      if (ctrl.signal.aborted || repoPath() !== path) return false;
      const current = state.commits();
      const hadUncommitted = current.length > 0 && isUncommittedHash(current[0].hash);
      const baseCommits = hadUncommitted ? current.slice(1) : current;
      const headHash = findCurrentHeadHash(baseCommits);
      const wantUncommitted = Boolean(
        wtStatus && (headHash || (!state.viewingBranch() && headIsUnborn(state.branches()))),
      );

      if (hadUncommitted === wantUncommitted) {
        batch(() => {
          if (wtStatus) actions.noteWorkingTreeRead();
          if (statusError) actions.setError(bannerOrFallback(statusError, BANNER.git.statusFailed, "Git"));
          else if (state.error() === BANNER.git.statusFailed) actions.setError(null);
        });
        return !statusError;
      }

      const nextCommits = [...baseCommits];
      if (wantUncommitted) injectUncommittedNode(nextCommits, headHash);
      const rows = buildGraph(nextCommits);
      const selectedNow = state.selectedCommit()?.hash;
      const targetIndex = computeTargetIndex(rows, selectedNow);
      batch(() => {
        actions.setCommits(nextCommits);
        actions.setGraphRows(rows);
        actions.setMaxGraphColumns(getMaxGraphColumns(rows));
        if (wtStatus) actions.noteWorkingTreeRead();
        if (statusError) actions.setError(bannerOrFallback(statusError, BANNER.git.statusFailed, "Git"));
        else if (state.error() === BANNER.git.statusFailed) actions.setError(null);
        actions.setCursorIndex(targetIndex);
        actions.setScrollTargetIndex(targetIndex);
      });
      return !statusError;
    } catch {
      return false;
    } finally {
      if (loadAbortCtrl === ctrl) loadAbortCtrl = null;
    }
  }

  // ── loadMoreData ──────────────────────────────────────────────────

  /** The next page's read as it stands now, and its key: the repository, the view and where the page starts. */
  function nextPage() {
    // Skip past already-loaded real commits (exclude synthetic uncommitted node), less one: the page starts with the
    // last commit shown, or the history changed outside codepulse and the page would repeat or leave out commits.
    const existingCommits = state.commits().filter(c => !isUncommittedHash(c.hash));
    const last = existingCommits.at(-1)?.hash;
    const pageSize = state.maxCount();
    const viewBranch = state.viewingBranch();
    const options = {
      maxCount: last ? pageSize + 1 : pageSize,
      skip: Math.max(existingCommits.length - 1, 0),
      branch: viewBranch ?? undefined,
      all: viewBranch ? false : state.showAllBranches(),
    };
    return { last, options, key: JSON.stringify([repoPath(), last, options]) };
  }

  /**
   * Reads the next page without showing it, for `loadMoreData` to take: one page, while nothing else reads the history.
   * The graph asks when the cursor nears the end, and a page that lands asks for the one after it.
   */
  function readAhead() {
    if (disposed || !state.hasMore() || state.fetching() || loadAbortCtrl !== null || loadMoreAbortCtrl) return;
    const { options, key } = nextPage();
    if (ahead?.key === key) return;
    dropAhead();
    const ctrl = new AbortController();
    const read = { key, ctrl, page: git.getCommits(repoPath(), options, ctrl.signal) };
    ahead = read;
    // A read that fails is read again when the page is asked for, which says so if it fails again.
    read.page.catch(() => {
      if (ahead === read) ahead = null;
    });
  }

  async function loadMoreData() {
    const path = repoPath();
    // Guards: don't load if there's nothing more, or if any fetch/load is already running
    if (disposed || !state.hasMore()) return;
    if (state.fetching()) return; // handleFetch in-flight
    if (loadAbortCtrl !== null) return; // loadData in-flight
    if (loadMoreAbortCtrl) return;

    const { last, options, key } = nextPage();
    // The page read ahead, landed or still reading; one read for another page (or view) stops.
    const read = ahead?.key === key ? ahead : null;
    if (read) ahead = null;
    else dropAhead();
    const ctrl = read?.ctrl ?? new AbortController();
    loadMoreAbortCtrl = ctrl;
    actions.setFetching(true, true);
    actions.setHistoryError(false);
    let landed = false;

    try {
      const pageSize = state.maxCount();
      const page = await (read?.page ?? git.getCommits(path, options, ctrl.signal));

      if (ctrl.signal.aborted || repoPath() !== path) return;

      if (last && page[0]?.hash !== last) {
        // The history changed: it is read again as deep as it is loaded, the selection kept.
        await loadData(undefined, state.selectedCommit()?.hash, true, true);
        return;
      }
      const newCommits = last ? page.slice(1) : page;

      // If we got fewer commits than a full page, we've reached the end
      actions.setHasMore(newCommits.length >= pageSize);

      if (newCommits.length === 0) return;

      // The stashes based on the new page's commits, with their badges, beside those already shown.
      const newStashes = buildStashByParent(loadedStashes, newCommits);
      const stashByParent = newStashes.size > 0 ? new Map([...state.stashByParent(), ...newStashes]) : null;
      // Merge: existing commits + new page (handles uncommitted node & stash badges)
      const merged = mergeCommitPages(state.commits(), newCommits, stashByParent ?? state.stashByParent());

      const rows = buildGraph(merged);

      // Preserve current cursor position (don't jump on page load)
      const stickyHash = state.selectedCommit()?.hash;
      const targetIndex = stickyHash
        ? (() => {
            const idx = rows.findIndex(r => r.commit.hash === stickyHash);
            return idx >= 0 ? idx : state.cursorIndex();
          })()
        : state.cursorIndex();

      batch(() => {
        actions.setCommits(merged);
        actions.setGraphRows(rows);
        actions.setMaxGraphColumns(getMaxGraphColumns(rows));
        if (stashByParent) actions.setStashByParent(stashByParent);
        actions.setCursorIndex(targetIndex);
      });
      landed = true;
    } catch (err) {
      if (ctrl.signal.aborted) return;
      // Non-fatal: the loaded graph stays valid; the graph's last row says so and scrolling to the end retries.
      debugError("Git", err);
      if (repoPath() === path) actions.setHistoryError(true);
    } finally {
      if (loadMoreAbortCtrl === ctrl) {
        loadMoreAbortCtrl = null;
        actions.setFetching(false);
        // Paging on: the page after it is read while this one is looked at.
        if (landed) readAhead();
      }
    }
  }

  // ── handleFetch ───────────────────────────────────────────────────
  let fetchOperation = 0;
  /** The error the last fetch showed: a fetch that works takes it away, whatever else the load says. */
  let fetchError: string | null = null;
  const showFetchError = (message: string) => {
    fetchError = message;
    actions.setError(message);
  };
  async function handleFetch(mode: "fetch" | "pull" = "fetch") {
    const path = repoPath();
    const fastForward = mode === "pull" || (autoFastForward?.() ?? false);
    if (disposed || fetchAbortCtrl) return; // guard against double-fetch
    // A page of older history stops: the fetch's reload keeps what is loaded, and the graph asks for the page again.
    loadMoreAbortCtrl?.abort();
    loadMoreAbortCtrl = null;
    const operation = ++fetchOperation;
    const isCurrent = () => operation === fetchOperation && repoPath() === path;
    const ctrl = new AbortController();
    fetchAbortCtrl = ctrl;
    actions.setFetching(true);
    try {
      const result = await git.fetchRemote(path, ctrl.signal);
      if (!isCurrent()) return;
      if (result.ok) {
        if (fetchError !== null && state.error() === fetchError) actions.setError(null);
        fetchError = null;
        const fetchTime = await git.getLastFetchTime(path);
        if (!isCurrent()) return;
        actions.setLastFetchTime(fetchTime);
        if (fastForward) {
          const moved = await git.fastForwardBranches(path);
          if (!isCurrent()) return;
          onFastForward?.(moved, mode === "pull");
        }
        const stickyHash = state.selectedCommit()?.hash;
        // silent=true: don't toggle state.loading() — that unmounts the entire
        // graph <For> list and destroys the scrollbox position.  state.fetching()
        // already drives the footer spinner, so there is no visual regression.
        await loadData(undefined, stickyHash, true, true);
        if (!isCurrent()) return;
      } else {
        showFetchError(result.error ?? BANNER.git.fetchFailed);
      }
    } catch (err) {
      if (!isCurrent()) return;
      showFetchError(bannerOrFallback(err, BANNER.git.fetchFailed, "Git"));
    } finally {
      if (fetchAbortCtrl === ctrl) fetchAbortCtrl = null;
      if (isCurrent()) actions.setFetching(false);
    }
  }

  return {
    loadData,
    refreshWorkTree,
    loadMoreData,
    readAhead,
    handleFetch,
    /** Whether the open repository's graph was last read in the view shown now (branch, all branches, page size). */
    showsLoadedView: () => loadedViews.get(repoPath()) === viewNow(),
    /** Another repository: a fetch or a page under way stops and no longer writes. */
    newRepository: () => {
      fetchAbortCtrl?.abort();
      fetchAbortCtrl = null;
      fetchOperation++;
      loadMoreAbortCtrl?.abort();
      loadMoreAbortCtrl = null;
      actions.setFetching(false);
      dropAhead();
    },
    /** The owner is gone: running work stops and writes nothing, and nothing starts. */
    dispose: () => {
      disposed = true;
      loadAbortCtrl?.abort();
      loadMoreAbortCtrl?.abort();
      dropAhead();
      fetchAbortCtrl?.abort();
      fetchOperation++;
    },
  };
}
