import { expect, mock, spyOn, test } from "bun:test";
import { InputRenderable, type Renderable, TextAttributes, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { useKeyboard } from "@opentui/solid";
import { batch, createSignal, Show } from "solid-js";
import { UNCOMMITTED_HASH } from "../../../core/git/types";
import { SNYK_DEPENDENCIES_COPY } from "../../../core/snyk/copies";
import type { SnykDependencyGraph, SnykDependencyProjectResult, SnykScanResult } from "../../../core/snyk/types";
import { makeNavRef, makeSnykDepProject, makeSnykFinding, makeSnykScan } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { descendants, MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { handleDetailKey } from "../../hooks/handle-detail-keys";
import * as clipboard from "../../hooks/use-clipboard";
import { SnykDependenciesTab } from "./deps-tab";

const graphFixture = (): SnykDependencyGraph =>
  makeSnykDepProject(
    [
      { id: "root-pkg", name: "fixture-app" },
      { id: "parent-pkg", name: "parent" },
      { id: "dev-pkg", name: "dev-only", version: "2.0.0" },
      { id: "unknown-pkg", name: "mystery", version: "3.0.0" },
      { id: "shared-pkg", name: "@fixture/shared", version: "4.0.0" },
      { id: "leaf-pkg", name: "leaf", version: "5.0.0" },
    ],
    [
      { nodeId: "root", pkgId: "root-pkg", deps: ["parent", "dev", "unknown"], scope: "unknown" },
      { nodeId: "parent", pkgId: "parent-pkg", deps: ["shared", "parent"] },
      { nodeId: "dev", pkgId: "dev-pkg", deps: ["shared:pruned"], scope: "dev" },
      { nodeId: "unknown", pkgId: "unknown-pkg", scope: "unknown" },
      { nodeId: "shared", pkgId: "shared-pkg", deps: ["leaf"] },
      { nodeId: "shared:pruned", pkgId: "shared-pkg", scope: "dev", referenceNodeId: "shared" },
      { nodeId: "leaf", pkgId: "leaf-pkg", scope: "unknown" },
    ],
    { targetFile: "web/package.json", packageManager: "yarn" },
  ).graphs[0];

const scanFixture = (): SnykScanResult =>
  makeSnykScan({
    sha: "a".repeat(40),
    scannedAt: "2026-10-19T12:00:00Z",
    findings: [],
    dependencyProjects: [
      { targetFile: "web/bun.lock", packageManager: "bun", status: "scanned", graphs: [graphFixture()], reason: null },
    ],
  });

async function renderDependencies(initial: SnykScanResult | null = scanFixture(), width = 110, mouseEnabled = true) {
  const theme = createThemeState();
  const navRef = makeNavRef();
  const copy = mock((_text: string, _id: string) => {});
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  const [scan, setScan] = createSignal(initial);
  const [loading, setLoading] = createSignal(false);
  const [modal, setModal] = createSignal(false);
  const [mounted, setMounted] = createSignal(true);
  const onScan = mock(() => {});
  const onShowVulnerabilities = mock((_query: string) => {});
  let app!: ReturnType<typeof createAppState>;
  const onMouseFocus = mock(() => app.actions.setDetailFocused(true));
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setDetailFocused(true);
      useKeyboard(event => {
        if (modal()) return;
        handleDetailKey(event, {
          ...app,
          dialog: () => "detail",
          getDetailScrollboxRef: () => undefined,
          detailNavRef: navRef,
        });
      });
      return (
        <ThemeContext.Provider value={theme}>
          <box width={width} flexDirection="column">
            <Show when={mounted()}>
              <SnykDependenciesTab
                scan={scan()}
                onScan={onScan}
                loading={loading()}
                contentWidth={width}
                mouseEnabled={mouseEnabled && !modal()}
                onMouseFocus={onMouseFocus}
                navRef={navRef}
                detailCursorIndex={app.state.detailCursorIndex}
                detailFocused={app.state.detailFocused}
                setDetailCursorIndex={app.actions.setDetailCursorIndex}
                setDetailCursorAction={app.actions.setDetailCursorAction}
                setDetailCursorShortcut={app.actions.setDetailCursorShortcut}
                onShowVulnerabilities={onShowVulnerabilities}
              />
            </Show>
          </box>
        </ThemeContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, width, height: 80 },
  );
  const s = screenHelpers(setup, 20);
  const input = () => descendants(setup.renderer.root).find((n): n is InputRenderable => n instanceof InputRenderable);
  const index = (label: string) => {
    const result = navRef.itemRefs.indexOf((label === "filter" ? input()?.parent : s.text(label).parent) as Renderable);
    expect(result).toBeGreaterThanOrEqual(0);
    return result;
  };
  const point = (label: string) => {
    if (label === "filter") {
      const row = navRef.itemRefs[4];
      if (!row) throw new Error("Filter row missing.");
      return { x: row.x + 1, y: row.screenY };
    }
    return s.point(label);
  };
  const click = async (
    label: string,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    await s.click(point(label), button);
  };
  const dispose = async () => {
    if (navRef.scrollTimer) clearTimeout(navRef.scrollTimer);
    try {
      await setup.dispose();
    } finally {
      clipboardSpy.mockRestore();
    }
  };
  try {
    await s.flush();
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    ...setup,
    ...app,
    ...s,
    point,
    click,
    index,
    input,
    navRef,
    theme: theme.theme(),
    scan,
    setScan,
    setLoading,
    setModal,
    setMounted,
    onScan,
    onShowVulnerabilities,
    onMouseFocus,
    dispose,
    copy,
  };
}

test("dependency browser has an inline filter, folded file root, right-aligned dev flags and central navigation", async () => {
  await withSetup(await renderDependencies(), async d => {
    const lines = d.rows();
    const scanLine = d.lineIndex("Rescan commit");
    expect(lines[scanLine + 1]).toMatch(/^Copy dependencies as JSON\s*$/);
    expect(lines[scanLine + 2].trim()).toBe("");
    expect(lines[scanLine + 3]).toMatch(/^Group by\s+\[tree\]\s*$/);
    expect(lines[scanLine + 4]).toMatch(/^Scope\s+\[all\]\s*$/);
    expect(lines[scanLine + 5]).toContain("Enter dependency filter…");
    for (const absent of [
      "Filter:",
      "supported projects scanned",
      "Snapshot:",
      "2026-10-19",
      "dev/test",
      "[prod]",
      "[unknown]",
      "@fixture/shared",
    ])
      expect(d.frame()).not.toContain(absent);
    for (const present of ["web/bun.lock (converted)", "parent@1.0.0", "mystery@3.0.0", "├", "└"])
      expect(d.frame()).toContain(present);
    const devLabel = d.text("dev-only@2.0.0");
    expect(devLabel.plainText).toBe("dev-only@2.0.0");
    const devFlag = devLabel.parent?.getChildren().find(n => n instanceof TextRenderable && n.plainText === " dev");
    expect(devFlag).toBeDefined();
    expect((devFlag?.x ?? 0) + (devFlag?.width ?? 0)).toBe(110);
    expect(devFlag?.x).toBeGreaterThanOrEqual(devLabel.x + devLabel.width);
    expect(d.captureSpans().lines[d.point("dev-only@2.0.0").y]?.spans.find(s => s.text.trim() === "dev")?.fg).toEqual(
      rgba(d.theme.foregroundMuted),
    );
    expect(d.navRef.itemCount).toBe(9);
    expect(d.navRef.itemRefs).toHaveLength(9);
    expect(d.navRef.itemRefs.every(ref => ref?.getChildren().length > 0)).toBe(true);
    expect(d.index("filter")).toBe(4);
    expect(d.index("web/bun.lock")).toBe(5);
    expect(d.index("parent@1.0.0")).toBe(6);
    expect(d.input()?.focused).toBe(false);
    expect(d.state.detailCursorAction()).toBe("rescan");
    for (const [idx, action] of [
      [1, "copy"],
      [2, "switch"],
      [3, "switch"],
    ] as const) {
      await d.key("ARROW_DOWN");
      expect(d.state.detailCursorIndex()).toBe(idx);
      expect(d.state.detailCursorAction()).toBe(action);
    }
    await d.key("ARROW_DOWN");
    expect(d.state.detailCursorIndex()).toBe(4);
    expect(d.state.detailCursorAction()).toBe("done");
    expect(d.input()?.focused).toBe(true);
    await d.key("RETURN");
    expect(d.input()?.focused).toBe(false);
    expect(d.state.detailCursorAction()).toBe("filter");
    await d.key("RETURN");
    expect(d.input()?.focused).toBe(true);
    expect(d.state.detailCursorAction()).toBe("done");
    await d.key("ESCAPE");
    expect(d.input()?.focused).toBe(false);
    expect(d.state.detailCursorAction()).toBe("filter");
    await d.key("ARROW_DOWN");
    expect(d.state.detailCursorIndex()).toBe(5);
    expect(d.state.detailCursorAction()).toBe("collapse");
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(6);
    expect(d.frame()).not.toContain("parent@1.0.0");
    expect(d.frame()).not.toContain("\nscanned");
    expect(d.state.detailCursorAction()).toBe("expand");
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(9);
    await d.key("ARROW_UP");
    expect(d.state.detailCursorIndex()).toBe(4);
    expect(d.input()?.focused).toBe(true);
    await d.key("ARROW_DOWN");
    expect(d.state.detailCursorIndex()).toBe(5);
    await d.keys("ARROW_DOWN", "RETURN");
    expect(d.navRef.itemCount).toBe(11);
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(9);
    const leafIndex = d.index("mystery@3.0.0");
    d.actions.setDetailCursorIndex(leafIndex);
    await d.flush();
    expect(d.state.detailCursorAction()).toBe("copy");
    await d.key("RETURN");
    expect(d.copy).toHaveBeenLastCalledWith("mystery@3.0.0", expect.any(String));
    expect(d.navRef.itemCount).toBe(9);
    expect(d.onScan).not.toHaveBeenCalled();
    await d.key("ARROW_UP");
    expect(d.state.detailCursorIndex()).toBe(leafIndex - 1);
  });
});

test("left-click focuses rows; hover, right-click and modal ownership do not activate them", async () => {
  await withSetup(await renderDependencies(), async d => {
    d.actions.setDetailFocused(false);
    await d.flush();
    const p = d.point("parent@1.0.0");
    await d.move(p);
    // The hover shows: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.cellAt(p.x, p.y)?.bg).toEqual(rgba(d.theme.backgroundElement));
    });
    expect(d.text("parent@1.0.0").selectable).toBe(true);
    await d.click("parent@1.0.0", MouseButtons.RIGHT);
    expect(d.navRef.itemCount).toBe(9);
    expect(d.onMouseFocus).not.toHaveBeenCalled();
    expect(d.state.detailFocused()).toBe(false);
    await d.click("parent@1.0.0");
    expect(d.onMouseFocus).toHaveBeenCalledTimes(1);
    expect(d.state.detailFocused()).toBe(true);
    expect(d.state.detailCursorIndex()).toBe(d.index("parent@1.0.0"));
    expect(d.frame()).toContain("@fixture/shared@4.0.0");
    const count = d.navRef.itemCount;
    const cursor = d.state.detailCursorIndex();
    d.setModal(true);
    await d.flush();
    expect(d.text("parent@1.0.0").selectable).toBe(true);
    await d.click("parent@1.0.0");
    await d.click("Rescan commit");
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(count);
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.onMouseFocus).toHaveBeenCalledTimes(1);
    expect(d.onScan).not.toHaveBeenCalled();
  });
});

