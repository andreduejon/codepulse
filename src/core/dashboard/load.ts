import { type DashboardEvent, type GitCommitEvent, gitEvents } from "./events";

export interface BranchTip {
  sha: string;
  name: string;
  refname: string;
}

export interface BranchWalk {
  firstParent: ReadonlyMap<string, string | undefined>;
  tips: readonly BranchTip[];
}

/** The main branch: the remote's default branch (`origin/main`), else the checked-out one (`HEAD`). */
export interface MainBranch {
  ref: string;
  name?: string;
}

export interface CommitInfo {
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
}

export interface DashboardGit {
  getMainBranch: (repo: string, signal?: AbortSignal) => Promise<MainBranch>;
  getMainBranchCommits: (
    repo: string,
    branch: MainBranch,
    since: number,
    signal?: AbortSignal,
  ) => Promise<GitCommitEvent[]>;
  getBranchWalk: (repo: string, signal?: AbortSignal) => Promise<BranchWalk | null>;
  resolveCommit: (repo: string, ref: string, signal?: AbortSignal) => Promise<string>;
}

export type DashboardSources = readonly ((app: string) => Promise<DashboardEvent[]>)[];

export interface ReadOptions {
  since: number;
  now?: number;
  signal?: AbortSignal;
}

export interface DashboardReader {
  readEvents: (app: string, options: ReadOptions) => Promise<DashboardEvent[]>;
}

/** An event's commit hash as the side panel may ask Git about it: hex only, so it is never read as an option. */
export const isCommitHash = (sha: string): boolean => /^[0-9a-f]{7,40}$/i.test(sha);

export function branchOwners(
  wanted: ReadonlySet<string>,
  walk: BranchWalk,
  main: { name?: string; tip: string },
): Map<string, string> {
  const owners = new Map<string, string>();
  const { firstParent, tips } = walk;
  // The main branch's own line first: it is main's, and the walks below stop where they reach it.
  const mainLine = new Set<string>();
  let walked: string | undefined = main.tip;
  while (walked && firstParent.has(walked) && !mainLine.has(walked)) {
    mainLine.add(walked);
    walked = firstParent.get(walked);
  }
  if (main.name) for (const sha of wanted) if (mainLine.has(sha)) owners.set(sha, main.name);

  const best = new Map<string, { name: string; steps: number }>();
  for (const tip of [...tips].sort((a, b) => a.name.localeCompare(b.name))) {
    let steps = 0;
    for (let sha: string | undefined = tip.sha; sha && firstParent.has(sha) && !mainLine.has(sha); steps++) {
      if (wanted.has(sha)) {
        const current = best.get(sha);
        if (!current || steps < current.steps) best.set(sha, { name: tip.name, steps });
      }
      sha = firstParent.get(sha);
    }
  }
  for (const [sha, { name }] of best) if (!owners.has(sha)) owners.set(sha, name);
  return owners;
}

/** Never fails the Dashboard: a missing folder or an unreadable cache gives nothing for that part. */
const quietly = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await read();
  } catch {
    return [];
  }
};

export async function readAppEvents(
  app: string,
  options: ReadOptions,
  ports: { git: DashboardGit; sources: DashboardSources },
): Promise<DashboardEvent[]> {
  const { git, sources } = ports;
  const { since, now, signal } = options;
  const [main, ...stored] = await Promise.all([
    quietly(async () => {
      const branch = await git.getMainBranch(app, signal);
      return [{ branch, commits: await git.getMainBranchCommits(app, branch, since, signal) }];
    }),
    ...sources.map(source => quietly(() => source(app))),
  ]);
  const all = [...main.flatMap(({ commits, branch }) => gitEvents(app, commits, branch.name)), ...stored.flat()];
  const events = all.filter(event => event.time >= since);
  // Older, but stale now: kept below only on a branch's tip.
  const stale = all.filter(
    event => event.time < since && now !== undefined && event.staleAt !== undefined && event.staleAt <= now,
  );
  const unnamed = new Set(events.filter(event => !event.branch).map(event => event.sha));
  if (unnamed.size === 0 && stale.length === 0) return events;
  const [read] = await quietly(async () => {
    const [walk, branch] = await Promise.all([
      git.getBranchWalk(app, signal),
      main[0] ? Promise.resolve(main[0].branch) : git.getMainBranch(app, signal),
    ]);
    if (!walk) return [null];
    const mainRefname = branch.ref === "HEAD" ? null : `refs/remotes/${branch.ref}`;
    const tip =
      walk.tips.find(candidate => candidate.refname === mainRefname)?.sha ??
      (await git.resolveCommit(app, branch.ref, signal));
    return [{ owners: branchOwners(unnamed, walk, { name: branch.name, tip }), tips: tipNames(walk, branch, tip) }];
  });
  if (!read) return events;
  const kept = stale.flatMap(event => {
    const name = read.tips.get(event.sha);
    return name === undefined ? [] : [{ ...event, ...(name ? { branch: name } : {}) }];
  });
  return [
    ...events.map(event => {
      const branch = event.branch ? undefined : read.owners.get(event.sha);
      return branch ? { ...event, branch } : event;
    }),
    ...kept,
  ];
}

function tipNames(walk: BranchWalk, main: MainBranch, mainTip: string): Map<string, string> {
  const tips = new Map<string, string>();
  if (mainTip) tips.set(mainTip, main.name ?? "");
  for (const tip of walk.tips) if (!tips.has(tip.sha)) tips.set(tip.sha, tip.name);
  return tips;
}
