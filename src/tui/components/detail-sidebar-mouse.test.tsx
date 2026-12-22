import { expect, mock, spyOn, test } from "bun:test";
import { InputRenderable, type KeyEvent, type ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal } from "solid-js";
import * as repo from "../../adapters/git/repo";
import { buildGraph } from "../../core/git/graph";
import { type DiffTarget, UNCOMMITTED_HASH } from "../../core/git/types";
import type { ProviderDetailView } from "../../core/provider-model";
import type { SnykScanResult } from "../../core/snyk/types";
import {
  FIXTURE_DATE as date,
  makeCommitDetail,
  makeGitHubJob,
  makeGitHubRun,
  makeJenkinsJob,
  makeJenkinsRun,
  makeNavRef,
  makeOpenShiftData,
  makeOpenShiftResource,
  makeSnykDepProject,
  makeSnykScan,
} from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { descendants, rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, waitFor } from "../../testing/wait";
import { defaultProviderModules } from "../context/provider-modules";
import { AppStateContext, createAppState, type ProviderStatus } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { handleDetailKey } from "../hooks/handle-detail-keys";
import * as clipboard from "../hooks/use-clipboard";
import { providerDetails } from "../providers/detail-entries";
import DetailPanel from "./detail-panel";
import GraphView from "./graph";

const detail = makeCommitDetail({ subject: "Graph fixture", body: "Sidebar body", fileCount: 40 });
const run = makeGitHubRun({ name: "Workflow fixture" });
const job = makeGitHubJob({ name: "Job fixture" });
const jenkinsRun = makeJenkinsRun({ name: "Build fixture" });
const jenkinsJob = makeJenkinsJob({
  id: "1",
  steps: [
    { id: "stage", name: job.name, status: "completed", conclusion: "success", startedAt: date, completedAt: date },
  ],
});
const resource = makeOpenShiftResource({ namespace: "team-fixture", name: "Pod fixture" });
const scan = makeSnykScan();

