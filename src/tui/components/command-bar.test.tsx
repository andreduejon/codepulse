import { expect, test } from "bun:test";
import { InputRenderable, type Renderable, RGBA } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal } from "solid-js";
import type { DashboardMode } from "../../core/dashboard-settings";
import { buildGraph } from "../../core/git/graph";
import { UNCOMMITTED_HASH } from "../../core/git/types";
import type { KnownRepoInfo } from "../../core/settings/config";
import { DEFAULT_THEME } from "../../core/settings/config";
import { testRender } from "../../testing/render";
import type { CommandBarMode } from "../app/ui-state";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext, themes } from "../context/theme";
import type { DashboardState } from "../dashboard/use-dashboard";
import { commandBarPlaceholder } from "../utils/command-bar-utils";
import { hoverFill } from "../utils/hover-fill";
import CommandBar from "./command-bar";
import { HoverTipHost } from "./hover-tip";

test("provider badges switch directly; panel width switches between two and three spaced rows", async () => {
  let app!: ReturnType<typeof createAppState>;
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const [panelWidth, setPanelWidth] = createSignal<number | "100%">("100%");
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setCurrentBranch("develop");
      for (const id of ["github-actions", "jenkins", "openshift", "snyk"] as const) {
        app.state.providers.register({ id, displayName: id, isAvailable: () => false });
      }
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <AppStateContext.Provider value={app}>
            <box width={panelWidth()} height="100%" flexDirection="column">
              <HoverTipHost>
                <CommandBar
                  commandBarMode={() => "idle"}
                  commandBarValue={() => ""}
                  searchInputValue={() => ""}
                  searchFocused={() => false}
                  detailFocused={() => false}
                  onInput={() => {}}
                  mouseEnabled={mouseEnabled}
                  knownRepos={[]}
                  currentRepo="/repo/codepulse"
                />
              </HoverTipHost>
              <text>after bar</text>
            </box>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 90, height: 30, useMouse: true, enableMouseMovement: true },
  );
  const lines = () => setup.captureCharFrame().split("\n");
  const lineWith = (text: string) => lines().findIndex(line => line.includes(text));
  const providerSpan = () =>
    setup.captureSpans().lines[lineWith("GitHub")]?.spans.find(span => span.text.includes("GitHub"));
  try {
    await setup.flush();
    const providersLine = lineWith("GitHub");
    expect(providersLine).toBeGreaterThan(0);
    expect(lineWith("normal")).toBe(providersLine + 2);
    expect(lineWith("codepulse")).toBe(providersLine + 4);
    expect(lineWith("develop")).toBe(providersLine + 4);
    // Narrow: the count goes up beside the modes, right-aligned; the branch stays with the projects.
    expect(lineWith("0 commits")).toBe(providersLine + 2);
    expect(lines()[providersLine + 2]).toMatch(/ancestry {3,}0 commits\s*$/);
    expect(lines()[providersLine + 1].slice(1).trim()).toBe("");
    expect(lines()[providersLine + 3].slice(1).trim()).toBe("");
    expect(lineWith("after bar")).toBe(7);
    // Dashboard is one more tab, without a dot setting it apart.
    expect(lines()[providersLine]).toMatch(/^[^·]*Dashboard {3}Git {3}GitHub[^·]*$/);
    expect(lines()[providersLine + 4]).not.toContain("·");
    const muted = providerSpan();
    const x = lines()[providersLine].indexOf("GitHub") + 2;
    await setup.mockMouse.moveTo(x, providersLine);
    await setup.flush();
    expect(providerSpan()?.fg).not.toEqual(muted?.fg);
    expect(providerSpan()?.fg).toEqual(RGBA.fromHex(themes[DEFAULT_THEME].foreground));
    expect(providerSpan()?.bg).toEqual(muted?.bg);
    expect(app.state.activeProviderView()).toBe("git");
    await setup.mockMouse.click(x, providersLine, MouseButtons.RIGHT);
    expect(app.state.activeProviderView()).toBe("git");
    await setup.mockMouse.click(x, providersLine);
    expect(app.state.activeProviderView()).toBe("github-actions");
    await setup.flush();
    // The selected provider is filled in its own color, like the selected project: it decides the whole view.
    expect(providerSpan()?.fg).toEqual(RGBA.fromHex(themes[DEFAULT_THEME].githubActionsFg));
    expect(providerSpan()?.bg).toEqual(RGBA.fromHex(themes[DEFAULT_THEME].githubActionsBg));
    setMouseEnabled(false);
    await setup.mockMouse.click(lines()[providersLine].indexOf("Jenkins") + 2, providersLine);
    expect(app.state.activeProviderView()).toBe("github-actions");
    setup.resize(180, 30);
    await setup.flush();
    expect(lineWith("codepulse")).toBe(lineWith("GitHub") + 2);
    expect(lineWith("normal")).toBe(lineWith("GitHub"));
    expect(lineWith("develop")).toBe(lineWith("GitHub") + 2);
    expect(lineWith("after bar")).toBe(5);
    setMouseEnabled(true);
    await setup.mockMouse.click(lines()[lineWith("GitHub")].indexOf("Jenkins") + 2, lineWith("GitHub"));
    expect(app.state.activeProviderView()).toBe("jenkins");
    setMouseEnabled(false);
    expect(lines()[lineWith("GitHub")]).toMatch(/^[^·]*Dashboard {3}Git {3}GitHub[^·]*$/);
    app.state.providers.unregister("jenkins");
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("Jenkins");
    setPanelWidth(110); // Wide terminal, narrow command-bar panel still keeps the spacers.
    await setup.flush();
    expect(lineWith("develop")).toBe(lineWith("GitHub") + 4);
    setPanelWidth("100%");
    await setup.flush();
    expect(lineWith("normal")).toBe(lineWith("GitHub"));
    expect(lineWith("develop")).toBe(lineWith("GitHub") + 2);
    setup.resize(90, 30);
    await setup.flush();
    expect(lineWith("develop")).toBe(lineWith("GitHub") + 4);
  } finally {
    await setup.dispose();
  }
});

