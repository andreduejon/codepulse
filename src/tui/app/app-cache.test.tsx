import { expect, mock, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CliRenderer } from "@opentui/core";
import * as management from "../../adapters/cache/cache-management";
import * as sqliteCache from "../../adapters/cache/sha-sqlite-cache";
import { closeProviderCaches, providerCacheDatabase, ShaSqliteCache } from "../../adapters/cache/sha-sqlite-cache";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import { CACHE_INACTIVITY_MS } from "../../core/cache-store";
import { buildGraph } from "../../core/git/graph";
import { makeCommit } from "../../testing/fixtures";
import { removeFolder } from "../../testing/remove-folder";
import { testRender } from "../../testing/render";
import { screenHelpers } from "../../testing/ui-harness";
import { pause, waitFor } from "../../testing/wait";
import type { AppActions, AppState } from "../context/state";
import { createThemeState } from "../context/theme";
import * as dataLoader from "../hooks/use-data-loader";
import * as detailLoader from "../hooks/use-detail-loader";
import * as githubHook from "../providers/github-actions/use-github-ci";
import { AppContent } from "./app-content";

test(":cache groups apps, resets and evicts only selected repository, then restores repository view", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-app-cache-test-"));
  const current = resolve("/repo/current-cache");
  const other = resolve("/repo/other-cache");
  const sha = "a".repeat(40);
  const isEntry = (v: unknown): v is { sha: string } =>
    !!v && typeof v === "object" && "sha" in v && typeof v.sha === "string";
  const makeCache = (provider: string) =>
    new ShaSqliteCache<{ sha: string }>({ root, provider, isEntry, invalidMessage: "bad fixture" });
  const ghCache = makeCache("github-actions");
  await ghCache.write(current, { sha });
  await ghCache.write(other, { sha });
  await makeCache("jenkins").write(current, { sha });
  providerCacheDatabase(root)
    .query("UPDATE entries SET accessed_at = ? WHERE repo_path = ?")
    .run(Date.now() - 10_000, current);

  const realSummary = management.getProviderCacheSummary;
  const realReset = management.resetRepositoryCacheTimer;
  const realEvict = management.evictRepositoryCache;
  const realGithub = githubHook.useGitHubCI;
  const realIdentity = sqliteCache.repositoryIdentity;
  const invalidate = mock(() => {});
  let app: { state: AppState; actions: AppActions } | undefined;
  const summary = spyOn(management, "getProviderCacheSummary").mockImplementation(() => realSummary(root));
  const resetTimer = spyOn(management, "resetRepositoryCacheTimer").mockImplementation((h, _r, now) =>
    realReset(h, root, now),
  );
  const evict = spyOn(management, "evictRepositoryCache").mockImplementation(h => realEvict(h, root));
  const spies = [
    summary,
    resetTimer,
    evict,
    spyOn(githubHook, "useGitHubCI").mockImplementation(options => {
      const hook = realGithub(options);
      const reset = hook.invalidate;
      hook.invalidate = () => {
        invalidate();
        reset();
      };
      return hook;
    }),
    spyOn(configWrite, "backfillRepoConfig").mockImplementation(() => {}),
    spyOn(config, "loadConfig").mockReturnValue({ config: {}, warnings: [] }),
    spyOn(config, "getRepoDisplayConfig").mockReturnValue({}),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([]),
    spyOn(detailLoader, "useDetailLoader").mockImplementation(() => {}),
    spyOn(CliRenderer.prototype, "setTerminalTitle").mockImplementation(() => {}),
    spyOn(sqliteCache, "repositoryIdentity").mockImplementation(async path => {
      await pause(20);
      return realIdentity(path);
    }),
    spyOn(dataLoader, "useDataLoader").mockImplementation(options => {
      app = { state: options.state, actions: options.actions };
      const commits = [
        makeCommit({ hash: sha, parents: ["b".repeat(40)], subject: "head commit" }),
        makeCommit({ hash: "b".repeat(40), subject: "selected commit" }),
      ];
      options.actions.setRepoPath(current);
      options.actions.setCommits(commits);
      options.actions.setGraphRows(buildGraph(commits));
      options.actions.setCurrentBranch("main");
      options.actions.setCursorIndex(1);
      options.actions.setScrollTargetIndex(1);
      options.actions.setLoading(false);
      return {
        loadData: async () => {},
        loadMoreData: async () => {},
        readAhead: () => {},
        handleFetch: async () => {},
      };
    }),
  ];

  let setup: Awaited<ReturnType<typeof testRender>> | undefined;
  let cleanups = 0;
  try {
    setup = await testRender(
      () => (
        <AppContent
          repoPath={current}
          startupMode={{ kind: "graph" }}
          themeState={createThemeState()}
          autoRefreshInterval={0}
          autoFetchInterval={0}
          cleanupCache={() => cleanups++}
          cleanupDelayMs={0}
        />
      ),
      { width: 110, height: 40, kittyKeyboard: true, useMouse: true },
    );
    const s = screenHelpers(setup);
    await s.flush();
    if (!app) throw new Error("App fixture did not initialize");
    await waitFor(() => cleanups === 1);
    app.actions.setSearchQuery("selected");
    app.state.providers.register({ id: "jenkins", displayName: "Jenkins", isAvailable: () => true });
    await s.flush();
    const mounted = app;
    const screen = setup;
    const snap = () => ({
      path: mounted.state.repoPath(),
      cursor: mounted.state.cursorIndex(),
      branch: mounted.state.currentBranch(),
      search: mounted.state.searchQuery(),
      view: mounted.state.activeProviderView(),
    });
    const original = snap();
    const runCmd = async (cmd: string) => {
      screen.mockInput.pressKey(":");
      await screen.mockInput.typeText(cmd);
      await s.key("RETURN");
    };
    const until = (done: () => boolean) =>
      waitFor(async () => {
        await s.flush();
        return done();
      });

    await runCmd("cache");
    expect(s.frame()).toContain("a reset all");
    expect(s.frame()).toContain("other-cache");
    await s.keys("g", "ARROW_DOWN");
    const count = app.state.cursorIndex();
    await s.key("ARROW_DOWN");
    expect(app.state.cursorIndex()).toBe(count);
    await s.keys("ARROW_UP", "a");
    setup.resize(80, 24);
    await s.flush();
    expect(s.frame()).toContain("confirm");
    await s.key("TAB");
    await s.key("ARROW_RIGHT", { shift: true });
    expect(app.state.activeProviderView()).toBe(original.view);
    expect(app.state.repoPath()).toBe(original.path);
    await s.key("ESCAPE");
    expect(app.state.searchQuery()).toBe(original.search);
    expect(s.frame()).toContain("a reset all");
    expect(resetTimer).not.toHaveBeenCalled();

    setup.resize(110, 40);
    await s.flush();
    resetTimer.mockImplementationOnce(() => {
      throw new Error("database is locked");
    });
    await s.keys("r", "RETURN");
    expect(s.frame()).toMatch(/Reset failed\s*\n.*database is locked/);
    expect(invalidate).not.toHaveBeenCalled();
    expect(realSummary(root).groups).toHaveLength(3);

    resetTimer.mockClear();
    const started = Date.now();
    await s.keys("r", "RETURN");
    expect(invalidate).not.toHaveBeenCalled();
    expect(resetTimer).toHaveBeenCalledTimes(1);
    expect(
      realSummary(root)
        .groups.filter(g => g.repoPath === current)
        .every(g => g.cleanupAt >= started + CACHE_INACTIVITY_MS),
    ).toBe(true);
    expect(realSummary(root).groups).toHaveLength(3);

    evict.mockImplementationOnce(() => {
      throw new Error("database is locked");
    });
    await s.keys("e", "RETURN");
    await until(() => /Eviction failed/.test(s.frame()));
    expect(s.frame()).toMatch(/Eviction failed\s*\n.*database is locked/);
    expect(invalidate).not.toHaveBeenCalled();
    expect(realSummary(root).groups).toHaveLength(3);

    evict.mockClear();
    await s.keys("e", "ESCAPE");
    expect(evict).not.toHaveBeenCalled();
    await s.keys("e", "RETURN");
    await until(() => invalidate.mock.calls.length > 0);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(evict).toHaveBeenCalledTimes(1);
    expect(realSummary(root).groups.map(g => g.repoPath)).toEqual([other]);

    await s.key("ESCAPE");
    expect(s.frame()).not.toContain("a reset all");
    expect(snap()).toEqual(original);
    expect(s.frame()).toContain("selected commit");

    const beforeMenu = realSummary(root);
    await runCmd("repo");
    await s.click("Inspect cache");
    expect(s.frame()).toContain("General");
    expect(s.frame()).toContain("Cache data");
    expect(s.frame()).not.toContain("Preferences");
    expect(realSummary(root)).toEqual(beforeMenu);
    await s.key("ESCAPE");
    expect(s.frame()).toContain("selected commit");
    expect(s.frame()).not.toContain("Preferences");
    expect(app.state.cursorIndex()).toBe(original.cursor);
    expect(app.state.searchQuery()).toBe(original.search);
  } finally {
    await setup?.dispose();
    for (const spy of spies) spy.mockRestore();
    await removeFolder(root, () => closeProviderCaches(root));
  }
});