test("mouse actions are opt-in and a busy Scan row is inert without blocking cached tree inspection", async () => {
  await withSetup(await renderDependencies(scanFixture(), 110, false), async sidebar => {
    expect(sidebar.text("parent@1.0.0").selectable).toBe(true);
    await sidebar.click("parent@1.0.0");
    await sidebar.click("Rescan commit");
    expect(sidebar.navRef.itemCount).toBe(9);
    expect(sidebar.state.detailCursorIndex()).toBe(0);
    expect(sidebar.onMouseFocus).not.toHaveBeenCalled();
    expect(sidebar.onScan).not.toHaveBeenCalled();
  });
  await withSetup(await renderDependencies(), async d => {
    d.actions.setDetailCursorIndex(d.index("parent@1.0.0"));
    d.setLoading(true);
    await d.flush();
    const cursor = d.state.detailCursorIndex();
    await d.click("Rescan commit");
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.onMouseFocus).not.toHaveBeenCalled();
    d.actions.setDetailCursorIndex(0);
    await d.flush();
    expect(d.state.detailCursorAction()).toBeNull();
    await d.key("RETURN");
    expect(d.onScan).not.toHaveBeenCalled();
    await d.click("parent@1.0.0");
    expect(d.frame()).toContain("@fixture/shared@4.0.0");
    expect(d.state.detailCursorAction()).toBe("collapse");
    d.setLoading(false);
    await d.click("Rescan commit", MouseButtons.RIGHT);
    expect(d.onScan).not.toHaveBeenCalled();
    await d.click("Rescan commit");
    expect(d.onScan).toHaveBeenCalledTimes(1);
    expect(d.state.detailCursorAction()).toBe("rescan");
  });
});

