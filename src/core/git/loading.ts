import type { Commit, GraphRow } from "./types";
import { isUncommittedHash, UNCOMMITTED_HASH } from "./types";

export function computeSilentMaxCount(
  pageSize: number,
  currentCommits: Commit[],
  silent: boolean,
  preserveLoaded: boolean,
): number {
  if (!silent && !preserveLoaded) return pageSize;
  const realCount = currentCommits.filter(c => !isUncommittedHash(c.hash)).length;
  return Math.max(pageSize, realCount);
}

export function isStaleResult(oldCommits: Commit[], newCommits: Commit[]): boolean {
  if (oldCommits.length !== newCommits.length) return false;
  return oldCommits.every(
    (c, i) => c.hash === newCommits[i].hash && JSON.stringify(c.refs) === JSON.stringify(newCommits[i].refs),
  );
}

export function findCurrentHeadHash(commits: Commit[]): string | undefined {
  return commits.find(commit => commit.refs.some(ref => ref.isCurrent))?.hash;
}

export function injectUncommittedNode(commits: Commit[], headHash: string): void {
  const uncommitted: Commit = {
    hash: UNCOMMITTED_HASH,
    shortHash: "\u00b7\u00b7\u00b7\u00b7\u00b7\u00b7\u00b7",
    parents: [headHash],
    subject: "Uncommitted changes",
    body: "",
    author: "",
    authorEmail: "",
    authorDate: "",
    committer: "",
    committerEmail: "",
    commitDate: "",
    refs: [{ name: "uncommitted", type: "uncommitted" as const, isCurrent: false }],
  };
  commits.unshift(uncommitted);
}

export function buildStashByParent(stashes: Commit[], commits: Commit[]): Map<string, Commit[]> {
  const stashByParent = new Map<string, Commit[]>();
  if (stashes.length === 0) return stashByParent;

  const commitHashSet = new Set(commits.map(c => c.hash));
  for (const s of stashes) {
    const parentHash = s.parents[0];
    if (!parentHash || !commitHashSet.has(parentHash)) continue;
    const group = stashByParent.get(parentHash);
    if (group) group.push(s);
    else stashByParent.set(parentHash, [s]);
  }

  // Inject "stash (N)" ref badges onto parent commits
  for (const [parentHash, stashGroup] of stashByParent) {
    const parentCommit = commits.find(c => c.hash === parentHash);
    if (parentCommit) {
      parentCommit.refs.push({
        name: `stash (${stashGroup.length})`,
        type: "stash" as const,
        isCurrent: false,
      });
    }
  }

  return stashByParent;
}

export function computeTargetIndex(rows: GraphRow[], stickyHash?: string): number {
  if (stickyHash) {
    const idx = rows.findIndex(r => r.commit.hash === stickyHash);
    if (idx >= 0) return idx;
    // stickyHash not found (e.g. rebased away) — fall through to current branch
  }
  const cbIdx = rows.findIndex(r => r.isOnCurrentBranch);
  return Math.max(cbIdx, 0);
}
