import { expect, test } from "bun:test";
import { InputRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { type Accessor, createSignal, Show } from "solid-js";
import type { DashboardMode } from "../../core/dashboard-settings";
import { buildGraph } from "../../core/git/graph";
import { UNCOMMITTED_HASH } from "../../core/git/types";
import { DEFAULT_THEME, type KnownRepoInfo } from "../../core/settings/config";
import { makeCommit } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { descendants, rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, pause, waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext, themes } from "../context/theme";
import type { DashboardState } from "../dashboard/use-dashboard";
import type { CommandBarMode } from "../types/ui-state";
import { commandBarPlaceholder } from "../utils/command-bar-utils";
import { hoverFill } from "../utils/hover-fill";
import CommandBar from "./command-bar";
import { HoverTipHost } from "./hover-tip";

type BarProps = Parameters<typeof CommandBar>[0];

async function mountBar(
  opts: {
    width?: number;
    height?: number;
    mouse?: boolean;
    panelWidth?: Accessor<number | "100%">;
    afterBar?: boolean;
    atBottom?: boolean;
    init?: (app: ReturnType<typeof createAppState>) => void;
    props?: Partial<BarProps> | ((app: ReturnType<typeof createAppState>) => Partial<BarProps>);
  } = {},
) {
  let app!: ReturnType<typeof createAppState>;
  const theme = createThemeState();
  const w = opts.width ?? 90;
  const h = opts.height ?? 14;
  const setup = await testRender(
    () => {
      app = createAppState(200, 0, 0);
      opts.init?.(app);
      const extra = typeof opts.props === "function" ? opts.props(app) : opts.props;
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <box width={opts.panelWidth ? opts.panelWidth() : "100%"} height="100%" flexDirection="column">
              <Show when={opts.atBottom}>
                <box flexGrow={1}>
                  <text>graph</text>
                </box>
              </Show>
              <HoverTipHost>
                <CommandBar
                  commandBarMode={() => "idle"}
                  commandBarValue={() => ""}
                  searchInputValue={() => ""}
                  searchFocused={() => false}
                  detailFocused={app.state.detailFocused}
                  onInput={() => {}}
                  mouseEnabled={() => true}
                  knownRepos={[]}
                  currentRepo="/repo/codepulse"
                  {...extra}
                />
              </HoverTipHost>
              <Show when={opts.afterBar}>
                <text>after bar</text>
              </Show>
            </box>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: w, height: h, ...(opts.mouse !== false ? { useMouse: true, enableMouseMovement: true } : {}) },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  const spanAt = (y: number, label: string, last = false) => {
    const matches = setup.captureSpans().lines[y]?.spans.filter(s => s.text.includes(label)) ?? [];
    return last ? matches.at(-1) : matches[0];
  };
  return { ...setup, ...screen, app, themeState: theme, theme: () => theme.theme(), spanAt };
}

test("provider badges switch directly; panel width switches between two and three spaced rows", async () => {
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const [panelWidth, setPanelWidth] = createSignal<number | "100%">("100%");
  await withSetup(
    await mountBar({
      width: 90,
      height: 30,
      panelWidth,
      afterBar: true,
      init: app => {
        app.actions.setCurrentBranch("develop");
        for (const id of ["github-actions", "jenkins", "openshift", "snyk"] as const)
          app.state.providers.register({ id, displayName: id, isAvailable: () => false });
      },
      props: { mouseEnabled },
    }),
    async d => {
      const providerSpan = () => d.spanAt(d.lineIndex("GitHub"), "GitHub");
      const providersLine = d.lineIndex("GitHub");
      expect(providersLine).toBeGreaterThan(0);
      expect(d.lineIndex("normal")).toBe(providersLine + 2);
      expect(d.lineIndex("codepulse")).toBe(providersLine + 4);
      expect(d.lineIndex("develop")).toBe(providersLine + 4);
      expect(d.lineIndex("0 commits")).toBe(providersLine + 2);
      expect(d.rows()[providersLine + 2]).toMatch(/ancestry {3,}0 commits\s*$/);
      expect(d.rows()[providersLine + 1].slice(1).trim()).toBe("");
      expect(d.rows()[providersLine + 3].slice(1).trim()).toBe("");
      expect(d.lineIndex("after bar")).toBe(7);
      expect(d.rows()[providersLine]).toMatch(/^[^·]*Dashboard {3}Git {3}GitHub[^·]*$/);
      expect(d.rows()[providersLine + 4]).not.toContain("·");
      const muted = providerSpan();
      const x = d.rows()[providersLine].indexOf("GitHub") + 2;
      await d.move({ x, y: providersLine });
      // The hover shows: on a slow runner a frame later.
      await eventually(async () => {
        await d.flush();
        expect(providerSpan()?.fg).not.toEqual(muted?.fg);
      });
      expect(providerSpan()?.fg).toEqual(rgba(themes[DEFAULT_THEME].foreground));
      expect(providerSpan()?.bg).toEqual(muted?.bg);
      expect(d.app.state.activeProviderView()).toBe("git");
      await d.click({ x, y: providersLine }, MouseButtons.RIGHT);
      expect(d.app.state.activeProviderView()).toBe("git");
      await d.click({ x, y: providersLine });
      expect(d.app.state.activeProviderView()).toBe("github-actions");
      expect(providerSpan()?.fg).toEqual(rgba(themes[DEFAULT_THEME].githubActionsFg));
      expect(providerSpan()?.bg).toEqual(rgba(themes[DEFAULT_THEME].githubActionsBg));
      setMouseEnabled(false);
      await d.click({ x: d.rows()[providersLine].indexOf("Jenkins") + 2, y: providersLine });
      expect(d.app.state.activeProviderView()).toBe("github-actions");
      d.resize(180, 30);
      await d.flush();
      expect(d.lineIndex("codepulse")).toBe(d.lineIndex("GitHub") + 2);
      expect(d.lineIndex("normal")).toBe(d.lineIndex("GitHub"));
      expect(d.lineIndex("develop")).toBe(d.lineIndex("GitHub") + 2);
      expect(d.lineIndex("after bar")).toBe(5);
      setMouseEnabled(true);
      await d.click({ x: d.rows()[d.lineIndex("GitHub")].indexOf("Jenkins") + 2, y: d.lineIndex("GitHub") });
      expect(d.app.state.activeProviderView()).toBe("jenkins");
      setMouseEnabled(false);
      expect(d.rows()[d.lineIndex("GitHub")]).toMatch(/^[^·]*Dashboard {3}Git {3}GitHub[^·]*$/);
      d.app.state.providers.unregister("jenkins");
      await d.flush();
      expect(d.frame()).not.toContain("Jenkins");
      setPanelWidth(110);
      await d.flush();
      expect(d.lineIndex("develop")).toBe(d.lineIndex("GitHub") + 4);
      setPanelWidth("100%");
      await d.flush();
      expect(d.lineIndex("normal")).toBe(d.lineIndex("GitHub"));
      expect(d.lineIndex("develop")).toBe(d.lineIndex("GitHub") + 2);
      d.resize(90, 30);
      await d.flush();
      expect(d.lineIndex("develop")).toBe(d.lineIndex("GitHub") + 4);
    },
  );
});

test("mode badges reflect applied filters, hover in theme colors and only delegate enabled left clicks", async () => {
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selected: string[] = [];
  await withSetup(
    await mountBar({
      width: 140,
      height: 12,
      init: app => {
        app.actions.setCurrentBranch("develop");
        app.actions.setGraphRows(
          buildGraph(
            Array.from({ length: 201 }, (_, i) =>
              makeCommit({ hash: `${i}`, shortHash: `${i}`, subject: `Commit ${i}` }),
            ),
          ),
        );
      },
      props: {
        commandBarValue: () => "draft path",
        searchInputValue: () => "draft search",
        searchFocused: () => true,
        onSelectMode: mode => selected.push(mode),
        mouseEnabled,
      },
    }),
    async d => {
      const row = () => d.lineIndex("normal");
      const branchRow = () => d.lineIndex("develop");
      const span = (label: string) => d.spanAt(row(), label);
      const active = (label: string) => {
        expect(span(label)?.bg).toEqual(rgba(d.theme().backgroundElementActive));
        expect(span(label)?.fg).toEqual(rgba(d.theme().accent));
      };
      const muted = (label: string) => {
        expect(span(label)?.bg).toEqual(rgba(d.theme().backgroundElementActive));
        expect(span(label)?.fg).toEqual(rgba(d.theme().foregroundMuted));
      };
      expect(branchRow()).toBe(row() + 2);
      expect(d.rows()[branchRow()]).toContain("201 commits");
      expect(d.rows()[branchRow()].trimEnd().endsWith("201 commits")).toBe(true);
      expect(d.rows()[branchRow()].trimEnd().length).toBe(137);
      active("normal");
      for (const label of ["search", "path", "ancestry"]) muted(label);
      const x = d.rows()[row()].indexOf("search") + 2;
      await d.move({ x, y: row() });
      await eventually(async () => {
        await d.flush();
        expect(span("search")?.bg).toEqual(rgba(d.theme().backgroundElementActive));
        expect(span("search")?.fg).toEqual(rgba(d.theme().foreground));
      });
      active("normal");
      expect(d.app.state.highlightMode()).toBeNull();
      await d.click({ x, y: row() }, MouseButtons.RIGHT);
      expect(selected).toEqual([]);
      await d.click({ x, y: row() });
      expect(selected).toEqual(["search"]);
      expect(d.app.state.highlightMode()).toBeNull();
      setMouseEnabled(false);
      await d.flush();
      muted("search");
      await d.click({ x, y: row() });
      expect(selected).toEqual(["search"]);
      setMouseEnabled(true);
      for (const [label, mode] of [
        ["normal", "normal"],
        ["path", "path"],
        ["ancestry", "ancestry"],
      ]) {
        await d.click({ x: d.rows()[row()].indexOf(label) + 2, y: row() });
        expect(selected.at(-1)).toBe(mode);
        expect(d.app.state.highlightMode()).toBeNull();
      }
      await d.move();
      d.app.actions.setSearchQuery("1234567890");
      await d.flush();
      expect(d.rows()[row()]).toContain(" search · 1234567890 ");
      active("search");
      muted("normal");
      d.app.actions.setSearchQuery("12345678901");
      d.app.actions.setPathFilter("1234567890");
      await d.flush();
      expect(d.rows()[row()]).toContain(" path · 1234567890 ");
      d.app.actions.setPathFilter("src/components/command-bar.tsx");
      d.app.actions.setPathMatchSet(new Set(["0", "1"]));
      await d.flush();
      expect(d.rows()[row()]).toContain(" search · 123456789… ");
      expect(d.rows()[row()]).toContain(" path · src/compo… ");
      expect(d.rows()[branchRow()]).toContain("2 / 201 commits");
      active("path");
      muted("search");
      d.app.actions.setAncestrySet(new Set(["0"]));
      d.app.actions.setViewingBranch("feature");
      await d.flush();
      active("ancestry");
      muted("path");
      expect(d.rows()[branchRow()]).toContain("feature");
      expect(d.rows()[branchRow()]).toContain("develop");
      expect(d.rows()[branchRow()]).toContain("1 / 201 commits");
      d.themeState.setTheme("nord");
      await d.flush();
      active("ancestry");
      muted("normal");
    },
  );
});

test("hidden project counts slide one project per left click, preserve focus, and reset with repo or members", async () => {
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "app" }));
  const [knownRepos, setKnownRepos] = createSignal<KnownRepoInfo[]>(repos);
  const [currentRepo, setCurrentRepo] = createSignal("/repo/d");
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selected: string[] = [];
  await withSetup(
    await mountBar({
      width: 100,
      height: 14,
      init: app => app.actions.setDetailFocused(true),
      props: {
        commandBarMode: () => "search",
        searchInputValue: () => "draft",
        searchFocused: () => true,
        mouseEnabled,
        get knownRepos() {
          return knownRepos();
        },
        get currentRepo() {
          return currentRepo();
        },
        onSelectProject: path => {
          selected.push(path);
          setCurrentRepo(path);
        },
      },
    }),
    async d => {
      const input = () => descendants(d.renderer.root).find((n): n is InputRenderable => n instanceof InputRenderable);
      const row = () => {
        const providers = d.lineIndex("Git");
        const modes = d.lineIndex("ancestry");
        return (modes === providers ? providers : modes) + 2;
      };
      const span = (label: string) => d.spanAt(row(), label);
      const click = async (
        label: string,
        button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
      ) => {
        const x = d.rows()[row()].indexOf(label);
        expect(x).toBeGreaterThanOrEqual(0);
        await d.click({ x: x + 1, y: row() }, button);
      };
      const windowAt = (start: number, members = names) => {
        const line = d.rows()[row()];
        for (const [idx, name] of members.entries())
          expect(line.includes(` ${name} `)).toBe(idx >= start && idx < start + 3);
        const right = Math.max(0, members.length - start - 3);
        if (start + right === 0) {
          expect(line).not.toMatch(/◂|▸/);
          return;
        }
        expect(line).toContain(" ◂ ");
        expect(line).toContain(" ▸ ");
        const arrowFg = (arrow: string) => d.captureSpans().lines[row()]?.spans.find(s => s.text === ` ${arrow} `)?.fg;
        const muted = rgba(d.theme().foregroundMuted);
        expect(arrowFg("◂")?.equals(muted)).toBe(start === 0);
        expect(arrowFg("▸")?.equals(muted)).toBe(right === 0);
      };
      const focusedInput = input();
      expect(focusedInput?.focused).toBe(true);
      for (const width of [100, 180]) {
        d.resize(width, 14);
        await d.flush();
        expect(row()).toBe(d.lineIndex("Git") + (width === 100 ? 4 : 2));
        windowAt(2);
        const rest = rgba(d.theme().backgroundElementActive);
        const lit = rgba(hoverFill(d.theme().backgroundElementActive, d.theme()));
        for (const label of ["◂", "▸"]) {
          expect(span(label)?.fg).toEqual(rgba(d.theme().foreground));
          expect(span(label)?.bg).toEqual(rest);
          await d.move({ x: d.rows()[row()].indexOf(label) + 1, y: row() });
          await eventually(async () => {
            await d.flush();
            expect(span(label)?.bg).toEqual(lit);
          });
          await click(label, MouseButtons.RIGHT);
          windowAt(2);
          setMouseEnabled(false);
          await d.flush();
          expect(span(label)?.bg).toEqual(rest);
          await d.move();
          await d.move({ x: d.rows()[row()].indexOf(label) + 1, y: row() });
          expect(span(label)?.bg).toEqual(rest);
          await click(label);
          windowAt(2);
          setMouseEnabled(true);
          await d.move();
        }
        await click("◂");
        windowAt(1);
        await click("◂");
        windowAt(0);
        for (let start = 1; start <= 4; start++) {
          await click("▸");
          windowAt(start);
          expect(currentRepo()).toBe("/repo/d");
          expect(selected).toEqual([]);
          expect(d.app.state.activeProviderView()).toBe("git");
          expect(d.app.state.detailFocused()).toBe(true);
          expect(input()).toBe(focusedInput);
          expect(input()?.focused).toBe(true);
          expect(d.renderer.getSelection()).toBeNull();
        }
        await click("◂");
        windowAt(3);
        await click("◂");
        windowAt(2);
      }
      await click("◂");
      windowAt(1);
      await click(" d ");
      expect(selected).toEqual([]);
      await click(" b ");
      expect(selected).toEqual(["/repo/b"]);
      windowAt(0);
      setCurrentRepo("/repo/f");
      await d.flush();
      windowAt(4);
      await click("◂");
      windowAt(3);
      await click("◂");
      windowAt(2);
      setKnownRepos(repos.slice(1));
      await d.flush();
      windowAt(3, names.slice(1));
      await click("◂");
      windowAt(2, names.slice(1));
      setKnownRepos(repos.slice(4));
      await d.flush();
      windowAt(0, names.slice(4));
      setKnownRepos([{ path: "/repo/f" }]);
      await d.flush();
      windowAt(0, ["f"]);
      expect(selected).toEqual(["/repo/b"]);
    },
  );
});

