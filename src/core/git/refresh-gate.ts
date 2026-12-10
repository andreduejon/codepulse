export const FULL_REFRESH_MS = 5 * 60_000;

export type RefreshKind = "none" | "worktree" | "full";

export interface RefreshGate {
  treeChanged: () => void;
  due: (fingerprint: string | null, watching: boolean) => boolean;
  dueKind: (fingerprint: string | null, watching: boolean) => RefreshKind;
  begin: () => void;
  read: (before: string | null, after: string | null) => void;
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
