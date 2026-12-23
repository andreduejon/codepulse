/**
 * Which commits Snyk scans on its own: the tips of the branches set for automatic scans, and with Latest tag on, the
 * newest tag on each of them (often what runs in production).
 */

import type { Branch } from "../git/types";
import { EXACT_SHA } from "../sha-selection";

export type ScanBranch = Pick<Branch, "name" | "isRemote" | "lastCommitHash" | "upstream" | "ahead" | "behind">;

/** A line of `codepulse scan`: a branch or a tag (or both on one commit) and its commit, none when nothing has the name. */
export interface ScanTarget {
  name: string;
  sha: string | null;
}

/** A tag and the commit it is on. */
export interface TagCommit {
  name: string;
  sha: string;
}

/** The newest tag on a commit's history, itself included, or null without one. It throws when Git can't say. */
export type ReadLatestTag = (sha: string) => Promise<TagCommit | null>;

const shaOf = (branch: ScanBranch): string | null => {
  const sha = branch.lastCommitHash.toLowerCase();
  return EXACT_SHA.test(sha) ? sha : null;
};

/**
 * The branch of this name (a local one, else a remote one such as `origin/main`) as it is scanned, the server's last:
 * the branch alone when its upstream has nothing it lacks, its upstream alone when the branch is only behind (an old
 * commit, that the next pull moves on), and both when each has commits of its own.
 */
function branchesToScan(branches: readonly ScanBranch[], name: string): ScanBranch[] {
  const branch =
    branches.find(candidate => !candidate.isRemote && candidate.name === name) ??
    branches.find(candidate => candidate.isRemote && candidate.name === name);
  if (!branch) return [];
  const upstream = branch.upstream && branches.find(other => other.isRemote && other.name === branch.upstream);
  if (!upstream || shaOf(upstream) === null || shaOf(upstream) === shaOf(branch)) return [branch];
  if (branch.ahead && !branch.behind) return [branch];
  return branch.behind && !branch.ahead ? [upstream] : [branch, upstream];
}

/** The branches named, each at its tip, under the name of the branch the tip is of. Each once. */
export function scanTargets(branches: readonly ScanBranch[], names: readonly string[]): ScanTarget[] {
  const targets = new Map<string, ScanTarget>();
  for (const name of names) {
    const found = branchesToScan(branches, name);
    if (found.length === 0 && !targets.has(name)) targets.set(name, { name, sha: null });
    for (const branch of found)
      if (!targets.has(branch.name)) targets.set(branch.name, { name: branch.name, sha: shaOf(branch) });
  }
  return [...targets.values()];
}

/** The newest tag on each branch named, as the server has the branch where it is ahead. Each tag once. */
export async function latestTags(
  branches: readonly ScanBranch[],
  names: readonly string[],
  read: ReadLatestTag,
): Promise<TagCommit[]> {
  const tips = names.flatMap(name => {
    const newest = branchesToScan(branches, name).at(-1);
    return (newest && shaOf(newest)) ?? [];
  });
  const tags = await Promise.all([...new Set(tips)].map(read));
  const found = tags.flatMap(tag => (tag ? [{ name: tag.name, sha: tag.sha.toLowerCase() }] : []));
  return [...new Map(found.map(tag => [tag.name, tag])).values()];
}

/** The targets with these tags: on the line of a branch at the same commit, else on one of its own after them. */
export function withTags(targets: readonly ScanTarget[], tags: readonly TagCommit[]): ScanTarget[] {
  const all = targets.map(target => ({ ...target }));
  for (const tag of tags) {
    const same = all.find(target => target.sha === tag.sha);
    if (same) same.name += `, ${tag.name}`;
    else all.push({ ...tag });
  }
  return all;
}
