import type { KnownRepoInfo } from "./config";

/** A value a field can take, offered in its list: what other repositories use, or what this one is called. */
export interface Suggestion {
  value: string;
  /** What the list shows for it, when shorter than the value: a job's path (`e-ant/backend`) for its address. */
  label?: string;
  /**
   * The list's muted header it is under, saying what it groups: `In your group demo`, `Used by other repositories`. None: the
   * list has no headers.
   */
  group?: string;
  /** Where it comes from, whole, for the help above the list while it is chosen: `Used by shop-api and shop-web.` */
  about?: string;
  /** A word muted at the right of its line in the list: `changed` (a copy's prompt not its default). */
  note?: string;
  /** In the list it adds to already (a job listed): shown muted with ✓ at its right, never chosen. */
  added?: boolean;
  /** In the list only once something is typed, as what holds it: a server's jobs that don't match the repository. */
  typedOnly?: boolean;
}

/** The header of what this repository's group uses. */
export const ownGroupHeader = (group: string) => `In your group ${group}`;
/** The header of what repositories outside this one's group use. */
export const OTHERS_GROUP = "Used by other repositories";

/** The header of a server's values in a field's list (Sonar's projects, OpenShift's namespaces). */
export const ON_THE_SERVER = "On the server";

/** The repository a field's list is for, as the setup has it now: what a server's values are matched against. */
export interface LookupRepo {
  path: string;
  remoteUrl: string;
  group: string;
  /** Its app name, or its folder's. */
  name: string;
}

/** What a server answered: its values, and why it couldn't give all (or any) of them. */
export interface LookupResult {
  suggestions: Suggestion[];
  failed?: string;
}

/**
 * Values a field's list reads from a server as it opens (Jenkins' jobs), kept until Reload: `key` is the same while the
 * answer would be (the server, who asks, the repository it is matched to).
 */
export interface SuggestionLookup {
  key: string;
  /** Whom it asks, for the list's line while it waits: `Jenkins`. */
  source: string;
  /** The list's line when the server has none: `Jenkins lists no jobs.` */
  empty: string;
  /** Asks the server: `signal` aborts once the field is left. */
  load: (signal?: AbortSignal) => Promise<LookupResult>;
}

/**
 * A server's values first, each under its header, then what other repositories use that the server didn't name, those
 * without a header under `Used by other repositories` so they don't read as the server's.
 */
export function withLooked(looked: readonly Suggestion[], shared: readonly Suggestion[]): Suggestion[] {
  if (looked.length === 0) return [...shared];
  const named = new Set(looked.map(suggestion => suggestion.value));
  return [
    ...looked,
    ...shared
      .filter(suggestion => !named.has(suggestion.value))
      .map(suggestion => ({ ...suggestion, group: suggestion.group ?? OTHERS_GROUP })),
  ];
}

/** A path's last part, either separator: the core has no `path`. */
const lastPart = (path: string): string =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

/** A repository's name, as the project list shows it: its app name, or its folder's. */
export const repositoryName = (path: string, appName?: string): string => appName?.trim() || lastPart(path);
const repoName = (repo: KnownRepoInfo): string => repositoryName(repo.path, repo.appName);

/** At most this many names in what a value says of itself: the rest are counted. */
const NAMES_SHOWN = 5;

/** Names as a sentence says them: `shop`, `shop and shop-web`, `a, b, c, d, e and 2 more`. */
export function namesInWords(names: readonly string[], shown = NAMES_SHOWN): string {
  const more = names.length - shown;
  const listed = more > 0 ? [...names.slice(0, shown), `${more} more`] : [...names];
  return listed.length < 2 ? (listed[0] ?? "") : `${listed.slice(0, -1).join(", ")} and ${listed.at(-1)}`;
}

const identical = (a: string, b: string): boolean => a === b;

/** The repositories using a value: `Used by shop and shop-web.` */
function usedBy(repos: readonly KnownRepoInfo[]): string {
  return `Used by ${namesInWords([...new Set(repos.map(repoName))].sort((a, b) => a.localeCompare(b)))}.`;
}