test("all non-idle modes add a focused inline input above the spaced rows; group window retains hidden counts", async () => {
  const [mode, setMode] = createSignal<CommandBarMode>("idle");
  const [value, setValue] = createSignal("src/current");
  const [searchValue, setSearchValue] = createSignal("draft");
  const [currentRepo, setCurrentRepo] = createSignal("/repo/charlie");
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selectedProjects: string[] = [];
  await withSetup(
    await mountBar({
      width: 100,
      height: 12,
      afterBar: true,
      props: {
        commandBarMode: mode,
        commandBarValue: value,
        searchInputValue: searchValue,
        onInput: input => (mode() === "search" ? setSearchValue(input) : setValue(input)),
        knownRepos: ["alpha", "bravo", "charlie", "delta", "echo"].map(name => ({
          path: `/repo/${name}`,
          group: "app",
        })),
        get currentRepo() {
          return currentRepo();
        },
        mouseEnabled,
        onSelectProject: path => {
          selectedProjects.push(path);
          setCurrentRepo(path);
        },
      },
    }),
    async d => {
      const inputs = () =>
        descendants(d.renderer.root).filter((n): n is InputRenderable => n instanceof InputRenderable);
      for (const nextMode of ["idle", "search", "path"] as const) {
        setMode(nextMode);
        await d.flush();
        const idle = nextMode === "idle";
        expect(inputs()).toHaveLength(idle ? 0 : 1);
        expect(d.lineIndex("after bar")).toBe(idle ? 7 : 9);
        expect(d.lineIndex("Git")).toBe(idle ? 1 : 3);
        expect(d.lineIndex("bravo")).toBe(idle ? 5 : 7);
        expect(d.lineIndex("normal")).toBe(idle ? 3 : 5);
        expect(d.lineIndex("bravo")).toBe(d.lineIndex("Git") + 4);
        for (const s of [" ◂ ", "charlie", "delta", " ▸ "]) expect(d.line("bravo")).toContain(s);
        expect(d.frame()).not.toContain("alpha");
        expect(d.frame()).not.toContain("echo");
        if (!idle) {
          expect(inputs()[0]?.focused).toBe(true);
          expect(inputs()[0]?.value).toBe(nextMode === "search" ? "draft" : "src/current");
          expect(d.rows()[1]).toContain(nextMode === "search" ? "draft" : "src/current");
          expect(d.rows()[1]).not.toContain("/draft");
          if (nextMode === "path") expect(d.rows()[1]).not.toContain("path ");
          expect(d.spanAt(d.lineIndex("normal"), nextMode)?.fg).toEqual(rgba(d.theme().accent));
          expect(d.spanAt(d.lineIndex("normal"), "normal")?.fg).toEqual(rgba(d.theme().foregroundMuted));
          (nextMode === "search" ? setSearchValue : setValue)("");
          await d.flush();
          expect(d.rows()[1]).toContain(commandBarPlaceholder(nextMode));
          await d.type(`${nextMode} edit`);
          expect((nextMode === "search" ? searchValue : value)()).toBe(`${nextMode} edit`);
          expect((nextMode === "search" ? value : searchValue)()).toBe(
            nextMode === "search" ? "src/current" : "search edit",
          );
          expect(mode()).toBe(nextMode);
          expect(d.app.state.searchQuery()).toBe("");
          expect(d.app.state.pathFilter()).toBeNull();
          expect(d.app.state.highlightMode()).toBeNull();
        }
      }
      await d.click("normal");
      expect(mode()).toBe("path");
      setValue("");
      setMode("command");
      await d.flush();
      expect(inputs()).toHaveLength(1);
      expect(inputs()[0]?.focused).toBe(true);
      expect(d.lineIndex("Enter command…")).toBe(1);
      expect(d.rows()[1]).toContain(":");
      expect(d.lineIndex("Git")).toBe(3);
      expect(d.lineIndex("normal")).toBe(5);
      expect(d.lineIndex("after bar")).toBe(9);
      await d.type("ancestry");
      expect(value()).toBe("ancestry");
      expect(mode()).toBe("command");
      expect(d.app.state.ancestrySet()).toBeNull();
      expect(d.rows()[1]).toContain(":ancestry");
      setValue("help");
      await d.flush();
      expect(d.rows()[1]).toContain(":help");
      await d.move();
      setMode("idle");
      setCurrentRepo("/repo/echo");
      await d.flush();
      expect(inputs()).toHaveLength(0);
      expect(d.lineIndex("after bar")).toBe(7);
      expect(d.line("echo")).toContain(" ◂ ");
      expect(d.line("echo")).toMatch(/echo +▸ /);
      const projectColor = (name: string) => d.spanAt(d.lineIndex(name), name)?.bg;
      expect(projectColor("delta")).toEqual(rgba(d.theme().backgroundElementActive));
      await d.move("delta");
      expect(projectColor("delta")).toEqual(rgba(d.theme().backgroundElementActive));
      await eventually(async () => {
        await d.flush();
        expect(d.spanAt(d.lineIndex("delta"), "delta")?.fg).toEqual(rgba(d.theme().foreground));
      });
      expect(currentRepo()).toBe("/repo/echo");
      await d.move();
      expect(projectColor("delta")).toEqual(rgba(d.theme().backgroundElementActive));
      await d.click("echo");
      expect(selectedProjects).toEqual([]);
      await d.click("delta", MouseButtons.RIGHT);
      expect(selectedProjects).toEqual([]);
      setMouseEnabled(false);
      await d.click("delta");
      expect(selectedProjects).toEqual([]);
      expect(projectColor("delta")).toEqual(rgba(d.theme().backgroundElementActive));
      setMouseEnabled(true);
      await d.click("delta");
      expect(selectedProjects).toEqual(["/repo/delta"]);
      expect(currentRepo()).toBe("/repo/delta");
      expect(d.spanAt(d.lineIndex("delta"), "delta")?.bg).toEqual(rgba(d.theme().accent));
      d.resize(180, 12);
      await d.flush();
      await d.click("charlie");
      expect(selectedProjects).toEqual(["/repo/delta", "/repo/charlie"]);
      expect(d.line("charlie")).toContain(" ◂ ");
      expect(d.line("charlie")).toContain(" ▸ ");
    },
  );
});