async function renderSidebar(provider: ProviderDetailView | "git" = "git", snykScan: SnykScanResult = scan) {
  const theme = createThemeState();
  const [dialog, setDialog] = createSignal<string | null>(null);
  const [searchFocused, setSearchFocused] = createSignal(true);
  const [commandMode, setCommandMode] = createSignal("search");
  const [draft, setDraft] = createSignal("unfinished");
  const [busy, setBusy] = createSignal(false);
  const navRef = makeNavRef();
  let app!: ReturnType<typeof createAppState>;
  let scrollbox!: ScrollBoxRenderable;
  let graphScrollbox!: ScrollBoxRenderable;
  const mouseEnabled = () => dialog() == null;
  const focus = mock(() => {
    setSearchFocused(false);
    setCommandMode("idle");
    setDraft("");
    app.actions.setDetailFocused(true);
  });
  const openDiff = mock((_target: DiffTarget) => expect(app.state.detailFocused()).toBe(true));
  const openJob = mock(() => expect(app.state.detailFocused()).toBe(true));
  const reload = mock(async () => {});
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      const commits = Array.from({ length: 40 }, (_, i) => ({
        ...detail,
        hash: i === 0 ? detail.hash : `hash-${i}`,
        shortHash: i === 0 ? detail.shortHash : `hash-${i}`,
        subject: i === 0 ? detail.subject : `Graph row ${i}`,
      }));
      app.actions.setCommits(commits);
      app.actions.setGraphRows(buildGraph(commits));
      app.actions.setLoading(false);
      app.actions.setCommitDetail(detail);
      app.actions.setActiveProviderView(provider);
      app.actions.setDetailActiveTab(provider === "git" ? "files" : provider);
      app.actions.setSearchQuery("applied");
      app.actions.setViewingBranch("main");
      const status = (): ProviderStatus => (busy() ? { kind: "loading" } : { kind: "idle" });
      return (
        <ThemeContext.Provider value={theme}>
          <AppStateContext.Provider value={app}>
            <box flexDirection="row" width="100%" height="100%">
              <box width={60} flexDirection="column">
                <GraphView
                  mouseEnabled={mouseEnabled}
                  scrollboxRef={el => (graphScrollbox = el)}
                  onSelectRow={index => {
                    app.actions.setDetailFocused(false);
                    app.actions.setCursorIndex(index);
                  }}
                />
              </box>
              <box width={60} flexDirection="column">
                <DetailPanel
                  mouseEnabled={mouseEnabled()}
                  onMouseFocus={focus}
                  searchFocused={searchFocused()}
                  navRef={navRef}
                  scrollboxRef={el => (scrollbox = el)}
                  onJumpToCommit={() => {}}
                  onOpenDiff={openDiff}
                  providers={providerDetails(defaultProviderModules(), {
                    "github-actions": {
                      getCommitData: () => ({ sha: detail.hash, runs: [run] }),
                      fetchJobsForRun: async () => ({ jobs: [job], error: null }),
                      fetchCommitData: reload,
                      get status() {
                        return status();
                      },
                      onOpenJobLog: openJob,
                    },
                    jenkins: {
                      getCommitData: () => ({ sha: detail.hash, runs: [jenkinsRun], resolved: true }),
                      fetchJobsForRun: async () => ({ jobs: [jenkinsJob], error: null }),
                      fetchCommitData: reload,
                      get status() {
                        return status();
                      },
                      onOpenBuild: openJob,
                    },
                    openshift: {
                      getCommitData: () => makeOpenShiftData(detail.hash, [resource]),
                      fetchCommitData: reload,
                      isLoading: busy,
                      onOpenResource: openJob,
                    },
                    snyk: {
                      getCommitData: (sha: string) => (sha === snykScan.sha ? snykScan : null),
                      scanCommit: async () => {
                        await reload();
                        return snykScan;
                      },
                      isScanning: busy,
                    },
                  })}
                />
              </box>
            </box>
          </AppStateContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 120, height: 24, useMouse: true, enableMouseMovement: true },
  );
  const screen = screenHelpers(setup, 20);
  const point = (label: string, offset = 1) => {
    if (label === "filter") {
      const row = descendants(setup.renderer.root).find(node => node instanceof InputRenderable)?.parent;
      if (!row) throw new Error("Filter row missing.");
      return { x: row.x + 1, y: row.screenY };
    }
    return screen.point(label, offset);
  };
  const click = async (
    target: string | { x: number; y: number },
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const { x, y } = typeof target === "string" ? point(target) : target;
    await setup.mockMouse.click(x, y, button);
    await screen.flush();
  };
  const dispose = async () => {
    if (navRef.scrollTimer) clearTimeout(navRef.scrollTimer);
    await setup.dispose();
  };
  try {
    await screen.flush();
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    ...setup,
    ...app,
    ...screen,
    point,
    click,
    scrollbox,
    graphScrollbox,
    navRef,
    focus,
    openDiff,
    openJob,
    reload,
    setDialog,
    setBusy,
    searchFocused,
    commandMode,
    draft,
    dispose,
    theme: theme.theme(),
  };
}