test("live filtering expands ancestors, preserves native typing and reports incomplete no-match coverage", async () => {
  const scan = scanFixture();
  const partial = graphFixture();
  partial.packageManager = "pnpm";
  partial.targetFile = "broken/package.json";
  partial.packages[0].name = "partial-app";
  const empty = graphFixture();
  empty.targetFile = "empty/package.json";
  empty.packages = empty.packages.slice(0, 1);
  empty.nodes = [{ ...empty.nodes[0], deps: [] }];
  const extra: SnykDependencyProjectResult[] = [
    {
      targetFile: "broken/pnpm-lock.yaml",
      packageManager: "pnpm",
      status: "failed",
      graphs: [partial],
      reason: "Graph extraction incomplete",
    },
    {
      targetFile: "skipped/yarn.lock",
      packageManager: "yarn",
      status: "skipped",
      graphs: [],
      reason: "Unsupported lockfile format",
    },
    { targetFile: "empty/yarn.lock", packageManager: "yarn", status: "scanned", graphs: [empty], reason: null },
  ];
  scan.dependencyProjects.push(...extra);
  await withSetup(await renderDependencies(scan), async d => {
    expect(d.frame()).not.toContain("supported projects scanned");
    expect(d.text("broken/pnpm-lock.yaml").plainText).toContain("incomplete");
    expect(d.frame()).not.toContain("Graph extraction incomplete");
    await d.click("broken/pnpm-lock.yaml");
    expect(d.state.detailCursorAction()).toBe("expand");
    expect(d.text("broken/pnpm-lock.yaml").plainText).toContain("incomplete");
    await d.click("skipped/yarn.lock");
    expect(d.frame()).not.toContain("No supported dependency project.");
    expect(d.frame()).not.toContain("No dependencies");
    await d.click("filter");
    await d.type("leaf");
    const input = d.input();
    expect(input?.focused).toBe(true);
    expect(input?.value).toBe("leaf");
    expect(input?.cursorOffset).toBe(4);
    expect(d.state.detailCursorIndex()).toBe(4);
    for (const s of ["parent@1.0.0", "@fixture/shared@4.0.0", "leaf@5.0.0"]) expect(d.frame()).toContain(s);
    expect(d.frame()).not.toContain("mystery@3.0.0");
    await d.key("ARROW_LEFT");
    await d.type("x");
    expect(d.input()).toBe(input);
    expect(input?.value).toBe("leaxf");
    expect(input?.cursorOffset).toBe(4);
    expect(d.frame()).not.toContain("No matching dependencies");
    expect(d.frame()).toMatch(/0\/\d+/);
    await d.key("ESCAPE");
    expect(d.input()?.focused).toBe(false);
    expect(d.state.detailCursorIndex()).toBe(4);
    expect(d.frame()).toContain("leaxf");
    await d.key("RETURN");
    expect(d.input()?.value).toBe("leaxf");
    await d.key("RETURN");
    expect(d.input()?.focused).toBe(false);
    await d.key("ESCAPE");
    expect(d.frame()).not.toContain("No matching dependencies");
    await d.click("filter");
    const tab = d.state.detailActiveTab();
    await d.type("qmfjk:/@.-");
    expect(d.input()?.value).toBe("qmfjk:/@.-");
    expect(d.input()?.cursorOffset).toBe(10);
    expect(d.state.detailCursorIndex()).toBe(4);
    expect(d.state.detailActiveTab()).toBe(tab);
    expect(d.onScan).not.toHaveBeenCalled();
    await d.keys("ESCAPE", "ESCAPE");
    await d.click("filter");
    await d.type("leaf");
    await d.click("web/bun.lock");
    expect(d.input()?.focused).toBe(false);
    expect(d.state.detailCursorIndex()).toBe(5);
    expect(d.state.detailCursorAction()).toBe("expand");
  });
});