test("mode badges reflect applied filters, hover in theme colors and only delegate enabled left clicks", async () => {
  let app!: ReturnType<typeof createAppState>;
  const theme = createThemeState();
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selected: string[] = [];
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setCurrentBranch("develop");
      app.actions.setGraphRows(
        buildGraph(
          Array.from({ length: 201 }, (_, i) => ({
            hash: `${i}`,
            shortHash: `${i}`,
            parents: [],
            subject: `Commit ${i}`,
            body: "",
            author: "Author",
            authorEmail: "author@example.com",
            authorDate: "2026-01-01T00:00:00Z",
            committer: "Author",
            committerEmail: "author@example.com",
            commitDate: "2026-01-01T00:00:00Z",
            refs: [],
          })),
        ),
      );
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => "draft path"}
                searchInputValue={() => "draft search"}
                searchFocused={() => true}
                detailFocused={() => false}
                onInput={() => {}}
                onSelectMode={mode => selected.push(mode)}
                mouseEnabled={mouseEnabled}
                knownRepos={[]}
                currentRepo="/repo/codepulse"
              />
            </HoverTipHost>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 140, height: 12, useMouse: true, enableMouseMovement: true },
  );
  const lines = () => setup.captureCharFrame().split("\n");
  const row = () => lines().findIndex(line => line.includes("normal"));
  const branchRow = () => lines().findIndex(line => line.includes("develop"));
  const span = (label: string) => setup.captureSpans().lines[row()]?.spans.find(s => s.text.includes(label));
  const active = (label: string) => {
    expect(span(label)?.bg).toEqual(RGBA.fromHex(theme.theme().backgroundElementActive));
    expect(span(label)?.fg).toEqual(RGBA.fromHex(theme.theme().accent));
  };
  const muted = (label: string) => {
    expect(span(label)?.bg).toEqual(RGBA.fromHex(theme.theme().backgroundElementActive));
    expect(span(label)?.fg).toEqual(RGBA.fromHex(theme.theme().foregroundMuted));
  };
  try {
    await setup.flush();
    expect(branchRow()).toBe(row() + 2);
    expect(lines()[branchRow()]).toContain("201 commits");
    expect(lines()[branchRow()].trimEnd().endsWith("201 commits")).toBe(true);
    expect(lines()[branchRow()].trimEnd().length).toBe(137); // Right edge respects the two-column padding.
    active("normal");
    for (const label of ["search", "path", "ancestry"]) muted(label);

    const x = lines()[row()].indexOf("search") + 2;
    await setup.mockMouse.moveTo(x, row());
    await setup.flush();
    expect(span("search")?.bg).toEqual(RGBA.fromHex(theme.theme().backgroundElementActive));
    expect(span("search")?.fg).toEqual(RGBA.fromHex(theme.theme().foreground));
    active("normal");
    expect(app.state.highlightMode()).toBeNull();
    await setup.mockMouse.click(x, row(), MouseButtons.RIGHT);
    expect(selected).toEqual([]);
    await setup.mockMouse.click(x, row());
    expect(selected).toEqual(["search"]);
    expect(app.state.highlightMode()).toBeNull();
    setMouseEnabled(false);
    await setup.flush();
    muted("search");
    await setup.mockMouse.click(x, row());
    expect(selected).toEqual(["search"]);
    setMouseEnabled(true);
    for (const [label, mode] of [
      ["normal", "normal"],
      ["path", "path"],
      ["ancestry", "ancestry"],
    ]) {
      await setup.mockMouse.click(lines()[row()].indexOf(label) + 2, row());
      expect(selected.at(-1)).toBe(mode);
      expect(app.state.highlightMode()).toBeNull();
    }
    await setup.mockMouse.moveTo(0, 0);
    app.actions.setSearchQuery("1234567890");
    await setup.flush();
    expect(lines()[row()]).toContain(" search · 1234567890 ");
    active("search");
    muted("normal");
    app.actions.setSearchQuery("12345678901");
    app.actions.setPathFilter("1234567890");
    await setup.flush();
    expect(lines()[row()]).toContain(" path · 1234567890 ");
    app.actions.setPathFilter("src/components/command-bar.tsx");
    app.actions.setPathMatchSet(new Set(["0", "1"]));
    await setup.flush();
    expect(lines()[row()]).toContain(" search · 123456789… ");
    expect(lines()[row()]).toContain(" path · src/compo… ");
    expect(lines()[branchRow()]).toContain("2 / 201 commits");
    active("path");
    muted("search");
    app.actions.setAncestrySet(new Set(["0"]));
    app.actions.setViewingBranch("feature");
    await setup.flush();
    active("ancestry");
    muted("path");
    expect(lines()[branchRow()]).toContain("feature");
    expect(lines()[branchRow()]).toContain("develop");
    expect(lines()[branchRow()]).toContain("1 / 201 commits");
    theme.setTheme("nord");
    await setup.flush();
    active("ancestry");
    muted("normal");
  } finally {
    await setup.dispose();
  }
});

