import { expect, mock, test } from "bun:test";
import { InputRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal } from "solid-js";
import { makeNavRef, makeSnykFinding, makeSnykScan } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import type { CommandBarMode, DialogId } from "../../app/ui-state";
import { createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { useKeyboardNavigation } from "../../hooks/use-keyboard-navigation";
import { filterSnykFindings, SnykFilterRow, useSnykFilter } from "./filter";

test("finding filter matches package/version, title, CVE, ID, fix kind, manifest, via, and exact name@version", () => {
  const f1 = makeSnykFinding({
    id: "SNYK-FIXTURE-42",
    dependency: "@fixture/package",
    installedVersion: "1.2.3",
    title: "Resource allocation",
    cves: ["CVE-2026-12345"],
    fixedVersion: null,
    targetFile: "yarn.lock",
  });
  for (const q of ["PACKAGE", "@fixture/package@1.2.3", "allocation", "cve-2026-12345", "snyk-fixture-42", "  "])
    expect(filterSnykFindings([f1], q)).toEqual([f1]);
  expect(filterSnykFindings([f1], "no-match")).toEqual([]);
  expect(f1.dependency).toBe("@fixture/package");

  const f2 = makeSnykFinding({
    id: "SNYK-1",
    title: "Bypass",
    dependency: "core",
    installedVersion: "1.0.0",
    fixedVersion: "1.0.1",
    targetFile: "worker/pom.xml",
    dependencyType: "transitive",
    dependencyPath: ["starter-web@3.4.1", "core@1.0.0"],
  });
  for (const q of ["override", "worker/pom", "starter-web"]) expect(filterSnykFindings([f2], q)).toHaveLength(1);
  expect(filterSnykFindings([f2], "upgrade")).toHaveLength(0);

  const findings = [
    makeSnykFinding({
      id: "OWN",
      dependency: "x",
      installedVersion: "1.0.2",
      fixedVersion: null,
      dependencyType: "direct",
    }),
    makeSnykFinding({ id: "LONGER", dependency: "x", installedVersion: "1.0.21", fixedVersion: null }),
    makeSnykFinding({
      id: "THROUGH",
      dependency: "y",
      installedVersion: "2.0.0",
      fixedVersion: null,
      dependencyType: "transitive",
      dependencyPath: ["x@1.0.2", "y@2.0.0"],
    }),
  ];
  expect(filterSnykFindings(findings, " X@1.0.2 ").map(f => f.id)).toEqual(["OWN"]);
  expect(filterSnykFindings(findings, "x@1.0").map(f => f.id)).toEqual([]);
  expect(filterSnykFindings(findings, "x").map(f => f.id)).toEqual(["OWN", "LONGER", "THROUGH"]);
});

test("filter input keeps its identity and geometry, with repository-path hover/focus styling", async () => {
  const theme = createThemeState();
  const [selected, setSelected] = createSignal(false);
  const [enabled, setEnabled] = createSignal(true);
  const [query, setQuery] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  const start = mock(() => setEditing(true));
  const filter = {
    query,
    setQuery,
    editing,
    start,
    stop: () => setEditing(false),
    reset: () => {
      setEditing(false);
      setQuery("");
    },
    suppressAutoEdit: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={70}>
          <SnykFilterRow filter={filter} selected={selected()} mouseEnabled={enabled()} />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 70, height: 5, useMouse: true, enableMouseMovement: true },
  );
  const s = screenHelpers(setup);
  try {
    await s.flush();
    const original = s.findNode(InputRenderable);
    const geometry = [original.x, original.y, original.width, original.height];
    expect(original.focused).toBe(false);
    await s.move({ x: 12, y: 0 });
    expect(s.cellAt(1, 0)?.bg).toEqual(rgba(theme.theme().backgroundElement));
    expect(s.cellAt(12, 0)?.bg).toEqual(rgba(theme.theme().backgroundElement));
    expect(start).not.toHaveBeenCalled();
    await s.click({ x: 12, y: 0 }, MouseButtons.RIGHT);
    expect(editing()).toBe(false);
    expect(original.focused).toBe(false);
    await s.move({ x: 1, y: 3 });
    expect(s.cellAt(1, 0)?.bg).toEqual(rgba(theme.theme().background));
    setSelected(true);
    await s.flush();
    expect(s.cellAt(1, 0)?.fg).toEqual(rgba(theme.theme().foregroundMuted));
    await s.click({ x: 12, y: 0 }, MouseButtons.LEFT);
    expect(s.findNode(InputRenderable)).toBe(original);
    expect(original.focused).toBe(true);
    expect([original.x, original.y, original.width, original.height]).toEqual(geometry);
    expect(s.cellAt(1, 0)?.bg).toEqual(rgba(theme.theme().backgroundElement));
    await s.type("stable");
    expect(query()).toBe("stable");
    filter.stop();
    setSelected(false);
    setEnabled(false);
    await s.flush();
    await s.move({ x: 12, y: 0 });
    await s.click({ x: 12, y: 0 }, MouseButtons.LEFT);
    expect(s.findNode(InputRenderable)).toBe(original);
    expect(original.focused).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(s.cellAt(1, 0)?.bg).toEqual(rgba(theme.theme().background));
    expect(original.backgroundColor).toEqual(rgba(theme.theme().background));
  } finally {
    setup.renderer.clearSelection();
    await s.flush();
    await setup.dispose();
  }
});

