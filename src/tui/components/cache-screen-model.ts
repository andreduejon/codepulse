/**
 * The cache screen's rows without a screen: each repository's cache summed over the providers and in the order shown
 * (least recently used first), the rows by group with the cache file first, where the cursor may stop and where it
 * lands after a refresh, and the one message above the card. The screen draws them.
 */
import { CACHE_INACTIVITY_MS, type CacheRepositorySummary, type ProviderCacheSummary } from "../../core/cache-store";
import type { UIMessageKind } from "./message-box";

export type CacheRepository = CacheRepositorySummary & { bytes: number };
export type CacheRow =
  | { kind: "header" | "spacer"; id: string; label: string }
  | { kind: "file"; id: string; name: string; path: string }
  | { kind: "repo"; id: string; label: string; repo: CacheRepository };
export type Confirmation =
  | { kind: "reset"; label: string; repo: CacheRepositorySummary }
  | { kind: "reset-all"; count: number }
  | { kind: "evict"; label: string; repo: CacheRepositorySummary };

export const INACTIVITY_DAYS = Math.round(CACHE_INACTIVITY_MS / (24 * 60 * 60 * 1_000));
/** The group of repositories without one: listed last. */
const UNGROUPED = "ungrouped";

export const selectable = (row: CacheRow) => row.kind === "file" || row.kind === "repo";

/** Each repository's cache, summed over the providers: least recently used first, then by name and path. */
export function cacheRepositories(
  groups: ProviderCacheSummary["groups"],
  name: (repo: CacheRepositorySummary) => string,
): CacheRepository[] {
  const repos = new Map<string, CacheRepository>();
  for (const group of groups) {
    const existing = repos.get(group.repoHash);
    if (existing) {
      existing.snapshotCount += group.snapshotCount;
      existing.bytes += group.payloadBytes + group.artifactBytes;
      existing.lastAccessed = Math.max(existing.lastAccessed, group.lastAccessed);
      existing.cleanupAt = Math.max(existing.cleanupAt, group.cleanupAt);
    } else
      repos.set(group.repoHash, {
        repoHash: group.repoHash,
        repoPath: group.repoPath,
        snapshotCount: group.snapshotCount,
        bytes: group.payloadBytes + group.artifactBytes,
        lastAccessed: group.lastAccessed,
        cleanupAt: group.cleanupAt,
      });
  }
  return [...repos.values()].sort(
    (a, b) => a.lastAccessed - b.lastAccessed || name(a).localeCompare(name(b)) || a.repoPath.localeCompare(b.repoPath),
  );
}

/**
 * The rows: General with the cache file, then each group of repositories (its name in the settings, the ungrouped
 * last) after a spacer, or a line saying there is nothing cached or the cache can't be read.
 */
export function cacheRows(input: {
  path: string;
  repositories: readonly CacheRepository[];
  groupOf: (repoPath: string) => string | undefined;
  name: (repo: CacheRepository) => string;
  unavailable: boolean;
}): CacheRow[] {
  const list: CacheRow[] = [
    { kind: "header", id: "cache-general", label: "General" },
    { kind: "file", id: "cache-file-cache.sqlite", name: "Cache data", path: input.path },
  ];
  const groups = new Map<string, CacheRepository[]>();
  for (const repo of input.repositories) {
    const group = input.groupOf(repo.repoPath)?.trim() || UNGROUPED;
    groups.set(group, [...(groups.get(group) ?? []), repo]);
  }
  for (const [group, members] of [...groups].sort(([a], [b]) =>
    a === UNGROUPED ? 1 : b === UNGROUPED ? -1 : a.localeCompare(b),
  )) {
    list.push(
      { kind: "spacer", id: `cache-spacer-${group}`, label: "" },
      { kind: "header", id: `cache-group-${group}`, label: group },
      ...members.map(repo => ({
        kind: "repo" as const,
        id: `cache-row-${repo.repoHash}`,
        label: input.name(repo),
        repo,
      })),
    );
  }
  if (input.repositories.length === 0)
    list.push({
      kind: "header",
      id: "cache-empty",
      label: input.unavailable ? "Cache unavailable" : "No cached provider data",
    });
  return list;
}

/** The rows the cursor may stop at, by index. */
export const selectableIndexes = (rows: readonly CacheRow[]): number[] =>
  rows.flatMap((row, index) => (selectable(row) ? [index] : []));

/** The cursor `delta` stops on from `cursor`, kept within the list. */
export function movedCursor(rows: readonly CacheRow[], cursor: number, delta: number): number {
  const indexes = selectableIndexes(rows);
  return indexes[Math.max(0, Math.min(indexes.length - 1, indexes.indexOf(cursor) + delta))];
}

/**
 * Where the cursor goes after the rows change: on the row it was on (by id), else at the same stop of the list, the
 * last when the list got shorter.
 */
export function cursorAfter(rows: readonly CacheRow[], id: string | undefined, position: number): number {
  const index = rows.findIndex(row => row.id === id);
  if (index >= 0) return index;
  const indexes = selectableIndexes(rows);
  return indexes[Math.max(0, Math.min(position, indexes.length - 1))];
}

/** One message at a time, above the card like the repository switcher's: a confirmation, an error, or a result. */
export function cacheNotice(
  confirmation: Confirmation | null,
  error: string,
  result: string,
): { kind: UIMessageKind; title: string; lines: string[] } | null {
  if (confirmation?.kind === "reset")
    return {
      kind: "warning",
      title: `Reset ${confirmation.label}?`,
      lines: [`Starts a new ${INACTIVITY_DAYS}-day period across all providers.`, "Nothing is deleted."],
    };
  if (confirmation?.kind === "reset-all")
    return {
      kind: "warning",
      title: "Reset all inactivity timers?",
      lines: [
        `${confirmation.count === 1 ? "1 repository starts" : `${confirmation.count} repositories start`} a new ${INACTIVITY_DAYS}-day period.`,
        "Nothing is deleted.",
      ],
    };
  if (confirmation?.kind === "evict")
    return {
      kind: "warning",
      title: `Evict ${confirmation.label}?`,
      lines: [
        "Deletes its cached data from every provider. Other repositories keep theirs.",
        confirmation.repo.repoPath,
      ],
    };
  if (error) {
    const [title = "", ...lines] = error.split("\n");
    return { kind: "error", title, lines };
  }
  return result ? { kind: "info", title: result, lines: [] } : null;
}