test("the highlighted count leaves out the working-tree node, like the total", async () => {
  await withSetup(
    await mountBar({
      width: 140,
      height: 12,
      mouse: false,
      init: app => {
        app.actions.setGraphRows(
          buildGraph([
            makeCommit({ hash: UNCOMMITTED_HASH, subject: "Uncommitted changes" }),
            makeCommit({ hash: "a".repeat(40), subject: "Record changes" }),
          ]),
        );
        app.actions.setSearchQuery("changes");
      },
      props: { onSelectMode: () => {} },
    }),
    async d => {
      expect(d.frame()).toContain("1 / 1 commit");
    },
  );
});

async function renderDashboardBar(
  knownRepos: KnownRepoInfo[],
  providers: readonly string[] = ["github-actions", "snyk"],
  bar: { atBottom?: boolean; props?: Partial<BarProps> } = {},
) {
  const selected: string[] = [];
  const [hidden, setHidden] = createSignal<ReadonlySet<string>>(new Set());
  const [mode, setMode] = createSignal<DashboardMode>("most recent");
  const [filter, setFilter] = createSignal("");
  const [since, setSince] = createSignal({ count: 0, failed: 0 });
  const dashboard = {
    hidden,
    filter,
    setFilter,
    toggleSource: (source: string) =>
      setHidden(current => (current.has(source) ? new Set<string>() : new Set([...current, source]))),
    mode,
    setMode,
    eventCount: () => (hidden().has("snyk") ? 20 : 23),
    since,
    totalCount: () => 23,
  } as unknown as DashboardState;
  const d = await mountBar({
    width: 160,
    height: 12,
    atBottom: bar.atBottom,
    init: app => {
      app.actions.setCurrentBranch("main");
      for (const id of providers) app.state.providers.register({ id, displayName: id, isAvailable: () => true });
      app.actions.setActiveProviderView("dashboard");
    },
    props: {
      knownRepos,
      currentRepo: "/repo/shop",
      currentGroup: knownRepos.length > 0 ? "demo" : undefined,
      onSelectProject: path => selected.push(path),
      onSelectMode: m => selected.push(`mode:${m}`),
      dashboard,
      ...bar.props,
    },
  });
  return { ...d, selected, top: d.lineIndex("Dashboard"), dashboard, setSince };
}

