import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliRenderer } from "@opentui/core";
import { createEffect, onCleanup } from "solid-js";
import { onProviderCacheWrite, ProviderCacheRegistry, ShaSqliteCache } from "./adapters/cache/sha-sqlite-cache";
import { fileSettings } from "./adapters/settings/settings-file";
import { buildGraph } from "./core/git/graph";
import type { ProviderDefinition } from "./core/provider-set";
import { definedFields, type SettingsSection } from "./core/settings/provider-section";
import { startupProps } from "./main";
import { terminalPorts } from "./ports";
import { builtInProviders, modulesOf, providerPlugin } from "./providers";
import { makeCommit } from "./testing/fixtures";
import { removeFolder } from "./testing/remove-folder";
import { testRender } from "./testing/render";
import { screenHelpers } from "./testing/ui-harness";
import { waitFor } from "./testing/wait";
import { AppContent } from "./tui/app/app-content";
import { defaultPorts, setDefaultPorts } from "./tui/context/ports";
import { defaultProviderModules, setDefaultProviderModules } from "./tui/context/provider-modules";
import type { AppActions, AppState } from "./tui/context/state";
import { createThemeState } from "./tui/context/theme";
import * as dataLoader from "./tui/hooks/use-data-loader";
import * as detailLoader from "./tui/hooks/use-detail-loader";
import { githubModule } from "./tui/providers/github-actions/module";
import { providerModule } from "./tui/providers/module";
import { detailEntry } from "./tui/providers/shared/detail-entry";

const SHA = "c0ffee".padEnd(40, "0");
interface FakeCheck {
  sha: string;
  passedAt: number;
}
interface FakeSettings extends SettingsSection {
  enabled: boolean;
  label: string;
}
interface FakeAdapters {
  checks: ShaSqliteCache<FakeCheck>;
}

const fakeProvider: ProviderDefinition<FakeAdapters, FakeSettings> = {
  id: "fake-ci",
  key: "fake",
  displayName: "Fake CI",
  detailLabel: "Checks",
  category: "ci",
  settings: {
    defaults: { enabled: false, label: "checks" },
    read: (raw, reader) =>
      definedFields({ enabled: reader.boolean("enabled", raw.enabled), label: reader.text("label", raw.label, 20) }),
  },
  storedEvents: async (adapters, app) =>
    (await adapters.checks.peekAll(app)).map(c => ({
      id: `${app}:fake:${c.sha}`,
      app,
      source: fakeProvider.id,
      time: c.passedAt,
      status: "pass" as const,
      text: `fake check on ${c.sha.slice(0, 7)} passed`,
      sha: c.sha,
    })),
};

const calls = { refreshed: 0, invalidated: 0, stopped: 0 };
const fakeModule = providerModule({
  definition: fakeProvider,
  start: ({ state, actions, settings }) => {
    createEffect(() => {
      if (settings().enabled)
        state.providers.register({
          id: fakeProvider.id,
          displayName: fakeProvider.displayName,
          isAvailable: () => true,
        });
      else {
        state.providers.unregister(fakeProvider.id);
        if (state.activeProviderView() === fakeProvider.id) actions.setActiveProviderView("git");
      }
    });
    onCleanup(() => calls.stopped++);
    return {
      instance: null,
      getCommitData: () => null,
      invalidate: () => {
        calls.invalidated++;
      },
      refresh: async () => {
        calls.refreshed++;
      },
      detailSource: { getCommitData: (sha: string) => ({ sha, label: settings().label }) },
    };
  },
  colors: theme => ({ bg: theme.accent, fg: theme.background }),
  menuItems: menu => [
    { kind: "header", label: fakeProvider.displayName },
    {
      kind: "toggle",
      label: "Enabled",
      get: () => menu.settings.enabled,
      set: enabled => menu.update({ ...menu.settings, enabled }),
    },
  ],
  detailEntries: {
    [fakeProvider.id]: detailEntry<{ getCommitData: (sha: string) => { sha: string; label: string } }>({
      Tab: props => (
        <text>{`fake ${props.source.getCommitData(props.context.sha).label} for ${props.context.sha.slice(0, 7)}`}</text>
      ),
    }),
  },
  legend: [],
});

const fakePlugin = providerPlugin(fakeModule, ({ cacheRoot, registry }) => ({
  checks: new ShaSqliteCache<FakeCheck>({
    provider: fakeProvider.id,
    root: cacheRoot,
    registry,
    isEntry: (v): v is FakeCheck => typeof (v as FakeCheck | null)?.sha === "string",
    invalidMessage: "Cannot cache an invalid fake check.",
  }),
}));

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

