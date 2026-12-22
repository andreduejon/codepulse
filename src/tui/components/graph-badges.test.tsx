import { expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { RGBA, TextAttributes } from "@opentui/core";
import { createSignal } from "solid-js";
import { buildGraph } from "../../core/git/graph";
import type { Commit, RefInfo } from "../../core/git/types";
import { GITHUB_ID } from "../../core/github/id";
import * as monotonic from "../../core/monotonic";
import { testRender } from "../../testing/render";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import type { ProviderRef } from "../providers/module";
import { CI_GRAPH_COLUMNS } from "../providers/shared/ci-columns";
import { DOUBLE_CLICK_MS } from "../utils/double-click";
import GraphView from "./graph";
import { HoverTipHost } from "./hover-tip";

const hash = (letter: string) => letter.repeat(40);
const commit = (letter: string, parents: string[], subject: string): Commit => ({
  hash: hash(letter),
  shortHash: letter.repeat(7),
  parents: parents.map(hash),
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

const TITLE = "Retry failed payments with a backoff";

const pullRef = (number: number, title: string) => ({
  name: `PR #${number}`,
  whole: true,
  about: { state: "open", title, from: "feature/payments-retry", into: "main" },
  preview: { head: hash("a"), base: hash("b"), baseRef: "main" },
  open: { tab: "pulls", entry: String(number) },
});

/** GitHub's view with pull requests whose branch points at `a`, into the branch at `b`. */
async function render(
  pulls: readonly ProviderRef[] | (() => readonly ProviderRef[]) = [pullRef(118, TITLE)],
  onOpenRow?: (index: number, opens?: unknown) => void,
  refs: RefInfo[] = [],
  {
    view = GITHUB_ID,
    width = 150,
    opens,
  }: { view?: string; width?: number; opens?: readonly [string | undefined, string | undefined] } = {},
) {
  const commits = [
    { ...commit("a", ["c"], "Head of the branch"), refs },
    commit("b", ["c"], "Target moved on"),
    commit("c", [], "Base"),
  ];
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  app.actions.setActiveProviderView(view);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <GraphColumnsContext.Provider
            value={view =>
              view === GITHUB_ID
                ? {
                    ...CI_GRAPH_COLUMNS,
                    refs: sha => (sha === hash("a") ? (typeof pulls === "function" ? pulls() : pulls) : []),
                    ...(opens ? { opens: () => opens } : {}),
                  }
                : null
            }
          >
            <HoverTipHost>
              <GraphView onOpenRow={onOpenRow} />
            </HoverTipHost>
          </GraphColumnsContext.Provider>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width, height: 24, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  const lines = () => setup.captureCharFrame().split("\n");
  const moveTo = async (text: string, shows?: string | ((frame: string) => boolean)) => {
    const row = lines().findIndex(line => line.includes(text));
    await setup.mockMouse.moveTo((lines()[row]?.indexOf(text) ?? 0) + 1, row);
    // Its tooltip shows (or the last one goes): on a slow runner a frame later.
    if (shows) await waitForFrame(setup, shows);
    await settle(setup);
    return setup.captureCharFrame().split("\n");
  };
  const doubleClickAt = async (x: number, row: number) => {
    await setup.mockMouse.moveTo(x, row);
    await setup.mockMouse.click(x, row);
    await setup.mockMouse.click(x, row);
    await setup.renderOnce();
  };
  const clickOn = async (text: string) => {
    const row = lines().findIndex(line => line.includes(text));
    expect(row).toBeGreaterThanOrEqual(0);
    const x = (lines()[row]?.indexOf(text) ?? 0) + 1;
    await setup.mockMouse.moveTo(x, row);
    await setup.mockMouse.click(x, row);
    await setup.renderOnce();
  };
  const doubleClick = async (text: string) => {
    const row = lines().findIndex(line => line.includes(text));
    expect(row).toBeGreaterThanOrEqual(0);
    await doubleClickAt((lines()[row]?.indexOf(text) ?? 0) + 1, row);
  };
  return { setup, app, moveTo, clickOn, doubleClick, doubleClickAt };
}

/** Past the time in which a second click makes a double click: the next click is a click of its own. */
const DOUBLE_CLICK_PAST_MS = DOUBLE_CLICK_MS + 200;

/** The tooltip line with the pull request's badge, its target ◀ its branch; the next one has its title. */
const pullLine = (frame: string[], number: number) =>
  frame.findIndex(line => new RegExp(`│ +PR #${number} +main +◀ +feature/payments-retry +│`).test(line));

test("a pull request's badge in the graph shows its target ◀ its branch, its title below, what a click opens, and previews its merge", async () => {
  const { setup, app, moveTo } = await render();
  try {
    expect(setup.captureCharFrame()).not.toContain("◀");
    const over = await moveTo("PR #118", `open · ${TITLE}`);
    const line = pullLine(over, 118);
    expect(line).toBeGreaterThanOrEqual(0);
    // Its state before its title, as the Pull requests tab's legend names it.
    expect(over[line + 1]).toContain(`open · ${TITLE}`);
    expect(over[line + 2]).toMatch(/│ {20,}│/);
    expect(over[line + 3]).toMatch(/│ click to open it in the .+ tab +│/);
    expect(app.state.mergePreviewSpan()).not.toBeNull();
    const away = await moveTo("Base", frame => !frame.includes(TITLE));
    expect(away.join("\n")).not.toContain(TITLE);
    expect(app.state.mergePreviewSpan()).toBeNull();
    expect(away.join("\n")).not.toContain("◀");
  } finally {
    await setup.dispose();
  }
});

test("the +N of pull requests lists each it holds the same way, with no preview: it stands for several", async () => {
  const { setup, app, moveTo } = await render([1, 2, 3, 4, 5].map(number => pullRef(number, `Title of ${number}`)));
  try {
    const over = await moveTo("+2", "Title of 5");
    expect(over[pullLine(over, 4) + 1]).toContain("Title of 4");
    expect(over[pullLine(over, 5) + 1]).toContain("Title of 5");
    // Several: their tab, none of them picked.
    expect(over[pullLine(over, 5) + 3]).toMatch(/│ click to open the .+ tab +│/);
    expect(pullLine(over, 3)).toBe(-1);
    expect(app.state.mergePreviewSpan()).toBeNull();
  } finally {
    await setup.dispose();
  }
});

test("a click on a pull request's badge opens its details on that pull request; a double click elsewhere on the row, as Enter", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup, clickOn, doubleClick } = await render([pullRef(118, TITLE)], opened);
  try {
    await clickOn("PR #118");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls", entry: "118" });
    // What it opened is on screen now: the tooltip that said so goes, and its merge preview with it.
    await waitForFrame(setup, frame => !frame.includes("click to open") && !frame.includes(TITLE));
    await doubleClick("Head of the branch");
    expect(opened).toHaveBeenLastCalledWith(0, undefined);
  } finally {
    await setup.dispose();
  }
});

test("a click on a +N of several pull requests opens their tab with none picked; on a +1, that one", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const several = await render(
    [1, 2, 3, 4, 5].map(number => pullRef(number, `Title of ${number}`)),
    opened,
  );
  try {
    await several.clickOn("+2");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls" });
  } finally {
    await several.setup.dispose();
  }
  const one = await render(
    [1, 2, 3, 4].map(number => pullRef(number, `Title of ${number}`)),
    opened,
  );
  try {
    await one.clickOn("+1");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls", entry: "4" });
  } finally {
    await one.setup.dispose();
  }
});

