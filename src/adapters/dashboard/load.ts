/**
 * The terminal app's Dashboard reads: core/dashboard/load.ts with each provider's stored events (through its adapters,
 * on the provider caches) and the Git command line (or the app's Git port). Tests spy on these two functions.
 */
import type { DashboardEvent } from "../../core/dashboard/events";
import { type CommitInfo, type ReadOptions, readAppEvents } from "../../core/dashboard/load";
import type { GitPort } from "../../core/git/port";
import type { ProviderSet } from "../../core/provider-set";
import type { SettingsPort } from "../../core/settings/port";
import { gitCli } from "../git/git-cli";

export type { CommitInfo } from "../../core/dashboard/load";

/**
 * One app's events since the window starts: the commits on its main branch, and the finished runs, builds and scans
 * its provider caches hold. Nothing is fetched: the caches are as fresh as the last time the app was open. With the
 * settings, each provider leaves out what the app no longer follows (a Sonar project forgotten).
 */
export function loadAppEvents(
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
  return readAppEvents(app, options, { git, sources: providers.storedEvents(sectionOf) });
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