async function launch() {
  const root = await mkdtemp(join(tmpdir(), "codepulse-fake-provider-"));
  cleanup.push(() => removeFolder(root));
  const repo = join(root, "repo");
  const configPath = join(root, "config.json");
  await writeFile(
    configPath,
    JSON.stringify({ repos: { [repo]: { providers: { fake: { enabled: true, label: "nightly", extra: 5 } } } } }),
  );
  const registry = new ProviderCacheRegistry();
  cleanup.push(() => registry.close());
  const plugins = [...builtInProviders, fakePlugin];
  const ports = terminalPorts({ cacheRoot: join(root, "cache"), registry }, plugins);
  const settings = fileSettings(ports.providers.definitions, configPath);
  const commit = makeCommit({ hash: SHA, subject: "feat: checked" });
  let app: { state: AppState; actions: AppActions } | undefined;
  const spies = [
    spyOn(detailLoader, "useDetailLoader").mockImplementation(() => {}),
    spyOn(CliRenderer.prototype, "setTerminalTitle").mockImplementation(() => {}),
    spyOn(dataLoader, "useDataLoader").mockImplementation(options => {
      app = { state: options.state, actions: options.actions };
      options.actions.setRepoPath(repo);
      options.actions.setCommits([commit]);
      options.actions.setGraphRows(buildGraph([commit]));
      options.actions.setCurrentBranch("main");
      options.actions.setLoading(false);
      return { loadData: async () => {}, loadMoreData: async () => {}, handleFetch: async () => {} };
    }),
  ];
  cleanup.push(() => {
    for (const spy of spies) spy.mockRestore();
  });
  const setup = await testRender(
    () => (
      <AppContent
        repoPath={repo}
        startupMode={{ kind: "graph" }}
        themeState={createThemeState()}
        autoRefreshInterval={0}
        autoFetchInterval={0}
        {...ports}
        settings={settings}
        providerModules={modulesOf(plugins)}
        initialProviderSettings={settings.load(repo).config.providers}
      />
    ),
    { width: 200, height: 45, kittyKeyboard: true, useMouse: true },
  );
  cleanup.push(() => setup.dispose());
  const s = screenHelpers(setup);
  await s.flush();
  if (!app) throw new Error("The app did not start");
  const until = (done: () => boolean) =>
    waitFor(async () => {
      await s.flush();
      return done();
    });
  const command = async (text: string) => {
    await s.key(":");
    for (const char of text) await s.key(char);
    await s.key("RETURN");
  };
  return { repo, configPath, ports, settings, setup, ...s, ...app, until, command };
}

test("a provider written only in a test joins every part of the app through the root's list", async () => {
  const app = await launch();
  const { state, actions, frame } = app;
  expect(app.settings.load(app.repo).config.providers?.fake).toEqual({ enabled: true, label: "nightly" });
  expect(state.providers.getEnabledViews()).toEqual(["dashboard", "git", "fake-ci"]);
  expect(state.providers.nextView("git")).toBe("fake-ci");
  await app.until(() => frame().includes("Fake CI"));

  actions.setActiveProviderView("fake-ci");
  actions.setDetailActiveTab("fake-ci");
  await app.until(() => frame().includes("fake nightly for"));
  expect(frame()).toContain(`fake nightly for ${SHA.slice(0, 7)}`);
  expect(frame()).toContain("Checks");
  const refreshed = calls.refreshed;
  await app.command("reload");
  await app.until(() => calls.refreshed > refreshed);
  expect(calls.refreshed).toBe(refreshed + 1);

  const written: string[] = [];
  const processWide: string[] = [];
  const stop = app.ports.cacheStore.onWrite(repo => written.push(repo));
  const stopProcess = onProviderCacheWrite(repo => processWide.push(repo));
  await app.ports.providers.adapters(fakeProvider).checks.write(app.repo, { sha: SHA, passedAt: Date.now() - 60_000 });
  stop();
  stopProcess();
  expect(written).toEqual([app.repo]);
  expect(processWide).toEqual([]);
  expect(app.ports.cacheStore.summary().groups.map(g => [g.provider, g.snapshotCount])).toEqual([["fake-ci", 1]]);

  actions.setActiveProviderView("dashboard");
  await app.until(() => frame().includes("fake check on c0ffee0 passed"));
  await app.command("hide fake");
  await app.until(() => !frame().includes("fake check on c0ffee0 passed"));
  await app.command("show");
  await app.until(() => frame().includes("fake check on c0ffee0 passed"));

  await app.command("cache");
  await app.until(() => frame().includes("Cache data"));
  expect(frame()).toMatch(/repo\s.*KB/);
  const invalidated = calls.invalidated;
  await app.keys("j", "e");
  await app.until(() => frame().includes("Deletes its cached data"));
  await app.key("RETURN");
  await app.until(() => calls.invalidated > invalidated);
  expect(calls.invalidated).toBe(invalidated + 1);
  expect(app.ports.cacheStore.summary().groups).toEqual([]);
  await app.key("ESCAPE");
  await app.until(() => !frame().includes("Cache data"));

  actions.setActiveProviderView("fake-ci");
  await app.flush();
  await app.key("m");
  await app.click("Providers");
  await app.until(() => frame().includes("Snyk"));
  for (let row = 0; row < 30; row++) await app.key("ARROW_DOWN");
  await app.until(() => frame().includes("Fake CI"));
  const lines = app.rows();
  const header = lines.findIndex(l => l.trim() === "Fake CI" || /^\s*│?\s*Fake CI\s*│?\s*$/.test(l));
  expect(header).toBeGreaterThan(0);
  expect(frame()).not.toContain("Requirements");
  expect(lines[header + 1]).toContain("Enabled");
  expect(lines[header + 1]).toContain("[on]");
  await app.click({ x: (lines[header + 1]?.indexOf("Enabled") ?? 0) + 1, y: header + 1 });
  await app.until(() => !state.providers.getEnabledViews().includes("fake-ci"));
  expect(state.providers.getEnabledViews()).toEqual(["dashboard", "git"]);
  expect(state.activeProviderView()).toBe("git");
  expect(JSON.parse(await readFile(app.configPath, "utf8")).repos[app.repo].providers.fake).toMatchObject({
    enabled: false,
    label: "nightly",
  });
  expect(app.settings.load(app.repo).config.providers?.fake).toEqual({ enabled: false, label: "nightly" });

  const stopped = calls.stopped;
  await app.setup.dispose();
  expect(calls.stopped).toBe(stopped + 1);
});

