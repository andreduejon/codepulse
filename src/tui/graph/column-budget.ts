/**
 * How the graph's width is shared out: the graph's lanes, then the hash, the Description (ref badges and the subject)
 * and the two columns after it (Git's Author and Date, or a provider's). A provider's columns grow to fit their chips,
 * but never squeeze the subject out. The header, each row and the badges' room ask here, so they always agree.
 */
import type { GraphBadge } from "../../core/provider-model";
import {
  AUTHOR_COL_WIDTH,
  COMPACT_THRESHOLD_WIDTH,
  DATE_COL_WIDTH,
  DETAIL_PANEL_MIN_WIDTH,
  DETAIL_PANEL_WIDTH_FRACTION,
  HASH_COL_WIDTH,
  PANEL_PADDING_X,
} from "../constants";

export interface GraphColumnWidths {
  /** Author position: Git author, CI status chips, OpenShift Live, Snyk severity (includes its right padding). */
  first: number;
  /** Date position: Git date, CI last run, OpenShift Cache, Snyk last scan. */
  second: number;
}

/** Git's Author and Date columns. */
export const GIT_WIDTHS: GraphColumnWidths = { first: AUTHOR_COL_WIDTH, second: DATE_COL_WIDTH };
/** Below 90 columns: no column after the Description. */
const NO_COLUMNS: GraphColumnWidths = { first: 0, second: 0 };
/** The subject keeps at least this many columns before provider columns or ref badges take more. */
const MIN_SUBJECT_WIDTH = 20;
/** Provider columns also leave room for one shortened ref badge and a `+N` badge (8 + 3 and `+N` + 3). */
const MIN_REFS_WIDTH = 16;
const NO_BADGES = new Map<string, GraphBadge>();

/** A provider's two columns as the budget asks them: their widths for these badges, the base ones for none. */
export interface BudgetedColumns {
  widths: (badges: ReadonlyMap<string, GraphBadge>) => GraphColumnWidths;
}

/**
 * The graph's own width: two columns a lane and one more, and a 2-character mark column on each side while it scrolls
 * sideways (more lanes than the terminal shows). At least 6.
 */
export function graphDimensions(maxGraphColumns: number, laneLimit: number) {
  const effectiveGraphColumns = Math.min(maxGraphColumns, laneLimit);
  const viewportActive = maxGraphColumns > laneLimit;
  const graphWidth = Math.max(effectiveGraphColumns * 2 + 1 + (viewportActive ? 4 : 0), 6);
  return { effectiveGraphColumns, viewportActive, graphWidth };
}

/** Columns the graph panel gets: the terminal minus the sidebar (wide layout) and the panel's own padding. */
export function graphPanelWidth(terminalWidth: number): number {
  // The detail panel's own padding is inside its width, so only the graph panel's padding (both sides) comes off.
  const detailPanelWidth =
    terminalWidth >= COMPACT_THRESHOLD_WIDTH
      ? Math.max(Math.floor(terminalWidth * DETAIL_PANEL_WIDTH_FRACTION), DETAIL_PANEL_MIN_WIDTH)
      : 0;
  return terminalWidth - detailPanelWidth - 2 * PANEL_PADDING_X;
}

/** Room for a row's refs, subject and the two right columns: after the graph, hash and description padding. */
export const rowTextRoom = (terminalWidth: number, graphWidth: number) =>
  graphPanelWidth(terminalWidth) - graphWidth - HASH_COL_WIDTH - 3;

/**
 * The two columns after the Description: none below 90 columns, Git's without a provider, a provider's grown to fit
 * their chips (their `widths`) but only into room beyond the subject's minimum. Past that they keep their base widths
 * (chips then clip) rather than squeezing the subject out.
 */
export function budgetedColumnWidths(
  columns: BudgetedColumns | null,
  badges: ReadonlyMap<string, GraphBadge>,
  terminalWidth: number,
  graphWidth: number,
  noColumns: boolean,
): GraphColumnWidths {
  if (noColumns) return NO_COLUMNS;
  if (!columns) return GIT_WIDTHS;
  const wanted = columns.widths(badges);
  const base = columns.widths(NO_BADGES);
  const room = Math.max(
    base.first + base.second,
    rowTextRoom(terminalWidth, graphWidth) - MIN_SUBJECT_WIDTH - MIN_REFS_WIDTH,
  );
  let excess = wanted.first + wanted.second - room;
  if (excess <= 0) return wanted;
  const first = Math.max(base.first, wanted.first - excess);
  excess -= wanted.first - first;
  return { first, second: Math.max(base.second, wanted.second - excess) };
}

/**
 * The room a row's ref badges get: the Description column (what the columns leave) less what the subject keeps, half
 * of it and at least 20 columns.
 */
export function refsRoom(terminalWidth: number, graphWidth: number, columns: GraphColumnWidths): number {
  const description = rowTextRoom(terminalWidth, graphWidth) - columns.first - columns.second;
  return description - Math.max(MIN_SUBJECT_WIDTH, Math.ceil(description / 2));
}