test("on the dashboard: its modes take the Git modes' place, its provider badges filter beside the event count", async () => {
  await withSetup(
    await renderDashboardBar([
      { path: "/repo/shop", group: "demo", appName: "shop" },
      { path: "/repo/web", group: "demo", appName: "shop-web" },
    ]),
    async d => {
      const t = themes[DEFAULT_THEME];
      const badge = (y: number, label: string) => d.spanAt(y, label, true);
      expect(d.rows()[d.top]).toMatch(
        /^.*Dashboard {3}Git {3}GitHub {3}Snyk\s{10,}most recent {3}problems first {3}problems only\s*$/,
      );
      expect(d.rows()[d.top]).not.toContain("normal");
      expect(badge(d.top, "most recent")?.fg).toEqual(rgba(t.accent));
      expect(badge(d.top, "problems only")?.fg).toEqual(rgba(t.foregroundMuted));
      expect(d.rows()[d.top + 2]).toMatch(/shop\s+shop-web\s+Git {3}GitHub {3}Snyk {3}filter {3}23 events\s*$/);
      expect(d.rows()[d.top + 2]).not.toContain("main");
      expect(badge(d.top + 2, "GitHub")?.bg).toEqual(rgba(t.githubActionsBg));
      expect(badge(d.top + 2, "GitHub")?.fg).toEqual(rgba(t.githubActionsFg));
      await d.click({ x: d.rows()[d.top + 2].indexOf("shop-web") + 1, y: d.top + 2 });
      expect(d.selected).toEqual(["/repo/web"]);
      await d.click({ x: d.rows()[d.top].indexOf("problems only") + 1, y: d.top });
      expect(d.dashboard.mode()).toBe("problems only");
      expect(badge(d.top, "problems only")?.fg).toEqual(rgba(t.accent));
      await d.click({ x: d.rows()[d.top + 2].lastIndexOf("Snyk") + 1, y: d.top + 2 });
      expect(d.dashboard.hidden().has("snyk")).toBe(true);
      await d.move();
      // The mouse gone, its hover clears: on a slow runner a frame later.
      await eventually(async () => {
        await d.flush();
        expect(badge(d.top + 2, "Snyk")?.fg).toEqual(rgba(t.foregroundMuted));
      });
      expect(badge(d.top + 2, "Snyk")?.bg).toEqual(rgba(t.backgroundElementActive));
      expect(d.frame()).toContain("20 / 23 events");
      await d.click({ x: d.rows()[d.top + 2].indexOf("filter") + 1, y: d.top + 2 });
      expect(d.selected).toEqual(["/repo/web", "mode:search"]);
      // Under the mouse it lightens once a frame shows the hover; moved away, it is muted: nothing filters yet.
      await d.move();
      await eventually(async () => {
        await d.flush();
        expect(badge(d.top + 2, "filter")?.fg).toEqual(rgba(t.foregroundMuted));
      });
      d.dashboard.setFilter("github fail");
      await d.flush();
      expect(d.rows()[d.top + 2]).toMatch(/Snyk {3}filter · github fa… {3}20 \/ 23 events\s*$/);
      expect(badge(d.top + 2, "filter · github fa…")?.fg).toEqual(rgba(t.accent));
      d.dashboard.setFilter("");
      await d.flush();
      d.resize(90, 12);
      await d.flush();
      const tabs = d.lineIndex("Dashboard");
      expect(d.rows()[tabs + 2]).toMatch(
        /^\W*most recent {3}problems first {3}problems only\s{3,}filter {3}20 \/ 23 events\s*$/,
      );
      expect(d.rows()[tabs + 4]).toMatch(/shop\s.*\s+Git {3}GitHub {3}Snyk\s*$/);
      expect(d.rows()[tabs + 4]).not.toContain("events");
    },
  );
});

