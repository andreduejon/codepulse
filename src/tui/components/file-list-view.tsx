import type { Renderable, ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, For, onCleanup, Show } from "solid-js";
import type { DiffSource, DiffTarget, FileChange } from "../../core/git/types";
import { SHIFT_JUMP } from "../constants";
import { useAppState } from "../context/state";
import type { DetailMemory } from "../hooks/detail-memory";
import { useBannerScroll } from "../hooks/use-banner-scroll";
import { useFileTree } from "../hooks/use-file-tree";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import type { DetailNavRef } from "../types/detail-nav-ref";
import { BUSY } from "../utils/busy-text";
import { isCursored as _isCursored, itemHighlightBg as _itemHighlightBg } from "../utils/detail-cursor";
import { buildDiffTarget } from "../utils/diff-target";
import { computeFileWidths, type FileTreeRow } from "../utils/file-tree";
import { scrolledCells } from "../utils/terminal-text";
import { detailUsableWidth, fileRowOverflow } from "./detail-types";
import { FileTreeEntry } from "./file-tree-entry";
import { TotalLinesChangedRow } from "./total-lines-changed-row";

export interface FileListViewProps {
  /** Reactive accessor returning the file list to display. */
  files: () => FileChange[];
  /** When true, show `reading files…` instead of "No modified files". */
  loading?: () => boolean;
  /** Commit hash (newer side) for building diff targets. */
  commitHash: () => string;
  /** Diff source type: "commit" | "stash" etc. */
  diffSource: () => DiffSource;
  /** What the files belong to (the commit): another one opens every folder again. */
  subject: () => string;
  /** Keeps collapsed folders while the list is not shown (another tab, the other layout). */
  memory?: DetailMemory;
  /** Mutable ref populated by this view for keyboard navigation. */
  navRef: DetailNavRef;
  /** Callback to open the diff+blame dialog for a file. */
  onOpenDiff?: (target: DiffTarget) => void;
  /** Opt-in for Files-tab row mouse controls. */
  mouseEnabled?: boolean;
  /** Usable panel width (compact dialog); the sidebar width otherwise. */
  contentWidth?: number;
  onMouseFocus?: () => void;
  /** The scrollbox the list is in: only the rows near its screen are mounted. Without it, every row. */
  scrollbox?: () => ScrollBoxRenderable | undefined;
}

type InteractiveItem =
  { type: "file-dir"; dirPath: string; index: number } | { type: "file"; filePath: string | undefined; index: number };

/**
 * Shared file-list component used by the committed detail Files tab.
 * Renders the file tree with interactive cursor, stat columns, and
 * loading/empty fallback.
 *
 * Does NOT include a scrollbox or header — the parent provides those.
 */
