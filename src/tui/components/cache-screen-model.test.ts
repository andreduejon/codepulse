import { expect, test } from "bun:test";
import type { ProviderCacheSummary } from "../../core/cache-store";
import {
  cacheNotice,
  cacheRepositories,
  cacheRows,
  cursorAfter,
  INACTIVITY_DAYS,
  movedCursor,
  selectableIndexes,
} from "./cache-screen-model";

type Group = ProviderCacheSummary["groups"][number];
const group = (repoHash: string, repoPath: string, lastAccessed: number, extra: Partial<Group> = {}): Group =>
  ({
    repoHash,
    repoPath,
    snapshotCount: 1,
    payloadBytes: 10,
    artifactBytes: 5,
    lastAccessed,
    cleanupAt: lastAccessed + 100,
    ...extra,
  }) as Group;
const name = (repo: { repoPath: string }) => repo.repoPath.split("/").at(-1) ?? "";

test("a repository's cache is summed over the providers, least recently used first", () => {
  const repos = cacheRepositories(
    [group("a", "/w/shop", 30), group("b", "/w/web", 10), group("a", "/w/shop", 50, { snapshotCount: 2 })],
    name,
  );
  expect(repos.map(repo => [repo.repoPath, repo.snapshotCount, repo.bytes, repo.lastAccessed])).toEqual([
    ["/w/web", 1, 15, 10],
    ["/w/shop", 3, 30, 50],
  ]);
});

test("rows: the cache file, then each group after a spacer, the ungrouped last", () => {
  const repositories = cacheRepositories(
    [group("a", "/w/shop", 1), group("b", "/w/web", 2), group("c", "/w/tools", 3)],
    name,
  );
  const groups: Record<string, string> = { "/w/shop": "work", "/w/web": " " };
  const rows = cacheRows({
    path: "/cache.sqlite",
    repositories,
    groupOf: path => groups[path],
    name,
    unavailable: false,
  });
  expect(rows.map(row => `${row.kind}:${"label" in row ? row.label : row.name}`)).toEqual([
    "header:General",
    "file:Cache data",
    "spacer:",
    "header:work",
    "repo:shop",
    "spacer:",
    "header:ungrouped",
    "repo:web",
    "repo:tools",
  ]);
  const empty = (unavailable: boolean) =>
    cacheRows({ path: "/c", repositories: [], groupOf: () => undefined, name, unavailable }).at(-1);
  expect(empty(false)).toMatchObject({ label: "No cached provider data" });
  expect(empty(true)).toMatchObject({ label: "Cache unavailable" });
});

test("the cursor stops only on the file and repositories, and keeps its row or its place after a refresh", () => {
  const repositories = cacheRepositories([group("a", "/w/shop", 1), group("b", "/w/web", 2)], name);
  const rows = cacheRows({ path: "/c", repositories, groupOf: () => undefined, name, unavailable: false });
  expect(movedCursor(selectableIndexes(rows), 1, 1)).toBe(4);
  expect(movedCursor(selectableIndexes(rows), 4, 1)).toBe(5);
  expect(movedCursor(selectableIndexes(rows), 5, 1)).toBe(5);
  expect(movedCursor(selectableIndexes(rows), 1, -1)).toBe(1);

  const fewer = cacheRows({
    path: "/c",
    repositories: repositories.slice(0, 1),
    groupOf: () => undefined,
    name,
    unavailable: false,
  });
  expect(cursorAfter(fewer, "cache-row-a", 1)).toBe(4);
  // Its row gone: the same stop of the list, the last when it got shorter.
  expect(cursorAfter(fewer, "cache-row-b", 2)).toBe(4);
});

test("one message: the confirmation first, then an error, then a result", () => {
  const repo = { repoHash: "a", repoPath: "/w/shop", snapshotCount: 1, lastAccessed: 0, cleanupAt: 0 };
  expect(cacheNotice({ kind: "reset", label: "shop", repo }, "Cache error\nlocked", "")).toEqual({
    kind: "warning",
    title: "Reset shop?",
    lines: [`Starts a new ${INACTIVITY_DAYS}-day period across all providers.`, "Nothing is deleted."],
  });
  expect(cacheNotice({ kind: "reset-all", count: 1 }, "", "")?.lines[0]).toStartWith("1 repository starts");
  expect(cacheNotice({ kind: "evict", label: "shop", repo }, "", "")?.lines[1]).toBe("/w/shop");
  expect(cacheNotice(null, "Cache error\nlocked", "Evicted")).toEqual({
    kind: "error",
    title: "Cache error",
    lines: ["locked"],
  });
  expect(cacheNotice(null, "", "Evicted 2 snapshots")).toEqual({
    kind: "info",
    title: "Evicted 2 snapshots",
    lines: [],
  });
  expect(cacheNotice(null, "", "")).toBeNull();
});
