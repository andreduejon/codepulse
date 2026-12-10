import type { KeyEvent, Renderable } from "@opentui/core";
import type { Commit, CommitDetail, DiffTarget, GraphRow } from "../../core/git/types";
import { DETAIL_PANEL_WIDTH_FRACTION } from "../constants";
import type { ProviderDetails } from "../providers/detail-entries";
import type { FileTreeRow } from "../utils/file-tree";
import type { DetailMemory } from "./detail-memory";

/** Mutable ref populated by a detail view for app.tsx to call */
export interface DetailNavRef {
  itemCount: number;
  activateCurrentItem: () => boolean;
  lastJumpFrom: "child" | "parent" | null;
  pendingJumpDirection: "child" | "parent" | null;
  pendingTab?: string;
  scrollToFile: (filePath: string) => void;
  itemRefs: Renderable[];
  scrollTimer?: ReturnType<typeof setTimeout>;
  handleKey?: (event: KeyEvent) => boolean;
  handleFilterKey?: (event: KeyEvent) => boolean;
  scrollToCursor?: () => void;
}

export interface DetailViewProps {
  contentWidth?: number;
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  onJumpToCommit?: (hash: string, from: "child" | "parent") => void;
  onOpenDiff?: (target: DiffTarget) => void;
  /** Mutable ref object populated by the detail view with navigation callbacks */
  navRef?: DetailNavRef;
  providers?: ProviderDetails;
  memory?: DetailMemory;
  commit?: () => Commit | null | undefined;
  row?: () => GraphRow | null | undefined;
  detail?: () => CommitDetail | null | undefined;
}

export const PANEL_PADDING_X = 4;
export const SHORT_HASH_LEN = 7;
export const HASH_BADGE_GAP = 1;
export const BADGE_PADDING = 2;
export const ENTRY_PADDING_LEFT = 2;
/** Width of the directory collapse indicator ("▸ " / "▾ "). */
export const DIR_INDICATOR_WIDTH = 2;
export const STAT_PADDING_LEFT = 1;
export const STATUS_COL_WIDTH = 2;
export const STAT_GAP = 1;

const MIN_DETAIL_PANEL_WIDTH = 60;

export function detailUsableWidth(contentWidth: number | undefined, terminalWidth: number): number {
  return (
    contentWidth ??
    Math.max(Math.floor(terminalWidth * DETAIL_PANEL_WIDTH_FRACTION), MIN_DETAIL_PANEL_WIDTH) - PANEL_PADDING_X
  );
}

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

export function createDetailNavRef(): DetailNavRef {
  return {
    itemCount: 0,
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
    itemRefs: [],
  };
}

export function computeFileWidths(files: readonly { additions: number; deletions: number }[]) {
  const totalAdd = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDel = files.reduce((sum, f) => sum + f.deletions, 0);
  return {
    totalAdd,
    totalDel,
    addColWidth: `+${totalAdd}`.length,
    delColWidth: `-${totalDel}`.length,
  };
}
