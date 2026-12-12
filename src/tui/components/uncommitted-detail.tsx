import type { Renderable } from "@opentui/core";
import { createEffect, createMemo, For, Show } from "solid-js";
import type { DiffSource } from "../../core/git/types";
import { useAppState } from "../context/state";
import { scopedMemory } from "../hooks/detail-memory";
import { useBannerScroll } from "../hooks/use-banner-scroll";
import { useFileTree } from "../hooks/use-file-tree";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { BUSY } from "../utils/busy-text";
import { isCursored as _isCursored, itemHighlightBg as _itemHighlightBg } from "../utils/detail-cursor";
import { buildDiffTarget } from "../utils/diff-target";
import { computeFileWidths } from "../utils/file-tree";
import { getUncommittedProviderNotice } from "../utils/tab-utils";
import { scrolledCells } from "../utils/terminal-text";
import type { DetailViewProps } from "./detail-types";
import { detailUsableWidth, fileRowOverflow } from "./detail-types";
import { FileTreeEntry } from "./file-tree-entry";
import { TotalLinesChangedRow } from "./total-lines-changed-row";

// ── Layout constants ────────────────────────────────────────────────

/** Interactive item types for the uncommitted detail panel (file trees only) */
type UncommittedItem =
  | { type: "file-dir"; dirPath: string; index: number }
  | { type: "file"; filePath: string; index: number };

