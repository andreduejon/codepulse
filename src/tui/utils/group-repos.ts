import { basename, posix, win32 } from "node:path";
import type { KnownRepoInfo } from "../../core/settings/config";

/**
 * Whether two paths name one repository folder. On Windows, Git names the open one `C:/code/shop` while the
 * configuration has `C:\code\shop`, and a letter's case doesn't matter there: compared as strings, the open project
 * would show twice in its group and the arrows would lose it.
 */
export function isSameRepo(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  if (a === b) return true;
  if (platform !== "win32") return posix.resolve(a) === posix.resolve(b);
  return win32.resolve(a).toLowerCase() === win32.resolve(b).toLowerCase();
}

export function repoDisplayName(repo: KnownRepoInfo): string {
  return repo.appName?.trim() || basename(repo.path);
}

export function groupMembersForRepo(
  repos: KnownRepoInfo[],
  currentPath: string,
  currentRepoInfo?: Pick<KnownRepoInfo, "group" | "appName">,
  platform: NodeJS.Platform = process.platform,
): KnownRepoInfo[] {
  const known = repos.find(repo => isSameRepo(repo.path, currentPath, platform));
  const current = known ?? { path: currentPath, ...currentRepoInfo };
  const group = current?.group?.trim();
  if (!group) return [];
  const withCurrent = known ? repos : [...repos, current];
  return withCurrent
    .filter(repo => repo.group?.trim() === group)
    .sort((a, b) => repoDisplayName(a).localeCompare(repoDisplayName(b)));
}

export function nextGroupRepoPath(
  repos: KnownRepoInfo[],
  currentPath: string,
  direction: 1 | -1,
  currentRepoInfo?: Pick<KnownRepoInfo, "group" | "appName">,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const members = groupMembersForRepo(repos, currentPath, currentRepoInfo, platform);
  if (members.length < 2) return null;
  const idx = members.findIndex(repo => isSameRepo(repo.path, currentPath, platform));
  if (idx < 0) return null;
  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= members.length) return null;
  return members[nextIdx].path;
}

/** The most projects the bar shows at once; the rest are counted beside them (`◂2`, `3▸`). */
export const PROJECT_WINDOW_MAX = 3;

/**
 * Which of a group's projects the command bar shows: as many as fit `room` columns, at most `PROJECT_WINDOW_MAX` and
 * always one, each whole. The window holds the current project (it stands second of three, as the middle one), or
 * starts where the arrows moved it (`manualStart`). Badges take their name + 2 columns, one between each, and the
 * counts of hidden ones (`◂2`, `3▸`) take theirs too.
 */
export function fitProjectWindow(
  names: readonly string[],
  currentIdx: number,
  room: number,
  manualStart: number | null = null,
  widthOf: (text: string) => number = text => text.length,
  /** The most shown at once: the command bar's projects, or as many as fit (the setup's steps). */
  max = PROJECT_WINDOW_MAX,
): { start: number; size: number } {
  const total = names.length;
  const startFor = (size: number) =>
    Math.max(0, Math.min(manualStart ?? currentIdx - Math.floor((size - 1) / 2), total - size));
  const widthFor = (start: number, size: number) => {
    const shown = names.slice(start, start + size).reduce((sum, name) => sum + widthOf(name) + 2, size - 1);
    const left = start;
    const right = total - start - size;
    return shown + (left > 0 ? `◂${left}`.length + 3 : 0) + (right > 0 ? `${right}▸`.length + 3 : 0);
  };
  for (let size = Math.min(max, total); size > 1; size--) {
    const start = startFor(size);
    if (widthFor(start, size) <= room) return { start, size };
  }
  return { start: startFor(Math.min(1, total)), size: Math.min(1, total) };
}