test("a +N holding one that opens something among others that don't: their tab with none picked, as the hint says", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const plain = (name: string) => ({ name });
  const { setup, clickOn, moveTo } = await render(
    [plain("a"), plain("b"), plain("c"), pullRef(4, "Title of 4"), plain("e")],
    opened,
  );
  try {
    const over = (await moveTo("+2", frame => /click to open the .+ tab/.test(frame))).join("\n");
    expect(over).toMatch(/click to open the .+ tab/);
    expect(over).not.toContain("click to open it");
    await clickOn("+2");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls" });
  } finally {
    await setup.dispose();
  }
});

test("a +1 holding one pull request previews its merge, as its own chip would", async () => {
  const { setup, app, moveTo } = await render([1, 2, 3, 4].map(number => pullRef(number, `Title of ${number}`)));
  try {
    const over = await moveTo("+1", "Title of 4");
    expect(over[pullLine(over, 4) + 1]).toContain("Title of 4");
    expect(app.state.mergePreviewSpan()).not.toBeNull();
  } finally {
    await setup.dispose();
  }
});

test("a click on a namespace's badge opens its details on that namespace", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const namespace = { name: "payments-dev", open: { tab: "openshift", entry: "namespace:payments-dev" } };
  const { setup, clickOn } = await render([namespace], opened);
  try {
    await clickOn("payments-dev");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "openshift", entry: "namespace:payments-dev" });
  } finally {
    await setup.dispose();
  }
});