test("narrow, with every provider, the filter's term gives way before the current project does: its tooltip has it", async () => {
  await withSetup(
    await renderDashboardBar(
      [
        { path: "/repo/shop", group: "demo", appName: "shop" },
        { path: "/repo/web", group: "demo", appName: "shop-web" },
        { path: "/repo/api", group: "demo", appName: "shop-api" },
      ],
      ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
    ),
    async d => {
      d.resize(90, 12);
      d.dashboard.toggleSource("snyk");
      d.dashboard.setFilter("github fail");
      await d.flush();
      // Where it fits beside the modes without the count's total, it stays there whole.
      expect(d.frame()).toMatch(/problems only\s+filter · github fa… {3}20 events\s/);
      d.resize(84, 12);
      await d.flush();
      const row = d.rows().find(line => line.includes("Sonar") && line.includes("shop")) ?? "";
      expect(row).toMatch(/\bshop\b/);
      expect(row).toMatch(/\bfilter\s*$/);
      expect(row).not.toContain("github fa");
      await d.move({ x: row.lastIndexOf("filter") + 1, y: d.rows().indexOf(row) });
      // Its tooltip: on a slow runner a frame later.
      await waitForFrame(d, "filter · github fail");
    },
  );
});

test("at 80 columns on the Dashboard, hiding a provider keeps the filter beside the modes and the project whole", async () => {
  await withSetup(
    await renderDashboardBar(
      [
        { path: "/repo/shop", group: "demo", appName: "shop" },
        { path: "/repo/web", group: "demo", appName: "shop-web" },
      ],
      ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
    ),
    async d => {
      // The bar as narrow as in an 80-column app (70 inside its frame).
      d.resize(74, 12);
      await d.flush();
      const before = d.rows().find(line => line.includes("Sonar") && line.includes("shop")) ?? "";
      expect(d.frame()).toMatch(/problems only\s+filter {3}23 events\s/);
      d.dashboard.toggleSource("snyk");
      await d.flush();
      // The count's total gives way: the filter stays, and the project row is as it was.
      expect(d.frame()).toMatch(/problems only\s+filter {3}20 events\s/);
      expect(d.rows().find(line => line.includes("Sonar") && line.includes("shop"))).toBe(before);
      expect(before).toMatch(/\bshop\b/);
    },
  );
});