test("references expand canonical children with their own dev flag, cycles stop, and selected paths wrap", async () => {
  await withSetup(await renderDependencies(), async d => {
    const marked = (label: string, marker: string) => {
      const row = d.navRef.itemRefs.find(
        ref =>
          ref?.getChildren().some(n => n instanceof TextRenderable && n.plainText === label) &&
          ref.getChildren().some(n => n instanceof TextRenderable && n.plainText === ` ${marker}`),
      );
      if (!row) throw new Error(`Missing ${marker} row: ${label}`);
      return row;
    };
    await d.click("parent@1.0.0");
    expect(d.frame()).not.toContain("↩");
    expect(d.frame()).toMatch(/parent@1\.0\.0\s+circular\s*$/m);
    const circular = marked("parent@1.0.0", "circular");
    const word = circular.getChildren().find(n => n instanceof TextRenderable && n.plainText === " circular");
    expect((word?.x ?? 0) + (word?.width ?? 0)).toBe(110);
    expect(d.captureSpans().lines[circular.screenY]?.spans.find(s => s.text.trim() === "circular")?.fg).toEqual(
      rgba(d.theme.foregroundMuted),
    );
    await d.click("dev-only@2.0.0");
    expect(d.frame()).not.toContain("↪");
    const reference = marked("@fixture/shared@4.0.0", "repeated");
    expect(reference.getChildren().some(n => n instanceof TextRenderable && n.plainText === " dev")).toBe(true);
    expect(d.frame()).toMatch(/@fixture\/shared@4\.0\.0\s+repeated dev\s*$/m);
    d.actions.setDetailCursorIndex(d.navRef.itemRefs.indexOf(reference));
    await d.flush();
    expect(d.state.detailCursorAction()).toBe("expand");
    const beforeReference = d.navRef.itemCount;
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(beforeReference + 1);
    expect(d.frame()).toContain("leaf@5.0.0");
    d.actions.setDetailCursorIndex(d.navRef.itemRefs.indexOf(marked("parent@1.0.0", "circular")));
    await d.flush();
    const count = d.navRef.itemCount;
    expect(d.state.detailCursorAction()).toBe("copy");
    d.navRef.activateCurrentItem();
    await d.flush();
    expect(d.navRef.itemCount).toBe(count);
    expect(d.frame()).not.toContain("Path:");
  });
  const scan = scanFixture();
  const longName = "@fixture/a-very-long-transitive-dependency";
  scan.dependencyProjects[0].graphs[0].packages[5].name = longName;
  await withSetup(await renderDependencies(scan, 20), async narrow => {
    // Narrow, the nested name is cut with …: found by what is left of it.
    for (const label of ["parent@1.0.0", "@fixture/sh"]) {
      narrow.actions.setDetailCursorIndex(narrow.index(label));
      narrow.navRef.activateCurrentItem();
      await narrow.flush();
    }
    narrow.actions.setDetailCursorIndex(narrow.index("@fixture/a"));
    await narrow.flush();
    expect(narrow.frame()).not.toContain("Path:");
    const visible = narrow.text("@fixture/a").plainText;
    // At rest at its start, the selected name ends in … where it is cut, as any cut text.
    expect(visible.endsWith("…")).toBe(true);
    expect(`${longName}@5.0.0`.startsWith(visible.slice(0, -1))).toBe(true);
    expect(visible.length).toBeLessThan(`${longName}@5.0.0`.length);
    expect(narrow.frame()).not.toContain("\uFFFD");
    expect(narrow.state.detailCursorAction()).toBe("copy");
  });
});

