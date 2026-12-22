import { afterEach, expect, spyOn, test } from "bun:test";
import { mountApp } from "../../testing/app-harness";
import { testClipboard } from "../../testing/clipboard";
import { makeCommit } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { rgba, withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitFor, waitForFrame } from "../../testing/wait";
import { SELECTION_COPY_FLASH_MS } from "../hooks/use-selection-copy";
import { copySelectionColours, dragSelectionBg } from "../utils/selection-colours";
import Root from "./app";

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

test("text dragged over is copied as the mouse is let go, flashes in the copy's colour, then clears", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    const from = at(a, "Branch A work");
    const to = at(a, "Base commit here");
    const { renderer } = a.setup;
    const theme = a.themeState.theme();
    // While dragged, the text keeps its colours on a background tinted toward the copy's colour.
    const tint = dragSelectionBg(theme) ?? "";
    expect(renderer.selectionBg).toEqual(rgba(tint));
    expect(renderer.selectionFg).toBeUndefined();
    const colours = spyOn(renderer, "setSelectionColors");
    await a.setup.mockMouse.drag(from.x, from.y, to.end + 1, to.y);
    await eventually(() => expect(copy).toHaveBeenCalledWith("Branch A work\nBase commit here"));
    expect(colours.mock.calls[0]).toEqual(copySelectionColours(theme, true));
    // Nothing else says so: no notice over the screen.
    expect(a.rows().join("\n")).not.toContain("Copied");
    await waitFor(() => !renderer.hasSelection);
    // The next drag is tinted again.
    expect(colours.mock.calls.at(-1)).toEqual([tint, undefined]);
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
  });
});

test("a click that slips one cell selects the row and copies nothing", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    expect(a.state.cursorIndex()).toBe(0);
    const word = at(a, "Base commit here");
    // Pressed on the `e` of `Base`, let go on the space after it.
    await a.setup.mockMouse.drag(word.x + 3, word.y, word.x + 4, word.y);
    await eventually(() => expect(a.state.cursorIndex()).toBe(1));
    await settle(a.setup);
    expect(a.setup.renderer.hasSelection).toBe(false);
    expect(copy).not.toHaveBeenCalled();
  });
});

test("a drag over the graph's column headers leaves the focus on the details; a click focuses the graph", async () => {
  copy = spyOn(testClipboard, "copy");
  // Wide enough for the details beside the graph, not over it.
  await withSetup(await mountApp({ commits, width: 200, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    a.actions.setDetailFocused(true);
    const header = at(a, "Description");
    await a.setup.mockMouse.drag(header.x, header.y, header.end + 1, header.y);
    await eventually(() => expect(copy).toHaveBeenCalled());
    expect(a.state.detailFocused()).toBe(true);
    await a.click({ x: header.x, y: header.y });
    await eventually(() => expect(a.state.detailFocused()).toBe(false));
  });
});

test("a theme changed while a copy is marked is still followed after", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    const { renderer } = a.setup;
    const word = at(a, "Base commit here");
    await a.setup.mockMouse.drag(word.x, word.y, word.end, word.y);
    await eventually(() => expect(copy).toHaveBeenCalled());
    a.themeState.setTheme("nord");
    await waitFor(() => !renderer.hasSelection);
    a.themeState.setTheme("catppuccin-mocha");
    await settle();
    expect(renderer.selectionBg).toEqual(rgba(dragSelectionBg(a.themeState.theme()) ?? ""));
  });
});

test("a drag started while the last copy is marked is tinted as a drag at once, not in the copy's colour", async () => {
  copy = spyOn(testClipboard, "copy");
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    const { renderer } = a.setup;
    const theme = a.themeState.theme();
    const word = at(a, "Base commit here");
    await a.setup.mockMouse.drag(word.x, word.y, word.end + 1, word.y);
    await eventually(() => expect(copy).toHaveBeenCalled());
    const other = at(a, "Branch A work");
    await a.setup.mockMouse.pressDown(other.x, other.y);
    await a.setup.mockMouse.moveTo(other.end, other.y);
    // Well within the copy's mark.
    await waitFor(() => renderer.selectionBg?.equals(rgba(dragSelectionBg(theme) ?? "")), {
      timeoutMs: SELECTION_COPY_FLASH_MS / 4,
    });
    await a.setup.mockMouse.release(other.end, other.y);
  });
});

test("text dragged over in the startup project selector is copied", async () => {
  copy = spyOn(testClipboard, "copy");
  const setup = await testRender(
    () => (
      <Root
        repoPath="/repo/missing"
        startupMode={{ kind: "selector", knownRepos: [{ path: "/repo/alpha", appName: "Alpha" }] }}
      />
    ),
    { width: 110, height: 40, useMouse: true },
  );
  try {
    const frame = await waitForFrame(setup, "Alpha");
    const lines = frame.split("\n");
    const y = lines.findIndex(line => line.includes("Alpha"));
    const x = lines[y]?.indexOf("Alpha") ?? 0;
    await setup.mockMouse.drag(x, y, x + 5, y);
    await eventually(() => expect(copy).toHaveBeenCalledWith("Alpha"));
  } finally {
    await setup.dispose();
  }
});

test("a copy the clipboard refused flashes in the error's colour", async () => {
  copy = spyOn(testClipboard, "copy").mockReturnValue(false);
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await waitForFrame(a.setup, "Base commit here");
    a.setup.renderer.copyToClipboardOSC52 = () => false;
    const colours = spyOn(a.setup.renderer, "setSelectionColors");
    const word = at(a, "Base commit here");
    await a.setup.mockMouse.drag(word.x, word.y, word.end + 1, word.y);
    const theme = a.themeState.theme();
    await eventually(() => expect(colours.mock.calls[0]).toEqual(copySelectionColours(theme, false)));
    await waitFor(() => !a.setup.renderer.hasSelection);
  });
});