/**
 * The values the other repositories have for a setting (one each, or a list's entries), the most used first (then by
 * value), each saying the repositories using it. This one's own isn't counted: its value shows in the field.
 * `group`, this repository's: what its group's repositories use comes first under `In your group …`, the rest under
 * `Used by other repositories`. All of them in it, none, or no group: no headers, as there is nothing to tell apart.
 * `same`: whether two paths name one folder (on Windows Git's `C:/code/shop` is `C:\code\shop`).
 */
export function sharedValueSuggestions(
  known: readonly KnownRepoInfo[],
  repoPath: string,
  settingOf: (repo: KnownRepoInfo) => string | readonly string[] | undefined,
  group?: string,
  same = identical,
): Suggestion[] {
  const members = new Map<string, KnownRepoInfo[]>();
  for (const repo of known) {
    if (same(repo.path, repoPath)) continue;
    const setting = settingOf(repo);
    const values = typeof setting === "string" ? [setting] : (setting ?? []);
    for (const value of new Set(values.map(one => one.trim()).filter(Boolean)))
      members.set(value, [...(members.get(value) ?? []), repo]);
  }
  const own = group?.trim();
  const inGroup = (repos: readonly KnownRepoInfo[]) => !!own && repos.some(repo => repo.group?.trim() === own);
  const all = [...members.entries()]
    .sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b))
    .map(([value, repos]) => ({ value, about: usedBy(repos), mine: inGroup(repos) }));
  if (!own || all.every(one => one.mine) || !all.some(one => one.mine))
    return all.map(({ value, about }) => ({ value, about }));
  return [...all.filter(one => one.mine), ...all.filter(one => !one.mine)].map(({ value, about, mine }) => ({
    value,
    about,
    group: mine ? ownGroupHeader(own) : OTHERS_GROUP,
  }));
}

/** The groups the other repositories are in, the fullest first (then by name), each saying its repositories. */
export const groupSuggestions = (known: readonly KnownRepoInfo[], repoPath: string, same = identical): Suggestion[] =>
  sharedValueSuggestions(known, repoPath, repo => repo.group, undefined, same);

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
export function copySources(known: readonly KnownRepoInfo[], repoPath: string, same = identical) {
  const others = known.filter(repo => !same(repo.path, repoPath));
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

/**
 * A name this repository could go by: its remote's, when that differs from its folder's. The folder's isn't offered: it
 * shows without an app name, and set as one it would no longer follow the folder.
 */
export function appNameSuggestions(repoPath: string, remoteUrl: string): Suggestion[] {
  const remote = remoteRepoName(remoteUrl);
  return remote && remote !== lastPart(repoPath) ? [{ value: remote, about: "The name in the remote's address." }] : [];
}

/**
 * What a field's list offers of these, by what it takes: a field adding to a list (New job) shows those it would refuse
 * as added (listed already), any other leaves them out.
 */
export function offeredBy(
  all: readonly Suggestion[],
  accepts: ((value: string) => boolean) | undefined,
  adds: boolean,
): Suggestion[] {
  if (!accepts) return [...all];
  return adds
    ? all.map(suggestion => (accepts(suggestion.value) ? suggestion : { ...suggestion, added: true }))
    : all.filter(suggestion => accepts(suggestion.value));
}

/**
 * The suggestions holding what was typed in their value or label, ignoring case, those starting with it first, each
 * group kept together in its place. Nothing typed: all of them but those shown only to typing.
 */
export function matchingSuggestions(all: readonly Suggestion[], typed: string): Suggestion[] {
  const needle = typed.trim().toLowerCase();
  // Shown only to typing while the others give something to choose: none (one job, listed already), all of them.
  const shown = all.filter(suggestion => !suggestion.typedOnly);
  if (!needle) return shown.some(suggestion => !suggestion.added) ? shown : [...all];
  const texts = (suggestion: Suggestion) => [suggestion.value, suggestion.label ?? ""].map(text => text.toLowerCase());
  const holding = all.filter(suggestion => texts(suggestion).some(text => text.includes(needle)));
  const starts = (suggestion: Suggestion) => texts(suggestion).some(text => text.startsWith(needle));
  const groups = [...new Set(all.map(suggestion => suggestion.group))];
  return [...holding.filter(starts), ...holding.filter(suggestion => !starts(suggestion))].sort(
    (a, b) => groups.indexOf(a.group) - groups.indexOf(b.group),
  );
}
