import type { KnownRepoInfo } from "../../core/settings/config";
import { isSameRepo, repoDisplayName } from "./group-repos";

export type ProjectSelectorRow =
  | { kind: "group"; label: string }
  | { kind: "spacer"; label: "" }
  | { kind: "repo"; label: string; detail?: string; repo: KnownRepoInfo; current: boolean }
  | { kind: "path-input"; label: "" };

/**
 * For repositories that share a display name, the part of each path that tells them apart, keyed by path. The
 * repository selector and the cache screen both show it, so same-named repositories never look identical.
 */
export function duplicateNameDetails<T extends { path: string }>(
  repos: readonly T[],
  name: (repo: T) => string,
  /** The home folder, shown as `~`; none leaves the paths as they are. */
  home = "",
): Map<string, string> {
  const labelCounts = new Map<string, number>();
  const details = new Map<string, string>();
  for (const repo of repos) {
    const label = name(repo);
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  for (const [label, count] of labelCounts) {
    if (count <= 1) continue;
    const duplicates = repos.filter(repo => name(repo) === label);
    const paths = duplicates.map(repo => shortPath(repo.path, home));
    const common = commonPathPrefix(paths);
    duplicates.forEach((repo, idx) => {
      details.set(repo.path, uniquePathSuffix(paths[idx], common));
    });
  }
  return details;
}

export function buildProjectSelectorRows(
  repos: KnownRepoInfo[],
  currentRepo?: string,
  home = "",
  platform?: NodeJS.Platform,
): ProjectSelectorRow[] {
  const parentDetailsByPath = duplicateNameDetails(repos, repoDisplayName, home);

  const buckets = new Map<string, KnownRepoInfo[]>();
  repos.forEach(repo => {
    const group = repo.group?.trim() || "ungrouped";
    const bucket = buckets.get(group) ?? [];
    bucket.push(repo);
    buckets.set(group, bucket);
  });

  const groupRows = [...buckets.entries()]
    .sort(([a], [b]) => {
      if (a === "ungrouped") return 1;
      if (b === "ungrouped") return -1;
      return a.localeCompare(b);
    })
    .flatMap(([group, entries], groupIndex): ProjectSelectorRow[] => {
      const rows: ProjectSelectorRow[] = groupIndex === 0 ? [] : [{ kind: "spacer", label: "" }];
      rows.push({ kind: "group", label: group });
      rows.push(
        ...entries
          .sort((a, b) => repoDisplayName(a).localeCompare(repoDisplayName(b)))
          .map(repo => {
            const label = repoDisplayName(repo);
            return {
              kind: "repo" as const,
              label,
              ...(parentDetailsByPath.has(repo.path) ? { detail: parentDetailsByPath.get(repo.path) } : {}),
              repo,
              current: !!currentRepo && isSameRepo(repo.path, currentRepo, platform),
            };
          }),
      );
      return rows;
    });

  return [
    ...groupRows,
    ...(groupRows.length > 0 ? [{ kind: "spacer" as const, label: "" as const }] : []),
    { kind: "path-input", label: "" },
  ];
}

export function isRepoRow(row: ProjectSelectorRow): row is Extract<ProjectSelectorRow, { kind: "repo" }> {
  return row.kind === "repo";
}

export function isSelectableProjectSelectorRow(
  row: ProjectSelectorRow,
): row is Extract<ProjectSelectorRow, { kind: "repo" | "path-input" }> {
  return (row.kind === "repo" && !row.current) || row.kind === "path-input";
}

/** `path` with the home folder at its start as `~`: a folder beside it whose name begins with home's keeps its path. */
export function shortPath(path: string, home: string): string {
  const rest = path.slice(home.length);
  return home && path.startsWith(home) && (rest === "" || rest[0] === "/" || rest[0] === "\\") ? `~${rest}` : path;
}

/** The folders all paths begin with, split at `/` or `\\` (Windows). */
function commonPathPrefix(paths: string[]): string {
  if (paths.length === 0) return "";
  const split = paths.map(path => path.split(/[\\/]/));
  const prefix: string[] = [];
  for (let i = 0; i < split[0].length; i++) {
    const segment = split[0][i];
    if (split.every(parts => parts[i] === segment)) prefix.push(segment);
    else break;
  }
  return paths[0].slice(0, prefix.join("/").length);
}

function uniquePathSuffix(path: string, common: string): string {
  if (!common || common === path) return path;
  const suffix = path.slice(common.length).replace(/^[\\/]+/, "");
  return suffix || path;
}
