/**
 * useDetailCursor — manages the interactive cursor in the CommitDetailView.
 *
 * Owns:
 *   - `interactiveItems` memo (flat list of focusable items for the current tab)
 *   - Cursor clamping + jump-navigation positioning effect
 *   - `activateItem` / `activateCurrentItem` (enter-key action dispatch)
 *   - `itemIndexMap` / `findItemIndex` (O(1) index lookup)
 *   - Cursor-action hint effect (keeps detailCursorAction in sync)
 *   - navRef sync effect (keeps DetailNavRef in sync)
 *
 * Receives state and all collaborators as parameters so that it can be called
 * during a component's setup phase without relying on useContext() (see AGENTS.md rule 5).
 */
import type { Renderable } from "@opentui/core";
import { createEffect, createMemo, onCleanup } from "solid-js";
import type { Commit, CommitDetail, FileChange, GraphRow } from "../../core/git/types";
import { isUncommittedHash } from "../../core/git/types";
import type { DetailViewProps } from "../components/detail-types";
import type { createAppState } from "../context/state";
import type { DetailNavRef } from "../types/detail-nav-ref";
import { buildDiffTarget } from "../utils/diff-target";
import type { FileTreeRow } from "../utils/file-tree";
import type { StashState } from "./use-stash-state";

export type CopyableField = "hash" | "author" | "date" | "committer" | "commitDate" | "subject" | "body";

export type InteractiveItem =
  | { type: "section-header"; section: "children" | "parents" }
  | { type: "copyable"; field: CopyableField }
  | { type: "child"; hash: string; index: number }
  | { type: "parent"; hash: string; index: number }
  | { type: "stash-entry"; stashHash: string; stashIndex: number }
  | { type: "stash-dir"; stashHash: string; dirPath: string; index: number }
  | { type: "stash-file"; stashHash: string; filePath: string; index: number };

type AppState = ReturnType<typeof createAppState>["state"];
type AppActions = ReturnType<typeof createAppState>["actions"];

interface UseDetailCursorOptions {
  state: AppState;
  actions: AppActions;
  navRef: DetailNavRef | undefined;
  itemRefs: Renderable[];
  row: () => GraphRow | null | undefined;
  commit: () => Commit | null | undefined;
  detail: () => CommitDetail | null | undefined;
  activeTab: () => string;
  filteredChildren: () => Array<{ hash: string; branch: string; color: number }>;
  childrenExpanded: () => boolean;
  parentsExpanded: () => boolean;
  stashEntries: () => Commit[];
  expandedStashes: () => Set<string>;
  stashFileCache: () => Map<string, FileChange[]>;
  stashCollapsedDirs: () => Map<string, Set<string>>;
  getStashFileTreeRows: (stashHash: string) => FileTreeRow[];
  toggleStash: StashState["toggleStash"];
  toggleStashDir: StashState["toggleStashDir"];
  setChildrenExpanded: (v: boolean) => void;
  setParentsExpanded: (v: boolean) => void;
  copyToClipboard: (text: string, field: CopyableField) => void;
  getCopyableText: (field: CopyableField) => string;
  onJumpToCommit?: DetailViewProps["onJumpToCommit"];
  onOpenDiff?: DetailViewProps["onOpenDiff"];
}

function itemKey(item: InteractiveItem): string {
  switch (item.type) {
    case "section-header":
      return `section-header:${item.section}`;
    case "copyable":
      return `copyable:${item.field}`;
    case "child":
    case "parent":
      return `${item.type}:${item.index}`;
    case "stash-entry":
      return `stash-entry:${item.stashHash}`;
    case "stash-dir":
    case "stash-file":
      return `${item.type}:${item.stashHash}:${item.index}`;
  }
}

