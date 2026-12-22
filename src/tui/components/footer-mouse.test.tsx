import { expect, mock, test } from "bun:test";
import { MouseButtons } from "@opentui/core/testing";
import { useKeyboard } from "@opentui/solid";
import { createSignal } from "solid-js";
import { buildGraph } from "../../core/git/graph";
import { makeCommit, makeNavRef } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, pause } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import type { DashboardState } from "../dashboard/use-dashboard";
import { type GraphKeyOptions, openGraphDetails } from "../hooks/handle-graph-keys";
import { useKeyboardNavigation } from "../hooks/use-keyboard-navigation";
import type { CommandBarMode, DialogId } from "../types/ui-state";
import Footer from "./footer";

const commit = makeCommit({ subject: "Footer mouse fixture" });

async function renderFooter(width = 100) {
  const theme = createThemeState();
  const [layoutMode, setLayoutMode] = createSignal<ReturnType<GraphKeyOptions["layoutMode"]>>("compact");
  const [mouseEnabled, setMouseEnabled] = createSignal(true);
  const [dialog, setDialog] = createSignal<DialogId>(null);
  const [commandBarMode, setCommandBarMode] = createSignal<CommandBarMode>("idle");
  const [commandBarValue, setCommandBarValue] = createSignal("");
  const [searchFocused, setSearchFocused] = createSignal(false);
  const [searchInputValue, setSearchInputValue] = createSignal("");
  const activateCurrentItem = mock(() => true);
  const detailNavRef = makeNavRef({ activateCurrentItem, pendingJumpDirection: "parent" });
  let app!: ReturnType<typeof createAppState>;
  let options!: GraphKeyOptions;
  const onOpenDetails = mock(() => openGraphDetails(options));
  const keyResult = mock((_prevented: boolean) => {});
  const onCommandExecute = mock((_command: string) => {});
  const onPathExecute = mock((path: string) => app.actions.setPathFilter(path));
  const onSearchExecute = mock((query: string) => app.actions.setSearchQuery(query));
  const clearSearchDebounce = mock(() => {});
  const loadData = mock(() => {});
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setLoading(false);
      app.actions.setCommits([commit]);
      app.actions.setGraphRows(buildGraph([commit]));
      app.actions.setDetailCursorIndex(7);
      options = {
        ...app,
        layoutMode,
        setDialog,
        detailNavRef,
        getDetailScrollboxRef: () => undefined,
        loadMoreData: () => {},
        onCommandExecute,
        setCommandBarMode,
        setCommandBarValue,
      };
      const { onFooterEnter, onFooterEscape } = useKeyboardNavigation({
        ...options,
        dialog,
        searchFocused,
        setSearchFocused,
        searchInputValue,
        setSearchInputValue,
        clearSearchDebounce,
        loadData,
        commandBarMode,
        commandBarValue,
        onPathExecute,
        onSearchExecute,
        onClearAncestry: () => app.actions.setAncestrySet(null),
      });
      useKeyboard(event => keyResult(event.defaultPrevented));
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <box width="100%" height={2} flexDirection="column">
              <Footer
                busyDelayMs={0}
                commandBarMode={commandBarMode}
                filterActive={!!(app.state.searchQuery() || app.state.pathFilter() || app.state.viewingBranch())}
                compact={layoutMode() !== "normal"}
                mouseEnabled={mouseEnabled()}
                onOpenDetails={onOpenDetails}
                onConfirm={onFooterEnter}
                onClose={onFooterEscape}
              />
            </box>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, width, height: 6 },
  );
  const screen = screenHelpers(setup);
  const point = (label: string) => {
    const lines = screen.rows();
    const y = lines.findIndex(line => line.includes(label));
    if (y < 0) throw new Error(`Missing footer hint: ${label}`);
    return { x: lines[y].indexOf(label) + label.length - 1, y };
  };
  const click = async (
    target: string | { x: number; y: number },
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const p = typeof target === "string" ? point(target) : target;
    await setup.mockMouse.click(p.x, p.y, button);
    await screen.flush();
  };
  const move = async (target?: string | { x: number; y: number }) => {
    const p = target ? (typeof target === "string" ? point(target) : target) : { x: 0, y: 3 };
    await setup.mockMouse.moveTo(p.x, p.y);
    await screen.flush();
  };
  const expectClosed = () => {
    expect(dialog()).toBeNull();
    expect(app.state.detailFocused()).toBe(false);
    expect(app.state.detailCursorIndex()).toBe(7);
    expect(detailNavRef.pendingJumpDirection).toBe("parent");
  };
  const expectOpened = () => {
    expect(dialog()).toBe("detail");
    expect(app.state.detailFocused()).toBe(true);
    expect(app.state.detailCursorIndex()).toBe(0);
    expect(detailNavRef.pendingJumpDirection).toBeNull();
    expect(app.state.selectedCommit()).toEqual(commit);
  };
  try {
    await screen.flush();
  } catch (error) {
    await setup.dispose();
    throw error;
  }
  return {
    ...setup,
    ...app,
    ...screen,
    point,
    click,
    move,
    theme: theme.theme(),
    options,
    onOpenDetails,
    keyResult,
    dialog,
    setDialog,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    onCommandExecute,
    onPathExecute,
    onSearchExecute,
    activateCurrentItem,
    clearSearchDebounce,
    loadData,
    setLayoutMode,
    setMouseEnabled,
    expectClosed,
    expectOpened,
  };
}