test("at 80 columns, opening the bar with ▴ shows no tooltip for the badge it moves under the mouse, until the mouse moves", async () => {
  const [opened, setOpened] = createSignal(false);
  await withSetup(
    await renderDashboardBar(
      [
        { path: "/repo/shop", group: "demo", appName: "shop" },
        { path: "/repo/web", group: "demo", appName: "shop-web" },
      ],
      ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
      { atBottom: true, props: { basic: () => true, opened, onToggleOpened: () => setOpened(open => !open) } },
    ),
    async d => {
      d.resize(80, 24);
      await waitForFrame(d, "▴");
      const arrow = d.point("▴", 0);
      await d.move(arrow);
      await waitForFrame(d, "b or a click shows the modes");
      await d.click(arrow);
      await waitForFrame(d, frame => frame.includes("most recent") && !frame.includes("b or a click"));
      // Longer than the tooltip's delay: it would show by now.
      await pause(700);
      await d.flush();
      expect(d.frame()).not.toContain("click to");
      // The mouse moving onto another badge explains that one.
      const github = d.rows().findLastIndex(line => line.includes("GitHub"));
      await d.move({ x: (d.rows()[github] ?? "").lastIndexOf("GitHub") + 1, y: github });
      await waitForFrame(d, "click to hide GitHub's events");
    },
  );
});

test("on the Dashboard, the count says what came in since it was last left, the failed in red, where it has room", async () => {
  await withSetup(
    await renderDashboardBar(
      [
        { path: "/repo/shop", group: "demo", appName: "shop" },
        { path: "/repo/web", group: "demo", appName: "shop-web" },
      ],
      ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
    ),
    async d => {
      const t = themes[DEFAULT_THEME];
      d.setSince({ count: 3, failed: 1 });
      await d.flush();
      const row = d.rows().find(line => line.includes("events")) ?? "";
      expect(row).toMatch(/shop-web\s.*Sonar {3}filter {3}23 events · 3 new, 1 failed\s*$/);
      expect(d.spanAt(d.rows().indexOf(row), "1 failed")?.fg).toEqual(rgba(t.error));
      // Narrow, it stays where it leaves the open project whole, though the filter moves down beside the providers.
      d.resize(90, 12);
      await d.flush();
      expect(d.frame()).toMatch(/most recent {3}problems first {3}problems only\s+23 events · 3 new, 1 failed\s/);
      expect(d.frame()).toMatch(/\bshop\s+shop-web\s.*filter\s/);
      // Narrower, it would hide the open project: the count alone.
      d.resize(78, 12);
      await d.flush();
      expect(d.frame()).toMatch(/problems only\s+filter {3}23 events\s/);
      expect(d.frame()).not.toContain("new");
      expect(d.frame()).toMatch(/\bshop\b/);
    },
  );
});

test("at 80 columns on the Dashboard, a current project too long for its row is cut with …, both arrows whole", async () => {
  await withSetup(
    await renderDashboardBar(
      [
        { path: "/repo/api", group: "demo", appName: "api" },
        { path: "/repo/shop", group: "demo", appName: "shop-payments-gateway-service" },
        { path: "/repo/web", group: "demo", appName: "web" },
      ],
      ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
    ),
    async d => {
      d.resize(80, 12);
      await d.flush();
      const row = d.rows().find(line => line.includes("◂")) ?? "";
      expect(row).toMatch(/◂\s+shop-pay\S*…\s+▸/);
      // Its whole name under the mouse.
      await d.move({ x: row.indexOf("shop-pay") + 1, y: d.rows().indexOf(row) });
      await waitForFrame(d, "shop-payments-gateway-service");
    },
  );
});