test("hidden project counts slide one project per left click, preserve focus, and reset with repo or members", async () => {
  const app = createAppState(100, 0, 0);
  const theme = createThemeState();
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "app" }));
  const [knownRepos, setKnownRepos] = createSignal<KnownRepoInfo[]>(repos);
  const [currentRepo, setCurrentRepo] = createSignal("/repo/d");
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selected: string[] = [];
  app.actions.setDetailFocused(true);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <HoverTipHost>
            <CommandBar
              commandBarMode={() => "search"}
              commandBarValue={() => ""}
              searchInputValue={() => "draft"}
              searchFocused={() => true}
              detailFocused={app.state.detailFocused}
              onInput={() => {}}
              mouseEnabled={mouseEnabled}
              knownRepos={knownRepos()}
              currentRepo={currentRepo()}
              onSelectProject={path => {
                selected.push(path);
                setCurrentRepo(path);
              }}
            />
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 14, useMouse: true, enableMouseMovement: true },
  );
  const descendants = (node: Renderable): Renderable[] =>
    node.getChildren().flatMap(child => [child, ...descendants(child)]);
  const input = () => descendants(setup.renderer.root).find(node => node instanceof InputRenderable);
  const lines = () => setup.captureCharFrame().split("\n");
  // The project row: below the modes, which have a row of their own when narrow.
  const row = () => {
    const providers = lines().findIndex(line => line.includes("Git"));
    const modes = lines().findIndex(line => line.includes("ancestry"));
    return (modes === providers ? providers : modes) + 2;
  };
  const span = (label: string) => setup.captureSpans().lines[row()]?.spans.find(s => s.text.includes(label));
  const click = async (
    label: string,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const x = lines()[row()].indexOf(label);
    expect(x).toBeGreaterThanOrEqual(0);
    await setup.mockMouse.click(x + 1, row(), button);
    await setup.flush();
  };
  const windowAt = (start: number, members = names) => {
    const line = lines()[row()];
    for (const [idx, name] of members.entries()) {
      expect(line.includes(` ${name} `)).toBe(idx >= start && idx < start + 3);
    }
    // The arrows only while some are hidden, then both: the one with none hidden on its side muted.
    const right = Math.max(0, members.length - start - 3);
    if (start + right === 0) {
      expect(line).not.toMatch(/◂|▸/);
      return;
    }
    expect(line).toContain(" ◂ ");
    expect(line).toContain(" ▸ ");
    const arrowFg = (arrow: string) =>
      setup.captureSpans().lines[row()]?.spans.find(span => span.text === ` ${arrow} `)?.fg;
    const muted = RGBA.fromHex(theme.theme().foregroundMuted);
    expect(arrowFg("◂")?.equals(muted)).toBe(start === 0);
    expect(arrowFg("▸")?.equals(muted)).toBe(right === 0);
  };
  try {
    await setup.flush();
    const focusedInput = input();
    expect(focusedInput?.focused).toBe(true);
    for (const width of [100, 180]) {
      setup.resize(width, 14);
      await setup.flush();
      const providerRow = lines().findIndex(line => line.includes("Git"));
      expect(row()).toBe(providerRow + (width === 100 ? 4 : 2));
      windowAt(2);
      const rest = RGBA.fromHex(theme.theme().backgroundElementActive);
      const lit = RGBA.fromHex(hoverFill(theme.theme().backgroundElementActive, theme.theme()));
      for (const label of ["◂", "▸"]) {
        // With projects hidden on its side, an arrow is in the foreground, and lightens under the mouse.
        expect(span(label)?.fg).toEqual(RGBA.fromHex(theme.theme().foreground));
        expect(span(label)?.bg).toEqual(rest);
        await setup.mockMouse.moveTo(lines()[row()].indexOf(label) + 1, row());
        await setup.flush();
        expect(span(label)?.bg).toEqual(lit);
        await click(label, MouseButtons.RIGHT);
        windowAt(2);
        setMouseEnabled(false);
        await setup.flush();
        expect(span(label)?.bg).toEqual(rest);
        await setup.mockMouse.moveTo(0, 0);
        await setup.mockMouse.moveTo(lines()[row()].indexOf(label) + 1, row());
        await setup.flush();
        expect(span(label)?.bg).toEqual(rest);
        await click(label);
        windowAt(2);
        setMouseEnabled(true);
        await setup.mockMouse.moveTo(0, 0);
        await setup.flush();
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
        expect(app.state.activeProviderView()).toBe("git");
        expect(app.state.detailFocused()).toBe(true);
        expect(input()).toBe(focusedInput);
        expect(input()?.focused).toBe(true);
        expect(setup.renderer.getSelection()).toBeNull();
      }
      await click("◂");
      windowAt(3);
      await click("◂");
      windowAt(2);
    }
    await click("◂");
    windowAt(1);
    await click(" d ");
    expect(selected).toEqual([]); // Current repo remains a no-op after sliding.
    await click(" b ");
    expect(selected).toEqual(["/repo/b"]);
    windowAt(0);
    setCurrentRepo("/repo/f");
    await setup.flush();
    windowAt(4);
    await click("◂");
    windowAt(3);
    await click("◂");
    windowAt(2);
    setKnownRepos(repos.slice(1));
    await setup.flush();
    windowAt(3, names.slice(1)); // Membership resets the shifted window to f.
    await click("◂");
    windowAt(2, names.slice(1));
    setKnownRepos(repos.slice(4));
    await setup.flush();
    windowAt(0, names.slice(4));
    setKnownRepos([{ path: "/repo/f" }]);
    await setup.flush();
    windowAt(0, ["f"]);
    expect(selected).toEqual(["/repo/b"]);
  } finally {
    await setup.dispose();
  }
});

