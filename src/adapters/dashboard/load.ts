import type { DashboardEvent, GitCommitEvent } from "../../core/dashboard/events";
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
import type { SettingsPort } from "../../core/settings/port";
import { gitCli } from "../git/git-cli";

export type { CommitInfo } from "../../core/dashboard/load";

interface RepoGitCache {
  fingerprint: string;
  mainBranch?: MainBranch;
  mainCommits?: { since: number; commits: GitCommitEvent[] };
  branchWalk?: BranchWalk | null;
  resolved: Map<string, string>;
}

const gitCacheByPort = new WeakMap<GitPort, Map<string, RepoGitCache>>();

async function cachedDashboardGit(app: string, git: GitPort): Promise<DashboardGit> {
  const fingerprint = await git.repoFingerprint?.(app).catch(() => null);
  if (!fingerprint) return git;
  let byRepo = gitCacheByPort.get(git);
  if (!byRepo) {
    byRepo = new Map();
    gitCacheByPort.set(git, byRepo);
  }
  let entry = byRepo.get(app);
  if (!entry || entry.fingerprint !== fingerprint) {
    entry = { fingerprint, resolved: new Map() };
    byRepo.set(app, entry);
  }
  const active = entry;
  return {
    getMainBranch: async (repo, signal) => {
      if (repo === app && active.mainBranch) return active.mainBranch;
      const result = await git.getMainBranch(repo, signal);
      if (repo === app) active.mainBranch = result;
      return result;
    },
    getMainBranchCommits: async (repo, branch, since, signal) => {
      if (repo === app && active.mainCommits?.since === since) return active.mainCommits.commits;
      const commits = await git.getMainBranchCommits(repo, branch, since, signal);
      if (repo === app) active.mainCommits = { since, commits };
      return commits;
    },
    getBranchWalk: async (repo, signal) => {
      if (repo === app && active.branchWalk !== undefined) return active.branchWalk;
      const walk = await git.getBranchWalk(repo, signal);
      if (repo === app) active.branchWalk = walk;
      return walk;
    },
    resolveCommit: async (repo, ref, signal) => {
      if (repo === app && active.resolved.has(ref)) return active.resolved.get(ref) ?? "";
      const sha = await git.resolveCommit(repo, ref, signal);
      if (repo === app) active.resolved.set(ref, sha);
      return sha;
    },
  };
}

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
  return readAppEvents(app, options, { git: dashboardGit, sources: providers.storedEvents(sectionOf) });
}

export function loadCommitInfo(
  app: string,
  sha: string,
  signal?: AbortSignal,
  git: GitPort = gitCli(),
): Promise<CommitInfo | null> {
  return git.getCommitInfo(app, sha, signal);
}