test("native filter typing owns app shortcuts; Escape and navigation release editing", async () => {
  const [dialog, setDialog] = createSignal<DialogId>(null);
  const [mode, setMode] = createSignal<CommandBarMode>("idle");
  const [searchFocused, setSearchFocused] = createSignal(false);
  const [search, setSearch] = createSignal("");
  const [command, setCommand] = createSignal("");
  const commands = mock((_c: string) => {});
  const nav = makeNavRef({ itemCount: 3 });
  let app!: ReturnType<typeof createAppState>;
  let filter!: ReturnType<typeof useSnykFilter>;
  const setup = await testRender(
    () => {
      app = createAppState();
      app.actions.setDetailFocused(true);
      app.actions.setActiveProviderView("snyk");
      app.actions.setDetailActiveTab("snyk-deps");
      useKeyboardNavigation({
        ...app,
        dialog,
        setDialog,
        layoutMode: () => "normal",
        searchFocused,
        setSearchFocused,
        searchInputValue: search,
        setSearchInputValue: setSearch,
        clearSearchDebounce: () => {},
        getDetailScrollboxRef: () => undefined,
        detailNavRef: nav,
        loadData: () => {},
        loadMoreData: () => {},
        handleFetch: () => {},
        commandBarMode: mode,
        setCommandBarMode: setMode,
        commandBarValue: command,
        setCommandBarValue: setCommand,
        onCommandExecute: commands,
        onPathExecute: () => {},
        onSearchExecute: () => {},
        onClearAncestry: () => {},
      });
      filter = useSnykFilter({
        scan: makeSnykScan({ sha: "a".repeat(40), findings: [] }),
        onScan: () => {},
        navRef: nav,
        detailCursorIndex: app.state.detailCursorIndex,
        detailFocused: app.state.detailFocused,
        setDetailCursorAction: app.actions.setDetailCursorAction,
        setDetailCursorIndex: app.actions.setDetailCursorIndex,
      });
      nav.activateCurrentItem = () => {
        filter.start();
        return false;
      };
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <box width={70}>
            <SnykFilterRow
              filter={filter}
              selected={app.state.detailCursorIndex() === 1}
              mouseEnabled={dialog() == null}
            />
          </box>
        </ThemeContext.Provider>
      );
    },
    { width: 70, height: 8, kittyKeyboard: true },
  );
  const s = screenHelpers(setup);
  await withSetup(setup, async () => {
    await s.flush();
    app.actions.setDetailCursorIndex(1);
    await s.flush();
    expect(filter.editing()).toBe(true);
    await s.type("qmfjk:/");
    expect(filter.query()).toBe("qmfjk:/");
    expect(commands).not.toHaveBeenCalled();
    expect(mode()).toBe("idle");
    expect(app.state.detailCursorIndex()).toBe(1);
    setDialog("help");
    await s.flush();
    await s.type("x");
    expect(filter.query()).toBe("qmfjk:/");
    setDialog(null);
    await s.flush();
    await s.key("ESCAPE");
    expect(filter.editing()).toBe(false);
    expect(filter.query()).toBe("qmfjk:/");
    expect(app.state.detailFocused()).toBe(true);
    await s.key("ESCAPE");
    expect(filter.query()).toBe("");
    filter.start();
    await s.flush();
    await s.key("ARROW_DOWN");
    expect(filter.editing()).toBe(false);
    expect(app.state.detailCursorIndex()).toBe(2);
    if (nav.scrollTimer) clearTimeout(nav.scrollTimer);
  });
  expect(nav.handleFilterKey).toBeUndefined();
});