test("all non-idle modes add a focused inline input above the spaced rows; group window retains hidden counts", async () => {
  const app = createAppState(100, 0, 0);
  const [mode, setMode] = createSignal<CommandBarMode>("idle");
  const [value, setValue] = createSignal("src/current");
  const [searchValue, setSearchValue] = createSignal("draft");
  const [currentRepo, setCurrentRepo] = createSignal("/repo/charlie");
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const selectedProjects: string[] = [];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <box flexDirection="column">
            <HoverTipHost>
              <CommandBar
                commandBarMode={mode}
                commandBarValue={value}
                searchInputValue={searchValue}
                searchFocused={() => false}
                detailFocused={() => false}
                onInput={input => (mode() === "search" ? setSearchValue(input) : setValue(input))}
                knownRepos={["alpha", "bravo", "charlie", "delta", "echo"].map(name => ({
                  path: `/repo/${name}`,
                  group: "app",
                }))}
                currentRepo={currentRepo()}
                mouseEnabled={mouseEnabled}
                onSelectProject={path => {
                  selectedProjects.push(path);
                  setCurrentRepo(path);
                }}
              />
            </HoverTipHost>
            <text>after bar</text>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 12, useMouse: true, enableMouseMovement: true },
  );
  const descendants = (node: Renderable): Renderable[] =>
    node.getChildren().flatMap(child => [child, ...descendants(child)]);
  const inputs = () => descendants(setup.renderer.root).filter(node => node instanceof InputRenderable);
  const lines = () => setup.captureCharFrame().split("\n");
  const lineWith = (text: string) => lines().findIndex(line => line.includes(text));
  try {
    for (const nextMode of ["idle", "search", "path"] as const) {
      setMode(nextMode);
      await setup.flush();
      const idle = nextMode === "idle";
      expect(inputs()).toHaveLength(idle ? 0 : 1);
      expect(lineWith("after bar")).toBe(idle ? 7 : 9);
      expect(lineWith("Git")).toBe(idle ? 1 : 3);
      expect(lineWith("bravo")).toBe(idle ? 5 : 7);
      expect(lineWith("normal")).toBe(idle ? 3 : 5);
      expect(lineWith("bravo")).toBe(lineWith("Git") + 4);
      expect(lines()[lineWith("bravo")]).toContain(" ◂ ");
      expect(lines()[lineWith("bravo")]).toContain("charlie");
      expect(lines()[lineWith("bravo")]).toContain("delta");
      expect(lines()[lineWith("bravo")]).toContain(" ▸ ");
      expect(setup.captureCharFrame()).not.toContain("alpha");
      expect(setup.captureCharFrame()).not.toContain("echo");
      if (!idle) {
        expect(inputs()[0]?.focused).toBe(true);
        expect(inputs()[0]?.value).toBe(nextMode === "search" ? "draft" : "src/current");
        expect(lines()[1]).toContain(nextMode === "search" ? "draft" : "src/current");
        expect(lines()[1]).not.toContain("/draft");
        if (nextMode === "path") expect(lines()[1]).not.toContain("path ");
        const modeSpans = setup.captureSpans().lines[lineWith("normal")]?.spans;
        expect(modeSpans?.find(span => span.text.includes(nextMode))?.fg).toEqual(
          RGBA.fromHex(createThemeState().theme().accent),
        );
        expect(modeSpans?.find(span => span.text.includes("normal"))?.fg).toEqual(
          RGBA.fromHex(createThemeState().theme().foregroundMuted),
        );
        (nextMode === "search" ? setSearchValue : setValue)("");
        await setup.flush();
        expect(lines()[1]).toContain(commandBarPlaceholder(nextMode));
        await setup.mockInput.typeText(`${nextMode} edit`);
        await setup.flush();
        expect((nextMode === "search" ? searchValue : value)()).toBe(`${nextMode} edit`);
        expect((nextMode === "search" ? value : searchValue)()).toBe(
          nextMode === "search" ? "src/current" : "search edit",
        );
        expect(mode()).toBe(nextMode);
        expect(app.state.searchQuery()).toBe("");
        expect(app.state.pathFilter()).toBeNull();
        expect(app.state.highlightMode()).toBeNull();
      }
    }
    await setup.mockMouse.click(lines()[lineWith("normal")].indexOf("normal") + 2, lineWith("normal"));
    expect(mode()).toBe("path"); // An omitted callback is harmless and does not apply behavior.
    setValue("");
    setMode("command");
    await setup.flush();
    expect(inputs()).toHaveLength(1);
    expect(inputs()[0]?.focused).toBe(true);
    expect(lineWith("Enter command…")).toBe(1);
    expect(lines()[1]).toContain(":");
    expect(lineWith("Git")).toBe(3);
    expect(lineWith("normal")).toBe(5);
    expect(lineWith("after bar")).toBe(9);
    await setup.mockInput.typeText("ancestry");
    await setup.flush();
    expect(value()).toBe("ancestry");
    expect(mode()).toBe("command");
    expect(app.state.ancestrySet()).toBeNull();
    expect(lines()[1]).toContain(":ancestry");
    setValue("help");
    await setup.flush();
    expect(lines()[1]).toContain(":help");
    // The mouse leaves the bar: over the hidden count it would open its tooltip over the line below.
    await setup.mockMouse.moveTo(0, 0);
    setMode("idle");
    setCurrentRepo("/repo/echo");
    await setup.flush();
    expect(inputs()).toHaveLength(0);
    expect(lineWith("after bar")).toBe(7);
    expect(lines()[lineWith("echo")]).toContain(" ◂ ");
    // Nothing hidden after it: the arrow there, muted, with no count.
    expect(lines()[lineWith("echo")]).toMatch(/echo +▸ /);
    const projectColor = (name: string) =>
      setup.captureSpans().lines[lineWith(name)]?.spans.find(span => span.text.includes(name))?.bg;
    const palette = createThemeState().theme();
    expect(projectColor("delta")).toEqual(RGBA.fromHex(palette.backgroundElementActive));
    await setup.mockMouse.moveTo(lines()[lineWith("delta")].indexOf("delta") + 2, lineWith("delta"));
    await setup.flush();
    expect(projectColor("delta")).toEqual(RGBA.fromHex(palette.backgroundElementActive));
    expect(setup.captureSpans().lines[lineWith("delta")]?.spans.find(span => span.text.includes("delta"))?.fg).toEqual(
      RGBA.fromHex(palette.foreground),
    );
    expect(currentRepo()).toBe("/repo/echo");
    await setup.mockMouse.moveTo(0, 0);
    await setup.flush();
    expect(projectColor("delta")).toEqual(RGBA.fromHex(palette.backgroundElementActive));
    const clickProject = async (
      name: string,
      button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
    ) => {
      const row = lineWith(name);
      await setup.mockMouse.click(lines()[row].indexOf(name) + 2, row, button);
      await setup.flush();
    };
    await clickProject("echo");
    expect(selectedProjects).toEqual([]); // Current project is a no-op.
    await clickProject("delta", MouseButtons.RIGHT);
    expect(selectedProjects).toEqual([]);
    setMouseEnabled(false);
    await clickProject("delta");
    expect(selectedProjects).toEqual([]); // Dialog guard blocks project switches.
    expect(projectColor("delta")).toEqual(RGBA.fromHex(palette.backgroundElementActive));
    setMouseEnabled(true);
    await clickProject("delta");
    expect(selectedProjects).toEqual(["/repo/delta"]);
    expect(currentRepo()).toBe("/repo/delta");
    const projectSpan = setup.captureSpans().lines[lineWith("delta")]?.spans.find(span => span.text.includes("delta"));
    expect(projectSpan?.bg).toEqual(RGBA.fromHex(createThemeState().theme().accent));
    setup.resize(180, 12);
    await setup.flush();
    await clickProject("charlie");
    expect(selectedProjects).toEqual(["/repo/delta", "/repo/charlie"]);
    expect(lines()[lineWith("charlie")]).toContain(" ◂ ");
    expect(lines()[lineWith("charlie")]).toContain(" ▸ ");
  } finally {
    await setup.dispose();
  }
});