test("compact footer details hover is text-only, ignores right click, and left click opens shared details", async () => {
  await withSetup(await renderFooter(), async d => {
    const p = d.point("enter details");
    const hint = d.textNodes().find(node => node.plainText === "enter details");
    expect(hint?.selectable).toBe(false);
    const before = d.cellAt(p.x, p.y);
    expect(before?.fg).toEqual(rgba(d.theme.foregroundMuted));
    await d.move(p);
    // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.cellAt(p.x, p.y)?.fg).toEqual(rgba(d.theme.foreground));
    });
    expect(d.cellAt(p.x, p.y)?.bg).toEqual(before?.bg);
    d.expectClosed();
    expect(d.onOpenDetails).not.toHaveBeenCalled();
    await d.click(p, MouseButtons.RIGHT);
    d.expectClosed();
    expect(d.onOpenDetails).not.toHaveBeenCalled();
    await d.move();
    await eventually(async () => {
      await d.flush();
      expect(d.cellAt(p.x, p.y)?.fg).toEqual(before?.fg);
    });
    await d.click(p);
    expect(d.onOpenDetails).toHaveBeenCalledTimes(1);
    expect(d.onOpenDetails).toHaveReturnedWith(true);
    d.expectOpened();
    expect(d.renderer.getSelection()).toBeNull();
  });
});

