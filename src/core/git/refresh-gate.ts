/**
 * Whether an auto refresh has anything to read: the repository's fingerprint (refs, HEAD, the index…) changed, the
 * working tree changed, or a safety net is due. An idle repository then costs no Git process at all.
 */

/** A full read at least this often, whatever the fingerprint and the watch say: a change neither sees still shows. */
export const FULL_REFRESH_MS = 5 * 60_000;

export type RefreshKind = "none" | "worktree" | "full";

export interface RefreshGate {
  /** A file of the working tree changed (the watch). */
  treeChanged: () => void;
  /** Whether this tick reads: `fingerprint` is the repository's now, `watching` whether the working tree is watched. */
  due: (fingerprint: string | null, watching: boolean) => boolean;
  /** Whether this tick needs no read, a working-tree-only status check, or a full Git reload. */
  dueKind: (fingerprint: string | null, watching: boolean) => RefreshKind;
  /** A read starts: a change of the working tree from now on is a change after it. */
  begin: () => void;
  /**
   * A read ended, with the fingerprints from before and after it. Different ones mean something changed while it read
   * (or the read itself touched the index): the next tick reads again, so nothing that changed meanwhile is missed.
   */
  read: (before: string | null, after: string | null) => void;
  /** Another repository, or the settings changed: the next tick reads. */
  reset: () => void;
}

export function createRefreshGate(now: () => number, fullEveryMs = FULL_REFRESH_MS): RefreshGate {
  let known: string | null = null;
  let readAt = Number.NEGATIVE_INFINITY;
  let treeChanged = true;
  const dueKind = (fingerprint: string | null, watching: boolean): RefreshKind => {
    if (fingerprint === null || known === null || fingerprint !== known) return "full";
    if (now() - readAt >= fullEveryMs) return "full";
    return !watching || treeChanged ? "worktree" : "none";
  };
  return {
    treeChanged: () => {
      treeChanged = true;
    },
    dueKind,
    due: (fingerprint, watching) => dueKind(fingerprint, watching) !== "none",
    begin: () => {
      treeChanged = false;
    },
    read: (before, after) => {
      known = before !== null && before === after ? after : null;
      readAt = now();
    },
    reset: () => {
      known = null;
      treeChanged = true;
    },
  };
}
