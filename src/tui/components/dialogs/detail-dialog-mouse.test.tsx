import { expect, mock, spyOn, test } from "bun:test";
import { type Renderable, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createEffect } from "solid-js";
import type { DiffTarget } from "../../../core/git/types";
import { assertHoverAndRightClick, mountDetail } from "../../../testing/detail-harness";
import { makeCommitDetail } from "../../../testing/fixtures";
import { rgba, withSetup } from "../../../testing/ui-harness";
import { eventually } from "../../../testing/wait";
import * as clipboard from "../../hooks/use-clipboard";
import { buildDiffTarget } from "../../utils/diff-target";
import { getDefaultDetailTab } from "../../utils/tab-utils";

async function renderDetail(compact = true, fileCount = 40, family = false, jumpNavigation = false) {
  const detail = makeCommitDetail({
    parents: family ? ["def123456789"] : [],
    subject: "Mouse detail fixture",
    body: "Fixture body",
    refs: [{ name: "main", type: "branch", isCurrent: true }],
    fileCount,
  });
  const commits = family
    ? [
        { ...detail, hash: "fed123456789", parents: [detail.hash], refs: [] },
        detail,
        { ...detail, hash: "def123456789", parents: [], refs: [] },
      ]
    : [detail];
  let isJumpNavigation = false;
  const commitChanged = mock((_hash: string, _isJumpNavigation: boolean) => {});
  let stateRef!: Parameters<NonNullable<Parameters<typeof mountDetail>[0]["init"]>>[0];
  let navRefHandle!: Parameters<NonNullable<Parameters<typeof mountDetail>[0]["init"]>>[1];
  const onJumpToCommit = mock((hash: string, from: "child" | "parent") => {
    if (!jumpNavigation) return;
    const index = stateRef.state.graphRows().findIndex(row => row.commit.hash === hash);
    if (index < 0) return;
    navRefHandle.lastJumpFrom = from;
    navRefHandle.pendingJumpDirection = from;
    // Match AppContent: the loader must observe this flag before the setter returns.
    isJumpNavigation = true;
    stateRef.actions.setCursorIndex(index);
    isJumpNavigation = false;
  });
  const d = await mountDetail({
    commits,
    detail,
    compact,
    closeOnEsc: true,
    onJumpToCommit,
    init: (app, navRef) => {
      stateRef = app;
      navRefHandle = navRef;
      if (family) app.actions.setCursorIndex(1);
      if (jumpNavigation) {
        // Model useDetailLoader's synchronous commit-change/tab-reset effect.
        createEffect(() => {
          const commit = app.state.selectedCommit();
          const provider = app.state.activeProviderView();
          if (!commit) return;
          commitChanged(commit.hash, isJumpNavigation);
          if (!isJumpNavigation) {
            app.actions.setDetailActiveTab(getDefaultDetailTab(commit, provider, app.state.providers.set));
            app.actions.setDetailCursorIndex(0);
            navRef.pendingJumpDirection = null;
          }
        });
      }
    },
  });
  return { ...d, detail, commitChanged };
}