test("sidebar first click focuses before file activation; hover, leave and wheel preserve focus and applied filters", async () => {
  await withSetup(await renderSidebar(), async d => {
    const row = d.point("file-002.ts");
    await d.move(row);
    expect(d.state.detailFocused()).toBe(false);
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.focus).not.toHaveBeenCalled();
    await d.click("file-002.ts", MouseButtons.RIGHT);
    expect(d.openDiff).not.toHaveBeenCalled();
    expect(d.state.detailFocused()).toBe(false);
    await d.click("file-002.ts");
    expect(d.focus).toHaveBeenCalledTimes(1);
    expect(d.openDiff).toHaveBeenCalledTimes(1);
    expect(d.openDiff.mock.calls[0][0].filePath).toBe("file-002.ts");
    expect(d.state.detailCursorIndex()).toBe(1);
    expect(d.state.detailCursorAction()).toBe("view diff");
    expect(d.searchFocused()).toBe(false);
    expect(d.commandMode()).toBe("idle");
    expect(d.draft()).toBe("");
    expect(d.state.searchQuery()).toBe("applied");
    expect(d.state.viewingBranch()).toBe("main");
    await d.move();
    expect(d.state.detailFocused()).toBe(true);
    // The mouse gone, its hover clears: on a slow runner a frame later.
    await eventually(async () => {
      await d.flush();
      expect(d.cellAt(row.x, row.y)?.bg).toEqual(rgba(d.theme.backgroundElementActive));
    });
    await d.mockMouse.scroll(d.scrollbox.x + 4, d.scrollbox.y + 3, "down");
    await d.flush();
    expect(d.scrollbox.scrollTop).toBeGreaterThan(0);
    expect(d.state.detailFocused()).toBe(true);
    expect(d.focus).toHaveBeenCalledTimes(1);
    d.actions.setDetailFocused(false);
    await d.mockMouse.scroll(d.scrollbox.x + 4, d.scrollbox.y + 3, "down");
    await d.flush();
    expect(d.state.detailFocused()).toBe(false);
    expect(d.focus).toHaveBeenCalledTimes(1);
  });
});

test("sidebar tab edges, active tab and noninteractive area focus; disabled tabs do not", async () => {
  await withSetup(await renderSidebar(), async d => {
    for (const offset of [-1, 0, 1]) {
      d.actions.setDetailFocused(false);
      const info = d.point("Info");
      await d.click({ x: info.x, y: info.y + offset });
      expect(d.state.detailFocused()).toBe(true);
      expect(d.state.detailActiveTab()).toBe("info");
    }
    d.actions.setDetailFocused(false);
    await d.click("Branch", MouseButtons.RIGHT);
    expect(d.state.detailFocused()).toBe(false);
    await d.click("Branch");
    expect(d.state.detailFocused()).toBe(true);
    d.actions.setCommitDetail({ ...detail, files: [] });
    d.actions.setDetailFocused(false);
    await d.flush();
    const calls = d.focus.mock.calls.length;
    await d.click("Files (0)");
    expect(d.state.detailFocused()).toBe(false);
    expect(d.focus).toHaveBeenCalledTimes(calls);
    expect(d.state.detailActiveTab()).toBe("info");
    d.actions.setDetailActiveTab("files");
    await d.flush();
    await d.click("No modified files");
    expect(d.state.detailFocused()).toBe(true);
  });
});

test("tab bar hides stashes outside Git and keeps the full Vulnerabilities label clickable", async () => {
  await withSetup(await renderSidebar(), async d => {
    d.actions.setStashByParent(new Map([[detail.hash, [{ ...detail, hash: "stash", parents: [detail.hash] }]]]));
    await d.flush();
    expect(d.frame()).toContain("Stashes (1)");
    for (const provider of ["github-actions", "jenkins", "openshift", "snyk"] as const) {
      d.actions.setActiveProviderView(provider);
      d.actions.setDetailActiveTab("info");
      await d.flush();
      expect(d.frame()).not.toContain("Stashes (1)");
      if (provider === "snyk") {
        const label = d.point("Vulnerabilities");
        expect(label.x + "Vulnerabilities".length).toBeLessThan(d.point("Info").x);
        await d.click("Vulnerabilities");
        expect(d.state.detailActiveTab()).toBe("snyk");
        expect(d.frame()).toContain("CVE-2026-0100");
      }
    }
    d.actions.setActiveProviderView("git");
    await d.flush();
    expect(d.frame()).toContain("Stashes (1)");
  });
});