test("collapse clamps cursors, scan identity resets filter/expansion to Scan, and cleanup respects nav ownership", async () => {
  await withSetup(await renderDependencies(), async d => {
    await d.click("parent@1.0.0");
    const parentIndex = d.index("parent@1.0.0");
    const oldLast = d.navRef.itemCount - 1;
    batch(() => {
      d.actions.setDetailCursorIndex(parentIndex);
      d.navRef.activateCurrentItem();
      d.actions.setDetailCursorIndex(oldLast);
    });
    await d.flush();
    expect(d.state.detailCursorIndex()).toBeLessThan(d.navRef.itemCount);
    expect(d.navRef.itemRefs).toHaveLength(d.navRef.itemCount);
    expect(d.navRef.itemRefs.every(ref => ref?.parent)).toBe(true);
    await d.click("parent@1.0.0");
    let snapshot = d.scan();
    if (!snapshot) throw new Error("Fixture scan missing.");
    d.setScan({ ...snapshot });
    await d.flush();
    expect(d.frame()).toContain("@fixture/shared@4.0.0");
    expect(d.state.detailCursorIndex()).toBe(d.index("parent@1.0.0"));
    for (const change of [{ scannedAt: "2026-10-19T13:00:00Z" }, { sha: "b".repeat(40) }]) {
      snapshot = { ...snapshot, ...change };
      d.setScan(snapshot);
      await d.flush();
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.navRef.itemCount).toBe(9);
      expect(d.frame()).not.toContain("@fixture/shared@4.0.0");
      await d.click("parent@1.0.0");
    }
    await d.click("filter");
    await d.type("leaf");
    d.setScan({ ...snapshot });
    await d.flush();
    expect(d.input()?.value).toBe("leaf");
    expect(d.state.detailCursorIndex()).toBe(4);
    d.setScan({ ...snapshot, scannedAt: "2026-10-19T14:00:00Z" });
    await d.flush();
    expect(d.input()?.focused).toBe(false);
    expect(d.frame()).toContain("Enter dependency filter…");
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.state.detailCursorAction()).toBe("rescan");
    expect(d.navRef.itemCount).toBe(9);
    expect(d.frame()).not.toContain("@fixture/shared@4.0.0");
    const oldActivate = d.navRef.activateCurrentItem;
    d.setMounted(false);
    await d.flush();
    expect(d.navRef.itemCount).toBe(0);
    expect(d.navRef.itemRefs).toHaveLength(0);
    expect(d.navRef.handleFilterKey).toBeUndefined();
    expect(d.state.detailCursorAction()).toBeNull();
    d.actions.setDetailCursorIndex(0);
    expect(oldActivate()).toBe(false);
    expect(d.onScan).not.toHaveBeenCalled();
    d.setMounted(true);
    await d.flush();
    const newerActivate = () => true;
    const newerFilterKey = () => true;
    const newerRefs = [d.navRef.itemRefs[0]];
    Object.assign(d.navRef, {
      activateCurrentItem: newerActivate,
      handleFilterKey: newerFilterKey,
      itemRefs: newerRefs,
      itemCount: 1,
    });
    d.actions.setDetailCursorAction("new owner");
    d.setMounted(false);
    await d.flush();
    expect(d.navRef.activateCurrentItem).toBe(newerActivate);
    expect(d.navRef.handleFilterKey).toBe(newerFilterKey);
    expect(d.navRef.itemRefs).toBe(newerRefs);
    expect(d.navRef.itemCount).toBe(1);
    expect(d.state.detailCursorAction()).toBe("new owner");
  });
});

test("unscanned commits and snapshots with no supported projects have clear Scan/Rescan states", async () => {
  await withSetup(await renderDependencies(null), async d => {
    expect(d.frame().trim()).toBe("Scan commit");
    expect(d.navRef.itemCount).toBe(1);
    expect(d.state.detailCursorAction()).toBe("scan");
    await d.key("RETURN");
    expect(d.onScan).toHaveBeenCalledTimes(1);
    expect(d.input()).toBeUndefined();
    expect(d.frame()).not.toContain("Enter dependency filter…");
    await d.click("Scan commit");
    expect(d.input()).toBeUndefined();
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.onScan).toHaveBeenCalledTimes(2);
    const scan = scanFixture();
    scan.dependencyProjects = [];
    d.setScan(scan);
    await d.flush();
    expect(d.frame()).not.toContain("supported projects scanned");
    expect(d.frame()).not.toContain("Snapshot:");
    expect(d.frame()).toContain("No supported dependency project.");
    expect(d.state.detailCursorAction()).toBe("rescan");
    expect(d.navRef.itemCount).toBe(1);
    for (const hidden of ["Copy dependencies as JSON", "Group by", "Scope", "Enter dependency filter…"])
      expect(d.frame()).not.toContain(hidden);
    expect(d.input()).toBeUndefined();
    await d.keys("ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN");
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.state.detailCursorAction()).toBe("rescan");
    expect(d.input()).toBeUndefined();
    d.actions.setDetailFocused(false);
    await d.flush();
    expect(d.state.detailCursorAction()).toBeNull();
  });
});