test("label-sized compact tabs hover without switching and accept only left clicks across top, text padding and bottom", async () => {
  await withSetup(await renderDetail(), async d => {
    expect(d.frame()).toContain("Details");
    expect(d.frame()).toContain("file-001.ts");
    expect(d.navRef.itemCount).toBe(40);
    const info = d.point("Info");
    const tab = d.exactText("Info").parent?.parent;
    const filesTab = d.exactText("Files (40)").parent?.parent;
    if (!tab || !filesTab) throw new Error("Missing tab box");
    expect(tab.height).toBe(3);
    expect(tab.width).toBeGreaterThan("Info".length);
    expect(filesTab.x + filesTab.width).toBe(tab.x);
    for (const y of [info.y - 1, info.y + 1]) {
      expect(d.rows()[y].slice(filesTab.x, tab.x + tab.width)).toBe("─".repeat(filesTab.width + tab.width));
    }
    for (const [x, y] of [
      [info.x, info.y - 1],
      [info.x, info.y],
      [tab.x, info.y],
      [tab.x + tab.width - 1, info.y],
      [info.x, info.y + 1],
    ]) {
      d.actions.setDetailCursorIndex(3);
      d.scrollbox.scrollTo(8);
      await d.flush();
      const top = d.scrollbox.scrollTop;
      expect(top).toBeGreaterThan(0);
      await d.move({ x, y });
      expect(d.state.detailActiveTab()).toBe("files");
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.scrollbox.scrollTop).toBe(top);
      // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
      await eventually(async () => {
        await d.flush();
        expect(d.cellAt(info.x, info.y)?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.cellAt(info.x, info.y - 1)?.fg).toEqual(rgba(d.theme.foreground));
      await d.click({ x, y }, MouseButtons.RIGHT);
      expect(d.state.detailActiveTab()).toBe("files");
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.scrollbox.scrollTop).toBe(top);
      await d.move();
      await eventually(async () => {
        await d.flush();
        expect(d.cellAt(info.x, info.y)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      });
      expect(d.cellAt(info.x, info.y - 1)?.fg).toEqual(rgba(d.theme.border));
      await d.click({ x, y });
      expect(d.state.detailActiveTab()).toBe("info");
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.state.detailCursorAction()).toBe("copy");
      expect(d.scrollbox.scrollTop).toBe(0);
      expect(d.frame()).toContain("Alice");
      expect(d.cellAt(info.x, info.y)?.fg).toEqual(rgba(d.theme.accent));
      await d.click("Files (40)");
      expect(d.state.detailActiveTab()).toBe("files");
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.state.detailCursorAction()).toBe("view diff");
    }
    expect(d.onOpenDiff).not.toHaveBeenCalled();
    expect(d.onJumpToCommit).not.toHaveBeenCalled();
    for (const width of [79, 78, 77]) {
      d.resize(width, 30);
      await d.flush();
      const infoTab = d.exactText("Info").parent?.parent;
      const fTab = d.exactText("Files (40)").parent?.parent;
      if (!infoTab || !fTab) throw new Error("Missing tabs after resize");
      expect(fTab.x + fTab.width).toBe(infoTab.x);
      expect(fTab.width + infoTab.width).toBe(d.scrollbox.width);
      const diff = "Files (40)".length - "Info".length;
      expect([infoTab.width, fTab.width]).toEqual([
        Math.floor((d.scrollbox.width - diff) / 2),
        Math.ceil((d.scrollbox.width + diff) / 2),
      ]);
      for (const y of [infoTab.y, infoTab.y + 2]) {
        expect(d.rows()[y].slice(fTab.x, infoTab.x + infoTab.width)).toBe("─".repeat(fTab.width + infoTab.width));
      }
    }
  });
});

test("compact footer Enter invokes the real current file activation, is nonselectable, and title close works", async () => {
  await withSetup(await renderDetail(), async d => {
    d.navRef.scrollToFile("file-002.ts");
    await d.flush();
    expect(d.exactText("enter view diff").selectable).toBe(false);
    const { x, y } = d.point("view diff");
    const bg = d.cellAt(x, y)?.bg;
    await d.move({ x, y });
    await eventually(async () => {
      await d.flush();
      expect(d.cellAt(x, y)?.fg).toEqual(rgba(d.theme.foreground));
    });
    expect(d.cellAt(x, y)?.bg).toEqual(bg);
    await d.click("enter view diff", MouseButtons.RIGHT);
    expect(d.onOpenDiff).not.toHaveBeenCalled();
    await d.click("enter view diff");
    const target: DiffTarget = buildDiffTarget(d.detail.hash, "file-002.ts", "commit", d.detail.files);
    expect(target).toMatchObject({ status: "M", fileIndex: 1 });
    expect(d.onOpenDiff).toHaveBeenCalledTimes(1);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target);
    await d.key("RETURN");
    expect(d.onOpenDiff).toHaveBeenCalledTimes(2);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target);
    expect(d.renderer.getSelection()).toBeNull();
    expect(d.exactText("esc close").selectable).toBe(false);
    await d.click("esc close", MouseButtons.RIGHT);
    expect(d.close).not.toHaveBeenCalled();
    await d.click("esc close");
    expect(d.close).toHaveBeenCalledTimes(1);
    expect(d.open()).toBe(false);
    expect(d.frame()).not.toContain("Details");
  });
});

test("compact footer Enter works in details opened before any rows registered, as on the first open after startup", async () => {
  await withSetup(await renderDetail(), async d => {
    d.setOpen(false);
    await d.flush();
    // No side panel in the compact layout: nothing has set the row count when the details open.
    d.navRef.itemCount = 0;
    d.navRef.activateCurrentItem = () => false;
    d.setOpen(true);
    await d.flush();
    d.navRef.scrollToFile("file-002.ts");
    await d.flush();
    await d.click("enter view diff");
    expect(d.onOpenDiff).toHaveBeenCalledTimes(1);
  });
});