test("Dependencies tab routes cached graphs and owns keyboard cursor navigation alongside Vulnerabilities and Info", async () => {
  const withDependencies: SnykScanResult = {
    ...scan,
    dependencyProjects: [
      makeSnykDepProject(
        [
          { id: "fixture-deps@1.0.0", name: "fixture-deps" },
          { id: "fixture-parent@1.0.0", name: "fixture-parent" },
          { id: "fixture-child@1.0.0", name: "fixture-child" },
        ],
        [
          { nodeId: "root", pkgId: "fixture-deps@1.0.0", deps: ["parent"], scope: "unknown" },
          { nodeId: "parent", pkgId: "fixture-parent@1.0.0", deps: ["child"] },
          { nodeId: "child", pkgId: "fixture-child@1.0.0", scope: "dev" },
        ],
        { targetFile: "bun.lock", packageManager: "bun", graphTarget: "yarn.lock", graphPm: "yarn" },
      ),
    ],
  };
  await withSetup(await renderSidebar("snyk", withDependencies), async d => {
    const key = async (name: string) => {
      handleDetailKey({ name, preventDefault() {} } as KeyEvent, {
        state: d.state,
        actions: d.actions,
        dialog: () => null,
        getDetailScrollboxRef: () => d.scrollbox,
        detailNavRef: d.navRef,
        getCommitData: () => withDependencies,
      });
      await d.flush();
    };
    expect(d.frame()).toContain("Dependencies");
    await d.click("Vulnerabilities");
    await key("right");
    expect(d.state.detailActiveTab()).toBe("snyk-deps");
    expect(d.frame()).toContain("bun.lock (converted)");
    expect(d.frame()).toContain("fixture-parent@1.0.0");
    expect(d.frame()).not.toContain("fixture-child@1.0.0");
    await d.click("fixture-parent@1.0.0");
    expect(d.state.detailCursorIndex()).toBeGreaterThan(0);
    expect(d.state.detailCursorAction()).toBe("collapse");
    expect(d.frame()).toContain("fixture-child@1.0.0");
    const selected = d.state.detailCursorIndex();
    await key("return");
    expect(d.state.detailCursorIndex()).toBe(selected);
    expect(d.state.detailCursorAction()).toBe("expand");
    expect(d.frame()).not.toContain("fixture-child@1.0.0");
    await key("right");
    expect(d.state.detailActiveTab()).toBe("info");
    await key("left");
    expect(d.state.detailActiveTab()).toBe("snyk-deps");
    expect(d.navRef.itemCount).toBeGreaterThan(1);
    await key("left");
    expect(d.state.detailActiveTab()).toBe("snyk");
    expect(d.frame()).toContain("CVE-2026-0100");
    d.actions.setCursorIndex(1);
    await d.flush();
    expect(d.rows().slice(0, 3).join("\n")).toContain("Dependencies");
  });
});

test("clearing either Snyk filter reveals its row after navigating deep into a long tree", async () => {
  const findings = Array.from({ length: 200 }, (_, i) => ({
    ...scan.findings[0],
    id: `fixture-${i}`,
    dependency: `fixture-${i}`,
  }));
  const many: SnykScanResult = {
    ...scan,
    counts: { critical: 0, high: 200, medium: 0, low: 0 },
    findings,
    dependencyProjects: [
      makeSnykDepProject(
        [
          { id: "fixture-root@1", name: "fixture-root", version: "1" },
          ...findings.map(f => ({ id: `${f.dependency}@1.0.0`, name: f.dependency })),
        ],
        [
          { nodeId: "root", pkgId: "fixture-root@1", deps: findings.map(f => f.id), scope: "unknown" },
          ...findings.map(f => ({ nodeId: f.id, pkgId: `${f.dependency}@1.0.0` })),
        ],
        { targetFile: "bun.lock", packageManager: "bun", graphTarget: "yarn.lock", graphPm: "yarn" },
      ),
    ],
  };
  for (const tab of ["snyk", "snyk-deps"] as const) {
    await withSetup(await renderSidebar("snyk", many), async d => {
      d.actions.setDetailActiveTab(tab);
      await d.flush();
      await d.click("filter");
      await d.type("fixture");
      d.navRef.activateCurrentItem();
      await d.flush();
      d.actions.setDetailCursorIndex(150);
      // The 200 rows may not be laid out after one frame (a slow runner): a scroll before then stays at the top.
      await waitFor(
        async () => {
          d.scrollbox.scrollTo(110);
          await d.flush();
          return d.scrollbox.scrollTop > 0;
        },
        { what: "the long tree to scroll" },
      );
      handleDetailKey({ name: "escape", preventDefault() {}, stopPropagation() {} } as KeyEvent, {
        state: d.state,
        actions: d.actions,
        dialog: () => null,
        getDetailScrollboxRef: () => d.scrollbox,
        detailNavRef: d.navRef,
      });
      const filterIndex = tab === "snyk" ? 3 : 4;
      await eventually(async () => {
        await d.flush();
        expect(d.state.detailCursorIndex()).toBe(filterIndex);
        expect(d.scrollbox.scrollTop).toBeLessThanOrEqual(filterIndex);
        const row = d.navRef.itemRefs[filterIndex];
        expect(row.screenY).toBeGreaterThanOrEqual(d.scrollbox.viewport.screenY);
        expect(row.screenY).toBeLessThan(d.scrollbox.viewport.screenY + d.scrollbox.viewport.height);
      });
    });
  }
}, 60_000);

