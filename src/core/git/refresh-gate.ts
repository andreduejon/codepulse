/**
 * Whether an auto refresh has anything to read: the repository's fingerprint (refs, HEAD, the index…) changed, the
 * working tree changed, or a safety net is due. An idle repository then costs no Git process at all.
 */

/** A full read at least this often, whatever the fingerprint and the watch say: a change neither sees still shows. */
export const FULL_REFRESH_MS = 5 * 60_000;

/**
 * What a tick reads: nothing, the working tree's status only (`.git` is as it was: a file edited), or everything (a
 * ref, HEAD or the index changed, nothing is known yet, or the safety net is due).
 */
export type RefreshKind = "none" | "worktree" | "full";

export interface RefreshGate {
  /** A file of the working tree changed (the watch). */
  treeChanged: () => void;
  /** What this tick reads: `fingerprint` is the repository's now, `watching` whether the working tree is watched. */
  due: (fingerprint: string | null, watching: boolean) => RefreshKind;
  /** A read starts: a change of the working tree from now on is a change after it. */
  begin: () => void;
  /**
   * A read ended, with the fingerprints from before and after it. Different ones mean something changed while it read
   * (or the read itself touched the index): the next tick reads again, so nothing that changed meanwhile is missed.
   * Only a full read (`kind`) puts the safety net off: reads of the working tree alone, every tick without a watch,
   * would put it off for ever.
   */
  read: (before: string | null, after: string | null, kind: Exclude<RefreshKind, "none">) => void;
  /** Another repository, or the settings changed: the next tick reads. */
  reset: () => void;
}

export function createRefreshGate(now: () => number, fullEveryMs = FULL_REFRESH_MS): RefreshGate {
  let known: string | null = null;
  let readAt = Number.NEGATIVE_INFINITY;
  let treeChanged = true;
  return {
    treeChanged: () => {
      treeChanged = true;
    },
    due: (fingerprint, watching) => {
      if (fingerprint === null || known === null || fingerprint !== known) return "full";
      if (now() - readAt >= fullEveryMs) return "full";
      return !watching || treeChanged ? "worktree" : "none";
    },
    begin: () => {
      treeChanged = false;
    },
    read: (before, after, kind) => {
      known = before !== null && before === after ? after : null;
      if (kind === "full") readAt = now();
    },
    reset: () => {
      known = null;
      treeChanged = true;
    },
  };
}
