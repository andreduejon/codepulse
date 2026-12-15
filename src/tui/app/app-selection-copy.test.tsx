import { afterEach, expect, spyOn, test } from "bun:test";
import { mountApp } from "../../testing/app-harness";
import { testClipboard } from "../../testing/clipboard";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { selectionCopyNotice } from "../hooks/use-selection-copy";

const hash = (c: string) => c.repeat(40);
const commits = [
  makeCommit({ hash: hash("a"), subject: "Branch A work", parents: [hash("b")] }),
  makeCommit({ hash: hash("b"), subject: "Base commit here", parents: [] }),
];

type App = Awaited<ReturnType<typeof mountApp>>;
/** Where a text starts on screen, and where it ends (its last column). */
const at = (a: App, text: string) => {
  const y = a.lineIndex(text);
  const x = (a.rows()[y] ?? "").indexOf(text);
  return { x, y, end: x + text.length - 1 };
};

let copy: ReturnType<typeof spyOn<typeof testClipboard, "copy">>;
afterEach(() => copy?.mockRestore());

test("text dragged over goes to the clipboard as the mouse is let go, a notice says so, and no highlight stays", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    const from = at(a, "Branch A work");
    const to = at(a, "Base commit here");
    await a.setup.mockMouse.drag(from.x, from.y, to.end + 1, to.y);
    await eventually(() => expect(copy).toHaveBeenCalledWith("Branch A work\nBase commit here"));
    const frame = await waitForFrame(a.setup, "Copied 2 lines");
    expect(frame).toContain("Branch A work");
    expect(a.setup.renderer.hasSelection).toBe(false);
  });
});

test("a click or a double click on text copies nothing and leaves no highlight", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    const word = at(a, "commit here");
    await a.click({ x: word.x, y: word.y });
    await settle(a.setup);
    expect(a.setup.renderer.hasSelection).toBe(false);
    await a.setup.mockMouse.doubleClick(word.x, word.y);
    await settle(a.setup);
    expect(a.setup.renderer.hasSelection).toBe(false);
    expect(copy).not.toHaveBeenCalled();
    expect(a.rows().join("\n")).not.toContain("Copied");
  });
});

test("a copy the clipboard refused says so", async () => {
  copy = spyOn(testClipboard, "copy").mockReturnValue(false);
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    a.setup.renderer.copyToClipboardOSC52 = () => false;
    const word = at(a, "Base commit here");
    await a.setup.mockMouse.drag(word.x, word.y, word.end + 1, word.y);
    await waitForFrame(a.setup, "Not copied");
  });
});

test("a copy's notice counts lines, or characters on one line, and shows the first line with something on it", () => {
  expect(selectionCopyNotice("abc", true)).toEqual({ copied: true, title: "Copied 3 characters", detail: "abc" });
  expect(selectionCopyNotice("a", true).title).toBe("Copied 1 character");
  expect(selectionCopyNotice("  \n  second\nthird", true)).toEqual({
    copied: true,
    title: "Copied 3 lines",
    detail: "second",
  });
  expect(selectionCopyNotice("abc", false)).toEqual({
    copied: false,
    title: "Not copied",
    detail: "The clipboard couldn't be reached.",
  });
});
