import { expect, test } from "bun:test";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, pause, settle, waitFor, waitForFrame } from "../../testing/wait";
import { DOUBLE_CLICK_MS } from "../utils/double-click";

const hash = (c: string) => c.repeat(40);
// A merge whose second parent's lane passes by the first parent's row: `█ │` there.
const commits = [
  makeCommit({ hash: hash("m"), subject: "Merge feature", parents: [hash("a"), hash("f")] }),
  makeCommit({ hash: hash("f"), subject: "Feature work", parents: [hash("b")] }),
  makeCommit({ hash: hash("a"), subject: "Main work", parents: [hash("b")] }),
  makeCommit({ hash: hash("b"), subject: "Base", parents: [] }),
];

type App = Awaited<ReturnType<typeof mountApp>>;
/** A row's node, or the lane passing by it: the first or second graph mark on the row with that subject. */
const nodeOf = (a: App, subject: string, mark = "█") => {
  const y = a.lineIndex(subject);
  return { x: (a.rows()[y] ?? "").indexOf(mark), y };
};

test("a click on a node selects its commit and turns ancestry on there, a second click turns it off", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    await a.click(nodeOf(a, "Main work"));
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("a")));
    expect(a.state.cursorIndex()).toBe(2);
    expect([...(a.state.ancestrySet() ?? [])].sort()).toEqual([hash("a"), hash("b"), hash("m")]);
    // Past a double click's time: the second click is one of its own.
    await pause(DOUBLE_CLICK_MS + 200);
    // A pause can end mid-draw: the screen is read once no draw is under way.
    await settle();
    await a.click(nodeOf(a, "Main work"));
    await eventually(() => expect(a.state.ancestrySet()).toBeNull());
    expect(a.state.ancestryAnchor()).toBeNull();
  });
});

test("a click on another commit's node moves ancestry there", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    await a.click(nodeOf(a, "Main work"));
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("a")));
    // Merge feature is in the chain: a click on its row would leave the anchor, a click on its node moves it.
    await a.click(nodeOf(a, "Merge feature"));
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("m")));
    await a.click(nodeOf(a, "Feature work"));
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("f")));
    expect(a.state.ancestrySet()?.has(hash("a"))).toBe(false);
  });
});

test("a click beside the node, on a lane passing by or the subject, only selects the row", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    await a.click(nodeOf(a, "Main work", "│"));
    await eventually(() => expect(a.state.cursorIndex()).toBe(2));
    await a.click("Feature work");
    await eventually(() => expect(a.state.cursorIndex()).toBe(1));
    expect(a.state.ancestrySet()).toBeNull();
  });
});

test("the mouse on a node says what a click does there, on a lane passing by nothing", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    await a.move(nodeOf(a, "Main work"));
    await waitForFrame(a.setup, "click to enable ancestry mode");
    await a.move(nodeOf(a, "Main work", "│"));
    await waitForFrame(a.setup, frame => !frame.includes("enable ancestry mode"));
    await a.click(nodeOf(a, "Main work"));
    await a.move(nodeOf(a, "Base"));
    await a.move(nodeOf(a, "Main work"));
    await waitForFrame(a.setup, "click to disable ancestry mode");
  });
});

test("the node under the mouse is lighter, as a badge a click opens, and its colour again once the mouse leaves", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    const node = nodeOf(a, "Main work");
    const colour = () => String(a.cellAt(node.x, node.y)?.fg);
    const before = colour();
    await a.move(node);
    await waitFor(() => colour() !== before);
    // The lane passing by on the same row isn't the node: it doesn't count, and the node is as it was.
    await a.move(nodeOf(a, "Main work", "│"));
    await waitFor(() => colour() === before);
  });
});

test("a double click on a node opens the commit's details, ancestry as the first click set it", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    const node = nodeOf(a, "Main work");
    await a.click(node);
    await a.click(node);
    await eventually(() => expect(a.state.detailFor("graph").detailFocused()).toBe(true));
    expect(a.state.ancestryAnchor()).toBe(hash("a"));
  });
});

test("in search mode a click on a node only selects its row, says nothing, and the search stays", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    a.actions.setSearchQuery("work");
    await waitFor(() => a.state.highlightMode() === "search");
    await a.move(nodeOf(a, "Main work"));
    await a.click(nodeOf(a, "Main work"));
    await eventually(() => expect(a.state.cursorIndex()).toBe(2));
    expect(a.state.ancestrySet()).toBeNull();
    expect(a.state.searchQuery()).toBe("work");
    // Past the tooltip's delay (500 ms), so a tooltip on its way would show by now.
    await pause(800);
    await settle(a.setup);
    expect(a.rows().join("\n")).not.toContain("ancestry mode");
  });
});