test("Info row establishes focus before copy activation", async () => {
  let focused!: () => boolean;
  const copy = mock(() => expect(focused()).toBe(true));
  const spy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderSidebar(), async d => {
      focused = d.state.detailFocused;
      d.actions.setDetailActiveTab("info");
      await d.flush();
      await d.click(detail.hash);
      expect(copy).toHaveBeenCalledTimes(1);
      expect(copy).toHaveBeenLastCalledWith(detail.hash, "hash");
      expect(d.focus).toHaveBeenCalledTimes(1);
      expect(d.state.detailCursorAction()).toBe("copy");
    });
  } finally {
    spy.mockRestore();
  }
});

test("stash and working-tree rows focus before their existing activation", async () => {
  const load = spyOn(repo, "getStashFiles").mockResolvedValue(detail.files.slice(0, 2));
  try {
    await withSetup(await renderSidebar(), async d => {
      const stash = {
        ...detail,
        hash: "stash-fixture",
        parents: [detail.hash],
        refs: [{ name: "stash@{0}", type: "stash" as const, isCurrent: false }],
      };
      d.actions.setStashByParent(new Map([[detail.hash, [stash]]]));
      d.actions.setDetailActiveTab("stashes");
      await d.flush();
      await d.click("stash@{0}");
      expect(d.state.detailFocused()).toBe(true);
      expect(load).toHaveBeenCalledTimes(1);
      expect(d.frame()).toContain("file-002.ts");
      d.actions.setDetailFocused(false);
      // A click acts as the mouse is let go: on the rows as they are drawn now.
      await d.flush();
      await d.click("file-002.ts");
      expect(d.openDiff).toHaveBeenCalledTimes(1);
      expect(d.openDiff.mock.calls[0][0].source).toBe("stash");
      const working = { ...detail, hash: UNCOMMITTED_HASH };
      d.actions.setCommits([working]);
      d.actions.setGraphRows(buildGraph([working]));
      d.actions.setUncommittedDetail({ staged: [], unstaged: detail.files.slice(0, 2), untracked: [] });
      d.actions.setDetailActiveTab("unstaged");
      d.actions.setDetailFocused(false);
      await d.flush();
      await d.click("file-002.ts");
      expect(d.state.detailFocused()).toBe(true);
      expect(d.openDiff).toHaveBeenCalledTimes(2);
      expect(d.openDiff.mock.calls[1][0].source).toBe("unstaged");
      expect(d.focus).toHaveBeenCalledTimes(3);
    });
  } finally {
    load.mockRestore();
  }
});