test("large trees expose their dependency cap and filtering can reach matches beyond it", async () => {
  const scan = scanFixture();
  const graph = scan.dependencyProjects[0].graphs[0];
  graph.nodes = [{ ...graph.nodes[0], deps: [] }];
  graph.packages = graph.packages.slice(0, 1);
  for (let i = 0; i < 1001; i++) {
    const id = `dependency-${i}`;
    graph.packages.push({ id, name: id, version: "1.0.0" });
    graph.nodes.push({ nodeId: id, pkgId: id, deps: [], scope: "prod", referenceNodeId: null });
    graph.nodes[0].deps.push(id);
  }
  await withSetup(await renderDependencies(scan), async d => {
    expect(d.navRef.itemCount).toBe(1006);
    expect(d.navRef.itemRefs).toHaveLength(1006);
    for (let i = 0; i < 36; i++) expect(d.frame()).toContain(`dependency-${i}@1.0.0`);
    expect(d.text("Dependency tree truncated").plainText).toContain("1,000 dependencies");
    await d.click("filter");
    await d.mockInput.pasteBracketedText("dependency-1000");
    await d.flush();
    expect(d.frame()).toContain("dependency-1000@1.0.0");
    expect(d.frame()).not.toContain("Dependency tree truncated");
    expect(d.navRef.itemCount).toBe(7);
    expect(d.navRef.itemRefs).toHaveLength(7);
    await d.type("x");
    expect(d.frame()).not.toContain("No matching dependencies");
    expect(d.frame()).toMatch(/0\/\d+/);
    expect(d.frame()).not.toContain("coverage incomplete");
  });
});

test("headers count packages like severity headers; short Maven names, full name on the cursor and copy; closing cascades", async () => {
  const scan = scanFixture();
  const mystery = scan.dependencyProjects[0].graphs[0].packages.find(pkg => pkg.name === "mystery");
  if (mystery) mystery.name = "org.fixture:mystery";
  await withSetup(await renderDependencies(scan), async d => {
    expect(d.line("web/bun.lock (converted)")).toMatch(/^▾ web\/bun\.lock \(converted\)\s{2,}5$/);
    expect(((d.cellOf("web/bun.lock")?.attributes ?? 0) & TextAttributes.BOLD) !== 0).toBe(true);
    expect(d.line("Enter dependency filter…")).toMatch(/Enter dependency filter…\s+5\s*$/);
    expect(d.frame()).toContain("mystery@3.0.0");
    expect(d.frame()).not.toContain("org.fixture");
    d.actions.setDetailCursorIndex(d.index("mystery@3.0.0"));
    await d.flush();
    expect(d.frame()).toContain("org.fixture:mystery@3.0.0");
    expect(d.frame()).not.toContain("Path:");
    await d.key("RETURN");
    expect(d.copy).toHaveBeenLastCalledWith("org.fixture:mystery@3.0.0", expect.any(String));
    await d.click("parent@1.0.0");
    await d.click("@fixture/shared@4.0.0");
    expect(d.frame()).toContain("leaf@5.0.0");
    await d.click("parent@1.0.0");
    expect(d.frame()).not.toContain("@fixture/shared@4.0.0");
    await d.click("parent@1.0.0");
    expect(d.frame()).toContain("@fixture/shared@4.0.0");
    expect(d.frame()).not.toContain("leaf@5.0.0");
    await d.click("filter");
    await d.type("leaf");
    expect(d.line("(converted)")).toMatch(/\(converted\)\s{2,}1\/5$/);
    expect(d.frame()).toMatch(/leaf\s+1\/5/);
    await d.type("zzz");
    expect(d.line("(converted)")).toMatch(/^· web\/bun\.lock \(converted\)\s{2,}0\/5$/);
    expect(d.navRef.itemCount).toBe(5);
  });
});

test("unchanged rows keep their renderables across tree rebuilds", async () => {
  await withSetup(await renderDependencies(), async d => {
    const before = d.text("mystery@3.0.0");
    await d.click("dev-only@2.0.0");
    expect(d.frame()).toContain("dev-only@2.0.0");
    expect(d.text("mystery@3.0.0")).toBe(before);
  });
});

test("Scope cycles all, prod and dev like Group by and keeps the cursor on its row", async () => {
  await withSetup(await renderDependencies(), async d => {
    d.actions.setDetailCursorIndex(3);
    await d.flush();
    expect(d.state.detailCursorAction()).toBe("switch");
    expect(d.frame()).toMatch(/^Scope\s+\[all\]\s*$/m);
    await d.key("RETURN");
    expect(d.frame()).toMatch(/^Scope\s+\[prod\]\s*$/m);
    expect(d.frame()).toContain("parent@1.0.0");
    expect(d.frame()).not.toContain("dev-only@2.0.0");
    await d.key("RETURN");
    expect(d.frame()).toMatch(/^Scope\s+\[dev\]\s*$/m);
    expect(d.frame()).toContain("dev-only@2.0.0");
    expect(d.frame()).not.toContain("mystery@3.0.0");
    expect(d.state.detailCursorIndex()).toBe(3);
    await d.click("Scope");
    expect(d.frame()).toMatch(/^Scope\s+\[all\]\s*$/m);
    expect(d.frame()).toContain("mystery@3.0.0");
  });
});