test("the highlighted count leaves out the working-tree node, like the total", async () => {
  let app!: ReturnType<typeof createAppState>;
  const commit = (hash: string, subject: string) => ({
    hash,
    shortHash: hash.slice(0, 7),
    parents: [],
    subject,
    body: "",
    author: "Author",
    authorEmail: "author@example.com",
    authorDate: "2026-01-01T00:00:00Z",
    committer: "Author",
    committerEmail: "author@example.com",
    commitDate: "2026-01-01T00:00:00Z",
    refs: [],
  });
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setGraphRows(
        buildGraph([commit(UNCOMMITTED_HASH, "Uncommitted changes"), commit("a".repeat(40), "Record changes")]),
      );
      app.actions.setSearchQuery("changes");
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <AppStateContext.Provider value={app}>
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={() => false}
                onInput={() => {}}
                onSelectMode={() => {}}
                mouseEnabled={() => true}
                knownRepos={[]}
                currentRepo="/repo/codepulse"
              />
            </HoverTipHost>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 140, height: 12 },
  );
  try {
    await setup.flush();
    expect(setup.captureCharFrame()).toContain("1 / 1 commit");
  } finally {
    await setup.dispose();
  }
});

async function renderDashboardBar(
  knownRepos: KnownRepoInfo[],
  providers: readonly string[] = ["github-actions", "snyk"],
) {
  let app!: ReturnType<typeof createAppState>;
  const selected: string[] = [];
  const [hidden, setHidden] = createSignal<ReadonlySet<string>>(new Set());
  const [mode, setMode] = createSignal<DashboardMode>("most recent");
  const [filter, setFilter] = createSignal("");
  const dashboard = {
    hidden,
    filter,
    setFilter,
    toggleSource: (source: string) =>
      setHidden(current => (current.has(source) ? new Set<string>() : new Set([...current, source]))),
    mode,
    setMode,
    eventCount: () => (hidden().has("snyk") ? 20 : 23),
    totalCount: () => 23,
  } as unknown as DashboardState;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setCurrentBranch("main");
      for (const id of providers) app.state.providers.register({ id, displayName: id, isAvailable: () => true });
      app.actions.setActiveProviderView("dashboard");
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <AppStateContext.Provider value={app}>
            <box width="100%" height="100%" flexDirection="column">
              <HoverTipHost>
                <CommandBar
                  commandBarMode={() => "idle"}
                  commandBarValue={() => ""}
                  searchInputValue={() => ""}
                  searchFocused={() => false}
                  detailFocused={() => false}
                  onInput={() => {}}
                  knownRepos={knownRepos}
                  currentRepo="/repo/shop"
                  currentGroup={knownRepos.length > 0 ? "demo" : undefined}
                  mouseEnabled={() => true}
                  onSelectProject={path => selected.push(path)}
                  onSelectMode={mode => selected.push(`mode:${mode}`)}
                  dashboard={dashboard}
                />
              </HoverTipHost>
            </box>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 160, height: 12, useMouse: true },
  );
  await setup.flush();
  const lines = setup.captureCharFrame().split("\n");
  return { setup, selected, lines, top: lines.findIndex(line => line.includes("Dashboard")), dashboard };
}

