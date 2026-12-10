import { expect, spyOn, test } from "bun:test";
import { TextRenderable } from "@opentui/core";
import * as repo from "../../../adapters/git/repo";
import type { Commit, DiffTarget, FileChange } from "../../../core/git/types";
import { assertHoverAndRightClick, assertSidebarReadOnly, mountDetail } from "../../../testing/detail-harness";
import { makeCommitDetail } from "../../../testing/fixtures";
import { descendants, withSetup } from "../../../testing/ui-harness";

// Original order differs from tree order, so diff navigation must use the cache.
const files: FileChange[] = [
  { path: "z-last.ts", status: "D", additions: 0, deletions: 7 },
  { path: "src/nested/beta.ts", status: "R", additions: 3, deletions: 2 },
  { path: "src/alpha.ts", status: "M", additions: 5, deletions: 1 },
];
const secondFiles: FileChange[] = [{ path: "other/second.ts", status: "A", additions: 2, deletions: 0 }];

async function renderStashes(compact = true, deferred = false) {
  const detail = makeCommitDetail({ subject: "Stash mouse fixture" });
  const stashes: Commit[] = [0, 1].map(index => ({
    ...detail,
    hash: `stash-hash-${index}`,
    parents: [detail.hash],
    subject: `Saved work ${index}`,
    refs: [{ name: `stash@{${index}}`, type: "stash", isCurrent: false }],
  }));
  let resolveFiles!: (value: FileChange[]) => void;
  const pending = new Promise<FileChange[]>(resolve => (resolveFiles = resolve));
  const load = spyOn(repo, "getStashFiles").mockImplementation(async (_path, hash) =>
    hash === stashes[0].hash ? (deferred ? pending : files) : secondFiles,
  );
  const d = await mountDetail({
    commits: [detail],
    detail,
    compact,
    height: 40,
    panelHeight: 32,
    init: app => {
      app.actions.setRepoPath("/stash-mouse-fixture");
      app.actions.setStashByParent(new Map([[detail.hash, stashes]]));
      app.actions.setDetailActiveTab("stashes");
    },
    onDispose: () => load.mockRestore(),
  });
  return { ...d, stashes, load, resolveFiles };
}

test("compact stash headers and files hover without cursor changes and ignore right clicks", async () => {
  await withSetup(await renderStashes(), async d => {
    expect(d.frame()).toContain("Details");
    expect(d.navRef.itemCount).toBe(2);
    expect(d.load).not.toHaveBeenCalled();
    for (const label of ["stash@{1}", "stash@{0}"]) {
      d.actions.setDetailCursorIndex(label === "stash@{1}" ? 0 : 1);
      await d.flush();
      await assertHoverAndRightClick(d, label);
      expect(d.load).not.toHaveBeenCalled();
    }
    await d.click("stash@{0}");
    expect(d.state.detailCursorIndex()).toBe(0);
    expect(d.state.detailCursorAction()).toBe("collapse");
    expect(d.navRef.itemCount).toBe(7);
    expect(d.load).toHaveBeenCalledWith("/stash-mouse-fixture", d.stashes[0].hash);
    for (const label of ["src/", "nested/", "beta.ts", "z-last.ts"]) {
      await assertHoverAndRightClick(d, label);
      expect(d.onOpenDiff).not.toHaveBeenCalled();
    }
    expect(d.onJumpToCommit).not.toHaveBeenCalled();
  });
});