test("empty Files tab ignores hover and clicks; footer Enter is disabled when there are no items", async () => {
  await withSetup(await renderDetail(true, 0), async d => {
    expect(d.navRef.itemCount).toBe(0);
    expect(d.frame()).toContain("No modified files");
    expect(d.exactText("enter").selectable).toBe(false);
    expect(d.exactText(" select").selectable).toBe(false);
    await d.click("enter select");
    expect(d.onOpenDiff).not.toHaveBeenCalled();
    expect(d.renderer.getSelection()).toBeNull();
    await d.click("Info");
    d.actions.setDetailCursorIndex(2);
    await d.flush();
    const files = d.point("Files (0)");
    for (const y of [files.y - 1, files.y, files.y + 1]) {
      await d.move({ x: files.x, y });
      expect(d.cellAt(files.x, files.y)?.fg).toEqual(rgba(d.theme.border));
      expect(d.cellAt(files.x, files.y - 1)?.fg).toEqual(rgba(d.theme.border));
      await d.click({ x: files.x, y });
      expect(d.state.detailActiveTab()).toBe("info");
      expect(d.state.detailCursorIndex()).toBe(2);
      expect(d.state.detailCursorAction()).toBe("copy");
    }
  });
});

test("native wheel scrolls compact detail without activating files; sidebar tab clicks require mouse opt-in", async () => {
  await withSetup(await renderDetail(), async d => {
    const sb = d.scrollbox;
    for (let i = 0; i < 5; i++) await d.mockMouse.scroll(sb.x + 6, sb.y + 2, "down");
    await d.flush();
    expect(sb.scrollTop).toBeGreaterThan(0);
    expect(d.frame()).not.toContain("file-001.ts");
    expect(d.state.detailActiveTab()).toBe("files");
    expect(d.state.detailCursorIndex()).toBe(0);
    const top = sb.scrollTop;
    await d.mockMouse.scroll(sb.x + 6, sb.y + 2, "up");
    await d.flush();
    expect(sb.scrollTop).toBeLessThan(top);
    expect(d.onOpenDiff).not.toHaveBeenCalled();
  });
  await withSetup(await renderDetail(false), async sidebar => {
    sidebar.actions.setDetailCursorIndex(3);
    sidebar.scrollbox.scrollTo(8);
    await sidebar.flush();
    const top = sidebar.scrollbox.scrollTop;
    const info = sidebar.point("Info");
    for (const y of [info.y - 1, info.y, info.y + 1]) {
      await sidebar.move({ x: info.x, y });
      expect(sidebar.cellAt(info.x, info.y)?.fg).toEqual(rgba(sidebar.theme.foregroundMuted));
      await sidebar.click({ x: info.x, y });
      expect(sidebar.state.detailActiveTab()).toBe("files");
      expect(sidebar.state.detailCursorIndex()).toBe(3);
      expect(sidebar.scrollbox.scrollTop).toBe(top);
    }
    expect(sidebar.onOpenDiff).not.toHaveBeenCalled();
  });
});

test("compact Info copies exact fields, highlights on hover without moving the cursor, and preserves general text selection", async () => {
  const copy = mock((_text: string, _field: string) => {});
  const spy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderDetail(), async d => {
      await d.click("Info");
      d.actions.setDetailCursorIndex(2);
      await d.flush();
      for (const [label, field, value, index] of [
        [d.detail.hash, "hash", d.detail.hash, 0],
        ["Alice <alice@example.com>", "author", "Alice <alice@example.com>", 1],
        ["Fixture body", "body", d.detail.body, 4],
      ] as const) {
        d.scrollbox.scrollTo(field === "body" ? 100 : 0);
        await d.flush();
        const calls = copy.mock.calls.length;
        expect(d.navRef.itemRefs[index]).toBe(d.exactText(label).parent as Renderable);
        await assertHoverAndRightClick(d, label, { exact: true });
        expect(copy).toHaveBeenCalledTimes(calls);
        await d.click(label);
        expect(d.state.detailCursorIndex()).toBe(index);
        expect(copy).toHaveBeenLastCalledWith(value, field);
        expect(copy).toHaveBeenCalledTimes(calls + 1);
        expect(d.renderer.getSelection()).toBeNull();
      }
      await d.key("RETURN");
      expect(copy).toHaveBeenLastCalledWith(d.detail.body, "body");
      expect(copy).toHaveBeenCalledTimes(4);
      d.scrollbox.scrollTo(0);
      await d.flush();
      expect(d.exactText("Branch").selectable).toBe(true);
      expect(d.exactText(" main ").selectable).toBe(true);
    });
  } finally {
    spy.mockRestore();
  }
});

