/**
 * The terminal app's Dashboard reads: core/dashboard/load.ts with each provider's stored events (through its adapters,
 * on the provider caches) and the Git command line (or the app's Git port). Tests spy on these two functions.
 */
import type { DashboardEvent } from "../../core/dashboard/events";
import {
  type BranchWalk,
  type CommitInfo,
  type DashboardGit,
  type MainBranch,
  type ReadOptions,
  readAppEvents,
} from "../../core/dashboard/load";
import type { GitPort } from "../../core/git/port";
import type { ProviderSet } from "../../core/provider-set";
import { RECENT_APPS, rememberRecent } from "../../core/recent";
import type { SettingsPort } from "../../core/settings/port";
import { gitCli } from "../git/git-cli";

export type { CommitInfo } from "../../core/dashboard/load";

/**
 * What the Dashboard read of an app's Git while its `.git` fingerprint stays the same: its main branch, the branches'
 * walk and the refs it resolved. The main branch's commits are read each time: the window's start moves with the clock.
 */
interface RepoGitCache {
  fingerprint: string;
  mainBranch?: MainBranch;
  branchWalk?: BranchWalk;
  resolved: Map<string, string>;
}

/** Per Git port, the last few apps read (`RECENT_APPS`): an older one's walk goes, and reads again. */
const gitCacheByPort = new WeakMap<GitPort, ReadonlyMap<string, RepoGitCache>>();

/**
 * The app's Git with its reads kept (`RepoGitCache`). Only what a whole read gave is kept. A read that was cancelled (a
 * reload that took over) or failed (a time-out) answers like a repository without it: the checked-out branch for the
 * main branch, a walk without branches, no walk or an unresolved ref. So none of those is kept, and the next read asks
 * Git again. A repository Git says has no origin/HEAD (`MainBranch.known`) keeps its checked-out branch.
 */
export async function cachedDashboardGit(app: string, git: GitPort): Promise<DashboardGit> {
  const fingerprint = await git.repoFingerprint?.(app).catch(() => null);
  if (!fingerprint) return git;
  const byRepo = gitCacheByPort.get(git) ?? new Map();
  let entry = byRepo.get(app);
  if (!entry || entry.fingerprint !== fingerprint) entry = { fingerprint, resolved: new Map() };
  gitCacheByPort.set(git, rememberRecent(byRepo, app, entry, RECENT_APPS));
  const active = entry;
  const keeps = (repo: string, signal: AbortSignal | undefined) => repo === app && !signal?.aborted;
  return {
    getMainBranch: async (repo, signal) => {
      if (repo === app && active.mainBranch) return active.mainBranch;
      const result = await git.getMainBranch(repo, signal);
      if ((result.ref !== "HEAD" || result.known) && keeps(repo, signal)) active.mainBranch = result;
      return result;
    },
    getMainBranchCommits: (repo, branch, since, signal) => git.getMainBranchCommits(repo, branch, since, signal),
    getBranchWalk: async (repo, signal) => {
      if (repo === app && active.branchWalk) return active.branchWalk;
      const walk = await git.getBranchWalk(repo, signal);
      if (walk && walk.tips.length > 0 && keeps(repo, signal)) active.branchWalk = walk;
      return walk;
    },
    resolveCommit: async (repo, ref, signal) => {
      const known = repo === app ? active.resolved.get(ref) : undefined;
      if (known) return known;
      const sha = await git.resolveCommit(repo, ref, signal);
      if (sha && keeps(repo, signal)) active.resolved.set(ref, sha);
      return sha;
    },
  };
}

/**
 * One app's events since the window starts: the commits on its main branch, and the finished runs, builds and scans
 * its provider caches hold. Nothing is fetched: the caches are as fresh as the last time the app was open. With the
 * settings, each provider leaves out what the app no longer follows (a Sonar project forgotten). A provider turned off
 * (not in `options.sources`) is not read.
 */
export async function loadAppEvents(
  app: string,
  options: ReadOptions,
  providers: ProviderSet,
  git: GitPort = gitCli(),
  settings?: Pick<SettingsPort, "load">,
): Promise<DashboardEvent[]> {
  // Read once per app, when a provider asks. A known app without a provider's section has an empty one: it follows
  // nothing of that provider (no settings at all is a caller without them, and shows what the cache holds).
  let loaded: { repo: string; providers: Record<string, unknown> } | null = null;
  const sectionOf = settings
    ? (repo: string, key: string) => {
        if (loaded?.repo !== repo) loaded = { repo, providers: { ...settings.load(repo).config.providers } };
        return loaded.providers[key] ?? {};
      }
    : undefined;
  const dashboardGit = await cachedDashboardGit(app, git);
  return readAppEvents(app, options, {
    git: dashboardGit,
    sources: providers.storedEvents(sectionOf, options.sources),
  });
}

/** An event's commit as the app's repository knows it; null when it does not (a commit only CI saw). */
export function loadCommitInfo(
  app: string,
  sha: string,
  signal?: AbortSignal,
  git: GitPort = gitCli(),
): Promise<CommitInfo | null> {
  return git.getCommitInfo(app, sha, signal);
}
