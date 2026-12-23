import { expect, test } from "bun:test";
import { TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import {
  type DiffSource,
  type DiffTarget,
  type FileChange,
  UNCOMMITTED_HASH,
  type UncommittedDetail,
} from "../../../core/git/types";
import { assertHoverAndRightClick, assertSidebarReadOnly, mountDetail } from "../../../testing/detail-harness";
import { makeCommitDetail } from "../../../testing/fixtures";
import { descendants, rgba, withSetup } from "../../../testing/ui-harness";
import { eventually } from "../../../testing/wait";
import { buildDiffTarget } from "../../utils/diff-target";

// Input order deliberately differs from tree order: diff navigation uses the original list.
const files: FileChange[] = [
  { path: "z-last.ts", status: "D", additions: 0, deletions: 7 },
  { path: "src/nested/beta.ts", status: "R", additions: 3, deletions: 2 },
  { path: "src/alpha.ts", status: "M", additions: 5, deletions: 1 },
  { path: "docs/deep/readme.md", status: "A", additions: 9, deletions: 0 },
];

async function renderFiles(source: DiffSource = "commit", compact = true, many: boolean | number = false) {
  const committedFiles = many
    ? Array.from({ length: many === true ? 40 : many }, (_, i) => ({
        ...files[2],
        path: `file-${String(i).padStart(3, "0")}.ts`,
      }))
    : files;
  const working: UncommittedDetail = {
    staged: files.map(file => ({ ...file })),
    unstaged: files.map(file => ({ ...file, status: "M", additions: 2, deletions: 4 })),
    untracked: files.map(file => ({ ...file, status: "A", additions: 0, deletions: 0 })),
  };
  const detail = makeCommitDetail({
    hash: source === "commit" ? "abc123456789" : UNCOMMITTED_HASH,
    subject: "Files mouse fixture",
    files: committedFiles,
  });
  const d = await mountDetail({
    commits: [detail],
    detail,
    compact,
    init: app => {
      app.actions.setUncommittedDetail(working);
      app.actions.setDetailActiveTab(source === "commit" ? "files" : source === "stash" ? "stashes" : source);
    },
  });
  return { ...d, detail, working };
}

for (const source of ["commit", "staged", "unstaged", "untracked"] as const) {
  test(`compact ${source} rows hover, collapse and activate exact remapped indices through mouse, keyboard and footer`, async () => {
    await withSetup(await renderFiles(source), async d => {
      expect(d.frame()).toContain("Details");
      expect(d.navRef.itemCount).toBe(7);
      d.actions.setDetailCursorIndex(1);
      await d.flush();
      const hint = source === "commit" ? "view diff" : "diff";
      for (const label of ["docs/deep/", "nested/", "beta.ts", "z-last.ts"]) {
        await assertHoverAndRightClick(d, label, { exact: true });
        expect(d.onOpenDiff).not.toHaveBeenCalled();
      }

      await d.click("nested/");
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.state.detailCursorAction()).toBe("expand");
      expect(d.navRef.itemCount).toBe(6);
      expect(d.frame()).not.toContain("beta.ts");
      await d.click("docs/deep/");
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.navRef.itemCount).toBe(5);
      expect(d.frame()).not.toContain("readme.md");

      await d.click("alpha.ts");
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.state.detailCursorAction()).toBe(hint);
      const activeFiles = source === "commit" ? d.detail.files : d.working[source];
      const target = (path: string): DiffTarget =>
        buildDiffTarget(source === "commit" ? d.detail.hash : "", path, source, activeFiles);
      expect(d.onOpenDiff).toHaveBeenCalledTimes(1);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("src/alpha.ts"));
      await d.key("RETURN");
      expect(d.onOpenDiff).toHaveBeenCalledTimes(2);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("src/alpha.ts"));
      await d.click(`enter ${hint}`);
      expect(d.onOpenDiff).toHaveBeenCalledTimes(3);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("src/alpha.ts"));

      await d.click("nested/");
      expect(d.state.detailCursorIndex()).toBe(2);
      expect(d.state.detailCursorAction()).toBe("collapse");
      expect(d.navRef.itemCount).toBe(6);
      await d.click("beta.ts");
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("src/nested/beta.ts"));
      await d.click("z-last.ts");
      expect(d.state.detailCursorIndex()).toBe(5);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("z-last.ts"));

      // Every native text child and blank padding are part of the row hit area.
      const row = d.exactText("z-last.ts").parent;
      if (!row) throw new Error("Missing file row");
      const rowTexts = descendants(row).filter((node): node is TextRenderable => node instanceof TextRenderable);
      expect(rowTexts.length).toBe(source === "untracked" ? 3 : 5);
      for (const node of rowTexts) {
        // Its text can still be dragged over: a click activates the row, a drag copies.
        expect(node.selectable).toBe(true);
        d.actions.setDetailCursorIndex(0);
        await d.flush();
        await d.click({ x: node.x, y: node.y });
        expect(d.state.detailCursorIndex()).toBe(5);
        expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("z-last.ts"));
      }
      await d.click({ x: row.x + row.width - 1, y: row.y });
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("z-last.ts"));
      d.actions.setDetailCursorIndex(0);
      await d.flush();
      await d.key("RETURN");
      expect(d.navRef.itemCount).toBe(7);
      expect(d.state.detailCursorAction()).toBe("collapse");
      await d.click("readme.md");
      expect(d.state.detailCursorIndex()).toBe(1);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target("docs/deep/readme.md"));
      expect(d.renderer.getSelection()).toBeNull();
      expect(d.onJumpToCommit).not.toHaveBeenCalled();
    });
  });
}