test("stash directory and header shifts route exact indices to cached stash diff dispatch", async () => {
  await withSetup(await renderStashes(), async d => {
    const target = (stashIndex: number, path: string): DiffTarget => {
      const list = stashIndex === 0 ? files : secondFiles;
      return {
        commitHash: d.stashes[stashIndex].hash,
        filePath: path,
        source: "stash",
        status: list.find(file => file.path === path)?.status,
        fileList: list.map(file => file.path),
        fileIndex: list.findIndex(file => file.path === path),
      };
    };
    await d.click("stash@{0}");
    await d.click("stash@{1}");
    expect(d.state.detailCursorIndex()).toBe(6);
    expect(d.navRef.itemCount).toBe(9);
    await d.click("nested/");
    expect(d.state.detailCursorIndex()).toBe(2);
    expect(d.state.detailCursorAction()).toBe("expand");
    expect(d.navRef.itemCount).toBe(8);
    expect(d.frame()).not.toContain("beta.ts");
    await d.click("alpha.ts");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.state.detailCursorAction()).toBe("diff");
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(0, "src/alpha.ts"));
    await d.key("RETURN");
    await d.click("enter diff");
    expect(d.onOpenDiff).toHaveBeenCalledTimes(3);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(0, "src/alpha.ts"));
    await d.click("src/");
    expect(d.navRef.itemCount).toBe(6);
    await d.click("z-last.ts");
    expect(d.state.detailCursorIndex()).toBe(2);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(0, "z-last.ts"));
    await d.click("second.ts");
    expect(d.state.detailCursorIndex()).toBe(5);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(1, "other/second.ts"));
    await d.click("stash@{0}");
    expect(d.navRef.itemCount).toBe(4);
    await d.click("stash@{1}");
    expect(d.state.detailCursorIndex()).toBe(1);
    expect(d.state.detailCursorAction()).toBe("expand");
    expect(d.navRef.itemCount).toBe(2);
    await d.click("stash@{1}");
    await d.click("second.ts");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(1, "other/second.ts"));
    await d.click("stash@{0}");
    await d.click("src/");
    await d.click("nested/");
    expect(d.navRef.itemCount).toBe(9);
    await d.click("beta.ts");
    expect(d.state.detailCursorIndex()).toBe(3);
    expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(0, "src/nested/beta.ts"));
    const row = d.text("beta.ts").parent?.parent;
    if (!row) throw new Error("Missing stash file row");
    expect(d.navRef.itemRefs[3]).toBe(row);
    const labels = descendants(row)
      .filter((node): node is TextRenderable => node instanceof TextRenderable)
      .map(node => node.plainText);
    expect(labels).toEqual(["│  │  └─ ", "beta.ts", "R", "+3", " -2"]);
    for (const label of labels) {
      // Cursor changes rebuild stash rows; resolve live text nodes after every flush.
      d.actions.setDetailCursorIndex(0);
      await d.flush();
      const currentRow = d.text("beta.ts").parent?.parent;
      if (!currentRow) throw new Error("Missing stash file row");
      expect(d.navRef.itemRefs[3]).toBe(currentRow);
      const node = descendants(currentRow).find(
        (n): n is TextRenderable => n instanceof TextRenderable && n.plainText === label,
      );
      if (!node) throw new Error(`Missing stash row text: ${label}`);
      expect(node.selectable).toBe(false);
      const visibleText = label.trim();
      const x = node.x + label.length - label.trimStart().length;
      expect(node.y).toBe(d.point("beta.ts").y);
      expect(x).toBeGreaterThanOrEqual(currentRow.x);
      expect(x + visibleText.length).toBeLessThanOrEqual(currentRow.x + currentRow.width);
      expect(d.rows()[node.y]?.slice(x, x + visibleText.length)).toBe(visibleText);
      const calls = d.onOpenDiff.mock.calls.length;
      await d.click({ x, y: node.y });
      expect(d.state.detailCursorIndex()).toBe(3);
      expect(d.onOpenDiff).toHaveBeenCalledTimes(calls + 1);
      expect(d.onOpenDiff).toHaveBeenLastCalledWith(target(0, "src/nested/beta.ts"));
    }
    expect(d.load).toHaveBeenCalledTimes(2);
    expect(d.renderer.getSelection()).toBeNull();
    expect(d.onJumpToCommit).not.toHaveBeenCalled();
  });
});

test("stash expansion stays asynchronous and reuses loaded files after collapse", async () => {
  await withSetup(await renderStashes(true, true), async d => {
    expect(d.load).not.toHaveBeenCalled();
    await d.click("stash@{0}");
    expect(d.frame()).toContain("Saved work 0");
    expect(d.frame()).not.toContain("beta.ts");
    expect(d.navRef.itemCount).toBe(2);
    expect(d.load).toHaveBeenCalledTimes(1);
    d.resolveFiles(files);
    await d.flush();
    expect(d.navRef.itemCount).toBe(7);
    expect(d.frame()).toContain("stash@{0} (3)");
    expect(d.frame()).toContain("beta.ts");
    const header = d.text("stash@{0} (3)").parent;
    if (!header) throw new Error("Missing stash header row");
    expect(d.navRef.itemRefs[0]).toBe(header);
    await d.click("stash@{0}");
    expect(d.frame()).not.toContain("beta.ts");
    await d.click("stash@{0}");
    expect(d.frame()).toContain("beta.ts");
    expect(d.load).toHaveBeenCalledTimes(1);
  });
});

test("sidebar stash headers and files remain selectable with mouse controls disabled", async () => {
  await withSetup(await renderStashes(false), async d => {
    await d.key("RETURN");
    expect(d.navRef.itemCount).toBe(7);
    await assertSidebarReadOnly(d, ["stash@{1}", "stash@{0}", "nested/", "beta.ts", "z-last.ts"]);
    expect(d.load).toHaveBeenCalledTimes(1);
    expect(d.onOpenDiff).not.toHaveBeenCalled();
    expect(d.onJumpToCommit).not.toHaveBeenCalled();
  });
});
