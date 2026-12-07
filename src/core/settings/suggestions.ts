import type { KnownRepoInfo } from "./config";

/** A value a field can take, offered in its list: what other repositories use, or what this one is called. */
export interface Suggestion {
  value: string;
  /** Muted after it: where it comes from (`shop-web, shop-api`, `folder name`). */
  note: string;
}

/** A path's last part, either separator: the core has no `path`. */
const lastPart = (path: string): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

/** A known repository's name, as the project list shows it: its app name, or its folder's. */
const repoName = (repo: KnownRepoInfo): string => repo.appName?.trim() || lastPart(repo.path);

/** At most this many names in a group's note: the rest are counted. */
const NAMES_IN_NOTE = 3;

/**
 * The values the other repositories have for a setting, the most used first (then by value), each noting the
 * repositories that have it. This one's own isn't counted: its value shows in the field.
 */
export function sharedValueSuggestions(
  known: readonly KnownRepoInfo[],
  repoPath: string,
  settingOf: (repo: KnownRepoInfo) => string | undefined,
): Suggestion[] {
  const members = new Map<string, string[]>();
  for (const repo of known) {
    const value = settingOf(repo)?.trim();
    if (!value || repo.path === repoPath) continue;
    members.set(value, [...(members.get(value) ?? []), repoName(repo)]);
  }
  return [...members.entries()]
    .sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b))
    .map(([value, names]) => {
      const sorted = [...names].sort((a, b) => a.localeCompare(b));
      const shown = sorted.slice(0, NAMES_IN_NOTE).join(", ");
      const more = sorted.length - NAMES_IN_NOTE;
      return { value, note: more > 0 ? `${shown} and ${more} more` : shown };
    });
}

/** The groups the other repositories are in, the fullest first (then by name), each noting its repositories. */
export const groupSuggestions = (known: readonly KnownRepoInfo[], repoPath: string): Suggestion[] =>
  sharedValueSuggestions(known, repoPath, repo => repo.group);

/**
 * The other repositories to copy settings from, by their names as the project list shows them (a name two share gets
 * its folder after it), each noting its group. Sorted by name.
 */
export function copySources(known: readonly KnownRepoInfo[], repoPath: string) {
  const others = known.filter(repo => repo.path !== repoPath);
  const counts = new Map<string, number>();
  for (const repo of others) counts.set(repoName(repo), (counts.get(repoName(repo)) ?? 0) + 1);
  return others
    .map(repo => {
      const name = repoName(repo);
      return {
        path: repo.path,
        name: (counts.get(name) ?? 0) > 1 ? `${name} (${lastPart(repo.path)})` : name,
        note: repo.group?.trim() ?? "",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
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

/** The suggestions holding what was typed, ignoring case, those starting with it first. Nothing typed: all of them. */
export function matchingSuggestions(all: readonly Suggestion[], typed: string): Suggestion[] {
  const needle = typed.trim().toLowerCase();
  if (!needle) return [...all];
  const holding = all.filter(suggestion => suggestion.value.toLowerCase().includes(needle));
  return [
    ...holding.filter(suggestion => suggestion.value.toLowerCase().startsWith(needle)),
    ...holding.filter(suggestion => !suggestion.value.toLowerCase().startsWith(needle)),
  ];
}