test("working-tree tab clicks guard right/disabled tabs and reset collapsed rows and diff source", async () => {
  await withSetup(await renderFiles("unstaged"), async d => {
    await d.click("nested/");
    await d.click("Staged (4)", MouseButtons.RIGHT);
    expect(d.state.detailActiveTab()).toBe("unstaged");
    expect(d.navRef.itemCount).toBe(6);
    for (const [label, source] of [
      ["Staged (4)", "staged"],
      ["Untracked (4)", "untracked"],
      ["Unstaged (4)", "unstaged"],
    ] as const) {
      await d.click(label);
      expect(d.state.detailActiveTab()).toBe(source);
      expect(d.state.detailCursorIndex()).toBe(0);
      expect(d.navRef.itemCount).toBe(7);
      await d.click("beta.ts");
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(
        buildDiffTarget("", "src/nested/beta.ts", source, d.working[source]),
      );
    }
    d.actions.setUncommittedDetail({ ...d.working, staged: [] });
    await d.flush();
    const cursor = d.state.detailCursorIndex();
    const tab = d.point("Staged (0)");
    await d.move(tab);
    await d.click("Staged (0)");
    expect(d.state.detailActiveTab()).toBe("unstaged");
    expect(d.state.detailCursorIndex()).toBe(cursor);
    expect(d.cellAt(tab.x, tab.y)?.fg).toEqual(rgba(d.theme.border));
    expect(d.onOpenDiff).toHaveBeenCalledTimes(3);
  });
});

test("native wheel over file rows scrolls without activating or moving the detail cursor", async () => {
  await withSetup(await renderFiles("commit", true, true), async d => {
    const { x, y } = d.point("file-002.ts");
    for (let i = 0; i < 5; i++) await d.mockMouse.scroll(x, y, "down");
    await d.flush();
    expect(d.scrollbox.scrollTop).toBeGreaterThan(0);
    const top = d.scrollbox.scrollTop;
    await d.mockMouse.scroll(x, y, "up");
    await d.flush();
    expect(d.scrollbox.scrollTop).toBeLessThan(top);
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.state.detailActiveTab()).toBe("files");
    expect(d.onOpenDiff).not.toHaveBeenCalled();
  });
});

test("a commit's hundreds of files mount the rows near the screen, and keys, the wheel and the mouse reach each one", async () => {
  await withSetup(await renderFiles("commit", true, 300), async d => {
    const mounted = () =>
      descendants(d.renderer.root).filter(n => n instanceof TextRenderable && /^file-\d+/.test(n.plainText));
    expect(mounted().length).toBeGreaterThan(0);
    expect(mounted().length).toBeLessThan(150);
    await d.key("g", { shift: true });
    expect(d.state.detailCursorIndex()).toBe(299);
    expect(d.frame()).toContain("file-299.ts");
    await d.key("g");
    for (let i = 0; i < 45; i++) await d.key("j");
    expect(d.frame()).toContain("file-045.ts");
    expect(d.state.detailActiveTab()).toBe("files");
    // The wheel far down, a click there; the wheel back up, and a key brings the cursor's row back.
    d.scrollbox.scrollTo(200);
    await d.flush();
    await d.click("file-210.ts");
    expect(d.state.detailCursorIndex()).toBe(210);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(expect.objectContaining({ filePath: "file-210.ts" }));
    d.scrollbox.scrollTo(0);
    await d.flush();
    expect(d.frame()).not.toContain("file-210.ts");
    await d.key("j");
    expect(d.state.detailCursorIndex()).toBe(211);
    await eventually(async () => {
      await d.flush();
      expect(d.frame()).toContain("file-211.ts");
    });
    expect(mounted().length).toBeLessThan(150);
  });
});

test("sidebar committed and working-tree rows require mouse opt-in and stay selectable", async () => {
  for (const source of ["commit", "staged", "unstaged", "untracked"] as const) {
    await withSetup(await renderFiles(source, false), async d => {
      d.actions.setDetailCursorIndex(1);
      await d.flush();
      await assertSidebarReadOnly(d, ["nested/", "beta.ts", "z-last.ts"], true);
      expect(d.onOpenDiff).not.toHaveBeenCalled();
      expect(d.onJumpToCommit).not.toHaveBeenCalled();
    });
  }
});

test("provider views still list the uncommitted files, with a muted note that the provider has no data", async () => {
  await withSetup(await renderFiles("unstaged"), async d => {
    d.actions.setActiveProviderView("github-actions");
    await d.flush();
    expect(d.frame()).toContain("No GitHub data for uncommitted changes.");
    expect(d.frame()).toContain("beta.ts");
    await d.click("beta.ts");
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(
      expect.objectContaining({ filePath: "src/nested/beta.ts", source: "unstaged" }),
    );
  });
});