test("in path mode a click on a node only selects its row, and the path stays", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    const main = a.state.graphRows().find(row => row.commit.subject === "Main work")?.commit.hash ?? "";
    a.actions.setPathFilter("src");
    a.actions.setPathMatchSet(new Set([main]));
    await waitFor(() => a.state.highlightMode() === "path");
    await a.move(nodeOf(a, "Main work"));
    await a.click(nodeOf(a, "Main work"));
    await eventually(() => expect(a.state.cursorIndex()).toBe(2));
    expect(a.state.ancestrySet()).toBeNull();
    expect(a.state.pathFilter()).toBe("src");
    expect(a.state.highlightMode()).toBe("path");
  });
});

// Branches side by side, more than the graph shows at 80 columns: the last ones' nodes are out of sight to the right.
const wide = [
  ...Array.from({ length: 14 }, (_, i) =>
    makeCommit({ hash: hash(String.fromCharCode(97 + i)), subject: `Branch ${i}`, parents: [hash("z")] }),
  ),
  makeCommit({ hash: hash("z"), subject: "Root", parents: [] }),
];

test("the graph scrolled sideways: a click on the ▶ that stands for a node out of sight is a click on the node", async () => {
  // The loader counts the lanes (the test's app has none): 14, more than 80 columns show.
  const onLoader = (options: { actions: { setMaxGraphColumns: (lanes: number) => void } }) =>
    options.actions.setMaxGraphColumns(14);
  await withSetup(await mountApp({ commits: wide, width: 80, height: 40, onLoader }), async a => {
    await waitForFrame(a.setup, "Branch 13");
    const y = a.lineIndex("Branch 13");
    const x = (a.rows()[y] ?? "").indexOf("▶");
    expect(x).toBeGreaterThanOrEqual(0);
    await a.click({ x, y });
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("n")));
  });
});

test("the graph scrolling sideways under a still mouse (j/k to another lane) leaves the node it lit, its tooltip closed", async () => {
  const onLoader = (options: { actions: { setMaxGraphColumns: (lanes: number) => void } }) =>
    options.actions.setMaxGraphColumns(14);
  await withSetup(await mountApp({ commits: wide, width: 80, height: 40, onLoader }), async a => {
    await waitForFrame(a.setup, "Branch 13");
    const y = a.lineIndex("Branch 13");
    const x = (a.rows()[y] ?? "").indexOf("▶");
    const colour = () => String(a.cellAt(x, y)?.fg);
    const before = colour();
    await a.move({ x, y });
    await waitForFrame(a.setup, "click to enable ancestry mode");
    expect(colour()).not.toBe(before);
    // The cursor down to Branch 13: the graph scrolls to its lane, and the ▶ under the mouse is gone.
    for (let row = 0; row < 13; row++) a.setup.mockInput.pressKey("j");
    await eventually(() => expect(a.state.cursorIndex()).toBe(13));
    await waitFor(() => !(a.rows()[y] ?? "").includes("▶"));
    // Past the tooltip's delay: it stays closed.
    await pause(800);
    await settle(a.setup);
    expect(a.rows().join("\n")).not.toContain("ancestry mode");
    // Its node, in sight now beside the mouse, isn't lit: it has the colour it keeps once the mouse is elsewhere.
    const node = (a.rows()[y] ?? "").indexOf("█");
    expect(node).not.toBe(x);
    const shown = String(a.cellAt(node, y)?.fg);
    await a.move("Branch 0");
    await settle(a.setup);
    expect(String(a.cellAt(node, y)?.fg)).toBe(shown);
  });
});

test("a key closes the node's overview, and it stays closed when what it says changes, until the mouse moves", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Main work");
    await a.move(nodeOf(a, "Main work"));
    await waitForFrame(a.setup, "click to enable ancestry mode");
    // `a` closes it, then turns ancestry on at the cursor's commit: what the overview says changes under the mouse.
    a.setup.mockInput.pressKey("a");
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("m")));
    // Past the tooltip's delay: it stays closed.
    await pause(800);
    await settle(a.setup);
    expect(a.rows().join("\n")).not.toContain("ancestry mode");
    await a.move(nodeOf(a, "Main work"));
    await waitForFrame(a.setup, "ancestry mode");
  });
});

test("the graph's letter keys held with ctrl or alt do nothing: ctrl+a is no a", async () => {
  await withSetup(await mountApp({ commits }), async a => {
    await waitForFrame(a.setup, "Main work");
    for (const modifiers of [{ ctrl: true }, { meta: true }]) {
      await a.key("a", modifiers);
      await settle();
      expect(a.state.ancestryAnchor()).toBeNull();
    }
    // Without: ancestry, as ever.
    await a.key("a");
    await eventually(() => expect(a.state.ancestryAnchor()).toBe(hash("m")));
  });
});
