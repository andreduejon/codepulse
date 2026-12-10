import { expect, test } from "bun:test";
import { buildGraph } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { makeCommit } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { screenHelpers, withSetup } from "../../testing/ui-harness";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { graphLaneLimit } from "../graph/viewport";
import { formatDateTime, formatGraphDate } from "../utils/date";
import GraphView from "./graph";
import { HoverTipHost } from "./hover-tip";

const SUBJECT = "Visible subject words that go on and on for a long while";
const commit = (ch: string, refs: Commit["refs"] = [], subject = SUBJECT, parents: string[] = []): Commit =>
  makeCommit({
    hash: ch.repeat(40),
    shortHash: ch.repeat(7),
    parents,
    subject,
    author: "Author",
    authorEmail: "author@example.com",
    authorDate: "2026-01-01T00:00:00Z",
    committerDate: undefined,
    commitDate: "2026-01-01T00:00:00Z",
    refs,
  } as Partial<Commit>);

async function render(
  commits: Commit[],
  width: number,
  options: { lanes?: number; limit?: number; ancestry?: string[]; height?: number } = {},
) {
  const app = createAppState(100, 0, 0);
  app.actions.setGraphRows(buildGraph(commits));
  app.actions.setCommits(commits);
  app.actions.setLoading(false);
  app.actions.setHasMore(false);
  if (options.lanes) app.actions.setMaxGraphColumns(options.lanes);
  if (options.limit) app.actions.setGraphLaneLimit(options.limit);
  if (options.ancestry) app.actions.setAncestrySet(new Set(options.ancestry));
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
    { width, height: options.height ?? 12, useMouse: true, enableMouseMovement: true },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  const hover = async (text: string) => {
    const p = s.point(text);
    await setup.mockMouse.moveTo(p.x, p.y);
    await setup.renderOnce();
  };
  return { ...setup, ...s, hover };
}

test("graph lane limits and column width scale by 2 columns per lane", async () => {
  expect([90, 134, 135, 179, 180, 300].map(graphLaneLimit)).toEqual([6, 6, 9, 9, 12, 12]);
  const col = async (limit: number) => {
    let idx = 0;
    await withSetup(await render([commit("a")], 160, { lanes: 20, limit }), async t => {
      idx = t.line("aaaaaaa").indexOf("aaaaaaa");
    });
    return idx;
  };
  const [six, nine, twelve] = [await col(6), await col(9), await col(12)];
  expect(nine - six).toBe(6);
  expect(twelve - nine).toBe(6);
});

test("ref badges leave the subject at least half of the Description column", async () => {
  const refs: Commit["refs"] = [
    { name: "feature/one-long-branch-name", type: "branch", isCurrent: false },
    { name: "origin/feature/one-long-branch-name", type: "remote", isCurrent: false },
    { name: "v1.0.0", type: "tag", isCurrent: false },
  ];
  await withSetup(await render([commit("a", refs)], 100), async t => {
    expect(t.line("aaaaaaa")).toContain(SUBJECT.slice(0, 23));
    expect(t.line("aaaaaaa")).toContain("+2");
  });
});

test("hovering cut subject, date, and author shows tooltips; fitting subject shows none", async () => {
  await withSetup(await render([commit("a"), commit("b", [], "Short one")], 100), async t => {
    const rowA = t.lineIndex("aaaaaaa");
    const lineA = t.rows()[rowA] ?? "";
    const shortPt = t.point("Short one");
    await t.hover("Visible subject");
    expect(t.frame()).toContain(`│ ${SUBJECT} │`);
    await t.mockMouse.moveTo(shortPt.x, shortPt.y);
    await t.renderOnce();
    expect(t.frame()).not.toContain(SUBJECT);
    const shown = formatGraphDate(commit("a").authorDate);
    await t.mockMouse.moveTo(lineA.indexOf(shown) + 1, rowA);
    await t.renderOnce();
    expect(t.frame()).toContain(`│ ${formatDateTime(commit("a").authorDate)} │`);
    await t.mockMouse.moveTo(lineA.indexOf("Author") + 1, rowA);
    await t.renderOnce();
    expect(t.frame()).toContain("│ Author <author@example.com> │");
  });
});

test.each([
  ["dim junctions for selected merge fan-out", ["d"], "├─┼─╯", true],
  ["curved path entering from another lane", ["c", "d"], "╭───╯", false],
] as const)("ancestry mode: %s", async (_label, hashes, expectedAbove, checkBlock) => {
  const d = "d".repeat(40);
  const commits = [
    commit("a", [], SUBJECT, [d]),
    commit("b", [], SUBJECT, [d]),
    commit("c", [], SUBJECT, [d]),
    commit("d"),
  ];
  await withSetup(await render(commits, 100, { ancestry: hashes.map(h => h.repeat(40)), height: 14 }), async t => {
    const node = t.lineIndex("ddddddd");
    expect(t.rows()[node - 1]?.trimStart()).toStartWith(expectedAbove);
    if (checkBlock) expect(t.rows()[node]?.trimStart()).toStartWith("█");
  });
});
