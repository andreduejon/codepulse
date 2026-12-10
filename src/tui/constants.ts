export const HASH_COL_WIDTH = 9;
export const AUTHOR_COL_WIDTH = 15;
export const DATE_COL_WIDTH = 15;

export const SHIFT_JUMP = 10;

export const NAV_REPEAT_MIN_MS = 16;

export const DETAIL_PANEL_WIDTH_FRACTION = 0.25;

export const MIN_TERMINAL_WIDTH = 90;
export const MIN_TERMINAL_HEIGHT = 30;
export const MEDIUM_THRESHOLD_WIDTH = 135;
export const COMPACT_THRESHOLD_WIDTH = 180;

export const UNCOMMITTED_PLACEHOLDER = "\u00b7".repeat(7);

// ── Settings constants (shared by menu dialog and setup screen) ────────
export const MAX_COUNT_OPTIONS = [10, 20, 50, 100, 200, 500];

export const INTERVAL_OPTIONS = ["off", "10s", "30s", "60s"];

export const TOOLTIP_DELAY_MS: Record<string, number> = {
  "250ms": 250,
  "500ms": 500,
  "750ms": 750,
  "1000ms": 1000,
};

export const tooltipDelayLabel = (ms: number): string =>
  Object.entries(TOOLTIP_DELAY_MS).find(([, value]) => value === ms)?.[0] ?? `${ms}ms`;

export const AUTO_REFRESH_MS: Record<string, number> = {
  off: 0,
  "10s": 10000,
  "30s": 30000,
  "60s": 60000,
};

export const MS_TO_LABEL: Record<number, string> = {
  0: "off",
  10000: "10s",
  30000: "30s",
  60000: "60s",
};

export const RECENT_APPS = 10;

export const BADGE_NAME_MAX = 30;
export const BADGES_SHOWN_MAX = 3;