const ref = (name: string, type: RefInfo["type"]): RefInfo => ({ name, type, isCurrent: false });
const STASH = ref("stash (2)", "stash");

test("the stashes' badge shows only in the Git view: only it has the Stashes tab", async () => {
  for (const [view, shown] of [
    ["git", true],
    [GITHUB_ID, false],
  ] as const) {
    const { setup } = await render([], undefined, [STASH], { view });
    try {
      expect(setup.captureCharFrame().includes("stash (2)")).toBe(shown);
    } finally {
      await setup.dispose();
    }
  }
});

test("a click on the stashes' badge opens its details on the Stashes tab", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup, clickOn } = await render([], opened, [STASH], { view: "git" });
  try {
    await clickOn("stash (2)");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "stashes" });
  } finally {
    await setup.dispose();
  }
});

test("the stashes' badge is its own, not one of the refs' +N", async () => {
  const refs = [ref("v1.0.0", "tag"), ref("main", "branch"), ref("origin/main", "remote"), ref("origin/dev", "remote")];
  const { setup, moveTo } = await render([], undefined, [...refs, STASH], { view: "git" });
  try {
    expect(setup.captureCharFrame()).toContain("stash (2)");
    const over = await moveTo("+1", "origin/dev");
    expect(over.join("\n")).toContain("origin/dev");
    expect(over.join("\n").match(/stash \(2\)/g)?.length).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("on a tight row the stashes' badge folds into its own +N, whose click opens the Stashes tab", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  // The narrowest graph with its Author and Date columns (below 90 there are none, and the row has room again).
  const { setup, moveTo, clickOn } = await render([], opened, [ref("main", "branch"), STASH], {
    view: "git",
    width: 90,
  });
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("main");
    expect(frame).not.toContain("stash (2)");
    const over = await moveTo("+1", "stash (2)");
    expect(over.join("\n")).toContain("stash (2)");
    await clickOn("+1");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "stashes" });
  } finally {
    await setup.dispose();
  }
});

test("a click on a branch's or a tag's badge, or on the refs' +N, opens its details on the Info tab", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const refs = [ref("v1.0.0", "tag"), ref("main", "branch"), ref("origin/main", "remote"), ref("origin/dev", "remote")];
  const { setup, clickOn } = await render([], opened, refs, { view: "git" });
  try {
    for (const name of ["v1.0.0", "main", "+1"]) {
      opened.mockClear();
      await clickOn(name);
      expect(opened).toHaveBeenLastCalledWith(0, { tab: "info" });
    }
  } finally {
    await setup.dispose();
  }
});

test("a click on a provider's column opens the tab that column is about; on one with none, a double click as Enter", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup, doubleClickAt } = await render([], opened, [], { opens: ["first-tab", undefined] });
  try {
    // Its two cells, each `·······` with nothing in them.
    const line = setup.captureCharFrame().split("\n")[0] ?? "";
    await setup.mockMouse.moveTo(line.indexOf("·······") + 1, 0);
    await setup.mockMouse.click(line.indexOf("·······") + 1, 0);
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "first-tab" });
    await doubleClickAt(line.lastIndexOf("·······") + 1, 0);
    expect(opened).toHaveBeenLastCalledWith(0, undefined);
  } finally {
    await setup.dispose();
  }
});

