import type { KnownRepoInfo } from "./config";

/** A value a field can take, offered in its list: what other repositories use, or what this one is called. */
export interface Suggestion {
  value: string;
  /** The list's muted header it is under: this repository's group, `Others`. None: the list has no headers. */
  group?: string;
  /** Muted after it: where it comes from (`shop-web, shop-api`, `folder name`). */
  note?: string;
}

/** The header of what repositories outside this one's group use. */
export const OTHERS_GROUP = "Others";

/** A path's last part, either separator: the core has no `path`. */
const lastPart = (path: string): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

/** A known repository's name, as the project list shows it: its app name, or its folder's. */
const repoName = (repo: KnownRepoInfo): string => repo.appName?.trim() || lastPart(repo.path);

/** At most this many names in a value's note: the rest are counted. */
const NAMES_IN_NOTE = 3;

/** The repositories using a value, as its note says them: `shop, shop-web and 2 more`. */
function usedBy(repos: readonly KnownRepoInfo[]): string {
  const names = [...new Set(repos.map(repoName))].sort((a, b) => a.localeCompare(b));
  const shown = names.slice(0, NAMES_IN_NOTE).join(", ");
  const more = names.length - NAMES_IN_NOTE;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/**
 * The values the other repositories have for a setting (one each, or a list's entries), the most used first (then by
 * value), each noting the repositories using it. This one's own isn't counted: its value shows in the field.
 * `group`, this repository's: what its group's repositories use comes first under its name, the rest under `Others`.
 * All of them in it, none, or no group: no headers, as there is nothing to tell apart.
 */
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

/** The groups the other repositories are in, the fullest first (then by name), each noting its repositories. */
export const groupSuggestions = (known: readonly KnownRepoInfo[], repoPath: string): Suggestion[] =>
  sharedValueSuggestions(known, repoPath, repo => repo.group);

/** A path's last `count` parts, either separator: `team-a/backend`. */
const lastParts = (path: string, count: number): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .slice(-count)
    .join("/");

/**
 * The other repositories to copy settings from, by their names as the project list shows them. A name two share gets
 * as much of each one's folder after it as tells them apart (`backend (team-a/backend)`), so each name is one
 * repository. Sorted by name.
 */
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

/** The repository's name in its remote's address (`git@host:org/shop-web.git`, `https://host/org/shop-web`). */
export function remoteRepoName(remoteUrl: string): string {
  return lastPart(remoteUrl.trim().replace(/:/g, "/")).replace(/\.git$/, "");
}

/** Names this repository could go by: its folder's, and its remote's when that differs. */
export function appNameSuggestions(repoPath: string, remoteUrl: string): Suggestion[] {
  const folder = lastPart(repoPath);
  const remote = remoteRepoName(remoteUrl);
  const all: Suggestion[] = [];
  if (folder) all.push({ value: folder, note: "folder name" });
  if (remote && remote !== folder) all.push({ value: remote, note: "name on the remote" });
  return all;
}

/**
 * The suggestions holding what was typed, ignoring case, those starting with it first, each group kept together in
 * its place. Nothing typed: all of them.
 */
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
