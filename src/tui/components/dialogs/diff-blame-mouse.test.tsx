import { expect, mock, spyOn, test } from "bun:test";
import { ScrollBoxRenderable, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import * as repo from "../../../adapters/git/repo";
import type { BlameLine, DiffLine, DiffSource, DiffTarget } from "../../../core/git/types";
import { testRender } from "../../../testing/render";
import { descendants, MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../../testing/wait";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { cellWidth } from "../../utils/terminal-text";
import { getStandardDialogFrame } from "./dialog-chrome";
import DiffBlameDialog from "./diff-blame-dialog";
import { BLAME_COL_WIDTH } from "./diff-line-row";

async function renderDiff(long = false, height = 30, source: DiffSource = "commit") {
  const lines: DiffLine[] = long
    ? Array.from({ length: 200 }, (_, i) => ({
        type: "context",
        content: `row-${String(i + 1).padStart(3, "0")}`,
        oldLineNo: i + 1,
        newLineNo: i + 1,
      }))
    : [
        { type: "context", content: `shared ${"x".repeat(110)} WRAP-END`, oldLineNo: 2, newLineNo: 2 },
        { type: "delete", content: "removed-line", oldLineNo: 3 },
        { type: "add", content: "added-line", newLineNo: 3 },
      ];
  const diffSpy = spyOn(repo, "getFileDiff").mockImplementation(async (_repo, _hash, filePath) => ({
    filePath,
    isBinary: false,
    hunks: [{ oldStart: 2, oldCount: 2, newStart: 2, newCount: 2, header: "@@ -2,2 +2,2 @@", lines }],
  }));
  const contentSpy = spyOn(repo, "getFileContent").mockImplementation(async (_repo, _hash, filePath) => ({
    filePath,
    isBinary: false,
    lines: long
      ? lines.map(line => line.content)
      : ["file-only-before", lines[0].content, "added-line", "file-only-after"],
  }));
  const annotations = (author: string): BlameLine[] => [
    { commitHash: "abc123456", shortHash: "abc1234", author, lineNo: 2, content: lines[0].content },
  ];
  const blameSpy = spyOn(repo, "getFileBlame").mockImplementation(async (_repo, _hash, filePath) =>
    annotations(filePath === "first.ts" ? "Alice" : "Bob"),
  );
  const theme = createThemeState();
  const [target, setTarget] = createSignal<DiffTarget>({
    commitHash: "123456789",
    filePath: "first.ts",
    fileIndex: 0,
    fileList: ["first.ts", "second.ts"],
    source,
  });
  const [open, setOpen] = createSignal(true);
  const close = mock(() => setOpen(false));
  const navigate = mock((next: DiffTarget) => setTarget(next));
  const restore = () => {
    diffSpy.mockRestore();
    contentSpy.mockRestore();
    blameSpy.mockRestore();
  };
  let setup: Awaited<ReturnType<typeof testRender>>;
  let app!: ReturnType<typeof createAppState>;
  try {
    setup = await testRender(
      () => {
        app = createAppState(100, 0, 0);
        app.actions.setRepoPath("/repo/diff-mouse");
        return (
          <ThemeContext.Provider value={theme}>
            <AppStateContext.Provider value={app}>
              <Show when={open()}>
                <DiffBlameDialog target={target()} onClose={close} onNavigate={navigate} />
              </Show>
            </AppStateContext.Provider>
          </ThemeContext.Provider>
        );
      },
      { ...MOUSE_RENDER_OPTS, height },
    );
    await setup.flush();
  } catch (error) {
    restore();
    throw error;
  }
  const screen = screenHelpers(setup);
  const scrollbox = () => screen.findNode(ScrollBoxRenderable);
  return {
    ...setup,
    ...screen,
    app,
    scrollbox,
    rowTexts: () => descendants(scrollbox()).flatMap(node => (node instanceof TextRenderable ? [node.plainText] : [])),
    target,
    setTarget,
    open,
    setOpen,
    close,
    navigate,
    diffSpy,
    contentSpy,
    blameSpy,
    annotations,
    theme: theme.theme(),
    dispose: async () => {
      try {
        await setup.dispose();
      } finally {
        restore();
      }
    },
  };
}

test("diff footer mouse actions share keyboard toggles, text-only hover and close at minimum width", async () => {
  await withSetup(await renderDiff(), async d => {
    expect(d.diffSpy).toHaveBeenCalledTimes(1);
    expect(d.contentSpy).not.toHaveBeenCalled();
    expect(d.blameSpy).not.toHaveBeenCalled();
    for (const s of ["unified", "removed-line", "added-line"]) expect(d.frame()).toContain(s);
    expect(d.rowTexts()).toContain("  ↵ ");
    for (const label of ["blame", "file", "view", "nowrap", "next", "close"]) {
      const hint = label === "file" ? "v file" : label;
      const description = hint === "v file" ? " file · c" : hint;
      await d.move();
      const bg = d.cellOf(description)?.bg;
      await d.move(hint);
      // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
      await eventually(async () => {
        await d.flush();
        expect(d.cellOf(description)?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.cellOf(description)?.bg).toEqual(bg);
      await d.move();
      await eventually(async () => {
        await d.flush();
        expect(d.cellOf(description)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      });
      const before = d.frame();
      await d.click(hint, MouseButtons.RIGHT);
      expect(d.frame()).toBe(before);
    }
    expect(d.blameSpy).not.toHaveBeenCalled();
    expect(d.navigate).not.toHaveBeenCalled();
    expect(d.close).not.toHaveBeenCalled();

    await d.click("b blame");
    expect(d.frame()).toContain("Alice");
    await d.key("b");
    expect(d.frame()).not.toContain("Alice");
    await d.key("b");
    expect(d.frame()).toContain("Alice");
    expect(d.blameSpy).toHaveBeenCalledTimes(1);
    await d.click("b hide");

    await d.click("c view");
    expect(d.frame()).toContain("new only");
    expect(d.frame()).not.toContain("removed-line");
    expect(d.frame()).toContain("added-line");
    await d.key("c");
    expect(d.frame()).toContain("old only");
    expect(d.frame()).toContain("removed-line");
    expect(d.frame()).not.toContain("added-line");
    await d.click("c view");
    expect(d.frame()).toContain("unified");

    await d.click("v file");
    expect(d.contentSpy).toHaveBeenCalledTimes(1);
    expect(d.frame()).toContain("file-only-before");
    expect(d.frame()).toContain("file-only-after");
    await d.key("v");
    expect(d.frame(), "keyboard v returns to hunks").not.toContain("file-only-before");
    expect(d.frame()).toContain("Lines 2");
    await d.key("v");
    expect(d.contentSpy).toHaveBeenCalledTimes(1);
    await d.key("v");
    await d.click("w nowrap");
    expect(d.rowTexts(), "mouse w removes continuation rows").not.toContain("  ↵ ");
    expect(d.frame(), "nowrap clips the long line").not.toContain("WRAP-END");
    await d.key("w");
    expect(d.rowTexts()).toContain("  ↵ ");
    expect(d.frame()).toContain("WRAP-END");
    await d.click("esc close");
    expect(d.open(), "mouse close unmounts dialog").toBe(false);
    expect(d.close).toHaveBeenCalledTimes(1);
    d.setOpen(true);
    await d.flush();
    await d.key("ESCAPE");
    expect(d.open(), "Escape closes reopened dialog").toBe(false);
    expect(d.close).toHaveBeenCalledTimes(2);
  });
});

test("file arrows respect boundaries and lazy blame follows reactive targets, cancelling stale requests", async () => {
  await withSetup(await renderDiff(), async d => {
    const boundary = async (label: string, key: "ARROW_LEFT" | "ARROW_RIGHT") => {
      await d.move();
      // Its hover gone, the label is muted: on a slow runner a frame later.
      await eventually(async () => {
        await d.flush();
        expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      });
      const before = d.cellOf(label);
      const arrow = label === "prev" ? "←" : "→";
      const arrowText = d.textNodes().find(node => node.plainText === arrow);
      expect(arrowText?.fg).toEqual(rgba(d.theme.foregroundMuted));
      const count = d.navigate.mock.calls.length;
      await d.move(label);
      expect(d.cellOf(label)?.fg).toEqual(before?.fg);
      expect(d.cellOf(label)?.bg).toEqual(before?.bg);
      await d.click(label);
      await d.key(key);
      expect(d.navigate).toHaveBeenCalledTimes(count);
    };
    expect(d.frame()).toContain("← previous file · → next file");
    await boundary("prev", "ARROW_LEFT");
    await d.click("→ next");
    expect(d.target().fileIndex).toBe(1);
    expect(d.frame()).toContain("second.ts");
    expect(d.blameSpy).not.toHaveBeenCalled();
    await boundary("next", "ARROW_RIGHT");
    await d.click("← prev");
    expect(d.target().fileIndex).toBe(0);

    let resolveBlame!: (lines: BlameLine[]) => void;
    d.blameSpy.mockImplementationOnce(() => new Promise(resolve => (resolveBlame = resolve)));
    await d.click("b blame");
    expect(d.frame()).toContain("reading blame");
    const signal = d.blameSpy.mock.calls[0][4];
    await d.click("b hide");
    await d.click("b blame");
    expect(d.blameSpy).toHaveBeenCalledTimes(1);
    await d.click("→ next");
    expect(signal?.aborted).toBe(true);
    expect(d.blameSpy).toHaveBeenCalledTimes(2);
    expect(d.frame()).toContain("Bob");
    expect(d.frame()).not.toContain("Alice");
    resolveBlame(d.annotations("Stale"));
    await d.flush();
    expect(d.frame()).not.toContain("Stale");
    expect(d.frame()).toContain("Bob");
    await d.keys("b", "b");
    expect(d.blameSpy).toHaveBeenCalledTimes(2);
    await d.key("h");
    expect(d.target().fileIndex).toBe(0);
    expect(d.frame()).toContain("Alice");
    expect(d.blameSpy).toHaveBeenCalledTimes(3);
    await d.key("l");
    expect(d.target().fileIndex).toBe(1);
    expect(d.blameSpy).toHaveBeenCalledTimes(4);
    expect(d.blameSpy).toHaveBeenLastCalledWith(
      "/repo/diff-mouse",
      "123456789",
      "second.ts",
      "commit",
      expect.any(AbortSignal),
      undefined,
    );
    await d.key("ARROW_LEFT");
    expect(d.target().fileIndex).toBe(0);
    await d.key("ARROW_RIGHT");
    expect(d.target().fileIndex).toBe(1);
    d.setTarget({ ...d.target(), fileList: ["second.ts"], fileIndex: 0 });
    await d.flush();
    expect(d.frame()).not.toContain("prev");
    expect(d.frame()).not.toContain("next");
  });
});

test("native wheel updates the rendered diff window; keyboard scrolling and toggle/navigation resets remain", async () => {
  await withSetup(await renderDiff(true), async d => {
    const sb = d.scrollbox();
    expect(d.rowTexts()).toContain("row-001");
    expect(d.rowTexts()).not.toContain("row-100");
    expect(d.rowTexts().length).toBeLessThan(400);
    for (let i = 0; i < 50; i++) await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "down");
    await d.flush();
    expect(sb.scrollTop).toBeGreaterThan(30);
    expect(d.frame()).not.toContain("row-001");
    expect(d.rowTexts()).not.toContain("row-001");
    expect(d.blameSpy).not.toHaveBeenCalled();
    expect(d.navigate).not.toHaveBeenCalled();
    const wheelTop = sb.scrollTop;
    await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "up");
    await d.flush();
    expect(sb.scrollTop).toBeLessThan(wheelTop);
    const top = sb.scrollTop;
    await d.key("j");
    expect(sb.scrollTop).toBe(top + 1);
    await d.key("k");
    expect(sb.scrollTop).toBe(top);
    await d.key("j", { shift: true });
    expect(sb.scrollTop).toBe(top + 10);
    await d.key("k", { shift: true });
    expect(sb.scrollTop).toBe(top);
    await d.key("g", { shift: true });
    expect(d.frame()).toContain("row-200");
    expect(d.rowTexts()).not.toContain("row-001");
    await d.key("g");
    expect(sb.scrollTop).toBe(0);
    await d.key("ARROW_DOWN");
    expect(sb.scrollTop).toBe(1);
    await d.key("ARROW_UP");
    expect(sb.scrollTop).toBe(0);
    for (const label of ["c view", "v file", "→ next"]) {
      await d.key("j");
      await d.click(label);
      expect(d.scrollbox().scrollTop).toBe(0);
    }
    expect(d.frame()).toContain("row-001");
    expect(d.rowTexts()).not.toContain("row-100");
  });
});

test("a long hunk fills the dialog to its bottom, also when the dialog grows after it opened, without a scroll", async () => {
  await withSetup(await renderDiff(true, 30), async d => {
    await settle(d);
    expect(d.frame()).toContain("row-001");
    d.resize(80, 80);
    await settle(d);
    // To the row above the footer's two lines (the file hints above the rest at 80 columns).
    expect(d.frame()).toContain("row-057");
    expect(d.point("row-057").y).toBe(d.point("next file").y - 2);
  });
});

test("at 80 columns the file hints go on a line above the rest, both ending where the title bar does", async () => {
  await withSetup(await renderDiff(), async d => {
    const edge = (text: string) => {
      const line = d.rows().find(row => row.includes(text)) ?? "";
      return line.indexOf(text) + text.length;
    };
    d.resize(120, 30);
    await d.flush();
    expect(d.point("next file").y).toBe(d.point("w nowrap").y);
    d.resize(80, 30);
    await d.flush();
    expect(d.point("next file").y).toBe(d.point("w nowrap").y - 1);
    expect(edge("next file")).toBe(edge("esc close"));
    expect(edge("w nowrap")).toBe(edge("esc close"));
    await d.key("w");
    await d.key("b");
    expect(d.point("next file").y).toBe(d.point("w wrap").y - 1);
    expect(d.point("b hide").y).toBe(d.point("w wrap").y);
    expect(edge("w wrap")).toBe(edge("esc close"));
  });
});

test("→ to the next file keeps the status letter above the diff", async () => {
  await withSetup(await renderDiff(), async d => {
    d.setTarget({ ...d.target(), status: "A", statuses: ["A", "D"] });
    await d.flush();
    await d.key("ARROW_RIGHT");
    expect(d.navigate).toHaveBeenLastCalledWith(expect.objectContaining({ filePath: "second.ts", status: "D" }));
    await d.flush();
    expect(d.frame()).toContain("second.ts");
    expect(d.frame()).toMatch(/^\s*D · \+1 -1/m);
  });
});

test("at 80 columns a title that just doesn't fit drops its mode before it reaches esc close", async () => {
  await withSetup(await renderDiff(), async d => {
    // "Diff · 1234567 · <27 columns> · unified" is 54 columns: two more than the title has beside esc close.
    const path = `${"x".repeat(24)}.ts`;
    d.setTarget({ ...d.target(), filePath: path, fileList: [path], fileIndex: 0 });
    await d.flush();
    expect(d.line("esc close")).toMatch(/Diff · 1234567 · x{24}\.ts {2,}esc close/);
  });
});

test("an uncommitted file's open diff is read again with the working tree, its blame too, and keeps its scroll", async () => {
  await withSetup(await renderDiff(true, 30, "unstaged"), async d => {
    await waitForFrame(d, "row-001");
    await d.key("b");
    await waitForFrame(d, "abc1234");
    await d.keys("j", "j", "j");
    const top = d.scrollbox().scrollTop;
    expect(top).toBe(3);
    d.diffSpy.mockImplementation(async (_repo, _hash, filePath) => ({
      filePath,
      isBinary: false,
      hunks: [
        {
          oldStart: 1,
          oldCount: 200,
          newStart: 1,
          newCount: 200,
          header: "@@ -1,200 +1,200 @@",
          lines: Array.from({ length: 200 }, (_, i) => ({
            type: "context" as const,
            content: `saved-${String(i + 1).padStart(3, "0")}`,
            oldLineNo: i + 1,
            newLineNo: i + 1,
          })),
        },
      ],
    }));
    d.app.actions.noteWorkingTreeRead();
    await waitForFrame(d, "saved-005");
    expect(d.scrollbox().scrollTop).toBe(top);
    expect(d.blameSpy).toHaveBeenCalledTimes(2);
    // The last change undone: the Uncommitted row goes, and the diff says so.
    d.diffSpy.mockImplementation(async (_repo, _hash, filePath) => ({ filePath, isBinary: false, hunks: [] }));
    d.app.actions.setCommits([]);
    await waitForFrame(d, "No changes");
  });
});

test("a commit's open diff isn't read again with the working tree", async () => {
  await withSetup(await renderDiff(), async d => {
    d.app.actions.noteWorkingTreeRead();
    d.app.actions.setCommits([]);
    await settle(d);
    expect(d.diffSpy).toHaveBeenCalledTimes(1);
  });
});

test("the hunks' rules follow the dialog's width as it resizes", async () => {
  await withSetup(await renderDiff(), async d => {
    const rule = () => d.rowTexts().find(text => text.startsWith("─"))?.length;
    expect(rule()).toBe(getStandardDialogFrame({ width: 80, height: 30 }).width - 10);
    d.resize(160, 30);
    await settle(d);
    expect(rule()).toBe(getStandardDialogFrame({ width: 160, height: 30 }).width - 10);
  });
});

test("a hunk header too long for the dialog ends in …, also beside the blame", async () => {
  await withSetup(await renderDiff(), async d => {
    const header = `@@ -2,2 +2,2 @@ ${"word ".repeat(30)}end`;
    d.diffSpy.mockImplementation(async (_repo, _hash, filePath) => ({
      filePath,
      isBinary: false,
      hunks: [{ oldStart: 2, oldCount: 1, newStart: 2, newCount: 1, header, lines: [] }],
    }));
    d.setTarget({ ...d.target(), filePath: "long.ts" });
    await waitForFrame(d, "Lines 2");
    expect(d.line("Lines 2")).toContain("…");
    expect(d.line("Lines 2")).not.toContain("end");
    await d.key("b");
    await settle(d);
    expect(d.line("Lines 2")).toContain("…");
  });
});

test("blame cuts a wide author's name to its column, and its error goes with the blame", async () => {
  await withSetup(await renderDiff(), async d => {
    d.blameSpy.mockImplementationOnce(async () => d.annotations("山田太郎山田太郎山田太郎"));
    await d.key("b");
    await waitForFrame(d, "abc1234");
    const annotation = d.rowTexts().find(text => text.startsWith("abc1234")) ?? "";
    expect(annotation).toContain("…");
    expect(cellWidth(annotation)).toBe(BLAME_COL_WIDTH);
    await d.key("b");
    d.setTarget({ ...d.target(), filePath: "second.ts", fileIndex: 1 });
    d.blameSpy.mockImplementationOnce(async () => {
      throw new Error("fatal: no such path");
    });
    await d.key("b");
    await waitForFrame(d, "blame error");
    await d.key("b");
    expect(d.frame()).not.toContain("blame error");
  });
});

test("a file name with a line break keeps the diff's title on one line", async () => {
  await withSetup(await renderDiff(), async d => {
    d.setTarget({ ...d.target(), filePath: "notes\nfinal.md" });
    await waitForFrame(d, "notes␊final.md");
  });
});