test("on the dashboard: its modes take the Git modes' place, its provider badges filter beside the event count", async () => {
  const { setup, selected, lines, top, dashboard } = await renderDashboardBar([
    { path: "/repo/shop", group: "demo", appName: "shop" },
    { path: "/repo/web", group: "demo", appName: "shop-web" },
  ]);
  const theme = themes[DEFAULT_THEME];
  const badge = (line: number, label: string) =>
    setup
      .captureSpans()
      .lines[line]?.spans.filter(span => span.text.includes(label))
      .at(-1);
  try {
    // The overview comes first, one tab like the others; its modes are where the graph's are, the selected one in the
    // accent, as the graph's `normal`.
    expect(lines[top]).toMatch(
      /^.*Dashboard {3}Git {3}GitHub {3}Snyk\s{10,}most recent {3}problems first {3}problems only\s*$/,
    );
    expect(lines[top]).not.toContain("normal");
    expect(badge(top, "most recent")?.fg).toEqual(RGBA.fromHex(theme.accent));
    expect(badge(top, "problems only")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    // Like the graph's commit count, the event count is on the project row, after the providers in their colors.
    // The filter (`/`) narrows the list as the providers do: before the count, with them.
    expect(lines[top + 2]).toMatch(/shop\s+shop-web\s+Git {3}GitHub {3}Snyk {3}filter {3}23 events\s*$/);
    expect(lines[top + 2]).not.toContain("main");
    expect(badge(top + 2, "GitHub")?.bg).toEqual(RGBA.fromHex(theme.githubActionsBg));
    expect(badge(top + 2, "GitHub")?.fg).toEqual(RGBA.fromHex(theme.githubActionsFg));
    const x = lines[top + 2].indexOf("shop-web") + 1;
    await setup.mockMouse.click(x, top + 2, MouseButtons.LEFT);
    expect(selected).toEqual(["/repo/web"]);

    // A click on a mode lists that way.
    await setup.mockMouse.click(lines[top].indexOf("problems only") + 1, top, MouseButtons.LEFT);
    await setup.flush();
    expect(dashboard.mode()).toBe("problems only");
    expect(badge(top, "problems only")?.fg).toEqual(RGBA.fromHex(theme.accent));

    // A click hides the provider's events: its badge goes grey and the count says how many of all show.
    await setup.mockMouse.click(lines[top + 2].lastIndexOf("Snyk") + 1, top + 2, MouseButtons.LEFT);
    await setup.flush();
    expect(dashboard.hidden().has("snyk")).toBe(true);
    await setup.mockMouse.moveTo(0, 0);
    await setup.flush();
    expect(badge(top + 2, "Snyk")?.bg).toEqual(RGBA.fromHex(theme.backgroundElementActive));
    expect(badge(top + 2, "Snyk")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(setup.captureCharFrame()).toContain("20 / 23 events");

    // The filter badge opens the search bar on the events' filter (`/`); while it filters, it says what, in the accent.
    await setup.mockMouse.click(lines[top + 2].indexOf("filter") + 1, top + 2, MouseButtons.LEFT);
    expect(selected).toEqual(["/repo/web", "mode:search"]);
    expect(badge(top + 2, "filter")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    dashboard.setFilter("github fail");
    await setup.flush();
    expect(setup.captureCharFrame().split("\n")[top + 2]).toMatch(/Snyk {3}filter · github fa… {3}20 \/ 23 events\s*$/);
    expect(badge(top + 2, "filter · github fa…")?.fg).toEqual(RGBA.fromHex(theme.accent));
    dashboard.setFilter("");
    await setup.flush();

    // Narrow (the app's least, 90 columns), the modes get their own row with the count beside them; the projects
    // stop before the providers instead of running into them.
    setup.resize(90, 12);
    await setup.flush();
    const narrow = setup.captureCharFrame().split("\n");
    const tabs = narrow.findIndex(line => line.includes("Dashboard"));
    // The filter goes up with the count while both fit there.
    expect(narrow[tabs + 2]).toMatch(
      /^\W*most recent {3}problems first {3}problems only\s{3,}filter {3}20 \/ 23 events\s*$/,
    );
    expect(narrow[tabs + 4]).toMatch(/shop\s.*\s+Git {3}GitHub {3}Snyk\s*$/);
    expect(narrow[tabs + 4]).not.toContain("events");
  } finally {
    await setup.dispose();
  }
});

test("narrow, with every provider, the filter's term gives way before the current project does: its tooltip has it", async () => {
  const { setup, dashboard } = await renderDashboardBar(
    [
      { path: "/repo/shop", group: "demo", appName: "shop" },
      { path: "/repo/web", group: "demo", appName: "shop-web" },
      { path: "/repo/api", group: "demo", appName: "shop-api" },
    ],
    ["github-actions", "jenkins", "openshift", "snyk", "sonar"],
  );
  try {
    setup.resize(90, 12);
    // A hidden provider makes the count `20 / 23 events`: the filter no longer fits beside the modes with it.
    dashboard.toggleSource("snyk");
    dashboard.setFilter("github fail");
    await setup.flush();
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.find(line => line.includes("Sonar") && line.includes("shop")) ?? "";
    // The current project keeps its name, the filter reads only `filter`.
    expect(row).toMatch(/\bshop\b/);
    expect(row).toMatch(/\bfilter\s*$/);
    expect(row).not.toContain("github fa");
    const y = lines.indexOf(row);
    await setup.mockMouse.moveTo(row.lastIndexOf("filter") + 1, y);
    await setup.flush();
    expect(setup.captureCharFrame()).toContain("filter · github fail");
  } finally {
    await setup.dispose();
  }
});

test("projects that do not fit beside the branch and the count show as many as fit, then how many are hidden", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("feature/payments-retry-with-a-long-branch-name");
  const theme = createThemeState();
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "e-ant" }));
  const [width, setWidth] = createSignal(160);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={width()}>
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/e-ant-backend-service"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 160, height: 14 },
  );
  const lines = () => setup.captureCharFrame().split("\n");
  const row = () => lines().find(line => line.includes("e-ant-backend-service")) ?? "";
  try {
    await setup.flush();
    // Wide enough: all three, no arrows.
    for (const name of names) expect(row()).toContain(` ${name} `);
    expect(row()).not.toMatch(/◂|▸/);
    // Narrower: the current one and those that fit whole, then how many are hidden; the count, up beside the modes,
    // stays whole.
    setWidth(100);
    setup.resize(100, 14);
    await setup.flush();
    expect(row()).toContain(" e-ant-backend-service ");
    expect(row()).toMatch(/ ▸ /);
    expect(setup.captureCharFrame()).toContain(" 0 commits ");
    // A long branch shortens to fit beside the projects.
    expect(row()).toMatch(/feature\/payments.*… *$/);
    // No name is cut: each shown one is whole.
    for (const name of names) {
      const at = row().indexOf(name.slice(0, 8));
      if (at >= 0) expect(row()).toContain(name);
    }
  } finally {
    await setup.dispose();
  }
});

