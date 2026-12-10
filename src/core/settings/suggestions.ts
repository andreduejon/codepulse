import type { KnownRepoInfo } from "./config";

export interface Suggestion {
  value: string;
  group?: string;
  note?: string;
}

export const OTHERS_GROUP = "Others";

const lastPart = (path: string): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

const repoName = (repo: KnownRepoInfo): string => repo.appName?.trim() || lastPart(repo.path);

/** At most this many names in a value's note: the rest are counted. */
const NAMES_IN_NOTE = 3;

function usedBy(repos: readonly KnownRepoInfo[]): string {
  const names = [...new Set(repos.map(repoName))].sort((a, b) => a.localeCompare(b));
  const shown = names.slice(0, NAMES_IN_NOTE).join(", ");
  const more = names.length - NAMES_IN_NOTE;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

export function sharedValueSuggestions(
  known: readonly KnownRepoInfo[],
  repoPath: string,
  settingOf: (repo: KnownRepoInfo) => string | readonly string[] | undefined,
  group?: string,
): Suggestion[] {
  const members = new Map<string, KnownRepoInfo[]>();
  for (const repo of known) {
    if (repo.path === repoPath) continue;
    const setting = settingOf(repo);
    const values = typeof setting === "string" ? [setting] : (setting ?? []);
    for (const value of new Set(values.map(one => one.trim()).filter(Boolean)))
      members.set(value, [...(members.get(value) ?? []), repo]);
  }
  const own = group?.trim();
  const inGroup = (repos: readonly KnownRepoInfo[]) => !!own && repos.some(repo => repo.group?.trim() === own);
  const all = [...members.entries()]
    .sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b))
    .map(([value, repos]) => ({ value, note: usedBy(repos), mine: inGroup(repos) }));
  if (!own || all.every(one => one.mine) || !all.some(one => one.mine))
    return all.map(({ value, note }) => ({ value, note }));
  return [...all.filter(one => one.mine), ...all.filter(one => !one.mine)].map(({ value, note, mine }) => ({
    value,
    note,
    group: mine ? own : OTHERS_GROUP,
  }));
}

export const groupSuggestions = (known: readonly KnownRepoInfo[], repoPath: string): Suggestion[] =>
  sharedValueSuggestions(known, repoPath, repo => repo.group);

const lastParts = (path: string, count: number): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .slice(-count)
    .join("/");

export function copySources(known: readonly KnownRepoInfo[], repoPath: string) {
  const others = known.filter(repo => repo.path !== repoPath);
  const sharing = new Map<string, KnownRepoInfo[]>();
  for (const repo of others) sharing.set(repoName(repo), [...(sharing.get(repoName(repo)) ?? []), repo]);
  const named = [...sharing.entries()].flatMap(([name, repos]) => {
    if (repos.length === 1) return repos.map(repo => ({ path: repo.path, name }));
    const most = Math.max(...repos.map(repo => repo.path.split(/[\\/]/).filter(Boolean).length));
    // The fewest parts of their folders that differ: the whole path when even that doesn't.
    let count = 1;
    while (count < most && new Set(repos.map(repo => lastParts(repo.path, count))).size < repos.length) count++;
    return repos.map(repo => ({ path: repo.path, name: `${name} (${lastParts(repo.path, count)})` }));
  });
  return named.sort((a, b) => a.name.localeCompare(b.name));
}

export function remoteRepoName(remoteUrl: string): string {
  return lastPart(remoteUrl.trim().replace(/:/g, "/")).replace(/\.git$/, "");
}

export function appNameSuggestions(repoPath: string, remoteUrl: string): Suggestion[] {
  const remote = remoteRepoName(remoteUrl);
  return remote && remote !== lastPart(repoPath) ? [{ value: remote, note: "name on the remote" }] : [];
}

export function matchingSuggestions(all: readonly Suggestion[], typed: string): Suggestion[] {
  const needle = typed.trim().toLowerCase();
  if (!needle) return [...all];
  const holding = all.filter(suggestion => suggestion.value.toLowerCase().includes(needle));
  const groups = [...new Set(all.map(suggestion => suggestion.group))];
  return [
    ...holding.filter(suggestion => suggestion.value.toLowerCase().startsWith(needle)),
    ...holding.filter(suggestion => !suggestion.value.toLowerCase().startsWith(needle)),
  ].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
}