test("a badge that a click opens something with shows it under the mouse: 20% lighter, a muted one brighter", async () => {
  const { setup, moveTo } = await render([], undefined, [ref("main", "branch"), STASH], { view: "git" });
  const theme = createThemeState().theme();
  const span = (text: string) => {
    const row = setup
      .captureCharFrame()
      .split("\n")
      .findIndex(line => line.includes(text));
    return setup.captureSpans().lines[row]?.spans.find(candidate => candidate.text.includes(text));
  };
  const bold = (text: string) => ((span(text)?.attributes ?? 0) & TextAttributes.BOLD) !== 0;
  try {
    const fill = span("main")?.bg;
    await moveTo("main");
    // The hover shows, and moves on with the mouse: on a slow runner a frame later.
    await eventually(async () => {
      await setup.renderOnce();
      expect(span("main")?.bg).not.toEqual(fill);
    });
    expect(bold("main")).toBe(false);
    await moveTo("stash (2)");
    await eventually(async () => {
      await setup.renderOnce();
      expect(span("main")?.bg).toEqual(fill);
    });
    expect(span("stash (2)")?.fg).toEqual(RGBA.fromHex(theme.foreground));
    await moveTo("Base");
    await eventually(async () => {
      await setup.renderOnce();
      expect(span("stash (2)")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    });
  } finally {
    await setup.dispose();
  }
});

function virtualClickClock() {
  let offset = 0;
  const real = monotonic.monotonicNow;
  const spy = spyOn(monotonic, "monotonicNow").mockImplementation(() => real() + offset);
  const baseWall = Date.now();
  return {
    advance(ms: number) {
      offset += ms;
      setSystemTime(new Date(baseWall + offset));
    },
    restore() {
      spy.mockRestore();
      setSystemTime();
    },
  };
}

test("a double click on a row's text opens it without selecting a word in it; a drag still selects", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const clock = virtualClickClock();
  const { setup, doubleClick } = await render([], opened, [], { view: "git" });
  try {
    await doubleClick("Head of the branch");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(setup.renderer.getSelection()).toBeNull();
    const line = setup.captureCharFrame().split("\n")[2] ?? "";
    const x = line.indexOf("Target moved on");
    clock.advance(DOUBLE_CLICK_PAST_MS);
    await setup.mockMouse.drag(x, 2, x + 5, 2);
    await setup.renderOnce();
    expect(setup.renderer.getSelection()?.getSelectedText()).toBe("Target");
  } finally {
    clock.restore();
    await setup.dispose();
  }
});

test("a single click on a badge that opens something opens it; on a row's text it only selects, a double click opens", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const clock = virtualClickClock();
  const { setup, clickOn, doubleClick } = await render([pullRef(118, TITLE)], opened, [ref("main", "branch")]);
  try {
    await clickOn("PR #118");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls", entry: "118" });
    clock.advance(DOUBLE_CLICK_PAST_MS);
    await clickOn("main");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "info" });
    clock.advance(DOUBLE_CLICK_PAST_MS);
    opened.mockClear();
    await clickOn("Head of the branch");
    expect(opened).not.toHaveBeenCalled();
    clock.advance(DOUBLE_CLICK_PAST_MS);
    await doubleClick("Head of the branch");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenLastCalledWith(0, undefined);
  } finally {
    clock.restore();
    await setup.dispose();
  }
});

test("a drag over a graph row's badge copies its name and opens nothing", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup } = await render([], opened, [ref("main", "branch")]);
  try {
    const y = setup
      .captureCharFrame()
      .split("\n")
      .findIndex(line => line.includes(" main "));
    const x = (setup.captureCharFrame().split("\n")[y] ?? "").indexOf(" main ") + 1;
    await setup.mockMouse.drag(x, y, x + "main".length - 1, y);
    await setup.renderOnce();
    expect(setup.renderer.getSelection()?.getSelectedText()).toBe("main");
    expect(opened).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("a hovered pull request's chip that goes (closed, folded into +N) takes its tooltip and its merge preview along", async () => {
  const [pulls, setPulls] = createSignal<readonly ProviderRef[]>([pullRef(118, TITLE)]);
  const { setup, app, moveTo } = await render(pulls, undefined, [ref("main", "branch")]);
  try {
    const over = await moveTo("PR #118", TITLE);
    expect(over.join("\n")).toContain(TITLE);
    expect(app.state.mergePreviewSpan()).not.toBeNull();
    // The row stays, with its branch's badge: only the chip goes.
    setPulls([]);
    await waitForFrame(setup, frame => !frame.includes(TITLE));
    expect(app.state.mergePreviewSpan()).toBeNull();
  } finally {
    await setup.dispose();
  }
});

test("a badge that fits and opens something says so under the mouse, the hint alone; the working tree's says nothing", async () => {
  const { setup, moveTo } = await render([], undefined, [ref("main", "branch"), STASH], { view: "git" });
  try {
    await moveTo("main", "│ click to open the Info tab │");
    await moveTo("stash (2)", "│ click to open the Stashes tab │");
  } finally {
    await setup.dispose();
  }
});