test("a hidden-project count names the projects it hides under the mouse, in a box over what is below", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("main");
  const theme = createThemeState();
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway", "e-ant-docs"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "e-ant" }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={14} flexDirection="column">
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/e-ant-backend-service"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 14 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("e-ant-backend-service"));
    const x = lines()[y]?.indexOf("▸") ?? -1;
    expect(x).toBeGreaterThan(0);
    const hidden = names.filter(name => !lines()[y]?.includes(name));
    expect(hidden.length).toBeGreaterThan(0);
    await setup.mockMouse.moveTo(x, y);
    await setup.flush();
    const shown = lines();
    // The hidden ones as the row's badges, in its order, side by side.
    expect(shown[y + 2]).toMatch(new RegExp(`│  ${hidden.join("   ")} *│`));
    // And what a click does, below them.
    expect(shown.some(line => line.includes("click to show the next project"))).toBe(true);
    // A click shows the next one: the tooltip, still open, names only those hidden after the window now.
    await setup.mockMouse.click(x, y);
    await setup.flush();
    const row = lines()[y] ?? "";
    const last = Math.max(...names.map((name, at) => (row.includes(` ${name} `) ? at : -1)));
    const rest = names.slice(last + 1);
    expect(rest.length).toBeLessThan(hidden.length);
    if (rest.length > 0) expect(lines()[y + 2]).toMatch(new RegExp(`│  ${rest.join("   ")} *│`));
    else expect(lines().some(line => line.includes("click to show the next project"))).toBe(false);
    await setup.mockMouse.moveTo(1, 1);
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain(`│  ${hidden[0]}`);
  } finally {
    await setup.dispose();
  }
});

test("long hidden project names go side by side in the row's order, as many as the screen holds", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("feature/PLATFORM-1234-move-payments-to-the-new-cluster");
  const theme = createThemeState();
  const names = ["analytics-event-collector", "billing-ledger-reconciler", "customer-notification-service", "shop"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "shop" }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={14} flexDirection="column">
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/shop"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 14 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("◂"));
    const x = lines()[y]?.indexOf("◂") ?? -1;
    expect(x).toBeGreaterThan(0);
    const hidden = names.filter(name => !lines()[y]?.includes(name));
    expect(hidden.length).toBeGreaterThan(1);
    await setup.mockMouse.moveTo(x, y);
    await setup.flush();
    // Side by side on the tooltip's first line, in the row's order: wider than the project row (a long branch beside
    // it), as many as the screen holds (two of these long names).
    expect(lines()[y + 2]).toMatch(new RegExp(`│  ${hidden.slice(0, 2).join("   ")} *│`));
  } finally {
    await setup.dispose();
  }
});

test("at the screen's bottom, as in the app, the hidden projects open above their count", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("main");
  const theme = createThemeState();
  const names = ["e-ant-backend-service", "e-ant-frontend-application", "e-ant-microservice-gateway", "e-ant-docs"];
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "e-ant" }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={20} flexDirection="column">
            <box flexGrow={1}>
              <text>graph</text>
            </box>
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/e-ant-backend-service"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 20 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("e-ant-backend-service"));
    const hidden = names.filter(name => !lines()[y]?.includes(name));
    expect(hidden.length).toBeGreaterThan(0);
    await setup.mockMouse.moveTo(lines()[y]?.indexOf("▸") ?? -1, y);
    await setup.flush();
    expect(lines().some(line => new RegExp(`│  ${hidden.join("   ")} *│`).test(line))).toBe(true);
    expect(lines()[y]).toContain("e-ant-backend-service");
  } finally {
    await setup.dispose();
  }
});

test("many hidden projects wrap into lines of badges, in their order, a line between", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("main");
  const theme = createThemeState();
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
  const repos = names.map(name => ({ path: `/repo/${name}`, group: "e-ant" }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={24} flexDirection="column">
            <box flexGrow={1} />
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/e-ant-backend-service"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 24 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("e-ant-backend-service"));
    await setup.mockMouse.moveTo(lines()[y]?.indexOf("▸") ?? -1, y);
    await setup.flush();
    // The box's lines inside its frame, from its top corner's column.
    const top = lines().findIndex(line => line.includes("┌"));
    const left = lines()[top]?.indexOf("┌") ?? -1;
    const bottom = lines().findIndex(line => line.includes("┘"));
    const inBox = lines()
      .slice(top + 1, bottom)
      .map(line => line.slice(left + 1, line.indexOf("│", left + 1)));
    // More than one line of badges, a blank one between, and every hidden one in the row's order (by name); then, after
    // a blank line, what a click does.
    expect(inBox.at(-1)?.trim()).toBe("click to show the next project");
    expect(inBox.at(-2)?.trim()).toBe("");
    const badges = inBox.slice(0, -2);
    const badgeLines = badges.filter(line => line.trim() !== "");
    expect(badgeLines.length).toBeGreaterThan(1);
    expect(badges.length).toBe(badgeLines.length * 2 - 1);
    const shown = badgeLines.flatMap(line => line.trim().split(/ {3}/));
    expect(shown).toEqual([...names].sort().filter(name => !lines()[y]?.includes(name)));
  } finally {
    await setup.dispose();
  }
});

