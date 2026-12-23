/**
 * One app's Dashboard events, without any UI framework or runtime: the commits on its main branch and the finished runs,
 * builds and scans its providers stored, each with the branch it was made on. Git and the stored events come in
 * through ports; adapters/dashboard/load.ts gives the terminal app's (the Git command line and the provider caches).
 */
import { type DashboardEvent, type DashboardSeen, type GitCommitEvent, gitEvents } from "./events";

/** A branch's tip: its commit, its name as the Dashboard shows it (without the remote), its full ref name. */
export interface BranchTip {
  sha: string;
  name: string;
  refname: string;
}

/** Every branch's recent first-parent history: each commit's first parent, and the branches' tips. */
export interface BranchWalk {
  firstParent: ReadonlyMap<string, string | undefined>;
  tips: readonly BranchTip[];
}

/** The main branch: the remote's default branch (`origin/main`), else the checked-out one (`HEAD`). */
export interface MainBranch {
  ref: string;
  /** Its name as the Dashboard shows it (`main`); none for a detached HEAD. */
  name?: string;
  /** Git said there is no origin/HEAD and read HEAD: the checked-out branch is the answer, not a failed read's fallback. */
  known?: boolean;
}

/** What an event's side panel shows about its commit. */
export interface CommitInfo {
  author: string;
  email: string;
  /** ISO 8601, as Git wrote it. */
  date: string;
  subject: string;
  body: string;
}

/** The Git the Dashboard reads (the app's Git port has it). */
export interface DashboardGit {
  getMainBranch: (repo: string, signal?: AbortSignal) => Promise<MainBranch>;
  /** The main branch's first-parent commits since a time (ms), newest first. */
  getMainBranchCommits: (
    repo: string,
    branch: MainBranch,
    since: number,
    signal?: AbortSignal,
  ) => Promise<GitCommitEvent[]>;
  /** Every branch's recent first-parent history; null when Git can't read it. */
  getBranchWalk: (repo: string, signal?: AbortSignal) => Promise<BranchWalk | null>;
  /** A ref's commit, or "". */
  resolveCommit: (repo: string, ref: string, signal?: AbortSignal) => Promise<string>;
}

/**
 * What the providers stored for an app, as Dashboard events: finished runs, builds and scans, as fresh as when the app
 * was last open. One reader per provider (the provider set's `storedEvents`).
 */
export type DashboardSources = readonly ((app: string) => Promise<DashboardEvent[]>)[];

/**
 * What a read of an app's events covers: from `since` (ms), until `signal` stops it. At `now` (ms, the time since was
 * counted from), a stale scan of a branch's tip stays, however old.
 */
export interface ReadOptions {
  since: number;
  now?: number;
  signal?: AbortSignal;
  /** The providers turned on (their ids): only theirs are read, a turned-off one's stay in its cache. All without. */
  sources?: ReadonlySet<string>;
}

/** Reads an app's Dashboard events; the terminal app's reads Git and the provider caches. */
export interface DashboardReader {
  readEvents: (app: string, options: ReadOptions) => Promise<DashboardEvent[]>;
  /** When the app's Dashboard was last left, and the newest event it showed; null before the first time. */
  readSeen: (app: string) => DashboardSeen | null;
  /** The app's Dashboard was left. */
  writeSeen: (app: string, seen: DashboardSeen) => void;
}

/** An event's commit hash as the side panel may ask Git about it: hex only, so it is never read as an option. */
export const isCommitHash = (sha: string): boolean => /^[0-9a-f]{7,64}$/i.test(sha);

/**
 * The branch each commit was made on, the way the graph tells: a branch owns the commits on its first-parent line.
 * The main branch owns its own line, whichever other branch points into it. Any other commit belongs to the branch
 * whose tip reaches it in the fewest first-parent steps: a commit made on develop and merged into main is develop's.
 * A commit no branch's recent history holds has none. `depth` is how many first-parent steps its commit is behind its
 * branch's tip: what came first on the branch, whenever it was scanned.
 */
export function branchOwners(
  wanted: ReadonlySet<string>,
  walk: BranchWalk,
  main: { name?: string; tip: string },
): Map<string, { name: string; depth: number }> {
  const owners = new Map<string, { name: string; depth: number }>();
  const { firstParent, tips } = walk;
  // The main branch's own line first: it is main's, and the walks below stop where they reach it.
  const mainLine = new Map<string, number>();
  let walked: string | undefined = main.tip;
  while (walked && firstParent.has(walked) && !mainLine.has(walked)) {
    mainLine.set(walked, mainLine.size);
    walked = firstParent.get(walked);
  }
  if (main.name)
    for (const sha of wanted) {
      const depth = mainLine.get(sha);
      if (depth !== undefined) owners.set(sha, { name: main.name, depth });
    }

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
  for (const [sha, { name, steps }] of best) if (!owners.has(sha)) owners.set(sha, { name, depth: steps });
  return owners;
}

/**
 * How many first-parent steps a commit is behind the tip of the branch an event names (its provider's own branch, a
 * GitHub run's `main`): what came first on that branch, whichever run ended later. Undefined for a commit the branch's
 * recent line doesn't hold. Each branch's line is walked once, only as far as its last asked commit, and only the asked
 * ones are kept: a whole line per branch was half a million entries on a busy app.
 */