test("opening a row past the row cap closes other branches instead of truncating", async () => {
  const scan = scanFixture();
  const graph = scan.dependencyProjects[0].graphs[0];
  graph.packages = [graph.packages[0]];
  graph.nodes = [{ ...graph.nodes[0], deps: ["a", "b"] }];
  for (const branch of ["a", "b"]) {
    graph.packages.push({ id: branch, name: `branch-${branch}`, version: "1.0.0" });
    graph.nodes.push({ nodeId: branch, pkgId: branch, deps: [], scope: "prod", referenceNodeId: null });
    for (let i = 0; i < 600; i++) {
      const id = `${branch}-${i}`;
      graph.packages.push({ id, name: id, version: "1.0.0" });
      graph.nodes.push({ nodeId: id, pkgId: id, deps: [], scope: "prod", referenceNodeId: null });
      graph.nodes[graph.nodes.length - 1 - i - 1].deps.push(id);
    }
  }
  await withSetup(await renderDependencies(scan), async d => {
    await d.click("branch-a@1.0.0");
    expect(d.frame()).toContain("a-0@1.0.0");
    d.actions.setDetailCursorIndex(d.index("branch-b@1.0.0"));
    d.navRef.activateCurrentItem();
    await d.flush();
    expect(
      d
        .text("branch-a@1.0.0")
        .parent?.getChildren()
        .some(n => n instanceof TextRenderable && n.plainText === "▸ "),
    ).toBe(true);
    expect(d.frame()).not.toContain("Dependency tree truncated");
    expect(d.navRef.itemCount).toBe(608);
  });
});

test("Group by switches between the tree and a package list with direct markers", async () => {
  await withSetup(await renderDependencies(), async d => {
    d.actions.setDetailCursorIndex(2);
    await d.flush();
    expect(d.state.detailCursorAction()).toBe("switch");
    await d.key("RETURN");
    expect(d.frame()).toMatch(/^Group by\s+\[package\]\s*$/m);
    expect(d.state.detailCursorIndex()).toBe(2);
    expect(d.frame()).toMatch(/├─ ▸ @fixture\/shared@4\.0\.0\s*$/m);
    expect(d.frame()).toMatch(/├─ dev-only@2\.0\.0\s+direct dev$/m);
    expect(d.frame()).toMatch(/└─ parent@1\.0\.0\s+direct$/m);
    await d.click("@fixture/shared@4.0.0");
    expect(d.frame()).toMatch(/│ {2}├─ dev-only@2\.0\.0\s*$/m);
    expect(d.frame()).toMatch(/│ {2}└─ parent@1\.0\.0\s*$/m);
    await d.click("Group by");
    expect(d.frame()).toMatch(/^Group by\s+\[tree\]\s*$/m);
    expect(d.frame()).toContain("▸ parent@1.0.0");
  });
});

test("Copy dependencies as JSON copies the flat package list with scope and filter", async () => {
  await withSetup(await renderDependencies(), async d => {
    await d.click("filter");
    await d.type("shared");
    d.actions.setDetailCursorIndex(1);
    await d.flush();
    expect(d.state.detailCursorAction()).toBe("copy");
    await d.key("RETURN");
    const [text, id] = d.copy.mock.calls.at(-1) ?? [];
    expect(id).toBe("copyJson");
    const json = JSON.parse(text ?? "{}");
    // Its prompt (Menu → Prompts) comes first: the default, as nothing changed it.
    expect(Object.keys(json)[0]).toBe("prompt");
    expect(json.prompt).toBe(SNYK_DEPENDENCIES_COPY.prompt);
    expect(json).toMatchObject({ commit: "a".repeat(40), scope: "all", filter: "shared", includesDev: true });
    expect(json.projects[0].packages).toEqual([
      {
        name: "@fixture/shared",
        version: "4.0.0",
        direct: false,
        dev: false,
        via: ["dev-only@2.0.0", "parent@1.0.0"],
        severity: null,
        vulnerabilities: [],
      },
    ]);
  });
});

test("a working tree scan's copy says it is the working tree, not a commit no one has", async () => {
  await withSetup(await renderDependencies({ ...scanFixture(), sha: UNCOMMITTED_HASH }), async d => {
    d.actions.setDetailCursorIndex(1);
    await d.flush();
    await d.key("RETURN");
    const json = JSON.parse(d.copy.mock.calls.at(-1)?.[0] ?? "{}");
    expect(json).toMatchObject({ commit: null, workingTree: true });
    expect(JSON.stringify(json)).not.toContain(UNCOMMITTED_HASH);
  });
});

const depFinding = (id: string, path: string[], severity: "critical" | "low") => {
  const [dependency, installedVersion] = (path.at(-1) ?? "").split(/@(?=[^@]+$)/);
  return makeSnykFinding({
    id,
    title: id,
    severity,
    dependency,
    installedVersion,
    fixedVersion: null,
    cvssScore: 5,
    dependencyType: path.length === 1 ? "direct" : "transitive",
    dependencyPath: path,
    upgradeDependency: null,
    upgradeVersion: null,
    cves: [id],
    project: "fixture-app",
    targetFile: "web/package.json",
  });
};