test("projects that do not fit beside the branch and the count show as many as fit, then how many are hidden", async () => {
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway"];
  const [width, setWidth] = createSignal<number | "100%">(160);
  await withSetup(
    await mountBar({
      width: 160,
      height: 14,
      panelWidth: width,
      init: app => app.actions.setCurrentBranch("feature/payments-retry-with-a-long-branch-name"),
      props: {
        knownRepos: names.map(name => ({ path: `/repo/${name}`, group: "e-ant" })),
        currentRepo: "/repo/e-ant-backend-service",
      },
    }),
    async d => {
      const row = () => d.line("e-ant-backend-service");
      for (const name of names) expect(row()).toContain(` ${name} `);
      expect(row()).not.toMatch(/◂|▸/);
      setWidth(100);
      d.resize(100, 14);
      await d.flush();
      expect(row()).toContain(" e-ant-backend-service ");
      expect(row()).toMatch(/ ▸ /);
      expect(d.frame()).toContain(" 0 commits ");
      expect(row()).toMatch(/feature\/payments.*… *$/);
      for (const name of names) {
        if (row().indexOf(name.slice(0, 8)) >= 0) expect(row()).toContain(name);
      }
    },
  );
});

test("a hidden-project count names the projects it hides under the mouse, in a box over what is below", async () => {
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway", "e-ant-docs"];
  await withSetup(
    await mountBar({
      width: 90,
      height: 14,
      init: app => app.actions.setCurrentBranch("main"),
      props: {
        knownRepos: names.map(name => ({ path: `/repo/${name}`, group: "e-ant" })),
        currentRepo: "/repo/e-ant-backend-service",
      },
    }),
    async d => {
      const y = d.lineIndex("e-ant-backend-service");
      const x = d.rows()[y]?.indexOf("▸") ?? -1;
      expect(x).toBeGreaterThan(0);
      const hidden = names.filter(name => !d.rows()[y]?.includes(name));
      expect(hidden.length).toBeGreaterThan(0);
      await d.move({ x, y });
      // Its tooltip shows, and goes once the mouse is gone: on a slow runner a frame later.
      await waitForFrame(d, "click to show the next project");
      expect(d.rows()[y + 2]).toMatch(new RegExp(`│  ${hidden.join("   ")} *│`));
      await d.click({ x, y });
      const row = d.rows()[y] ?? "";
      const last = Math.max(...names.map((name, at) => (row.includes(` ${name} `) ? at : -1)));
      const rest = names.slice(last + 1);
      expect(rest.length).toBeLessThan(hidden.length);
      if (rest.length > 0) expect(d.rows()[y + 2]).toMatch(new RegExp(`│  ${rest.join("   ")} *│`));
      else expect(d.frame()).not.toContain("click to show the next project");
      await d.move({ x: 1, y: 1 });
      await waitForFrame(d, frame => !frame.includes(`│  ${hidden[0]}`));
    },
  );
});

test("long hidden project names go side by side in the row's order, as many as the screen holds", async () => {
  const names = ["analytics-event-collector", "billing-ledger-reconciler", "customer-notification-service", "shop"];
  await withSetup(
    await mountBar({
      width: 90,
      height: 14,
      init: app => app.actions.setCurrentBranch("feature/PLATFORM-1234-move-payments-to-the-new-cluster"),
      props: { knownRepos: names.map(name => ({ path: `/repo/${name}`, group: "shop" })), currentRepo: "/repo/shop" },
    }),
    async d => {
      const y = d.lineIndex("◂");
      const x = d.rows()[y]?.indexOf("◂") ?? -1;
      expect(x).toBeGreaterThan(0);
      const hidden = names.filter(name => !d.rows()[y]?.includes(name));
      expect(hidden.length).toBeGreaterThan(1);
      await d.move({ x, y });
      await eventually(async () => {
        await d.flush();
        expect(d.rows()[y + 2]).toMatch(new RegExp(`│  ${hidden.slice(0, 2).join("   ")} *│`));
      });
    },
  );
});

test("at the screen's bottom, as in the app, the hidden projects open above their count", async () => {
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway", "e-ant-docs"];
  await withSetup(
    await mountBar({
      width: 90,
      height: 20,
      atBottom: true,
      init: app => app.actions.setCurrentBranch("main"),
      props: {
        knownRepos: names.map(name => ({ path: `/repo/${name}`, group: "e-ant" })),
        currentRepo: "/repo/e-ant-backend-service",
      },
    }),
    async d => {
      const y = d.lineIndex("e-ant-backend-service");
      const hidden = names.filter(name => !d.rows()[y]?.includes(name));
      expect(hidden.length).toBeGreaterThan(0);
      await d.move({ x: d.rows()[y]?.indexOf("▸") ?? -1, y });
      await eventually(async () => {
        await d.flush();
        expect(d.rows().some(line => new RegExp(`│  ${hidden.join("   ")} *│`).test(line))).toBe(true);
      });
      expect(d.rows()[y]).toContain("e-ant-backend-service");
    },
  );
});

