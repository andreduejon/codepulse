/** Column widths for the graph table (character count). */
export const HASH_COL_WIDTH = 9;
export const AUTHOR_COL_WIDTH = 15;
export const DATE_COL_WIDTH = 15;

/** Keyboard navigation jump distance with Shift (number of entries). */
export const SHIFT_JUMP = 10;

/** Minimum time between held j/k moves so the cursor cannot outrun scroll. */
export const NAV_REPEAT_MIN_MS = 16;

/** Detail panel width as a fraction of terminal width, and at least this many columns. */
export const DETAIL_PANEL_WIDTH_FRACTION = 0.25;
export const DETAIL_PANEL_MIN_WIDTH = 60;
/** The columns each side panel (the graph's, the details') keeps clear inside on its left and right. */
export const PANEL_PADDING_X = 2;
/** The detail panel's width beside the graph on a terminal this wide, its padding included. */
export const detailPanelWidth = (terminalWidth: number): number =>
  Math.max(Math.floor(terminalWidth * DETAIL_PANEL_WIDTH_FRACTION), DETAIL_PANEL_MIN_WIDTH);

/**
 * Terminal size breakpoints for adaptive layout: narrower than 80 columns (or lower than 20 rows) is too small. Below
 * 90 columns or 30 rows the layout is basic: no screen shows the logo, the footer no key hints, and the guided setup's
 * steps are lower. Below 90 columns the graph also has no columns after its Description (no Author and Date, no
 * provider's): a wide terminal that is only low has room for them. From 90 the layout is narrow, from 135 medium, and
 * from 180 wide, with the details panel beside the graph.
 */
export const MIN_TERMINAL_WIDTH = 80;
export const MIN_TERMINAL_HEIGHT = 20;
export const BASIC_LAYOUT_WIDTH = 90;
export const BASIC_LAYOUT_HEIGHT = 30;
/** Below 90 columns or 30 rows: basic support, the screens without the logo and the footer without key hints. */
export const isBasicLayout = (size: { width: number; height: number }) =>
  size.width < BASIC_LAYOUT_WIDTH || size.height < BASIC_LAYOUT_HEIGHT;
/**
 * A tall dialog's height (Details, Debug): in a short terminal all but a row above and below, else `roomy`, never less
 * than at the basic layout's tallest (27 at 29 rows), so a taller terminal never makes it shorter.
 */
export const tallDialogHeight = (height: number, roomy: number): number =>
  height < BASIC_LAYOUT_HEIGHT ? height - 2 : Math.max(roomy, BASIC_LAYOUT_HEIGHT - 3);
/** Below 90 columns the graph has only its Graph, Commit and Description columns. */
export const hasGraphColumns = (width: number) => width >= BASIC_LAYOUT_WIDTH;
export const MEDIUM_THRESHOLD_WIDTH = 135;
export const COMPACT_THRESHOLD_WIDTH = 180;

/** Placeholder text shown in columns where the uncommitted node has no real value. */
export const UNCOMMITTED_PLACEHOLDER = "\u00b7".repeat(7);

// ── Settings constants (shared by menu dialog and setup screen) ────────
/** Available page-size options for the "Page size" setting. */
export const MAX_COUNT_OPTIONS = [10, 20, 50, 100, 200, 500];

/** Available auto-refresh interval labels. */
export const INTERVAL_OPTIONS = ["off", "10s", "30s", "60s"];

/** Menu → Preferences → Tooltip delay: how long the mouse rests on a badge before its tooltip opens. */
export const TOOLTIP_DELAY_MS: Record<string, number> = {
  "250ms": 250,
  "500ms": 500,
  "750ms": 750,
  "1000ms": 1000,
};

/** A tooltip delay's label: one of the Menu's, else its milliseconds (a value set in the config file). */
export const tooltipDelayLabel = (ms: number): string =>
  Object.entries(TOOLTIP_DELAY_MS).find(([, value]) => value === ms)?.[0] ?? `${ms}ms`;

/** Maps an auto-refresh label to its millisecond value. */
export const AUTO_REFRESH_MS: Record<string, number> = {
  off: 0,
  "10s": 10000,
  "30s": 30000,
  "60s": 60000,
};

/** Maps a millisecond value to its display label. */
export const MS_TO_LABEL: Record<number, string> = {
  0: "off",
  10000: "10s",
  30000: "30s",
  60000: "60s",
};

/**
 * How many apps keep what was read for them once you leave them (their graph and their Dashboard events), so coming
 * back shows them at once. An older one reads again.
 */
export const RECENT_APPS = 10;

/** A badge's name is cut at this many columns, ending in `…`: a longer one shows whole in its tooltip. */
export const BADGE_NAME_MAX = 30;
/** At most this many badges of a kind show in a graph row; the others go into a `+N` badge with a tooltip. */
export const BADGES_SHOWN_MAX = 3;