test("provider settings rules emit section-scoped warnings and providerPlugin enforces adapter typing", () => {
  const warnings: string[] = [];
  const read = fakeProvider.settings.read(
    { enabled: "yes", label: 7 },
    {
      warn: (f, p) => warnings.push(`"providers.fake.${f}" ${p}`),
      text: (f, v) => {
        if (typeof v === "string") return v;
        warnings.push(`"providers.fake.${f}" must be a string`);
        return undefined;
      },
      boolean: (f, v) => {
        if (typeof v === "boolean") return v;
        warnings.push(`"providers.fake.${f}" must be a boolean`);
        return undefined;
      },
      oneOf: () => undefined,
      list: () => undefined,
    },
  );
  expect(read).toEqual({});
  expect(warnings).toEqual(['"providers.fake.enabled" must be a boolean', '"providers.fake.label" must be a string']);
  // @ts-expect-error GitHub's module runs on GitHub's adapters (API, cache, token), not on an empty object.
  expect(providerPlugin(githubModule, () => ({})).definition.id).toBe("github-actions");
});

test("startup builds the app from the same list: its module, its settings and its adapters come along", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-fake-startup-"));
  cleanup.push(() => removeFolder(root));
  const repo = join(root, "not-a-repository");
  const configPath = join(root, "config.json");
  await writeFile(configPath, JSON.stringify({ repos: { [repo]: { providers: { fake: { enabled: true } } } } }));
  const registry = new ProviderCacheRegistry();
  cleanup.push(() => registry.close());
  const plugins = [...builtInProviders, fakePlugin];
  const settings = fileSettings(
    plugins.map(p => p.definition),
    configPath,
  );
  const ports = terminalPorts({ cacheRoot: join(root, "cache"), registry }, plugins);
  const before = { ports: defaultPorts(), modules: defaultProviderModules() };
  cleanup.push(() => {
    setDefaultPorts(before.ports);
    setDefaultProviderModules(before.modules);
  });
  const props = await startupProps(["bun", "codepulse", repo], { ...ports, settings }, plugins);
  expect(props.providerModules?.map(m => m.definition.id)).toEqual([
    "github-actions",
    "jenkins",
    "openshift",
    "snyk",
    "sonar",
    "fake-ci",
  ]);
  expect(props.providers?.views()).toEqual([
    "dashboard",
    "git",
    "github-actions",
    "jenkins",
    "openshift",
    "snyk",
    "sonar",
    "fake-ci",
  ]);
  expect(props.initialProviderSettings?.fake).toEqual({ enabled: true });
  expect(props.providers?.adapters(fakeProvider).checks).toBeInstanceOf(ShaSqliteCache);
});

test("an app given its ports and modules never reaches for the process's registered ones", async () => {
  const before = { ports: defaultPorts(), modules: defaultProviderModules() };
  const reads: string[] = [];
  const counted = <T extends object>(target: T, name: string): T =>
    new Proxy(target, {
      get: (o, f, r) => {
        reads.push(`${name}.${String(f)}`);
        return Reflect.get(o, f, r);
      },
    });
  setDefaultPorts(counted(before.ports, "ports"));
  setDefaultProviderModules(counted([...before.modules], "modules"));
  cleanup.push(() => {
    setDefaultPorts(before.ports);
    setDefaultProviderModules(before.modules);
  });
  const app = await launch();
  for (const view of ["fake-ci", "dashboard", "git"]) {
    app.actions.setActiveProviderView(view);
    await app.flush();
  }
  await app.key("m");
  await app.until(() => app.frame().includes("Menu"));
  await app.key("ESCAPE");
  await app.command("cache");
  await app.until(() => app.frame().includes("Cache data"));
  await app.key("ESCAPE");
  await app.command("debug");
  await app.flush();
  await app.key("ESCAPE");
  expect(reads).toEqual([]);
  void defaultPorts().git;
  expect(reads).toEqual(["ports.git"]);
});
