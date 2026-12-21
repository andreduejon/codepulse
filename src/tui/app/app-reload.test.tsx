import { expect, mock, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import type { CodepulseConfig } from "../../core/settings/config";
import { type MountAppOptions, mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, waitFor } from "../../testing/wait";
import { defaultPorts } from "../context/ports";
import { defaultProviderModules } from "../context/provider-modules";
import * as appCommands from "./app-commands";

const commits = [makeCommit({ hash: "a".repeat(40), subject: "head commit" })];

/** Each provider's onReload, by its id, as the app calls them. */
function watchReloads() {
  const reloads: string[] = [];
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
        };
      });
    });
  return { reloads, spies };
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
  const loadData = mock(async () => {});
  const app = await mountApp({
    commits,
    height: 70,
    loadData,
    ...opts,
    extraSpies: () => [...watched.spies(), ...(opts.extraSpies?.() ?? [])],
  });
  return Object.assign(app, { reloads: watched.reloads, loadData });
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
    const providers = defaultProviderModules().map(module => module.definition.id);
    await command(a, "reload");
    await eventually(() => expect(a.reloads).toEqual(providers));
    expect(a.loadData).toHaveBeenCalledTimes(1);
    await list.ask();
    expect(list.asked).toHaveBeenCalledTimes(2);
  });
});

test("the providers reload also when reading the graph again fails, and the failure still goes on", async () => {
  const loadData = mock(async () => {
    throw new Error("git broke");
  });
  const failures: unknown[] = [];
  const run = appCommands.runAppCommand;
  // `:reload` doesn't wait for its reload: here the failure ends up in the test, not unhandled (the app's Debug).
  const commands = () => [
    spyOn(appCommands, "runAppCommand").mockImplementation((cmd, ctx) =>
      run(cmd, { ...ctx, reloadAll: () => ctx.reloadAll().catch(error => void failures.push(error)) }),
    ),
  ];
  await withSetup(await launch({ loadData, extraSpies: commands }), async a => {
    await command(a, "reload");
    await eventually(() => expect(failures).toEqual([new Error("git broke")]));
    expect(a.reloads).toEqual(defaultProviderModules().map(module => module.definition.id));
  });
});

test("the Dashboard's r has every provider reload", async () => {
  await withSetup(await launch({ config: { startView: "dashboard" } }), async a => {
    expect(a.state.activeProviderView()).toBe("dashboard");
    await a.key("r");
    await eventually(() => expect(a.reloads.length).toBe(defaultProviderModules().length));
  });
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
