import { describe, expect, test } from "bun:test";
import { groupMembersForRepo, isSameRepo, nextGroupRepoPath, repoDisplayName } from "../src/tui/utils/group-repos";

describe("group repos", () => {
  const repos = [
    { path: "/repo/backend", group: "e-ant", appName: "Backend" },
    { path: "/repo/frontend", group: "e-ant", appName: "Frontend" },
    { path: "/repo/api", group: "platform", appName: "API" },
  ];

  test("returns sorted group members", () => {
    expect(groupMembersForRepo(repos, "/repo/frontend").map(repo => repo.path)).toEqual([
      "/repo/backend",
      "/repo/frontend",
    ]);
  });

  test("moves to adjacent group repo without wrapping", () => {
    expect(nextGroupRepoPath(repos, "/repo/backend", 1)).toBe("/repo/frontend");
    expect(nextGroupRepoPath(repos, "/repo/frontend", -1)).toBe("/repo/backend");
    expect(nextGroupRepoPath(repos, "/repo/frontend", 1)).toBeNull();
    expect(nextGroupRepoPath(repos, "/repo/backend", -1)).toBeNull();
  });

  test("returns null when repo has no sibling", () => {
    expect(nextGroupRepoPath(repos, "/repo/api", 1)).toBeNull();
  });

  test("uses current repo metadata even when current repo missing from known list", () => {
    expect(
      groupMembersForRepo([{ path: "/repo/backend", group: "e-ant", appName: "Backend" }], "/repo/frontend", {
        group: "e-ant",
        appName: "Frontend",
      }).map(repo => repo.path),
    ).toEqual(["/repo/backend", "/repo/frontend"]);
  });

  test("on Windows, the open repository as Git names it (C:/code/shop) is the configured one (c:\\code\\shop): once", () => {
    const windows = [
      { path: "c:\\code\\shop", group: "demo", appName: "shop" },
      { path: "C:\\code\\shop-web", group: "demo", appName: "shop-web" },
    ];
    expect(groupMembersForRepo(windows, "C:/code/shop", undefined, "win32").map(repo => repo.appName)).toEqual([
      "shop",
      "shop-web",
    ]);
    expect(nextGroupRepoPath(windows, "C:/code/shop", 1, undefined, "win32")).toBe("C:\\code\\shop-web");
    expect(isSameRepo("C:/code/shop", "c:\\code\\shop", "win32")).toBe(true);
    // Elsewhere a letter's case is another folder.
    expect(isSameRepo("/code/Shop", "/code/shop", "linux")).toBe(false);
    expect(isSameRepo("/code/shop/", "/code/shop", "linux")).toBe(true);
  });

  test("falls back display name to basename", () => {
    expect(repoDisplayName({ path: "/repo/plain" })).toBe("plain");
  });
});
