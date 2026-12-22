import { expect, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, waitFor, waitForFrame } from "../../testing/wait";

const hash = (c: string) => c.repeat(40);
// Three branches start from Base: two lines above its own join their lanes to its line.
const commits = [
  makeCommit({ hash: hash("a"), subject: "Branch A", parents: [hash("b")] }),
  makeCommit({ hash: hash("c"), subject: "Branch C", parents: [hash("b")] }),
  makeCommit({ hash: hash("d"), subject: "Branch D", parents: [hash("b")] }),
  makeCommit({ hash: hash("b"), subject: "Base", parents: [] }),
];

type App = Awaited<ReturnType<typeof mountApp>>;
/** What Base's node column draws on its own line and on each line above it, up to the commit above it. */
const baseColumn = (a: App) => {
  const y = a.lineIndex("Base");
  const x = (a.rows()[y] ?? "").indexOf("█");
  const above = a.lineIndex("Branch D") + 2;
  return {
    x,
    y,
    glyphs: a
      .rows()
      .slice(above, y + 1)
      .map(row => row[x]),
  };
};

test("a commit that starts several branches is one block, and a tall bar with Tall blocks on", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base");
    expect(baseColumn(a).glyphs).toEqual(["├", "█"]);
  });
  await withSetup(await mountApp({ commits, width: 120, height: 30, config: { tallCommitBlocks: true } }), async a => {
    await waitForFrame(a.setup, "Base");
    expect(baseColumn(a).glyphs).toEqual(["█", "█"]);
  });
});

test("a tall block's line above the commit is its node: lighter under the mouse, its tooltip, and a click is ancestry mode", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30, config: { tallCommitBlocks: true } }), async a => {
    await waitForFrame(a.setup, "Base");
    const { x, y } = baseColumn(a);
    const colour = (row: number) => String(a.cellAt(x, row)?.fg);
    const before = [colour(y - 1), colour(y)];
    await a.move({ x, y: y - 1 });
    // The whole block lightens, its own line too, and the node says what a click does.
    await waitFor(() => colour(y - 1) !== before[0] && colour(y) !== before[1]);
    await waitForFrame(a.setup, "click to enable ancestry mode");
    await a.click({ x, y: y - 1 });
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("b")));
  });
});

test("a click on a tall block's line above the commit is ancestry mode, also before a frame shows the hover it lit", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30, config: { tallCommitBlocks: true } }), async a => {
    await waitForFrame(a.setup, "Base");
    const { x, y } = baseColumn(a);
    // The mouse comes onto the node, which lightens the block's lines, and presses before the next frame.
    await a.setup.mockMouse.moveTo(x, y - 1);
    await a.setup.mockMouse.click(x, y - 1);
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("b")));
  });
});

test("Tall blocks is a Menu preference below Show all branches, saved and drawn at once", async () => {
  const repo = resolve("/repo/tall-blocks");
  await withSetup(await mountApp({ repo, commits, height: 70 }), async a => {
    await a.key("m");
    for (let step = 0; step < 40 && !a.frame().includes("Tall blocks"); step++) await a.key("ARROW_DOWN");
    expect(a.lineIndex("Tall blocks")).toBe(a.lineIndex("Show all branches") + 1);
    expect(a.line("Tall blocks")).toContain("[off]");
    await a.click("Tall blocks");
    expect(a.line("Tall blocks")).toContain("[on]");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(expect.objectContaining({ tallCommitBlocks: true }), repo);
    await a.key("ESCAPE");
    await waitFor(() => baseColumn(a).glyphs[0] === "█");
  });
});