export function branchDepths(
  walk: BranchWalk,
  main: { name?: string; tip: string },
  asked: Iterable<{ branch: string; sha: string }>,
): (branch: string, sha: string) => number | undefined {
  const tipOf = new Map(walk.tips.map(tip => [tip.name, tip.sha] as const));
  if (main.name && main.tip) tipOf.set(main.name, main.tip);
  const wanted = new Map<string, Set<string>>();
  for (const { branch, sha } of asked) {
    const shas = wanted.get(branch) ?? new Set<string>();
    wanted.set(branch, shas.add(sha));
  }
  const depths = new Map<string, Map<string, number>>();
  for (const [branch, shas] of wanted) {
    const found = new Map<string, number>();
    // At most every commit of the walk: a line ends where the walk does, or where it would come round again.
    for (
      let at = tipOf.get(branch), steps = 0;
      at && walk.firstParent.has(at) && found.size < shas.size && steps < walk.firstParent.size;
      at = walk.firstParent.get(at), steps++
    )
      if (shas.has(at) && !found.has(at)) found.set(at, steps);
    depths.set(branch, found);
  }
  return (branch, sha) => depths.get(branch)?.get(sha);
}

/** Never fails the Dashboard: a missing folder or an unreadable cache gives nothing for that part. */
const quietly = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await read();
  } catch {
    return [];
  }
};

/**
 * One app's events since the window starts (`since`, ms): the commits on its main branch, and the finished runs,
 * builds and scans its providers stored. An older one that goes stale (a scan, `staleAt`) stays while its commit is a
 * branch's tip, to show once stale: what that branch has is no longer known to be safe. Nothing is fetched.
 */
export async function readAppEvents(
  app: string,
  options: ReadOptions,
  ports: { git: DashboardGit; sources: DashboardSources },
): Promise<DashboardEvent[]> {
  const { git, sources } = ports;
  const { since, now, signal } = options;
  // Read once, for the main branch's commits and for the walk below.
  const branchRead = (async () => git.getMainBranch(app, signal))();
  const mainRead = quietly(async () => {
    const branch = await branchRead;
    return [{ branch, commits: await git.getMainBranchCommits(app, branch, since, signal) }];
  });
  // Older, but stale by the clock: kept below only on a branch's tip. One stale later too, for an open Dashboard to
  // show then without reading again (`eventsInWindow` hides it until).
  const isStale = (event: DashboardEvent) => event.time < since && now !== undefined && event.staleAt !== undefined;
  // What needs the branch walk: an event without a branch, a scan (is it a tip's?), and runs of the same thing on their
  // own branch, put in their commits' order for a pass to fix only what came before.
  const asksWalk = (event: DashboardEvent) =>
    event.time >= since ? !event.branch || event.staleAt !== undefined || !!event.subject : isStale(event);
  const readWalk = () =>
    quietly(async () => {
      const [walk, branch] = await Promise.all([
        git.getBranchWalk(app, signal),
        branchRead.catch(() => git.getMainBranch(app, signal)),
      ]);
      if (!walk) return [null];
      // The checked-out branch's tip is its own ref's: no Git read for it, unless HEAD is detached.
      const mainRefname =
        branch.ref !== "HEAD" ? `refs/remotes/${branch.ref}` : branch.name ? `refs/heads/${branch.name}` : null;
      const tip =
        walk.tips.find(candidate => candidate.refname === mainRefname)?.sha ??
        (await git.resolveCommit(app, branch.ref, signal));
      return [{ walk, branch, tip }];
    });
  const stored = (await Promise.all(sources.map(source => quietly(() => source(app))))).flat();
  // The stored events alone ask for the walk (a provider's run): it is read beside the main branch's commits.
  let walkRead = stored.some(asksWalk) ? readWalk() : null;
  const main = await mainRead;
  const all = [...main.flatMap(({ commits, branch }) => gitEvents(app, commits, branch.name)), ...stored];
  const events = all.filter(event => event.time >= since);
  const stale = all.filter(isStale);
  walkRead ??= all.some(asksWalk) ? readWalk() : null;
  if (!walkRead) return events;
  const [found] = await walkRead;
  if (!found) return events;
  const { walk, branch, tip } = found;
  const unnamed = new Set(events.filter(event => !event.branch).map(event => event.sha));
  const read = {
    owners: branchOwners(unnamed, walk, { name: branch.name, tip }),
    tips: tipNames(walk, branch, tip),
    depthOn: branchDepths(
      walk,
      { name: branch.name, tip },
      events.flatMap(event => (event.branch && event.subject ? [{ branch: event.branch, sha: event.sha }] : [])),
    ),
  };
  const kept = stale.flatMap(event => {
    const name = read.tips.get(event.sha);
    // A tip: nothing came after it on its branch.
    return name === undefined ? [] : [{ ...event, onBranchTip: true, ...(name ? { branch: name, depth: 0 } : {}) }];
  });
  return [
    ...events.map(event => {
      const owner = event.branch ? undefined : read.owners.get(event.sha);
      const depth = event.branch && event.subject ? read.depthOn(event.branch, event.sha) : undefined;
      const named = owner
        ? { ...event, branch: owner.name, depth: owner.depth }
        : depth === undefined
          ? event
          : { ...event, depth };
      // A scan of a tip: kept once it is stale and older than the window, as the one read older is.
      return event.staleAt !== undefined && read.tips.has(event.sha) ? { ...named, onBranchTip: true } : named;
    }),
    ...kept,
  ];
}

/** Each branch tip's commit and its branch's name, the main branch's first ("" for a detached HEAD). */
function tipNames(walk: BranchWalk, main: MainBranch, mainTip: string): Map<string, string> {
  const tips = new Map<string, string>();
  if (mainTip) tips.set(mainTip, main.name ?? "");
  for (const tip of walk.tips) if (!tips.has(tip.sha)) tips.set(tip.sha, tip.name);
  return tips;
}