export default function FileListView(props: Readonly<FileListViewProps>) {
  const { state, actions } = useAppState();
  const t = useT();

  const { fileTreeRows, collapsedDirs, toggleDir } = useFileTree(props.files, props.subject, props.memory);

  // Column widths for stat columns
  const fileWidths = createMemo(() => computeFileWidths(props.files()));

  // Interactive items list — one entry per visible file tree row
  const interactiveItems = createMemo((): InteractiveItem[] => {
    const files = props.files();
    if (files.length === 0) return [];
    const items: InteractiveItem[] = [];
    const rows = fileTreeRows();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.isDir) {
        items.push({ type: "file-dir", dirPath: row.dirPath, index: i });
      } else {
        items.push({ type: "file", filePath: row.file?.path, index: i });
      }
    }
    return items;
  });

  // A cursored name that does not fit banner-scrolls, like working-tree and stash file names.
  const dimensions = useTerminalDimensions();
  const cursoredOverflow = createMemo(() => {
    if (!state.detailFocused()) return null;
    const item = interactiveItems()[state.detailCursorIndex()];
    const row = item ? fileTreeRows()[item.index] : undefined;
    return row ? fileRowOverflow(row, detailUsableWidth(props.contentWidth, dimensions().width), fileWidths()) : null;
  });
  const bannerOffset = useBannerScroll(
    () => {
      const info = cursoredOverflow();
      return info ? info.text.length - info.visibleWidth : 0;
    },
    { key: () => cursoredOverflow()?.text },
  );

  // A big commit's thousands of rows would each take a moment to mount and draw. Each row is one line; the total above
  // them is within the window's overscan, so the scroll position needs no offset for it.
  const rowWindow = useScrollWindow({
    count: () => fileTreeRows().length,
    screenHeight: () => dimensions().height,
    overscan: props.scrollbox ? undefined : Number.POSITIVE_INFINITY,
  });
  createEffect(() => {
    const box = props.scrollbox?.();
    if (box) rowWindow.attach(box);
  });
  /**
   * The window, and the rows a key moves the cursor to (one, or a shift's jump) when the wheel took the window away
   * from it: they are laid out by the time the key comes, so it scrolls to its row as before.
   */
  type Span = { start: number; end: number };
  const spans = createMemo(
    (): [Span] | [Span, Span] => {
      const count = fileTreeRows().length;
      const shown = rowWindow.range();
      const cursor = state.detailCursorIndex();
      if (cursor < 0 || cursor >= count) return [shown];
      const near = { start: Math.max(0, cursor - SHIFT_JUMP), end: Math.min(count, cursor + SHIFT_JUMP + 1) };
      if (near.end < shown.start) return [near, shown];
      if (near.start > shown.end) return [shown, near];
      return [{ start: Math.min(near.start, shown.start), end: Math.max(near.end, shown.end) }];
    },
    undefined,
    {
      equals: (a, b) =>
        a.length === b.length && a.every((span, i) => span.start === b[i].start && span.end === b[i].end),
    },
  );
  const first = () => spans()[0];
  const second = () => spans()[1];
  const firstRows = createMemo(() => fileTreeRows().slice(first().start, first().end));
  const secondRows = createMemo(() => {
    const span = second();
    return span ? fileTreeRows().slice(span.start, span.end) : [];
  });

  // Cursor helpers
  const isCursored = (itemIndex: number) => _isCursored(state, itemIndex);
  const itemHighlightBg = (itemIndex: number) => _itemHighlightBg(state, t(), itemIndex);

  // Element refs for scroll-into-view
  const itemRefs: Renderable[] = [];

  // Activate an item: toggle dir or open diff
  const activateItem = (item: InteractiveItem) => {
    if (item.type === "file-dir") {
      toggleDir(item.dirPath);
    } else if (item.type === "file" && props.onOpenDiff && item.filePath) {
      const files = props.files();
      const hash = props.commitHash();
      if (hash && files.length > 0) {
        props.onOpenDiff(buildDiffTarget(hash, item.filePath, props.diffSource(), files));
      }
    }
  };

  /** Activate the item at the current cursor index. Returns false (no jump-to-commit). */
  const activateCurrentItem = (): boolean => {
    const items = interactiveItems();
    const idx = state.detailCursorIndex();
    if (idx >= 0 && idx < items.length) {
      activateItem(items[idx]);
    }
    return false;
  };

  const activateMouseItem = (itemIndex: number) => {
    if (!props.mouseEnabled || itemIndex < 0 || itemIndex >= interactiveItems().length) return;
    props.onMouseFocus?.();
    actions.setDetailCursorIndex(itemIndex);
    activateCurrentItem();
  };

  // Keep navRef updated whenever interactive items change
  createEffect(() => {
    if (props.navRef) {
      props.navRef.itemCount = interactiveItems().length;
      props.navRef.activateCurrentItem = activateCurrentItem;
      props.navRef.itemRefs = itemRefs;
      props.navRef.scrollToFile = (filePath: string) => {
        const rows = fileTreeRows();
        const treeIdx = rows.findIndex(r => !r.isDir && r.file?.path === filePath);
        if (treeIdx >= 0) actions.setDetailCursorIndex(treeIdx);
      };
    }
  });

  // Keep the footer's contextual enter-key hint in sync
  createEffect(() => {
    const items = interactiveItems();
    const idx = state.detailCursorIndex();
    if (!state.detailFocused() || idx < 0 || idx >= items.length) {
      actions.setDetailCursorAction(null);
      return;
    }
    const item = items[idx];
    if (item.type === "file-dir") {
      actions.setDetailCursorAction(collapsedDirs().has(item.dirPath) ? "expand" : "collapse");
    } else {
      actions.setDetailCursorAction("view diff");
    }
  });

  // Clamp cursor when interactive items change
  createEffect(() => {
    const count = interactiveItems().length;
    if (count === 0) {
      actions.setDetailCursorIndex(-1);
    } else {
      const cur = state.detailCursorIndex();
      if (cur >= count) actions.setDetailCursorIndex(count - 1);
      else if (cur < 0) actions.setDetailCursorIndex(0);
    }
  });

  // Each row is one item, in order: its item is its own index.
  const fileRow = (treeRow: FileTreeRow, itemIdx: () => number) => {
    const cursored = () => isCursored(itemIdx());
    const collapsed = () => treeRow.isDir && collapsedDirs().has(treeRow.dirPath);
    let element: Renderable | undefined;
    // A row keeps its element as the rows above it come and go: its place in the refs follows its index.
    createEffect(() => {
      const idx = itemIdx();
      if (!element) return;
      const mounted = element;
      itemRefs[idx] = mounted;
      onCleanup(() => {
        if (itemRefs[idx] === mounted) delete itemRefs[idx];
      });
    });

    return (
      <FileTreeEntry
        mouseEnabled={props.mouseEnabled}
        itemIndex={itemIdx()}
        onActivate={activateMouseItem}
        row={treeRow}
        cursored={cursored()}
        collapsed={collapsed()}
        highlightBg={itemHighlightBg(itemIdx())}
        scrolledName={(() => {
          const info = cursoredOverflow();
          if (!cursored() || !info || info.text !== treeRow.name) return null;
          return scrolledCells(treeRow.name, bannerOffset(), info.visibleWidth);
        })()}
        addColWidth={fileWidths().addColWidth}
        delColWidth={fileWidths().delColWidth}
        ref={(el: Renderable) => {
          element = el;
          itemRefs[itemIdx()] = el;
        }}
      />
    );
  };

  return (
    <Show
      when={props.files().length > 0}
      fallback={
        <box flexGrow={1} alignItems="center" justifyContent="center">
          <text fg={t().foregroundMuted}>{props.loading?.() ? BUSY.readingFiles : "No modified files"}</text>
        </box>
      }
    >
      <TotalLinesChangedRow totalAdd={fileWidths().totalAdd} totalDel={fileWidths().totalDel} />
      <box height={first().start} flexShrink={0} />
      <For each={firstRows()}>
        {(treeRow, i) =>
          fileRow(
            treeRow,
            createMemo(() => first().start + i()),
          )
        }
      </For>
      <box height={(second()?.start ?? first().end) - first().end} flexShrink={0} />
      <For each={secondRows()}>
        {(treeRow, i) =>
          fileRow(
            treeRow,
            createMemo(() => (second()?.start ?? 0) + i()),
          )
        }
      </For>
      <box height={fileTreeRows().length - (second() ?? first()).end} flexShrink={0} />
    </Show>
  );
}
