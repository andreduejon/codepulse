import { expect, test } from "bun:test";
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

/** GitHub's view of a pull request whose branch points at `a`, into the branch at `b`. */
async function render() {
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
  const pull = {
    name: "PR #118",
    whole: true,
    about: { title: TITLE, detail: "feature/payments-retry → main" },
    preview: { head: hash("a"), base: hash("b"), baseRef: "main" },
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <GraphColumnsContext.Provider
            value={view =>
              view === GITHUB_ID ? { ...CI_GRAPH_COLUMNS, refs: sha => (sha === hash("a") ? [pull] : []) } : null
            }
          >
            <HoverTipHost>
              <GraphView />
            </HoverTipHost>
          </GraphColumnsContext.Provider>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 150, height: 16, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  const lines = () => setup.captureCharFrame().split("\n");
  const moveTo = async (text: string) => {
    const row = lines().findIndex(line => line.includes(text));
    await setup.mockMouse.moveTo((lines()[row]?.indexOf(text) ?? 0) + 1, row);
    await Bun.sleep(300);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  return { setup, app, moveTo };
}

test("a pull request's badge in the graph shows its title and branches, and previews its merge, under the mouse", async () => {
  const { setup, app, moveTo } = await render();
  try {
    expect(setup.captureCharFrame()).not.toContain("◀");
    const over = await moveTo("PR #118");
    expect(over).toContain(TITLE);
    expect(over).toContain("feature/payments-retry → main");
    expect(app.state.mergePreviewSpan()).not.toBeNull();
    expect(over).toContain("◀");
    const away = await moveTo("Base");
    expect(away).not.toContain(TITLE);
    expect(app.state.mergePreviewSpan()).toBeNull();
    expect(away).not.toContain("◀");
  } finally {
    setup.renderer.destroy();
  }
});
