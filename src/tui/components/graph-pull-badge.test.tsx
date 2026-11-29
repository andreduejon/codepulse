import { expect, mock, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { buildGraph } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { GITHUB_ID } from "../../core/github/id";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import { CI_GRAPH_COLUMNS } from "../providers/shared/ci-columns";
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
  about: { title, from: "feature/payments-retry", into: "main" },
  preview: { head: hash("a"), base: hash("b"), baseRef: "main" },
  open: { tab: "pulls", entry: String(number) },
});

/** GitHub's view with pull requests whose branch points at `a`, into the branch at `b`. */
async function render(pulls = [pullRef(118, TITLE)], onOpenRow?: (index: number, opens?: unknown) => void) {
  const commits = [
    commit("a", ["c"], "Head of the branch"),
    commit("b", ["c"], "Target moved on"),
    commit("c", [], "Base"),
  ];
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  app.actions.setActiveProviderView(GITHUB_ID);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <GraphColumnsContext.Provider
            value={view =>
              view === GITHUB_ID ? { ...CI_GRAPH_COLUMNS, refs: sha => (sha === hash("a") ? pulls : []) } : null
            }
          >
            <HoverTipHost>
              <GraphView onOpenRow={onOpenRow} />
            </HoverTipHost>
          </GraphColumnsContext.Provider>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 150, height: 24, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  const lines = () => setup.captureCharFrame().split("\n");
  const moveTo = async (text: string) => {
    const row = lines().findIndex(line => line.includes(text));
    await setup.mockMouse.moveTo((lines()[row]?.indexOf(text) ?? 0) + 1, row);
    await Bun.sleep(300);
    await setup.renderOnce();
    return setup.captureCharFrame().split("\n");
  };
  const doubleClick = async (text: string) => {
    const row = lines().findIndex(line => line.includes(text));
    const x = (lines()[row]?.indexOf(text) ?? 0) + 1;
    await setup.mockMouse.moveTo(x, row);
    await setup.mockMouse.click(x, row);
    await setup.mockMouse.click(x, row);
    await setup.renderOnce();
  };
  return { setup, app, moveTo, doubleClick };
}

/** The tooltip line with the pull request's badge, its target ◀ its branch; the next one has its title. */
const pullLine = (frame: string[], number: number) =>
  frame.findIndex(line => new RegExp(`│ +PR #${number} +main +◀ +feature/payments-retry +│`).test(line));

test("a pull request's badge in the graph shows its target ◀ its branch, its title below, and previews its merge", async () => {
  const { setup, app, moveTo } = await render();
  try {
    expect(setup.captureCharFrame()).not.toContain("◀");
    const over = await moveTo("PR #118");
    const line = pullLine(over, 118);
    expect(line).toBeGreaterThanOrEqual(0);
    expect(over[line + 1]).toContain(TITLE);
    expect(app.state.mergePreviewSpan()).not.toBeNull();
    const away = await moveTo("Base");
    expect(away.join("\n")).not.toContain(TITLE);
    expect(app.state.mergePreviewSpan()).toBeNull();
    expect(away.join("\n")).not.toContain("◀");
  } finally {
    setup.renderer.destroy();
  }
});

test("the +N of pull requests lists each it holds the same way, with no preview: it stands for several", async () => {
  const { setup, app, moveTo } = await render([1, 2, 3, 4, 5].map(number => pullRef(number, `Title of ${number}`)));
  try {
    const over = await moveTo("+2");
    expect(over[pullLine(over, 4) + 1]).toContain("Title of 4");
    expect(over[pullLine(over, 5) + 1]).toContain("Title of 5");
    expect(pullLine(over, 3)).toBe(-1);
    expect(app.state.mergePreviewSpan()).toBeNull();
  } finally {
    setup.renderer.destroy();
  }
});

test("a double click on a pull request's badge opens its details on that pull request; elsewhere on the row, as Enter", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup, doubleClick } = await render([pullRef(118, TITLE)], opened);
  try {
    await doubleClick("PR #118");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls", entry: "118" });
    await doubleClick("Head of the branch");
    expect(opened).toHaveBeenLastCalledWith(0, undefined);
  } finally {
    setup.renderer.destroy();
  }
});

test("a double click on the +N of pull requests opens the first it holds", async () => {
  const opened = mock((_index: number, _opens?: unknown) => {});
  const { setup, doubleClick } = await render(
    [1, 2, 3, 4, 5].map(number => pullRef(number, `Title of ${number}`)),
    opened,
  );
  try {
    await doubleClick("+2");
    expect(opened).toHaveBeenLastCalledWith(0, { tab: "pulls", entry: "4" });
  } finally {
    setup.renderer.destroy();
  }
});
