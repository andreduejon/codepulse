import { expect, mock, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import type { CodepulseConfig } from "../../core/settings/config";
import { type MountAppOptions, mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitFor } from "../../testing/wait";
import { defaultPorts } from "../context/ports";
import { defaultProviderModules } from "../context/provider-modules";

const commits = [makeCommit({ hash: "a".repeat(40), subject: "head commit" })];
const NO_TOKEN = "CODEPULSE_TEST_NO_TOKEN";
/** GitHub and Jenkins on, the Dashboard shown: both are its providers. */
const TWO_ON_DASHBOARD: CodepulseConfig = {
  startView: "dashboard",
  providers: { github: { enabled: true, tokenEnvVar: NO_TOKEN }, jenkins: { enabled: true, tokenEnvVar: NO_TOKEN } },
};
const allProviders = () => defaultProviderModules().map(module => module.definition.id);

/** Each provider's onReload and refresh, by its id, as the app calls them: a refresh here asks no server. */
function watchReloads() {
  const reloads: string[] = [];
  const refreshes: string[] = [];
  const spies = () =>
    defaultProviderModules().map(module => {
      const start = module.start;
      return spyOn(module, "start").mockImplementation(context => {
        const started = start(context);
        return {
          ...started,
          onReload: () => {
            reloads.push(module.definition.id);
            started.onReload?.();
          },
          refresh: async () => void refreshes.push(module.definition.id),
        };
      });
    });
  return { reloads, refreshes, spies };
}

/** A server list asked through the app's lookup cache: it asks the server again only once the cache was cleared. */
function serverList() {
  const asked = mock(async () => ({ suggestions: [] }));
  const ask = () =>
    defaultPorts().providers.lookups.load({ key: "jobs", source: "Jenkins", empty: "none", load: asked });
  return { asked, ask };
}

async function launch(opts: MountAppOptions = {}) {
  const watched = watchReloads();
  const loadData = mock(async (..._args: unknown[]) => {});
  const app = await mountApp({
    commits,
    height: 70,
    loadData,
    ...opts,
    extraSpies: () => [...watched.spies(), ...(opts.extraSpies?.() ?? [])],
  });
  return Object.assign(app, { reloads: watched.reloads, refreshes: watched.refreshes, loadData });
}
type App = Awaited<ReturnType<typeof launch>>;

const command = async (a: App, text: string) => {
  await a.key(":");
  await a.type(text);
  await a.key("RETURN");
};
const openPreference = async (a: App, label: string) => {
  await a.key("m");
  for (let step = 0; step < 40 && !a.frame().includes(label); step++) await a.key("ARROW_DOWN");
};

test(":reload has every provider do what it does on a reload, and a server list is asked again", async () => {
  await withSetup(await launch(), async a => {
    const list = serverList();
    await list.ask();
    await list.ask();
    expect(list.asked).toHaveBeenCalledTimes(1);
    await command(a, "reload");
    await eventually(() => expect(a.reloads).toEqual(allProviders()));
    expect(a.loadData).toHaveBeenCalledTimes(1);
    await list.ask();
    expect(list.asked).toHaveBeenCalledTimes(2);
  });
});

test(":reload on the Dashboard: every provider reloads, and the ones it shows fetch again", async () => {
  await withSetup(await launch({ config: TWO_ON_DASHBOARD }), async a => {
    expect(a.state.activeProviderView()).toBe("dashboard");
    a.refreshes.length = 0;
    await command(a, "reload");
    await eventually(() => expect(a.refreshes.toSorted()).toEqual(["github-actions", "jenkins"]));
    expect(a.reloads).toEqual(allProviders());
    expect(a.loadData).toHaveBeenCalledTimes(1);
  });
});

test("the providers reload and fetch again also when reading the graph fails, and Git's banner says so", async () => {
  const loadData = mock(async () => {
    throw new Error("git broke");
  });
  await withSetup(await launch({ loadData, config: TWO_ON_DASHBOARD }), async a => {
    a.refreshes.length = 0;
    await command(a, "reload");
    await eventually(() => expect(a.refreshes.toSorted()).toEqual(["github-actions", "jenkins"]));
    expect(a.reloads).toEqual(allProviders());
    expect(a.state.error()).toBe("Git log failed.");
  });
});

test("the Dashboard's r has every provider reload", async () => {
  await withSetup(await launch({ config: { startView: "dashboard" } }), async a => {
    expect(a.state.activeProviderView()).toBe("dashboard");
    await a.key("r");
    await eventually(() => expect(a.reloads.length).toBe(defaultProviderModules().length));
  });
});

test(":reload whose Git answer comes after another repository opened leaves that repository's providers alone", async () => {
  const shop = resolve("/repo/shop");
  const web = resolve("/repo/web");
  let answer = () => {};
  const loadData = mock(() => new Promise<void>(done => (answer = done)));
  const knownRepos = [
    { path: shop, group: "g" },
    { path: web, group: "g" },
  ];
  await withSetup(
    await launch({ repo: shop, width: 120, displayConfig: { group: "g" }, knownRepos, loadData }),
    async a => {
      await command(a, "reload");
      await waitFor(() => loadData.mock.calls.length === 1);
      await a.key("ARROW_RIGHT", { shift: true });
      await waitFor(() => resolve(a.state.repoPath()) === web);
      a.reloads.length = 0;
      answer();
      await settle();
      expect(a.reloads).toEqual([]);
    },
  );
});

test(":reload and :fetch that end after a switch away and back leave the providers alone", async () => {
  const shop = resolve("/repo/shop");
  const web = resolve("/repo/web");
  const answers: (() => void)[] = [];
  const later = () => new Promise<void>(done => answers.push(done));
  const loadData = mock(later);
  const knownRepos = [
    { path: shop, group: "g" },
    { path: web, group: "g" },
  ];
  await withSetup(
    await launch({
      repo: shop,
      width: 120,
      displayConfig: { group: "g" },
      knownRepos,
      loadData,
      config: TWO_ON_DASHBOARD,
    }),
    async a => {
      a.handleFetch.mockImplementation(later);
      await command(a, "reload");
      await command(a, "fetch");
      await waitFor(() => answers.length === 2);
      await a.key("ARROW_RIGHT", { shift: true });
      await waitFor(() => resolve(a.state.repoPath()) === web);
      await a.key("ARROW_LEFT", { shift: true });
      await waitFor(() => resolve(a.state.repoPath()) === shop);
      expect(a.state.activeProviderView()).toBe("dashboard");
      a.reloads.length = 0;
      a.refreshes.length = 0;
      for (const answer of answers) answer();
      await settle();
      expect(a.reloads).toEqual([]);
      expect(a.refreshes).toEqual([]);
    },
  );
});

test("changing Page size or Show all branches reads the graph again, and no provider reloads", async () => {
  await withSetup(await launch(), async a => {
    const list = serverList();
    await list.ask();
    await openPreference(a, "Page size");
    await a.click("Page size");
    await waitFor(() => a.loadData.mock.calls.length === 1);
    await a.click("Show all branches");
    await waitFor(() => a.loadData.mock.calls.length === 2);
    expect(a.reloads).toEqual([]);
    await list.ask();
    expect(list.asked).toHaveBeenCalledTimes(1);
  });
});

test("changing Page size on the Dashboard reads only the graph: no provider reloads or fetches again", async () => {
  await withSetup(await launch({ config: TWO_ON_DASHBOARD }), async a => {
    expect(a.state.activeProviderView()).toBe("dashboard");
    a.refreshes.length = 0;
    await openPreference(a, "Page size");
    await a.click("Page size");
    await waitFor(() => a.loadData.mock.calls.length === 1);
    await settle();
    expect(a.refreshes).toEqual([]);
    expect(a.reloads).toEqual([]);
  });
});

test(":reload and Page size keep the selected commit selected", async () => {
  const two = [...commits, makeCommit({ hash: "b".repeat(40), subject: "older commit" })];
  await withSetup(await launch({ commits: two }), async a => {
    await a.key("j");
    await waitFor(() => a.state.selectedCommit()?.hash === "b".repeat(40));
    await command(a, "reload");
    await waitFor(() => a.loadData.mock.calls.length === 1);
    expect(a.loadData.mock.calls[0]).toEqual([undefined, "b".repeat(40), false, true]);
    await openPreference(a, "Page size");
    await a.click("Page size");
    await waitFor(() => a.loadData.mock.calls.length === 2);
    expect(a.loadData.mock.calls[1]).toEqual([undefined, "b".repeat(40), false, true]);
  });
});

test(":reload applies the saved settings, and a setting changed after writes only itself", async () => {
  const repo = resolve("/repo/reload-settings");
  let saved: CodepulseConfig = { pageSize: 200, autoFetchSeconds: 0, tooltips: true };
  await withSetup(await launch({ repo, config: () => saved }), async a => {
    expect([a.state.maxCount(), a.state.autoFetchInterval()]).toEqual([200, 0]);
    // Changed in the file by hand, or by another window.
    saved = { pageSize: 500, autoFetchSeconds: 120, tooltips: false };
    await command(a, "reload");
    await eventually(() => expect([a.state.maxCount(), a.state.autoFetchInterval()]).toEqual([500, 120_000]));
    await openPreference(a, "Tall blocks");
    await a.click("Tall blocks");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith({ tallCommitBlocks: true }, repo);
  });
});