test("vulnerable packages show a triangle in their worst severity colour; v opens their findings", async () => {
  const scan = scanFixture();
  scan.findings = [
    depFinding("CVE-1", ["mystery@3.0.0"], "low"),
    depFinding("CVE-2", ["mystery@3.0.0"], "critical"),
    depFinding("CVE-3", ["dev-only@2.0.0"], "low"),
  ];
  await withSetup(await renderDependencies(scan), async d => {
    const spans = (text: string) => d.captureSpans().lines[d.point(text).y]?.spans ?? [];
    expect(d.frame()).toMatch(/▸ parent@1\.0\.0\s*$/m);
    expect(d.line("mystery@3.0.0")).toMatch(/mystery@3\.0\.0\s+▲$/);
    expect(d.line("dev-only@2.0.0")).toMatch(/dev-only@2\.0\.0\s+dev ▲$/);
    expect(spans("mystery@3.0.0").find(s => s.text.includes("▲"))?.fg).toEqual(rgba(d.theme.severityCritical));
    expect(spans("dev-only@2.0.0").find(s => s.text.includes("▲"))?.fg).toEqual(rgba(d.theme.severityLow));
    expect(d.frame()).not.toMatch(/\d\.\d$|!/m);
    d.actions.setDetailCursorIndex(d.index("mystery@3.0.0"));
    await d.flush();
    expect(d.state.detailCursorShortcut()).toEqual({ key: "v", desc: "vulnerabilities" });
    await d.key("v");
    expect(d.onShowVulnerabilities).toHaveBeenCalledWith("mystery@3.0.0");
    await d.click("parent@1.0.0");
    expect(d.state.detailCursorShortcut()).toBeNull();
    await d.key("v");
    expect(d.onShowVulnerabilities).toHaveBeenCalledTimes(1);
    d.actions.setDetailCursorIndex(1);
    await d.flush();
    await d.key("RETURN");
    const json = JSON.parse(d.copy.mock.calls.at(-1)?.[0] ?? "{}");
    expect(json.projects[0].packages.find((pkg: { name: string }) => pkg.name === "mystery")).toMatchObject({
      severity: "critical",
      vulnerabilities: ["CVE-2", "CVE-1"],
    });
  });
});

test("leaves sit one space after the connector", async () => {
  await withSetup(await renderDependencies(), async d => {
    expect(d.line("mystery@3.0.0")).toMatch(/^└─ mystery@3\.0\.0\s*$/);
  });
});

test("filter hits are highlighted in package names, not versions", async () => {
  await withSetup(await renderDependencies(), async d => {
    await d.click("filter");
    await d.type("aren");
    const spans = d.captureSpans().lines[d.point("parent@1.0.0").y]?.spans ?? [];
    expect(spans.find(s => s.text === "aren")?.fg).toEqual(rgba(d.theme.snykBg));
    expect(spans.find(s => s.text.includes("@1.0.0"))?.fg).toEqual(rgba(d.theme.foreground));
  });
});

test("a triangle in a sibling group reserves its column on every sibling, so dev lines up", async () => {
  const scan = scanFixture();
  scan.findings = [depFinding("CVE-1", ["mystery@3.0.0"], "low")];
  await withSetup(await renderDependencies(scan), async d => {
    expect(d.line("mystery@3.0.0")).toMatch(/mystery@3\.0\.0\s+▲$/);
    expect(d.line("dev-only@2.0.0")).toMatch(/dev-only@2\.0\.0\s+dev {2}$/);
  });
});

test("pinned packages carry muted override and removable keywords, and the filter finds them", async () => {
  const scan = scanFixture();
  const packages = scan.dependencyProjects[0].graphs[0].packages;
  packages[1] = { ...packages[1], pin: "override" };
  packages[3] = { ...packages[3], pin: "override", removable: true };
  await withSetup(await renderDependencies(scan), async d => {
    expect(d.frame()).toMatch(/parent@1\.0\.0\s+override\s*$/m);
    expect(d.frame()).toMatch(/mystery@3\.0\.0\s+override removable\s*$/m);
    const spans = d.captureSpans().lines[d.point("mystery@3.0.0").y]?.spans ?? [];
    const muted = rgba(d.theme.foregroundMuted);
    expect(spans.find(s => s.text.includes("override"))?.fg).toEqual(muted);
    expect(spans.find(s => s.text.includes("removable"))?.fg).toEqual(muted);
    await d.click("filter");
    await d.type("removable");
    expect(d.frame()).toContain("mystery@3.0.0");
    expect(d.frame()).not.toContain("parent@1.0.0");
    expect(d.frame()).not.toContain("dev-only@2.0.0");
  });
});

test("the pinned filter finds override and managed packages alike", async () => {
  const scan = scanFixture();
  const packages = scan.dependencyProjects[0].graphs[0].packages;
  packages[1] = { ...packages[1], pin: "override" };
  packages[3] = { ...packages[3], pin: "managed" };
  await withSetup(await renderDependencies(scan), async d => {
    await d.click("filter");
    await d.type("pinned");
    expect(d.frame()).toMatch(/parent@1\.0\.0\s+override\s*$/m);
    expect(d.frame()).toMatch(/mystery@3\.0\.0\s+managed\s*$/m);
    expect(d.frame()).not.toContain("dev-only@2.0.0");
    expect(d.frame()).not.toMatch(/\spinned\s*$/m);
  });
});