test("compact Info toggles headers and navigates exact family entries after flat indices shift", async () => {
  await withSetup(await renderDetail(true, 1, true), async d => {
    await d.click("Info");
    d.scrollbox.scrollTo(100);
    await d.flush();
    expect(d.navRef.itemCount).toBe(9);
    for (const label of ["Children (1)", "fed1234", "Parents (1)", "def1234"]) {
      await assertHoverAndRightClick(d, label, {
        exact: true,
        textLabel: label.includes("(1)") ? `▾ ${label}` : label,
      });
      expect(d.onJumpToCommit).not.toHaveBeenCalled();
    }
    await d.click("Children (1)");
    expect(d.state.detailCursorIndex()).toBe(5);
    expect(d.navRef.itemCount).toBe(8);
    expect(d.state.detailCursorAction()).toBe("expand");
    expect(d.frame()).not.toContain("fed1234");
    await d.click("def1234");
    expect(d.state.detailCursorIndex()).toBe(7);
    expect(d.state.detailCursorAction()).toBe("jump");
    expect(d.onJumpToCommit).toHaveBeenLastCalledWith("def123456789", "parent");
    await d.click("Children (1)");
    expect(d.navRef.itemCount).toBe(9);
    await d.click("fed1234");
    expect(d.state.detailCursorIndex()).toBe(6);
    expect(d.onJumpToCommit).toHaveBeenLastCalledWith("fed123456789", "child");
    const badge = d
      .exactText("def1234")
      .parent?.getChildren()
      .find(node => node instanceof TextRenderable && node.plainText !== "def1234");
    if (!badge) throw new Error("Missing parent badge");
    // Its name can be dragged over to copy it, and a click on it still jumps.
    expect(badge.selectable).toBe(true);
    await d.click({ x: badge.x + 1, y: badge.y });
    expect(d.state.detailCursorIndex()).toBe(8);
    expect(d.onJumpToCommit).toHaveBeenLastCalledWith("def123456789", "parent");
    await d.click("Parents (1)");
    expect(d.state.detailCursorIndex()).toBe(7);
    expect(d.navRef.itemCount).toBe(8);
    expect(d.frame()).not.toContain("def1234");
    expect(d.renderer.getSelection()).toBeNull();
  });
});

test("compact Info parent clicks and keyboard Enter preserve the tab during the synchronous jump flag", async () => {
  for (const input of ["mouse", "keyboard"] as const) {
    await withSetup(await renderDetail(true, 1, true, true), async d => {
      expect(d.commitChanged).toHaveBeenLastCalledWith(d.detail.hash, false);
      await d.click("Info");
      d.scrollbox.scrollTo(100);
      await d.flush();
      if (input === "mouse") {
        await d.click("def1234");
      } else {
        const parentIndex = d.navRef.itemRefs.indexOf(d.exactText("def1234").parent as Renderable);
        expect(parentIndex).toBeGreaterThanOrEqual(0);
        d.actions.setDetailCursorIndex(parentIndex);
        await d.flush();
        await d.key("RETURN");
      }
      expect(d.onJumpToCommit).toHaveBeenCalledTimes(1);
      expect(d.onJumpToCommit).toHaveBeenLastCalledWith("def123456789", "parent");
      expect(d.state.selectedCommit()?.hash).toBe("def123456789");
      expect(d.commitChanged).toHaveBeenLastCalledWith("def123456789", true);
      expect(d.state.detailActiveTab()).toBe("info");
      expect(d.navRef.pendingJumpDirection).toBe("parent");

      // Ordinary graph navigation exercises the same effect's real tab-reset branch.
      d.actions.setCursorIndex(1);
      await d.flush();
      expect(d.commitChanged).toHaveBeenLastCalledWith(d.detail.hash, false);
      expect(d.state.detailActiveTab()).toBe("files");
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.navRef.pendingJumpDirection).toBeNull();
    });
  }
});

test("sidebar Info mouse actions stay disabled and its content stays selectable", async () => {
  const copy = mock((_text: string, _field: string) => {});
  const spy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderDetail(false, 1, true), async d => {
      d.actions.setDetailActiveTab("info");
      d.actions.setDetailCursorIndex(2);
      await d.flush();
      for (const label of [d.detail.hash, "Children (1)", "fed1234", "Parents (1)", "def1234"]) {
        d.scrollbox.scrollTo(label === d.detail.hash ? 0 : 100);
        await d.flush();
        const { x, y } = d.point(label);
        const bg = d.cellAt(x, y)?.bg;
        await d.move({ x, y });
        expect(d.cellAt(x, y)?.bg).toEqual(bg);
        await d.click({ x, y });
        expect(d.state.detailCursorIndex()).toBe(2);
        expect(d.navRef.itemCount).toBe(9);
      }
      expect(d.exactText("def1234").selectable).toBe(true);
      expect(copy).not.toHaveBeenCalled();
      expect(d.onJumpToCommit).not.toHaveBeenCalled();
    });
  } finally {
    spy.mockRestore();
  }
});
