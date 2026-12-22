/**
 * The selected commit's details (its files, or the working tree's for the Uncommitted row), without any UI framework:
 * read once the cursor rests, a newer selection cancels an older read, and nothing from another repository is shown.
 * The Solid hook (hooks/use-detail-loader.ts) tells it the selection and keeps the detail tabs.
 */
import { BANNER, bannerOrFallback } from "../banner";
import type { GitPort } from "./port";
import type { Commit, CommitDetail, UncommittedDetail } from "./types";
import { isUncommittedHash } from "./types";

/**
 * Selections closer together than this are the cursor moving (a held key): only the last one's details are read, once
 * it rests that long, so moving fast through the graph starts no Git. A selection after a rest reads at once: one key
 * press shows its details in a frame or two instead of 150 ms later.
 */
export const DETAIL_DEBOUNCE_MS = 150;

export interface CommitDetailPorts {
  git: GitPort;
  repoPath: () => string;
  /** The selected commit now: a working-tree read for a commit no longer selected is dropped. */
  selectedHash: () => string | undefined;
  actions: {
    setCommitDetail: (detail: CommitDetail | null) => void;
    setUncommittedDetail: (detail: UncommittedDetail | null) => void;
    setDetailLoading: (loading: boolean) => void;
    setError: (error: string | null) => void;
  };
  /** Timers and the time: the global ones unless a test brings its own. */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
  now?: () => number;
}

export function createCommitDetailService(ports: CommitDetailPorts) {
  const { git, repoPath, actions } = ports;
  const later = ports.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const cancelTimer =
    ports.clearTimeout ?? ((timer: unknown) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>));
  const now = ports.now ?? (() => performance.now());
  let timer: unknown = null;
  /** When the last selection came: the next one within `DETAIL_DEBOUNCE_MS` is the cursor still moving. */
  let lastSelect = Number.NEGATIVE_INFINITY;
  let controller: AbortController | null = null;
  let workingTreeController: AbortController | null = null;

  /** A refresh's read of the working tree goes too: a selection after it reads its own. */
  const cancel = () => {
    if (timer !== null) cancelTimer(timer);
    controller?.abort();
    workingTreeController?.abort();
    timer = controller = workingTreeController = null;
  };

  /** The working tree's files as the details show them: staged, unstaged, untracked. */
  const uncommittedFiles = (commit: Commit, detail: UncommittedDetail): CommitDetail => ({
    ...commit,
    files: [...detail.staged, ...detail.unstaged, ...detail.untracked],
  });

  async function read(commit: Commit, path: string, ctrl: AbortController): Promise<void> {
    const current = () => !ctrl.signal.aborted && repoPath() === path;
    try {
      if (isUncommittedHash(commit.hash)) {
        const detail = await git.getUncommittedDetail(path, ctrl.signal);
        if (!current()) return;
        actions.setUncommittedDetail(detail);
        // A plain CommitDetail too, so what reads the commit's files still finds them.
        actions.setCommitDetail(uncommittedFiles(commit, detail));
        actions.setDetailLoading(false);
      } else {
        const detail = await git.getCommitDetail(path, commit.hash, commit, ctrl.signal);
        if (!current()) return;
        actions.setCommitDetail(detail);
        actions.setDetailLoading(false);
      }
    } catch (error) {
      if (ctrl.signal.aborted) return;
      actions.setCommitDetail(null);
      actions.setUncommittedDetail(null);
      actions.setDetailLoading(false);
      actions.setError(bannerOrFallback(error, BANNER.git.detailFailed, "Git"));
    } finally {
      if (controller === ctrl) controller = null;
    }
  }

  const start = (commit: Commit, path: string) => {
    timer = null;
    const ctrl = new AbortController();
    controller = ctrl;
    void read(commit, path, ctrl);
  };

  return {
    /** Another commit is selected (or none): the shown details go, and its own are read: at once, or once it rests. */
    select(commit: Commit | null): void {
      cancel();
      actions.setCommitDetail(null);
      actions.setUncommittedDetail(null);
      if (!commit) {
        actions.setDetailLoading(false);
        return;
      }
      actions.setDetailLoading(true);
      const path = repoPath();
      const at = now();
      const moving = at - lastSelect < DETAIL_DEBOUNCE_MS;
      lastSelect = at;
      if (moving) timer = later(() => start(commit, path), DETAIL_DEBOUNCE_MS);
      else start(commit, path);
    },
    /**
     * A refresh read a dirty working tree: the selected Uncommitted row shows its files again, quietly. A failed read
     * keeps the files shown; the next refresh tries again.
     */
    reloadWorkingTree(commit: Commit): void {
      if (!isUncommittedHash(commit.hash)) return;
      const path = repoPath();
      // The selection's read is still to come, or reads the tree from before this change: it reads again instead, so
      // an older answer can't come after a newer one.
      if (timer !== null) return;
      if (controller) {
        controller.abort();
        start(commit, path);
        return;
      }
      workingTreeController?.abort();
      const ctrl = new AbortController();
      workingTreeController = ctrl;
      git
        .getUncommittedDetail(path, ctrl.signal)
        .then(detail => {
          if (ctrl.signal.aborted || repoPath() !== path || ports.selectedHash() !== commit.hash) return;
          actions.setUncommittedDetail(detail);
          actions.setCommitDetail(uncommittedFiles(commit, detail));
        })
        .catch(() => {});
    },
    /** The owner is gone: nothing is read or shown any more. */
    dispose: cancel,
  };
}
