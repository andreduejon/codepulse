import type { ScrollBoxRenderable } from "@opentui/core";
import type { Commit, CommitDetail, DiffTarget, GraphRow } from "../../core/git/types";
import { detailPanelWidth, PANEL_PADDING_X } from "../constants";
import type { DetailMemory } from "../hooks/detail-memory";
import type { ProviderDetails } from "../providers/detail-entries";
import type { DetailNavRef } from "../types/detail-nav-ref";
import type { FileTreeRow } from "../utils/file-tree";

export interface DetailViewProps {
  contentWidth?: number;
  /** Opt-in for detail row mouse actions, reactive to modal ownership. */
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  onJumpToCommit?: (hash: string, from: "child" | "parent") => void;
  /** Open the diff+blame dialog for a file. */
  onOpenDiff?: (target: DiffTarget) => void;
  /** Mutable ref object populated by the detail view with navigation callbacks */
  navRef?: DetailNavRef;
  /** What each provider hands its detail tabs (see `providers/detail-entries.ts`). */
  providers?: ProviderDetails;
  /** Open folders, runs and namespaces kept while the details are not shown (see `detail-memory.ts`). */
  memory?: DetailMemory;
  /** The scrollbox the details are in: a long list mounts only the rows near its screen. */
  scrollbox?: () => ScrollBoxRenderable | undefined;
  /**
   * Another commit than the graph's selected one (the dashboard's event): its commit, graph row and details. Without
   * them, the graph's selection.
   */
  commit?: () => Commit | null | undefined;
  row?: () => GraphRow | null | undefined;
  detail?: () => CommitDetail | null | undefined;
}

/** Layout constants shared between committed and uncommitted detail views */
/** Width of the abbreviated commit hash (7 hex chars). */
export const SHORT_HASH_LEN = 7;
/** Space between hash and badge in child/parent entry rows. */
export const HASH_BADGE_GAP = 1;
/** Badge inner padding (1 space each side of the text). */
export const BADGE_PADDING = 2;
/** Left indent for child/parent/file entry rows. */
export const ENTRY_PADDING_LEFT = 2;
/** Width of the directory collapse indicator ("▸ " / "▾ "). */
export const DIR_INDICATOR_WIDTH = 2;
/** Padding before the status letter in file rows. */
export const STAT_PADDING_LEFT = 1;
/** Width of the status letter column (padding + letter). */
export const STATUS_COL_WIDTH = 2;
/** Padding between the stat columns (status→+, +→-). */
export const STAT_GAP = 1;

/**
 * Usable columns inside the detail panel: the compact dialog passes its exact content width; the sidebar is a share
 * of the terminal. Every detail tab uses this, so selected text scrolls within the same width in both layouts.
 */
export function detailUsableWidth(contentWidth: number | undefined, terminalWidth: number): number {
  return contentWidth ?? detailPanelWidth(terminalWidth) - 2 * PANEL_PADDING_X;
}

/**
 * The cursored file-tree row's name and visible width when the name does not fit (it then banner-scrolls), else
 * null. Shared by the committed Files tab and the working-tree tabs.
 */
export function fileRowOverflow(
  row: FileTreeRow,
  panelWidth: number,
  widths: { addColWidth: number; delColWidth: number },
  hideStats = false,
): { text: string; visibleWidth: number } | null {
  const statWidth = row.isDir
    ? DIR_INDICATOR_WIDTH
    : hideStats
      ? STAT_PADDING_LEFT + STATUS_COL_WIDTH
      : STAT_PADDING_LEFT + STATUS_COL_WIDTH + STAT_GAP + widths.addColWidth + STAT_GAP + widths.delColWidth;
  const available = panelWidth - row.prefix.length - row.connector.length - statWidth;
  return row.name.length <= available ? null : { text: row.name, visibleWidth: available };
}
