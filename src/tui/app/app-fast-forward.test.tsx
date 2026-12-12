import { expect, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import type { CodepulseConfig } from "../../core/settings/config";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";

const repo = resolve("/repo/fast-forward");
const other = resolve("/repo/fast-forward-other");
const launch = (config: (path: string) => CodepulseConfig = () => ({})) =>
  mountApp({
    repo,
    height: 70,
    config,
    displayConfig: path => ({ group: "shop", appName: path === other ? "other-app" : "first-app" }),
    knownRepos: [
      { path: repo, group: "shop", appName: "first-app" },
      { path: other, group: "shop", appName: "other-app" },
    ],
  });

test("ctrl+f fetches and fast-forwards, f only fetches", async () => {
  await withSetup(await launch(), async a => {
    await a.key("f", { ctrl: true });
    expect(a.handleFetch.mock.calls).toEqual([["pull"]]);
    await a.key("f");
    expect(a.handleFetch.mock.calls).toEqual([["pull"], []]);
  });
});

test("ctrl+f says what moved; after f, only a branch left behind shows, once", async () => {
  await withSetup(await launch(), async a => {
    const report = a.options.onFastForward;
    if (!report) throw new Error("no fast-forward report");
    report({ moved: [{ branch: "main", commits: 3 }], skipped: [] }, true);
    await a.flush();
    expect(a.frame()).toContain("Fast-forwarded main by 3 commits");

    const behind = { moved: [], skipped: [{ branch: "main", reason: "local-changes" as const }] };
    report(behind, false);
    await a.flush();
    expect(a.frame()).toContain("main not fast-forwarded");
    expect(a.frame()).toContain("main is checked out and has local changes.");
    await a.key(":");
    await a.type("clear");
    await a.key("RETURN");
    expect(a.frame()).not.toContain("main not fast-forwarded");
    report(behind, false);
    await a.flush();
    expect(a.frame()).not.toContain("main not fast-forwarded");

    report({ moved: [], skipped: [{ branch: "dev", reason: "diverged" }] }, false);
    await a.flush();
    expect(a.frame()).toContain("dev not fast-forwarded");
    report({ moved: [{ branch: "dev", commits: 1 }], skipped: [] }, false);
    await a.flush();
    expect(a.frame()).not.toContain("dev not fast-forwarded");
  });
});

test("Auto fast-forward is per repository, off by default, and saved from the menu", async () => {
  await withSetup(await launch(path => (path === other ? { autoFastForward: true } : {})), async a => {
    expect(a.options.autoFastForward?.()).toBe(false);
    await a.click("other-app");
    expect([a.state.repoPath(), a.options.autoFastForward?.()]).toEqual([other, true]);

    await a.key("m");
    expect(a.frame()).toMatch(/Fast-forward\s+ctrl\+f/);
    for (let step = 0; step < 40 && !a.frame().includes("Auto fast-forward"); step++) await a.key("ARROW_DOWN");
    const row = a.lineIndex("Auto fast-forward");
    expect(row - 1).toBe(a.lineIndex("Auto fetch"));
    expect(a.rows()[row]).toContain("on");
    await a.click("Auto fast-forward");
    expect(a.options.autoFastForward?.()).toBe(false);
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ autoFastForward: false }),
      other,
    );
  });
});

test("a Menu change the settings file couldn't take holds, and the Menu's footer says it isn't saved", async () => {
  await withSetup(
    await mountApp({ repo, height: 70, writeResult: false, displayConfig: () => ({ group: "shop", appName: "app" }) }),
    async a => {
      await a.key("m");
      for (let step = 0; step < 40 && !a.frame().includes("Auto fast-forward"); step++) await a.key("ARROW_DOWN");
      expect(a.frame()).not.toContain("Not saved");
      await a.click("Auto fast-forward");
      expect(a.options.autoFastForward?.()).toBe(true);
      expect(a.frame()).toContain("Not saved");
    },
  );
});