test("compact footer details is disabled without a selected commit, including Enter", async () => {
  await withSetup(await renderFooter(), async d => {
    d.actions.setGraphRows([]);
    await d.flush();
    expect(d.state.selectedCommit()).toBeNull();
    for (const label of ["enter", "details"]) {
      const p = d.point(label);
      await d.move(p);
      expect(d.cellAt(p.x, p.y)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      await d.click(p);
      d.expectClosed();
    }
    expect(d.onOpenDetails).not.toHaveBeenCalled();
    expect(openGraphDetails(d.options)).toBe(false);
    await d.key("RETURN");
    expect(d.keyResult).toHaveBeenLastCalledWith(false);
    d.expectClosed();
  });
});

test("mouseEnabled false blocks compact footer clicks while Enter opens the same fixture", async () => {
  await withSetup(await renderFooter(), async d => {
    d.setMouseEnabled(false);
    await d.flush();
    const p = d.point("enter details");
    const before = d.cellAt(p.x, p.y);
    await d.move(p);
    expect(d.cellAt(p.x, p.y)?.fg).toEqual(before?.fg);
    await d.click(p);
    expect(d.onOpenDetails).not.toHaveBeenCalled();
    d.expectClosed();
    await d.key("RETURN");
    expect(d.keyResult).toHaveBeenLastCalledWith(true);
    d.expectOpened();
  });
});

test("too-small shared guard blocks both the footer action and Enter", async () => {
  await withSetup(await renderFooter(), async d => {
    d.setLayoutMode("too-small");
    await d.flush();
    await d.click("enter details");
    expect(d.onOpenDetails).toHaveBeenCalledTimes(1);
    expect(d.onOpenDetails).toHaveReturnedWith(false);
    d.expectClosed();
    await d.key("RETURN");
    expect(d.keyResult).toHaveBeenLastCalledWith(false);
    d.expectClosed();
  });
});

test("normal footer show-details hint opens the shared details action", async () => {
  await withSetup(await renderFooter(), async d => {
    d.setLayoutMode("normal");
    await d.flush();
    for (const label of ["enter/→", "show details"]) {
      d.actions.setDetailFocused(false);
      await d.flush();
      const p = d.point(label);
      const before = d.cellAt(p.x, p.y);
      await d.move(p);
      await eventually(async () => {
        await d.flush();
        expect(d.cellAt(p.x, p.y)?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.cellAt(p.x, p.y)?.bg).toEqual(before?.bg);
      await d.click(p);
      expect(d.state.detailFocused()).toBe(true);
      expect(d.dialog()).toBeNull();
    }
    expect(d.onOpenDetails).toHaveBeenCalledTimes(2);
  });
});

for (const mode of ["command", "path", "search"] as const) {
  test(`footer confirms trimmed ${mode} input through the actual navigation hook`, async () => {
    await withSetup(await renderFooter(), async d => {
      d.setCommandBarMode(mode);
      d.setCommandBarValue("  src/components  ");
      d.setSearchInputValue("  Alice  ");
      d.setSearchFocused(mode === "search");
      await d.flush();
      const p = d.point("enter confirm");
      const before = d.cellAt(p.x, p.y);
      await d.move(p);
      await eventually(async () => {
        await d.flush();
        expect(d.cellAt(p.x, p.y)?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.cellAt(p.x, p.y)?.bg).toEqual(before?.bg);
      await d.click(p, MouseButtons.RIGHT);
      expect(d.commandBarMode()).toBe(mode);
      expect(d.onCommandExecute).not.toHaveBeenCalled();
      expect(d.onPathExecute).not.toHaveBeenCalled();
      expect(d.onSearchExecute).not.toHaveBeenCalled();
      await d.click(p);
      expect(d.commandBarMode()).toBe("idle");
      expect(d.commandBarValue()).toBe("");
      expect(d.searchFocused()).toBe(false);
      if (mode === "command") expect(d.onCommandExecute).toHaveBeenCalledWith("src/components");
      if (mode === "path") {
        expect(d.onPathExecute).toHaveBeenCalledWith("src/components");
        expect(d.state.pathFilter()).toBe("src/components");
      }
      if (mode === "search") {
        expect(d.onSearchExecute).toHaveBeenCalledWith("Alice");
        expect(d.state.searchQuery()).toBe("Alice");
      }
      expect(d.keyResult).not.toHaveBeenCalled();
    });
  });

  test(`footer offers no repository switch while ${mode} is typed, where shift ←/→ moves in the input`, async () => {
    await withSetup(await renderFooter(), async d => {
      await d.flush();
      expect(d.frame()).toContain("switch repository");
      d.setCommandBarMode(mode);
      d.setSearchFocused(mode === "search");
      await d.flush();
      expect(d.frame()).toContain("esc cancel");
      expect(d.frame()).not.toContain("switch repository");
    });
  });

  test(`footer cancels ${mode} edits while preserving applied filters`, async () => {
    await withSetup(await renderFooter(), async d => {
      d.actions.setSearchQuery("applied query");
      d.actions.setPathFilter("applied/path");
      d.setCommandBarMode(mode);
      d.setCommandBarValue("unapplied/path");
      d.setSearchInputValue("unapplied query");
      d.setSearchFocused(mode === "search");
      await d.flush();
      await d.click("esc cancel", MouseButtons.RIGHT);
      expect(d.commandBarMode()).toBe(mode);
      await d.click("esc cancel");
      expect(d.commandBarMode()).toBe("idle");
      expect(d.commandBarValue()).toBe("");
      expect(d.searchFocused()).toBe(false);
      expect(d.state.searchQuery()).toBe("applied query");
      expect(d.state.pathFilter()).toBe("applied/path");
      expect(d.clearSearchDebounce).not.toHaveBeenCalled();
      expect(d.onCommandExecute).not.toHaveBeenCalled();
      expect(d.onPathExecute).not.toHaveBeenCalled();
      expect(d.onSearchExecute).not.toHaveBeenCalled();
    });
  });
}

for (const layout of ["compact", "normal"] as const) {
  test(`footer detail copy activation and back share keyboard routing in ${layout} layout`, async () => {
    await withSetup(await renderFooter(), async d => {
      d.setLayoutMode(layout);
      openGraphDetails(d.options);
      d.actions.setDetailCursorAction("copy");
      await d.flush();
      await d.click("enter copy", MouseButtons.RIGHT);
      expect(d.activateCurrentItem).not.toHaveBeenCalled();
      await d.click("enter copy");
      expect(d.activateCurrentItem).toHaveBeenCalledTimes(1);
      await d.key("RETURN");
      expect(d.activateCurrentItem).toHaveBeenCalledTimes(2);
      d.actions.setGraphRows([]);
      await d.flush();
      const disabledCopy = d.point("copy");
      const before = d.cellAt(disabledCopy.x, disabledCopy.y);
      await d.move(disabledCopy);
      expect(d.cellAt(disabledCopy.x, disabledCopy.y)?.fg).toEqual(before?.fg);
      await d.click(disabledCopy);
      expect(d.activateCurrentItem).toHaveBeenCalledTimes(2);
      d.actions.setDetailCursorAction(null);
      await d.flush();
      expect(d.frame()).not.toContain("enter copy");
      await d.click("esc back", MouseButtons.RIGHT);
      expect(d.state.detailFocused()).toBe(true);
      await d.click("esc back");
      expect(d.state.detailFocused()).toBe(false);
      expect(d.dialog()).toBeNull();
    });
  });
}

test("footer clear follows search, ancestry, path, and branch cascade one step at a time", async () => {
  await withSetup(await renderFooter(), async d => {
    const clear = async () => {
      await d.flush();
      await d.click("esc clear");
    };
    d.actions.setViewingBranch("feature");
    d.actions.setSearchQuery("Alice");
    d.setSearchInputValue("Alice");
    await clear();
    expect(d.state.searchQuery()).toBe("");
    expect(d.searchInputValue()).toBe("");
    expect(d.clearSearchDebounce).toHaveBeenCalledTimes(1);
    expect(d.state.viewingBranch()).toBe("feature");
    d.actions.setAncestrySet(new Set([commit.hash]));
    await clear();
    expect(d.state.ancestrySet()).toBeNull();
    expect(d.state.viewingBranch()).toBe("feature");
    d.actions.setPathFilter("src");
    d.actions.setPathMatchSet(new Set([commit.hash]));
    await clear();
    expect(d.state.pathFilter()).toBeNull();
    expect(d.state.pathMatchSet()).toBeNull();
    expect(d.state.viewingBranch()).toBe("feature");
    expect(d.loadData).not.toHaveBeenCalled();
    await clear();
    expect(d.state.viewingBranch()).toBeNull();
    expect(d.loadData).toHaveBeenCalledTimes(1);
    expect(d.frame()).not.toContain("esc clear");
  });
});

test("footer confirm respects modal routing and escape closes the modal before the underlying filter", async () => {
  await withSetup(await renderFooter(), async d => {
    d.setCommandBarMode("path");
    d.setCommandBarValue("new/path");
    d.setDialog("help");
    await d.flush();
    await d.click("enter confirm");
    await d.key("RETURN");
    expect(d.onPathExecute).not.toHaveBeenCalled();
    expect(d.commandBarMode()).toBe("path");
    d.setCommandBarMode("idle");
    d.actions.setSearchQuery("Alice");
    await d.flush();
    await d.click("esc clear", MouseButtons.RIGHT);
    expect(d.dialog()).toBe("help");
    await d.click("esc clear");
    expect(d.dialog()).toBeNull();
    expect(d.state.searchQuery()).toBe("Alice");
    await d.click("esc clear");
    expect(d.state.searchQuery()).toBe("");
  });
});

test("mouseEnabled false blocks confirm, cancel, back, and clear hover and clicks", async () => {
  await withSetup(await renderFooter(), async d => {
    const blocked = async (label: string) => {
      await d.flush();
      const p = d.point(label);
      const before = d.cellAt(p.x, p.y);
      await d.move(p);
      expect(d.cellAt(p.x, p.y)?.fg).toEqual(before?.fg);
      await d.click(p);
    };
    d.setMouseEnabled(false);
    d.setCommandBarMode("search");
    d.setSearchInputValue("Alice");
    await blocked("confirm");
    expect(d.onSearchExecute).not.toHaveBeenCalled();
    await blocked("cancel");
    expect(d.commandBarMode()).toBe("search");
    await d.key("RETURN");
    expect(d.state.searchQuery()).toBe("Alice");
    openGraphDetails(d.options);
    d.actions.setDetailCursorAction("copy");
    await blocked("copy");
    expect(d.activateCurrentItem).not.toHaveBeenCalled();
    await blocked("back");
    expect(d.state.detailFocused()).toBe(true);
    await d.key("ESCAPE");
    expect(d.state.detailFocused()).toBe(false);
    await blocked("clear");
    expect(d.state.searchQuery()).toBe("Alice");
    await d.key("ESCAPE");
    expect(d.state.searchQuery()).toBe("");
  });
});

test("footer names provider work in every view; generic loading only covers work without a label", async () => {
  await withSetup(await renderFooter(160), async d => {
    const [scanning, setScanning] = createSignal<string | null>("scanning");
    d.state.providers.register({ id: "snyk", displayName: "Snyk", isAvailable: () => true, activity: scanning });
    d.state.providers.register({ id: "openshift", displayName: "OpenShift", isAvailable: () => true });
    await d.flush();
    expect(d.frame()).toContain("Snyk scanning");
    d.actions.setActiveProviderView("snyk");
    d.actions.setProviderStatus("snyk", { kind: "loading" });
    await d.flush();
    expect(d.frame()).toContain("Snyk scanning");
    expect(d.frame()).not.toContain("loading");
    d.state.providers.register({
      id: "jenkins",
      displayName: "Jenkins",
      isAvailable: () => true,
      activity: () => "syncing",
    });
    d.actions.setActiveProviderView("openshift");
    d.actions.setProviderStatus("openshift", { kind: "loading" });
    await d.flush();
    expect(d.frame()).toContain("loading · Jenkins syncing · Snyk scanning");
    setScanning(null);
    await d.flush();
    expect(d.frame()).not.toContain("Snyk scanning");
  });
});

test("footer names Git's own work; reading commit details only spins", async () => {
  await withSetup(await renderFooter(), async d => {
    const label = () => d.rows().find(line => /⣾|⣽|⣻|⢿|⡿|⠿|⣯|⣷/.test(line)) ?? "";
    d.actions.setFetching(true);
    await d.flush();
    expect(label()).toContain("Git fetching");
    d.actions.setFetching(true, true);
    await d.flush();
    expect(label()).toContain("Git reading log");
    d.actions.setFetching(false);
    d.actions.setLoading(true);
    await d.flush();
    expect(label()).toContain("Git reading log");
    d.actions.setLoading(false);
    d.actions.setDetailLoading(true);
    await d.flush();
    expect(label()).not.toBe("");
    expect(label()).not.toMatch(/Git|loading/);
    d.actions.setDetailLoading(false);
    d.actions.setFetching(true);
    d.state.providers.register({
      id: "snyk",
      displayName: "Snyk",
      isAvailable: () => true,
      activity: () => "scanning",
    });
    await d.flush();
    expect(label()).toContain("Git fetching · Snyk scanning");
  });
});

test("footer says which CI provider is fetching, and long labels truncate before the key hints", async () => {
  await withSetup(await renderFooter(), async d => {
    const [github, setGithub] = createSignal<string | null>("fetching");
    d.state.providers.register({
      id: "github-actions",
      displayName: "GitHub",
      isAvailable: () => true,
      activity: github,
    });
    for (const [id, displayName, act] of [
      ["jenkins", "Jenkins", "fetching"],
      ["openshift", "OpenShift", "fetching"],
      ["snyk", "Snyk", "scanning"],
    ] as const) {
      d.state.providers.register({ id, displayName, isAvailable: () => true, activity: () => act });
    }
    d.actions.setFetching(true);
    await d.flush();
    expect(d.line("navigate")).toMatch(/Git fetching · GitH[^·]*… tab GitHub/);
    expect(d.line("navigate")).toContain("↑/↓ navigate");
    expect(d.line("navigate")).toContain("shift ←/→ switch repository");
    setGithub(null);
    d.actions.setFetching(false);
    await d.flush();
    expect(d.line("navigate")).toContain("Jenkins fetching · O");
    expect(d.line("navigate")).not.toContain("GitHub fetching");
  });
});

test("a wide footer shows every provider's activity in full", async () => {
  await withSetup(await renderFooter(180), async d => {
    d.state.providers.register({
      id: "github-actions",
      displayName: "GitHub",
      isAvailable: () => true,
      activity: () => "fetching",
    });
    d.state.providers.register({
      id: "snyk",
      displayName: "Snyk",
      isAvailable: () => true,
      activity: () => "scanning",
    });
    d.actions.setFetching(true);
    await d.flush();
    expect(d.frame()).toContain("Git fetching · GitHub fetching · Snyk scanning");
    expect(d.frame()).not.toContain("…");
  });
});

test("a narrow footer leaves out whole hints, least needed first, instead of cutting one", async () => {
  await withSetup(await renderFooter(70), async d => {
    d.state.providers.register({ id: "github-actions", displayName: "GitHub", isAvailable: () => true });
    d.actions.setSearchQuery("fix");
    await d.flush();
    const line = d.line("navigate");
    expect(line).toMatch(/↑\/↓ navigate\s*$/);
    expect(line).toContain("esc clear");
    expect(line).toContain("enter details");
    expect(line).not.toContain("switch repository");
  });
});

test("on the dashboard, a click on r refresh does what r does: the refresh it is given", async () => {
  const app = createAppState();
  app.actions.setActiveProviderView("dashboard");
  app.actions.setLoading(false);
  const refresh = mock(() => {});
  const dashboard = {
    rows: () => [],
    cursor: () => -1,
    selected: () => null,
    reload: mock(async () => {}),
    loading: () => false,
  } as unknown as DashboardState;
  const setup = await testRender(
    () => (
      <AppStateContext.Provider value={app}>
        <ThemeContext.Provider value={createThemeState()}>
          <Footer commandBarMode={() => "idle"} dashboard={dashboard} onDashboardRefresh={refresh} />
        </ThemeContext.Provider>
      </AppStateContext.Provider>
    ),
    { width: 100, height: 3, useMouse: true },
  );
  await withSetup(setup, async s => {
    await s.renderOnce();
    await s.renderOnce();
    const lines = s.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("refresh"));
    expect(y).toBeGreaterThanOrEqual(0);
    await s.mockMouse.click(lines[y]?.indexOf("r refresh") ?? 0, y, MouseButtons.LEFT);
    await s.renderOnce();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

test("short work never shows: the spinner and label appear once something has been busy for half a second", async () => {
  const app = createAppState();
  app.actions.setLoading(false);
  const setup = await testRender(
    () => (
      <AppStateContext.Provider value={app}>
        <ThemeContext.Provider value={createThemeState()}>
          <Footer commandBarMode={() => "idle"} busyDelayMs={200} />
        </ThemeContext.Provider>
      </AppStateContext.Provider>
    ),
    { width: 100, height: 3 },
  );
  await withSetup(setup, async s => {
    const footer = () => s.captureCharFrame().split("\n")[0] ?? "";
    await s.renderOnce();
    app.actions.setFetching(true);
    await pause(50);
    await s.renderOnce();
    expect(footer()).not.toContain("fetching");
    app.actions.setFetching(false);
    await pause(250);
    await s.renderOnce();
    expect(footer()).not.toContain("fetching");
    app.actions.setFetching(true);
    await eventually(async () => {
      await s.renderOnce();
      expect(footer()).toContain("Git fetching");
    });
    app.actions.setFetching(false);
    await s.renderOnce();
    expect(footer()).not.toContain("fetching");
  });
});