test("a branch badge cut to its room shows its whole name under the mouse, as the same badge", async () => {
  const app = createAppState(200, 0, 0);
  const branch = "feature/payments-retry-with-a-long-branch-name-for-the-gateway";
  app.actions.setCurrentBranch(branch);
  const theme = createThemeState();
  const repos = [{ path: "/repo/shop" }];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={20} flexDirection="column">
            <box flexGrow={1} />
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={repos}
                currentRepo="/repo/shop"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 20 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const y = lines().findIndex(line => line.includes("feature/payments"));
    expect(lines()[y]).toContain("shop");
    expect(lines()[y]).not.toContain(branch);
    const x = lines()[y]?.indexOf("feature/payments") ?? -1;
    const badgeColor = () => setup.captureSpans().lines[y]?.spans.find(span => span.text.includes("feature/"))?.bg;
    await setup.mockMouse.moveTo(x + 2, y);
    await setup.flush();
    const at = lines().findIndex(line => line.includes(branch));
    expect(at).toBe(y - 2);
    const tipColor = setup.captureSpans().lines[at]?.spans.find(span => span.text.includes(branch))?.bg;
    expect(tipColor).toEqual(badgeColor());
    await setup.mockMouse.moveTo(1, 1);
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain(branch);
  } finally {
    await setup.dispose();
  }
});

test("a branch badge whose name is whole opens no tooltip", async () => {
  const app = createAppState(200, 0, 0);
  app.actions.setCurrentBranch("main");
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={app}>
          <box width={90} height={20} flexDirection="column">
            <box flexGrow={1} />
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={[{ path: "/repo/shop" }]}
                currentRepo="/repo/shop"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 20 },
  );
  try {
    await setup.flush();
    const before = setup.captureCharFrame();
    const lines = before.split("\n");
    const y = lines.findIndex(line => line.includes("e-ant-backend-service"));
    await setup.mockMouse.moveTo((lines[y]?.indexOf(" main ") ?? -1) + 2, y);
    await setup.flush();
    expect(setup.captureCharFrame()).toBe(before);
  } finally {
    await setup.dispose();
  }
});

test("a cut search or path term shows whole under the mouse; one that fits has no tooltip", async () => {
  const app = createAppState(200, 0, 0);
  const query = "retry failed payments";
  const path = "src/payments/gateway-client.ts";
  app.actions.setSearchQuery(query);
  app.actions.setPathFilter(path);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <box width={140} height={20} flexDirection="column">
            <box flexGrow={1} />
            <HoverTipHost>
              <CommandBar
                commandBarMode={() => "idle"}
                commandBarValue={() => ""}
                searchInputValue={() => ""}
                searchFocused={() => false}
                detailFocused={app.state.detailFocused}
                onInput={() => {}}
                mouseEnabled={() => true}
                knownRepos={[{ path: "/repo/shop" }]}
                currentRepo="/repo/shop"
              />
            </HoverTipHost>
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 140, height: 20 },
  );
  try {
    await setup.flush();
    const lines = () => setup.captureCharFrame().split("\n");
    const hover = async (text: string) => {
      const y = lines().findIndex(line => line.includes(text));
      await setup.mockMouse.moveTo((lines()[y]?.indexOf(text) ?? 0) + 2, y);
      await setup.flush();
      return setup.captureCharFrame();
    };
    expect(await hover("search · retry fai…")).toContain(` search · ${query} `);
    expect(await hover("path · src/payme…")).toContain(` path · ${path} `);
    app.actions.setSearchQuery("retry");
    await setup.flush();
    const frame = await hover("search · retry");
    expect(frame.split("search · retry").length - 1).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("every clickable badge in the bar says what a click does: a view, a project, a mode, a provider's events", async () => {
  const { setup, lines, top } = await renderDashboardBar([
    { path: "/repo/shop", group: "demo", appName: "shop" },
    { path: "/repo/web", group: "demo", appName: "shop-web" },
  ]);
  const tip = async (y: number, label: string, at: "first" | "last" = "first") => {
    await setup.mockMouse.moveTo(0, 0);
    await setup.flush();
    const x = at === "first" ? lines[y].indexOf(label) : lines[y].lastIndexOf(label);
    await setup.mockMouse.moveTo(x + 1, y);
    await setup.flush();
    return setup.captureCharFrame();
  };
  try {
    // Another view; the open one says nothing: a click on it does nothing.
    expect(await tip(top, "GitHub")).toContain("click to open the GitHub view");
    expect(await tip(top, "Dashboard")).not.toContain("click to");
    // Another project of the group; the open one says nothing.
    expect(await tip(top + 2, "shop-web")).toContain("click to switch to shop-web");
    expect(await tip(top + 2, "shop ")).not.toContain("click to");
    // The Dashboard's other modes, each what it lists.
    expect(await tip(top, "problems first")).toContain("click to list each day's problems first");
    expect(await tip(top, "problems only")).toContain("click to list only the problems");
    expect(await tip(top + 2, "filter")).toContain("click to filter the events");
    // A provider's events, shown: a click hides them.
    expect(await tip(top + 2, "Snyk", "last")).toContain("click to hide Snyk's events");
  } finally {
    await setup.dispose();
  }
});