export function useDetailCursor(opts: UseDetailCursorOptions) {
  const { state, actions, navRef } = opts;
  const tabOwnsCursor = () => opts.activeTab() === "files" || !!state.providers.set.providerOfTab(opts.activeTab());

  // Evaluated eagerly: caller must initialize all signals in `opts` before calling useDetailCursor.
  const interactiveItems = createMemo((): InteractiveItem[] => {
    const r = opts.row();
    const c = opts.commit();
    if (!r || !c) return [];
    const tab = opts.activeTab();
    const items: InteractiveItem[] = [];

    if (tab === "info") {
      // Copyable metadata fields (skip for uncommitted node — values are all "·······")
      if (!isUncommittedHash(c.hash)) {
        const fields: CopyableField[] = [
          "hash",
          "author",
          "date",
          ...(c.committer !== c.author || c.committerEmail !== c.authorEmail
            ? (["committer", "commitDate"] as const)
            : []),
          "subject",
          ...(opts.detail()?.body ? (["body"] as const) : []),
        ];
        for (const field of fields) items.push({ type: "copyable", field });
      }
      // Children section (only if children exist; excludes synthetic uncommitted node)
      const fc = opts.filteredChildren();
      if (fc.length > 0) {
        items.push({ type: "section-header", section: "children" });
        if (opts.childrenExpanded())
          items.push(...fc.map((child, index) => ({ type: "child" as const, hash: child.hash, index })));
      }
      // Parents section (only if parents exist)
      if (r.parentHashes.length > 0) {
        items.push({ type: "section-header", section: "parents" });
        if (opts.parentsExpanded())
          items.push(...r.parentHashes.map((hash, index) => ({ type: "parent" as const, hash, index })));
      }
    } else if (tab === "stashes") {
      opts.stashEntries().forEach((stash, stashIndex) => {
        items.push({ type: "stash-entry", stashHash: stash.hash, stashIndex });
        // If this stash is expanded, add its file tree items
        if (!opts.expandedStashes().has(stash.hash)) return;
        items.push(
          ...opts
            .getStashFileTreeRows(stash.hash)
            .map(
              (treeRow, index): InteractiveItem =>
                treeRow.isDir
                  ? { type: "stash-dir", stashHash: stash.hash, dirPath: treeRow.dirPath, index }
                  : { type: "stash-file", stashHash: stash.hash, filePath: treeRow.file?.path ?? "", index },
            ),
        );
      });
    }
    return items;
  });

  // Clamp cursor when interactive items change, and position cursor after jump.
  // Files/provider tabs own their cursor; the parent's empty list must not clamp it.
  createEffect(() => {
    if (tabOwnsCursor()) return;
    const items = interactiveItems();
    const count = items.length;
    // pendingJumpDirection is a mutable ref that persists across commit-change reactive flushes (AGENTS.md rule 3).
    const jumpDir = navRef?.pendingJumpDirection;
    if (jumpDir && count > 0) {
      // When jumping from a parent entry → continue walking parents (first parent)
      // When jumping from a child entry → continue walking children (first child)
      const targetType = jumpDir === "parent" ? "parent" : "child";
      // Fallback: try the other type
      const fallbackType = targetType === "parent" ? "child" : "parent";
      const targetIdx = items.findIndex(i => i.type === targetType);
      const fallbackIdx = targetIdx >= 0 ? targetIdx : items.findIndex(i => i.type === fallbackType);
      actions.setDetailCursorIndex(Math.max(fallbackIdx, 0));
      return;
    }
    // Normal clamping: keep cursor in bounds when items change (e.g., section collapse)
    const cursor = state.detailCursorIndex();
    if (count === 0) actions.setDetailCursorIndex(0);
    else if (cursor >= count) actions.setDetailCursorIndex(count - 1);
  });

  /** Memo'd index map for O(1) lookup of interactive item positions.
   *  Keys are "section-header:children", "child:0", "stash-entry:abc123", etc. */
  const itemIndexMap = createMemo(() => new Map(interactiveItems().map((item, i) => [itemKey(item), i])));
  /** Find the interactive item index for a given item (O(1) via memo'd map). */
  const findItemIndex = (type: InteractiveItem["type"], keyOrSection?: string, idx?: number): number => {
    const key =
      type === "section-header" || type === "copyable" || type === "stash-entry"
        ? `${type}:${keyOrSection}`
        : type === "stash-dir" || type === "stash-file"
          ? `${type}:${keyOrSection}:${idx}`
          : `${type}:${idx}`;
    return itemIndexMap().get(key) ?? -1;
  };

  /** Execute the action for the currently-cursor'd item */
  const activateItem = (item: InteractiveItem) => {
    switch (item.type) {
      case "section-header":
        if (item.section === "children") opts.setChildrenExpanded(!opts.childrenExpanded());
        else opts.setParentsExpanded(!opts.parentsExpanded());
        break;
      case "copyable":
        opts.copyToClipboard(opts.getCopyableText(item.field), item.field);
        break;
      case "child":
      case "parent":
        opts.onJumpToCommit?.(item.hash, item.type);
        break;
      case "stash-entry":
        opts.toggleStash(item.stashHash);
        break;
      case "stash-dir":
        opts.toggleStashDir(item.stashHash, item.dirPath);
        break;
      case "stash-file":
        if (opts.onOpenDiff && item.filePath) {
          const stashFiles = opts.stashFileCache().get(item.stashHash);
          opts.onOpenDiff(
            stashFiles
              ? buildDiffTarget(item.stashHash, item.filePath, "stash", stashFiles)
              : {
                  commitHash: item.stashHash,
                  filePath: item.filePath,
                  source: "stash",
                  fileList: [item.filePath],
                  fileIndex: 0,
                },
          );
        }
        break;
    }
  };

  /** Activate the item at the current cursor index. Returns true if it was a jump. */
  const activateCurrentItem = (): boolean => {
    const item = interactiveItems()[state.detailCursorIndex()];
    if (!item) return false;
    activateItem(item);
    return item.type === "child" || item.type === "parent";
  };

  // Keep navRef updated whenever interactive items change.
  // Files and every provider tab own their navigation refs exclusively.
  createEffect(() => {
    if (!navRef || tabOwnsCursor()) return;
    navRef.itemCount = interactiveItems().length;
    navRef.activateCurrentItem = activateCurrentItem;
    navRef.itemRefs = opts.itemRefs;
    navRef.scrollToFile = (filePath: string) => {
      if (opts.activeTab() !== "stashes") return;
      for (const stash of opts.stashEntries()) {
        if (!opts.expandedStashes().has(stash.hash)) continue;
        const treeIdx = opts.getStashFileTreeRows(stash.hash).findIndex(r => !r.isDir && r.file?.path === filePath);
        if (treeIdx < 0) continue;
        const itemIdx = findItemIndex("stash-file", stash.hash, treeIdx);
        if (itemIdx >= 0) {
          actions.setDetailCursorIndex(itemIdx);
          return;
        }
      }
    };
  });

  // Enter must not reach this view once it is gone (the dashboard's Info fallback has no rows of its own). Only its
  // own action: another view may have taken the ref already.
  onCleanup(() => {
    if (navRef && navRef.activateCurrentItem === activateCurrentItem) navRef.activateCurrentItem = () => false;
  });

  // Keep the footer's contextual enter-key hint in sync with the cursor position.
  // Files and every provider tab own their contextual action hint.
  createEffect(() => {
    if (tabOwnsCursor()) return;
    const item = interactiveItems()[state.detailCursorIndex()];
    if (!state.detailFocused() || !item) {
      actions.setDetailCursorAction(null);
      return;
    }
    switch (item.type) {
      case "section-header":
        actions.setDetailCursorAction(
          (item.section === "children" ? opts.childrenExpanded() : opts.parentsExpanded()) ? "collapse" : "expand",
        );
        break;
      case "copyable":
        actions.setDetailCursorAction("copy");
        break;
      case "child":
      case "parent":
        actions.setDetailCursorAction("jump");
        break;
      case "stash-entry":
        actions.setDetailCursorAction(opts.expandedStashes().has(item.stashHash) ? "collapse" : "expand");
        break;
      case "stash-dir":
        actions.setDetailCursorAction(
          opts.stashCollapsedDirs().get(item.stashHash)?.has(item.dirPath) ? "expand" : "collapse",
        );
        break;
      case "stash-file":
        actions.setDetailCursorAction("diff");
        break;
    }
  });

  return { interactiveItems, findItemIndex, activateItem, activateCurrentItem };
}
