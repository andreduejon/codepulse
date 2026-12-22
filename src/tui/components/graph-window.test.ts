/** The graph mounts only the rows near the screen; the rows' computed heights match what they draw. */
import { expect, test } from "bun:test";
import type { Renderable, ScrollBoxRenderable } from "@opentui/core";
import { createComponent } from "solid-js";
import { buildGraph, getMaxGraphColumns } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import GraphView from "./graph";
import { graphRowHeight } from "./graph-line";

const hash = (name: string) => name.padStart(40, "0");

const makeCommit = (id: string, parents: string[], subject = `commit ${id}`): Commit => ({
  hash: id,
  shortHash: id.slice(-7),
  parents,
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

/** A straight line of commits. */
const line = (count: number): Commit[] =>
  Array.from({ length: count }, (_, index) =>
    makeCommit(hash(`a${index}`), index < count - 1 ? [hash(`a${index + 1}`)] : [], `Commit ${index}`),
  );

/** Merges, branches off one commit (fan-out) and lanes beside each other: rows of every height. */
const branchy = (): Commit[] => {
  const commits: Commit[] = [];
  for (let block = 0; block < 6; block++) {
    const base = hash(`b${block + 1}`);
    commits.push(makeCommit(hash(`m${block}`), [hash(`x${block}`), hash(`y${block}`)], `Merge ${block}`));
    commits.push(makeCommit(hash(`x${block}`), [base]));
    commits.push(makeCommit(hash(`y${block}`), [hash(`z${block}`)]));
    commits.push(makeCommit(hash(`z${block}`), [base]));
    commits.push(makeCommit(hash(`w${block}`), [base]));
    commits.push(makeCommit(hash(`b${block}`), [base]));
  }
  commits.push(makeCommit(hash("b6"), []));
  return commits;
};

async function mount(height = 40) {
  let app!: ReturnType<typeof createAppState>;
  let scrollbox!: ScrollBoxRenderable;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setLoading(false);
      app.actions.setHasMore(false);
      return createComponent(ThemeContext.Provider, {
        value: createThemeState(),
        get children() {
          return createComponent(AppStateContext.Provider, {
            value: app,
            get children() {
              return createComponent(GraphView, { scrollboxRef: element => (scrollbox = element) });
            },
          });
        },
      });
    },
    { width: 160, height },
  );
  const show = async (commits: Commit[]) => {
    const rows = buildGraph(commits);
    app.actions.setGraphRows(rows);
    app.actions.setMaxGraphColumns(getMaxGraphColumns(rows));
    await setup.renderOnce();
    return rows;
  };
  return { app, setup, show, scrollbox: () => scrollbox };
}

const count = (node: Renderable): number => 1 + node.getChildren().reduce((sum, child) => sum + count(child), 0);

test("the graph mounts the rows near the screen, not all of them, and the cursor brings the next ones", async () => {
  const { app, setup, show } = await mount();
  try {
    await show(line(100));
    const hundred = count(setup.renderer.root);
    await show(line(2_000));
    expect(count(setup.renderer.root)).toBeLessThan(hundred * 2);
    app.actions.moveCursor(1_999);
    for (let frame = 0; frame < 5; frame++) await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Commit 1999");
    expect(setup.captureCharFrame()).not.toContain("Commit 0 ");
  } finally {
    await setup.dispose();
  }
});

test("each row is as tall as its computed height", async () => {
  // Shorter than the graph, so the scrollbox is as tall as its content; all rows still mount (the overscan).
  const { setup, show, scrollbox } = await mount(20);
  try {
    const rows = await show(branchy());
    expect(rows.some(row => (row.fanOutRows?.length ?? 0) > 0)).toBe(true);
    const total = rows.reduce((sum, row, index) => sum + graphRowHeight(row, index === rows.length - 1), 0);
    await setup.renderOnce();
    expect(scrollbox().scrollHeight).toBe(total);
  } finally {
    await setup.dispose();
  }
});

test("a shown load that keeps the selected row brings it into view again", async () => {
  const { app, setup, show } = await mount(20);
  try {
    await show(line(200));
    app.actions.moveCursor(150);
    await waitForFrame(setup, "Commit 150");
    app.actions.setLoading(true);
    await setup.renderOnce();
    // As a load ends: the new rows and the loading's end in one go, no frame between.
    const rows = buildGraph(line(200));
    app.actions.setGraphRows(rows);
    app.actions.setCursorIndex(150);
    app.actions.setScrollTargetIndex(150);
    app.actions.setLoading(false);
    await waitForFrame(setup, "Commit 150", { timeoutMs: 1_000 });
  } finally {
    await setup.dispose();
  }
});

test("a branch junction taller than the screen shows its commit's line when the cursor comes to it", async () => {
  const { app, setup, show } = await mount(12);
  try {
    const tips = Array.from({ length: 15 }, (_, index) => makeCommit(hash(`t${index}`), [hash("base")]));
    const rows = await show([...tips, makeCommit(hash("base"), [], "The junction")]);
    expect(graphRowHeight(rows[15], true)).toBeGreaterThan(12);
    app.actions.moveCursor(15);
    await waitForFrame(setup, "The junction");
  } finally {
    await setup.dispose();
  }
});
