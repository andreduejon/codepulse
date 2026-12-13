import type { Accessor } from "solid-js";
import { createMemo } from "solid-js";
import { BANNER, bannerOrFallback } from "../../core/banner";
import type { Commit, FileChange } from "../../core/git/types";
import { useGit } from "../context/ports";
import { useAppState } from "../context/state";
import type { FileTreeRow } from "../utils/file-tree";
import { buildFileTree, computeFileWidths, flattenFileTree } from "../utils/file-tree";
import { createRememberedSignal, type DetailMemory } from "./detail-memory";

export interface StashFileWidths {
  totalAdd: number;
  totalDel: number;
  addColWidth: number;
  delColWidth: number;
}

export interface StashState {
  /** Stash entries for the currently selected commit. */
  stashEntries: Accessor<Commit[]>;
  /** Set of expanded stash hashes. */
  expandedStashes: Accessor<Set<string>>;
  /** Cached stash files keyed by stash hash. */
  stashFileCache: Accessor<Map<string, FileChange[]>>;
  /** Collapsed dirs per stash: stashHash → Set of collapsed dir paths. */
  stashCollapsedDirs: Accessor<Map<string, Set<string>>>;
  /** Toggle expand/collapse and lazily load files. */
  toggleStash: (stashHash: string) => Promise<void>;
  /** Toggle a directory within a stash's file tree. */
  toggleStashDir: (stashHash: string, dirPath: string) => void;
  /** Build flat file tree rows for a stash. */
  getStashFileTreeRows: (stashHash: string) => FileTreeRow[];
  /** Get column widths for a stash's file stats. */
  getStashFileWidths: (stashHash: string) => StashFileWidths;
}

/**
 * Manages stash section state for the commit detail panel.
 *
 * Accepts the currently selected commit as a reactive accessor. Resets all
 * state when the commit changes and handles lazy file loading on expand; the
 * memory keeps it while the stashes are not shown (another tab, the other layout).
 */
export function useStashState(commit: Accessor<Commit | null | undefined>, memory?: DetailMemory): StashState {
  const { state, actions } = useAppState();
  const git = useGit();

  const stashEntries = createMemo((): Commit[] => {
    const c = commit();
    if (!c) return [];
    return state.stashByParent().get(c.hash) ?? [];
  });

  // All of it starts over for another commit.
  const commitHash = () => commit()?.hash ?? "";
  const [expandedStashes, setExpandedStashes] = createRememberedSignal(
    memory,
    "stashes.expanded",
    commitHash,
    () => new Set<string>(),
  );
  const [stashFileCache, setStashFileCache] = createRememberedSignal(
    memory,
    "stashes.files",
    commitHash,
    () => new Map<string, FileChange[]>(),
  );
  const [stashCollapsedDirs, setStashCollapsedDirs] = createRememberedSignal(
    memory,
    "stashes.collapsed",
    commitHash,
    () => new Map<string, Set<string>>(),
  );

  const toggleStash = async (stashHash: string) => {
    const next = new Set(expandedStashes());
    if (next.has(stashHash)) {
      next.delete(stashHash);
      setExpandedStashes(next);
      return;
    }
    next.add(stashHash);
    setExpandedStashes(next);

    // Lazy load files if not cached
    if (!stashFileCache().has(stashHash)) {
      const repo = state.repoPath();
      // An answer for the repository shown before a switch is dropped, its error too.
      const stale = () => state.repoPath() !== repo;
      let files: FileChange[];
      try {
        files = await git.getStashFiles(repo, stashHash);
      } catch (err) {
        if (stale()) return;
        // Said, and closed again: nothing empty is kept for it, so opening it again reads it again.
        actions.setError(bannerOrFallback(err, BANNER.git.detailFailed, "Git"));
        setExpandedStashes(prev => {
          const next = new Set(prev);
          next.delete(stashHash);
          return next;
        });
        return;
      }
      if (stale()) return;
      setStashFileCache(prev => {
        const m = new Map(prev);
        m.set(stashHash, files);
        return m;
      });
    }
  };

  const toggleStashDir = (stashHash: string, dirPath: string) => {
    setStashCollapsedDirs(prev => {
      const m = new Map(prev);
      const dirs = new Set(m.get(stashHash) ?? []);
      if (dirs.has(dirPath)) dirs.delete(dirPath);
      else dirs.add(dirPath);
      m.set(stashHash, dirs);
      return m;
    });
  };

  const getStashFileTreeRows = (stashHash: string): FileTreeRow[] => {
    const files = stashFileCache().get(stashHash);
    if (!files || files.length === 0) return [];
    const tree = buildFileTree(files);
    const collapsed = stashCollapsedDirs().get(stashHash) ?? new Set<string>();
    return flattenFileTree(tree, collapsed);
  };

  const getStashFileWidths = (stashHash: string): StashFileWidths => {
    const files = stashFileCache().get(stashHash);
    if (!files) return { totalAdd: 0, totalDel: 0, addColWidth: 2, delColWidth: 2 };
    return computeFileWidths(files);
  };

  return {
    stashEntries,
    expandedStashes,
    stashFileCache,
    stashCollapsedDirs,
    toggleStash,
    toggleStashDir,
    getStashFileTreeRows,
    getStashFileWidths,
  };
}
