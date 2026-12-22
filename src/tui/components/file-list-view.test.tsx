import { expect, spyOn, test } from "bun:test";
import { createMemo } from "solid-js";
import type { FileChange } from "../../core/git/types";
import { testRender } from "../../testing/render";
import { settle } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import * as fileTree from "../hooks/use-file-tree";
import { createDetailNavRef } from "../types/detail-nav-ref";
import type { FileTreeRow } from "../utils/file-tree";
import FileListView from "./file-list-view";

test("a key in a big commit's file list looks up no row but the cursor's", async () => {
  const files: FileChange[] = Array.from({ length: 300 }, (_, i) => ({
    path: `src/file-${i}.ts`,
    additions: 1,
    deletions: 0,
    status: "M",
  }));
  // Each row's kind counted as it is read: a lookup of every row's item for every row reads it each time.
  let reads = 0;
  const counted = (row: FileTreeRow): FileTreeRow => {
    const { isDir, ...rest } = row;
    return Object.defineProperty({ ...rest }, "isDir", {
      get: () => {
        reads++;
        return isDir;
      },
      enumerable: true,
    }) as FileTreeRow;
  };
  const useFileTree = fileTree.useFileTree;
  const spy = spyOn(fileTree, "useFileTree").mockImplementation((...args) => {
    const tree = useFileTree(...args);
    return { ...tree, fileTreeRows: createMemo(() => tree.fileTreeRows().map(counted)) };
  });
  const app = createAppState(100, 0, 0);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <box flexDirection="column">
            <FileListView
              files={() => files}
              commitHash={() => "a".repeat(40)}
              diffSource={() => "commit"}
              subject={() => "a".repeat(40)}
              navRef={createDetailNavRef()}
            />
          </box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 20 },
  );
  try {
    app.actions.setDetailFocused(true);
    app.actions.setDetailCursorIndex(1);
    await settle(setup);
    reads = 0;
    app.actions.setDetailCursorIndex(2);
    await settle(setup);
    expect(reads).toBeLessThan(10);
  } finally {
    await setup.dispose();
    spy.mockRestore();
  }
});