test("an open dialog blocks sidebar and graph clicks, hover and native wheel", async () => {
  await withSetup(await renderSidebar(), async d => {
    await d.click("file-002.ts");
    d.setDialog("diff");
    await d.flush();
    const row = d.point("file-003.ts");
    const bg = d.cellAt(row.x, row.y)?.bg;
    await d.move(row);
    expect(d.cellAt(row.x, row.y)?.bg).toEqual(bg);
    await d.click("file-003.ts");
    await d.click("Info");
    await d.click("Graph row 1");
    expect(d.state.detailFocused()).toBe(true);
    expect(d.state.cursorIndex()).toBe(0);
    expect(d.state.detailCursorIndex()).toBe(1);
    expect(d.state.detailActiveTab()).toBe("files");
    expect(d.openDiff).toHaveBeenCalledTimes(1);
    expect(d.focus).toHaveBeenCalledTimes(1);
    for (const sb of [d.scrollbox, d.graphScrollbox]) {
      const top = sb.scrollTop;
      await d.mockMouse.scroll(sb.x + 4, sb.y + 3, "down");
      await d.flush();
      expect(sb.scrollTop).toBe(top);
    }
    d.setDialog(null);
    await d.flush();
    await d.click("Graph row 1", MouseButtons.RIGHT);
    expect(d.state.detailFocused()).toBe(true);
    await d.click("Graph row 1");
    expect(d.state.detailFocused()).toBe(false);
    expect(d.state.cursorIndex()).toBe(1);
    await d.click("file-003.ts");
    expect(d.state.detailFocused()).toBe(true);
    expect(d.openDiff).toHaveBeenCalledTimes(2);
  });
});

test("a drag over a tree row's text opens nothing: it is text to copy, and a click still opens it", async () => {
  await withSetup(await renderSidebar("jenkins"), async d => {
    await d.click(jenkinsRun.name);
    expect(d.frame()).toContain(job.name);
    d.actions.setDetailFocused(false);
    await d.flush();
    const from = d.point(job.name, 0);
    await d.mockMouse.drag(from.x, from.y, from.x + job.name.length, from.y);
    await d.flush();
    expect(d.renderer.getSelection()?.getSelectedText()).toBe(job.name);
    expect(d.openJob).not.toHaveBeenCalled();
    expect(d.state.detailFocused()).toBe(false);
    await d.click(job.name);
    expect(d.openJob).toHaveBeenCalledTimes(1);
  });
});

test("provider rows focus on the first click, retain focus after leave, and busy scan/reload ignores hover and click", async () => {
  for (const provider of ["github-actions", "jenkins", "openshift", "snyk"] as const) {
    await withSetup(await renderSidebar(provider), async d => {
      const label =
        provider === "github-actions"
          ? run.name
          : provider === "jenkins"
            ? jenkinsRun.name
            : provider === "openshift"
              ? resource.name
              : "CVE-2026-0100";
      await d.move(label);
      expect(d.state.detailFocused()).toBe(false);
      await d.click(label);
      expect(d.state.detailFocused()).toBe(true);
      expect(d.focus).toHaveBeenCalledTimes(1);
      if (provider === "github-actions" || provider === "jenkins") {
        expect(d.frame()).toContain(job.name);
        d.actions.setDetailFocused(false);
        await d.click(job.name);
        expect(d.openJob).toHaveBeenCalledTimes(1);
      } else if (provider === "openshift") expect(d.openJob).toHaveBeenCalledTimes(1);
      else expect(d.frame()).toContain("Finding metadata");
      await d.move();
      expect(d.state.detailFocused()).toBe(true);
      d.actions.setDetailFocused(false);
      d.setBusy(true);
      await d.flush();
      const reloadLabel = provider === "snyk" ? "Rescan commit" : "Reload commit";
      const reloadPoint = d.point(reloadLabel);
      const bg = d.cellAt(reloadPoint.x, reloadPoint.y)?.bg;
      await d.move(reloadPoint);
      expect(d.cellAt(reloadPoint.x, reloadPoint.y)?.bg).toEqual(bg);
      const calls = d.focus.mock.calls.length;
      await d.click(reloadLabel);
      expect(d.focus).toHaveBeenCalledTimes(calls);
      expect(d.state.detailFocused()).toBe(false);
      expect(d.reload).not.toHaveBeenCalled();
      d.setBusy(false);
      d.setDialog("log");
      await d.flush();
      await d.click(label);
      expect(d.state.detailFocused()).toBe(false);
      expect(d.focus).toHaveBeenCalledTimes(calls);
      d.setDialog(null);
      await d.flush();
      await d.click(reloadLabel);
      expect(d.state.detailFocused()).toBe(true);
      expect(d.reload).toHaveBeenCalledTimes(1);
    });
  }
});
