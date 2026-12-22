import { expect, test } from "bun:test";
import { buildGraph } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { graphLaneLimit } from "../graph/viewport";
import { formatDateTime, formatGraphDate } from "../utils/date";
import GraphView from "./graph";
import { HoverTipHost } from "./hover-tip";

const SUBJECT = "Visible subject words that go on and on for a long while";

const commit = (hash: string, refs: Commit["refs"] = [], subject = SUBJECT): Commit => ({
  hash: hash.repeat(40),
  shortHash: hash.repeat(7),
  parents: [],
  subject,
  body: "",
  author: "Author",
  authorEmail: "author@example.com",
  authorDate: "2026-01-01T00:00:00Z",
  committer: "Author",
  committerEmail: "author@example.com",
  commitDate: "2026-01-01T00:00:00Z",
  refs,
});

/** The graph alone in a terminal `width` wide (no sidebar), its column sized for `lanes` lanes, at most `limit`. */
async function render(commits: Commit[], width: number, options: { lanes?: number; limit?: number } = {}) {
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  if (options.lanes) app.actions.setMaxGraphColumns(options.lanes);
  if (options.limit) app.actions.setGraphLaneLimit(options.limit);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <HoverTipHost>
            <GraphView />
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width, height: 12, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  return setup;
}

test("the graph shows at most 6 lanes narrower than 135 columns, 9 up to 179 and 12 from 180", () => {
  expect([90, 134, 135, 179, 180, 300].map(graphLaneLimit)).toEqual([6, 6, 9, 9, 12, 12]);
});

test("the graph's column is as wide as its lane limit lets it be, with the marks for scrolling sideways", async () => {
  const commitColumn = async (limit: number) => {
    const setup = await render([commit("a")], 160, { lanes: 20, limit });
    try {
      const row =
        setup
          .captureCharFrame()
          .split("\n")
          .find(line => line.includes("aaaaaaa")) ?? "";
      return row.indexOf("aaaaaaa");
    } finally {
      await setup.dispose();
    }
  };
  const [six, nine, twelve] = [await commitColumn(6), await commitColumn(9), await commitColumn(12)];
  // Each lane is 2 columns.
  expect(nine - six).toBe(6);
  expect(twelve - nine).toBe(6);
});

test("ref badges leave the subject at least half of the Description column", async () => {
  const refs: Commit["refs"] = [
    { name: "feature/one-long-branch-name", type: "branch", isCurrent: false },
    { name: "origin/feature/one-long-branch-name", type: "remote", isCurrent: false },
    { name: "v1.0.0", type: "tag", isCurrent: false },
  ];
  // 100 columns: the Description column is 48 wide (100 - padding 4 - graph 6 - hash 9 - 3 - Author 15 - Date 15).
  const setup = await render([commit("a", refs)], 100);
  try {
    const row =
      setup
        .captureCharFrame()
        .split("\n")
        .find(line => line.includes("aaaaaaa")) ?? "";
    expect(row).toContain(SUBJECT.slice(0, 23));
    expect(row).toContain("+2");
  } finally {
    await setup.dispose();
  }
});

test("a cut subject shows whole in a tooltip under the mouse; one that fits has none", async () => {
  const setup = await render([commit("a"), commit("b", [], "Short one")], 100);
  try {
    const lines = () => setup.captureCharFrame().split("\n");
    const hover = async (text: string) => {
      const row = lines().findIndex(line => line.includes(text));
      await setup.mockMouse.moveTo((lines()[row]?.indexOf(text) ?? 0) + 1, row);
      await setup.renderOnce();
    };
    await hover("Visible subject");
    // Its tooltip shows, and goes on one that fits: on a slow runner a frame later.
    await waitForFrame(setup, `│ ${SUBJECT} │`);
    await hover("Short one");
    await waitForFrame(setup, frame => !frame.includes(SUBJECT));
  } finally {
    await setup.dispose();
  }
});

test("in ancestry mode the selected merge's fan-out lines keep their junctions, dim: its children are not its ancestry", async () => {
  const child = (hash: string): Commit => ({ ...commit(hash), parents: ["d".repeat(40)] });
  const commits = [child("a"), child("b"), child("c"), { ...commit("d"), parents: [] }];
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  app.actions.setAncestrySet(new Set(["d".repeat(40)]));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <HoverTipHost>
            <GraphView />
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 14 },
  );
  try {
    await setup.renderOnce();
    const lines = setup.captureCharFrame().split("\n");
    const node = lines.findIndex(line => line.includes("ddddddd"));
    // The fan-out line above d's own line (its other one is d's line): a junction where c's lane joins, dim, not a
    // plain line through it. d's own line keeps its block.
    expect(lines[node - 1]?.trimStart()).toStartWith("├─┼─╯");
    expect(lines[node]?.trimStart()).toStartWith("█");
  } finally {
    await setup.dispose();
  }
});

test("in ancestry mode the path coming in from another lane turns down the merge's column in a curve", async () => {
  const child = (hash: string): Commit => ({ ...commit(hash), parents: ["d".repeat(40)] });
  const commits = [child("a"), child("b"), child("c"), { ...commit("d"), parents: [] }];
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  // c's lane joins d on the fan-out line above it: the path is c, then d.
  app.actions.setAncestrySet(new Set(["c".repeat(40), "d".repeat(40)]));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <HoverTipHost>
            <GraphView />
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 14 },
  );
  try {
    await setup.renderOnce();
    const lines = setup.captureCharFrame().split("\n");
    const node = lines.findIndex(line => line.includes("ddddddd"));
    // Only the path's shape: b's lane crossing it is under it, a's lane above is not part of it.
    expect(lines[node - 1]?.trimStart()).toStartWith("╭───╯");
  } finally {
    await setup.dispose();
  }
});

test("a commit's date shows its full date and time under the mouse", async () => {
  const setup = await render([commit("a")], 100);
  try {
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.findIndex(line => line.includes("aaaaaaa"));
    const shown = formatGraphDate(commit("a").authorDate);
    await setup.mockMouse.moveTo((lines[row]?.indexOf(shown) ?? 0) + 1, row);
    await waitForFrame(setup, `│ ${formatDateTime(commit("a").authorDate)} │`);
  } finally {
    await setup.dispose();
  }
});

test("a commit's author shows their name and email under the mouse", async () => {
  const setup = await render([commit("a")], 100);
  try {
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.findIndex(line => line.includes("aaaaaaa"));
    await setup.mockMouse.moveTo((lines[row]?.indexOf("Author") ?? 0) + 1, row);
    await waitForFrame(setup, "│ Author <author@example.com> │");
  } finally {
    await setup.dispose();
  }
});