export default function UncommittedDetailView(props: Readonly<DetailViewProps>) {
  const { state, actions } = useAppState();
  const t = useT();
  const dimensions = useTerminalDimensions();

  const panelUsableWidth = () => detailUsableWidth(props.contentWidth, dimensions().width);

  // Active tab for uncommitted node: "staged" | "unstaged" | "untracked"
  const activeTab = () => state.detailActiveTab();
  const providerNotice = () => getUncommittedProviderNotice(state.activeProviderView(), state.providers.set);

  // Get files for the active tab from uncommittedDetail
  const activeFiles = createMemo(() => {
    const ud = state.uncommittedDetail();
    if (!ud) return [];
    const tab = activeTab();
    if (tab === "staged") return ud.staged;
    if (tab === "unstaged") return ud.unstaged;
    if (tab === "untracked") return ud.untracked;
    return [];
  });

  // File widths for the active tab
  const fileWidths = createMemo(() => {
    const files = activeFiles();
    if (files.length === 0) return { totalAdd: 0, totalDel: 0, addColWidth: 2, delColWidth: 2 };
    return computeFileWidths(files);
  });

  // Every folder opens again on another tab; the memory keeps them across the switch between the two layouts.
  const { fileTreeRows, collapsedDirs, toggleDir } = useFileTree(
    activeFiles,
    activeTab,
    props.memory && scopedMemory(props.memory, "uncommitted"),
  );

  // Mutable array of element refs for scroll-into-view (same pattern as detail.tsx)
  const itemRefs: Renderable[] = [];

  // ── Build flat list of interactive items ──
  const interactiveItems = createMemo((): UncommittedItem[] => {
    const rows = fileTreeRows();
    const items: UncommittedItem[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.isDir) {
        items.push({ type: "file-dir", dirPath: row.dirPath, index: i });
      } else {
        if (!row.file) continue;
        items.push({ type: "file", filePath: row.file.path, index: i });
      }
    }
    return items;
  });

  // Clamp cursor when interactive items change
  createEffect(() => {
    const count = interactiveItems().length;
    const cursor = state.detailCursorIndex();
    if (count === 0) {
      actions.setDetailCursorIndex(0);
    } else if (cursor >= count) {
      actions.setDetailCursorIndex(count - 1);
    }
  });

  /** Execute the action for the given item */
  const activateItem = (item: UncommittedItem) => {
    if (item.type === "file-dir") {
      toggleDir(item.dirPath);
    } else if (item.type === "file" && props.onOpenDiff && item.filePath) {
      const source = activeTab() as DiffSource;
      props.onOpenDiff(buildDiffTarget("", item.filePath, source, activeFiles()));
    }
  };

  /** Activate the item at the current cursor index. No jump-to-commit in this view. */
  const activateCurrentItem = (): boolean => {
    const items = interactiveItems();
    const idx = state.detailCursorIndex();
    if (idx >= 0 && idx < items.length) {
      activateItem(items[idx]);
    }
    return false; // no jump-to-commit in uncommitted view
  };

  const activateMouseItem = (itemIndex: number) => {
    if (!props.mouseEnabled || itemIndex < 0 || itemIndex >= interactiveItems().length) return;
    props.onMouseFocus?.();
    actions.setDetailCursorIndex(itemIndex);
    activateCurrentItem();
  };

  // Keep navRef updated
  createEffect(() => {
    if (props.navRef) {
      props.navRef.itemCount = interactiveItems().length;
      props.navRef.itemRefs = itemRefs;
      props.navRef.activateCurrentItem = activateCurrentItem;
      props.navRef.scrollToFile = (filePath: string) => {
        const rows = fileTreeRows();
        const treeIdx = rows.findIndex(r => !r.isDir && r.file?.path === filePath);
        if (treeIdx >= 0) {
          const itemIdx = findItemIndex("file", treeIdx);
          if (itemIdx >= 0) actions.setDetailCursorIndex(itemIdx);
        }
      };
    }
  });

  // Keep footer hint in sync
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
      actions.setDetailCursorAction("diff");
    }
  });

  // ── Banner scroll ──────────────────────────────────────────────────

  /** Memo'd index map for O(1) lookup */
  const itemIndexMap = createMemo(() => {
    const map = new Map<string, number>();
    const items = interactiveItems();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      map.set(`${item.type}:${item.index}`, i);
    }
    return map;
  });

  const findItemIndex = (type: "file-dir" | "file", idx: number): number => itemIndexMap().get(`${type}:${idx}`) ?? -1;

  const isCursored = (itemIndex: number) => _isCursored(state, itemIndex);
  const itemHighlightBg = (itemIndex: number): string | undefined => _itemHighlightBg(state, t(), itemIndex);

  const cursoredTextInfo = createMemo((): { text: string; visibleWidth: number } | null => {
    if (!state.detailFocused()) return null;
    const items = interactiveItems();
    const idx = state.detailCursorIndex();
    if (idx < 0 || idx >= items.length) return null;

    const item = items[idx];
    const pw = panelUsableWidth();
    const rows = fileTreeRows();
    const treeRow = rows[item.index];
    if (!treeRow) return null;

    return fileRowOverflow(treeRow, pw, fileWidths(), activeTab() === "untracked");
  });

  // Must be after cursoredTextInfo (TDZ safety)
  const bannerOverflow = createMemo(() => {
    const info = cursoredTextInfo();
    if (!info) return 0;
    return Math.max(0, info.text.length - info.visibleWidth);
  });
  const bannerOffset = useBannerScroll(bannerOverflow, { key: () => cursoredTextInfo()?.text });

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <box flexDirection="column" flexGrow={1}>
      {/* Provider views still list the working-tree files; the provider just has nothing for them. */}
      <Show when={providerNotice()}>
        {notice => (
          <text fg={t().foregroundMuted} wrapMode="word">
            {notice()}
          </text>
        )}
      </Show>
      <Show
        when={activeFiles().length > 0}
        fallback={
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>
              {state.detailLoading() ? BUSY.readingFiles : `No ${activeTab()} files`}
            </text>
          </box>
        }
      >
        {/* Total lines changed (skip for untracked which have 0/0 stats) */}
        <Show when={activeTab() !== "untracked" && (fileWidths().totalAdd > 0 || fileWidths().totalDel > 0)}>
          <TotalLinesChangedRow totalAdd={fileWidths().totalAdd} totalDel={fileWidths().totalDel} />
        </Show>

        <For each={fileTreeRows()}>
          {(treeRow, i) => {
            const itemIdx = () => findItemIndex(treeRow.isDir ? "file-dir" : "file", i());
            const cursored = () => isCursored(itemIdx());
            const collapsed = () => treeRow.isDir && collapsedDirs().has(treeRow.dirPath);

            const scrolledName = () => {
              if (!cursored()) return null;
              const info = cursoredTextInfo();
              if (!info || info.text !== treeRow.name) return null;
              const off = bannerOffset();
              return scrolledCells(treeRow.name, off, info.visibleWidth);
            };

            return (
              <FileTreeEntry
                mouseEnabled={props.mouseEnabled}
                itemIndex={itemIdx()}
                onActivate={activateMouseItem}
                row={treeRow}
                cursored={cursored()}
                collapsed={collapsed()}
                highlightBg={itemHighlightBg(itemIdx())}
                scrolledName={scrolledName()}
                addColWidth={fileWidths().addColWidth}
                delColWidth={fileWidths().delColWidth}
                hideStats={activeTab() === "untracked"}
                ref={(el: Renderable) => {
                  itemRefs[itemIdx()] = el;
                }}
              />
            );
          }}
        </For>
      </Show>
    </box>
  );
}
