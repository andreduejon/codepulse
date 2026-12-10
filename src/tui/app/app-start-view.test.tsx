import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { buildGraph } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import type { CodepulseConfig } from "../../core/settings/config";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";

const repo = resolve("/repo/start-view");
const other = resolve("/repo/start-view-other");
const commit = makeCommit({ hash: "a".repeat(40), subject: "head commit" });
const launch = (config: (path: string) => CodepulseConfig = () => ({ startView: "dashboard" }), commits?: Commit[]) =>
  mountApp({
    repo,
    config,
    commits,
    displayConfig: path => ({ group: "shop", appName: path === other ? "other-app" : "first-app" }),
    knownRepos: [
      { path: repo, group: "shop", appName: "first-app" },
      { path: other, group: "shop", appName: "other-app" },
    ],
  });

test("codepulse starts in the repository's start view, and another app opens in its own the first time", async () => {
  await withSetup(await launch(), async a => {
    expect(a.state.activeProviderView()).toBe("dashboard");
    a.actions.setActiveProviderView("git");
    await a.flush();
    await a.click("other-app");
    expect([a.state.repoPath(), a.state.activeProviderView()]).toEqual([other, "dashboard"]);
  });
});

test("on the dashboard, / opens no graph search and Esc keeps the graph's search", async () => {
  await withSetup(await launch(), async a => {
    await a.key("/");
    expect(a.frame()).not.toContain("Search commits…");
    a.actions.setSearchQuery("fix");
    await a.flush();
    await a.key("ESCAPE");
    expect([a.state.searchQuery(), a.state.activeProviderView()]).toEqual(["fix", "dashboard"]);
  });
});

test("the graph's search bar closes when the dashboard shows", async () => {
  await withSetup(await launch(), async a => {
    a.actions.setActiveProviderView("git");
    await a.flush();
    await a.key("/");
    expect(a.frame()).toContain("Search commits…");
    a.actions.setActiveProviderView("dashboard");
    await a.flush();
    expect(a.frame()).not.toContain("Search commits…");
  });
});

test("another repository brings its own auto fetch, auto refresh, page size and branches", async () => {
  await withSetup(
    await launch(path =>
      path === other
        ? { autoFetchSeconds: 60, autoRefreshSeconds: 120, pageSize: 500, showAllBranches: false, branch: "release" }
        : { autoFetchSeconds: 0, autoRefreshSeconds: 30, pageSize: 200, showAllBranches: true },
    ),
    async a => {
      await a.click("other-app");
      expect([
        a.state.repoPath(),
        a.state.autoFetchInterval(),
        a.state.autoRefreshInterval(),
        a.state.maxCount(),
        a.state.showAllBranches(),
        a.state.viewingBranch(),
      ]).toEqual([other, 60_000, 120_000, 500, false, "release"]);
    },
  );
});

test("each app comes back where it was left, however often the two swap", async () => {
  await withSetup(await launch(undefined, [commit]), async a => {
    a.actions.setActiveProviderView("git");
    await a.flush();
    const arrived: string[] = [];
    // Each app is left in the other view than it arrived in.
    for (const app of ["other-app", "first-app", "other-app", "first-app"]) {
      await a.click(app);
      // The loader is a fake here: an app shown the first time gets its graph from the test.
      if (a.state.graphRows().length === 0) {
        a.actions.setGraphRows(buildGraph([commit]));
        a.actions.setLoading(false);
      }
      arrived.push(a.state.activeProviderView());
      a.actions.setActiveProviderView(a.state.activeProviderView() === "git" ? "dashboard" : "git");
      await a.flush();
    }
    // other-app opens in its start view the first time; after that each shows what it showed when left.
    expect(arrived).toEqual(["dashboard", "git", "git", "dashboard"]);
  });
});