test("many hidden projects wrap into lines of badges, in their order, a line between", async () => {
  const names = [
    "e-ant-backend-service",
    "e-ant-docs",
    "e-ant-frontend-application",
    "e-ant-microservice-gateway",
    "e-ant-payments",
    "e-ant-notification-service",
    "e-ant-search-indexer",
    "e-ant-admin-portal",
  ];
  await withSetup(
    await mountBar({
      width: 90,
      height: 24,
      atBottom: true,
      init: app => app.actions.setCurrentBranch("main"),
      props: {
        knownRepos: names.map(name => ({ path: `/repo/${name}`, group: "e-ant" })),
        currentRepo: "/repo/e-ant-backend-service",
      },
    }),
    async d => {
      const y = d.lineIndex("e-ant-backend-service");
      await d.move({ x: d.rows()[y]?.indexOf("▸") ?? -1, y });
      await waitForFrame(d, "click to show the next project");
      const top = d.lineIndex("┌");
      const left = d.rows()[top]?.indexOf("┌") ?? -1;
      const bottom = d.lineIndex("┘");
      const inBox = d
        .rows()
        .slice(top + 1, bottom)
        .map(line => line.slice(left + 1, line.indexOf("│", left + 1)));
      expect(inBox.at(-1)?.trim()).toBe("click to show the next project");
      expect(inBox.at(-2)?.trim()).toBe("");
      const badges = inBox.slice(0, -2);
      const badgeLines = badges.filter(line => line.trim() !== "");
      expect(badgeLines.length).toBeGreaterThan(1);
      expect(badges.length).toBe(badgeLines.length * 2 - 1);
      expect(badgeLines.flatMap(line => line.trim().split(/ {3}/))).toEqual(
        [...names].sort().filter(name => !d.rows()[y]?.includes(name)),
      );
    },
  );
});

test("a branch badge cut to its room shows its whole name under the mouse, as the same badge", async () => {
  const branch = "feature/payments-retry-with-a-long-branch-name-for-the-gateway";
  await withSetup(
    await mountBar({
      width: 90,
      height: 20,
      atBottom: true,
      init: app => app.actions.setCurrentBranch(branch),
      props: { knownRepos: [{ path: "/repo/shop" }], currentRepo: "/repo/shop" },
    }),
    async d => {
      const y = d.lineIndex("feature/payments");
      expect(d.rows()[y]).toContain("shop");
      expect(d.rows()[y]).not.toContain(branch);
      const badgeColor = d.spanAt(y, "feature/")?.bg;
      await d.move({ x: (d.rows()[y]?.indexOf("feature/payments") ?? -1) + 2, y });
      await waitForFrame(d, branch);
      const at = d.lineIndex(branch);
      expect(at).toBe(y - 2);
      expect(d.spanAt(at, branch)?.bg).toEqual(badgeColor);
      await d.move({ x: 1, y: 1 });
      await waitForFrame(d, frame => !frame.includes(branch));
    },
  );
});

test("a branch badge whose name is whole opens no tooltip", async () => {
  await withSetup(
    await mountBar({
      width: 90,
      height: 20,
      atBottom: true,
      init: app => app.actions.setCurrentBranch("main"),
      props: { knownRepos: [{ path: "/repo/shop" }], currentRepo: "/repo/shop" },
    }),
    async d => {
      const before = d.frame();
      const y = d.lineIndex(" main ");
      await d.move({ x: (d.rows()[y]?.indexOf(" main ") ?? -1) + 2, y });
      expect(d.frame()).toBe(before);
    },
  );
});

test("a cut search or path term shows whole under the mouse; one that fits has no tooltip", async () => {
  const query = "retry failed payments";
  const path = "src/payments/gateway-client.ts";
  await withSetup(
    await mountBar({
      width: 140,
      height: 20,
      atBottom: true,
      init: app => {
        app.actions.setSearchQuery(query);
        app.actions.setPathFilter(path);
      },
      props: { knownRepos: [{ path: "/repo/shop" }], currentRepo: "/repo/shop" },
    }),
    async d => {
      const hover = async (text: string, shows?: string) => {
        const y = d.lineIndex(text);
        await d.move({ x: (d.rows()[y]?.indexOf(text) ?? 0) + 2, y });
        // Its tooltip: on a slow runner a frame later.
        return shows ? waitForFrame(d, shows) : d.frame();
      };
      await hover("search · retry fai…", ` search · ${query} `);
      await hover("path · src/payme…", ` path · ${path} `);
      d.app.actions.setSearchQuery("retry");
      await d.flush();
      expect((await hover("search · retry")).split("search · retry").length - 1).toBe(1);
    },
  );
});

test("every clickable badge in the bar says what a click does: a view, a project, a mode, a provider's events", async () => {
  await withSetup(
    await renderDashboardBar([
      { path: "/repo/shop", group: "demo", appName: "shop" },
      { path: "/repo/web", group: "demo", appName: "shop-web" },
    ]),
    async d => {
      const tip = async (y: number, label: string, at: "first" | "last" = "first", shows?: string) => {
        await d.move();
        // The last tooltip gone, the next shows: on a slow runner each a frame later.
        await waitForFrame(d, frame => !frame.includes("click to"));
        const x = at === "first" ? d.rows()[y].indexOf(label) : d.rows()[y].lastIndexOf(label);
        await d.move({ x: x + 1, y });
        return shows ? waitForFrame(d, shows) : d.frame();
      };
      await tip(d.top, "GitHub", "first", "click to open the GitHub view");
      expect(await tip(d.top, "Dashboard")).not.toContain("click to");
      await tip(d.top + 2, "shop-web", "first", "click to switch to shop-web");
      expect(await tip(d.top + 2, "shop ")).not.toContain("click to");
      await tip(d.top, "problems first", "first", "click to list each day's problems first");
      await tip(d.top, "problems only", "first", "click to list only the problems");
      await tip(d.top + 2, "filter", "first", "click to filter the events");
      await tip(d.top + 2, "Snyk", "last", "click to hide Snyk's events");
    },
  );
});
