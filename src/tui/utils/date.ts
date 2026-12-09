import { type ClockTier, clockNow } from "./clock";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Absolute graph date, including future dates: same-year time or different-year year. */
export function formatGraphDate(dateStr: string): string {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  if (!Number.isFinite(date.getTime())) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = MONTHS[date.getMonth()];
  if (date.getFullYear() !== new Date(Date.now()).getFullYear()) return `${day}. ${month} ${date.getFullYear()}`;
  const hours = String(date.getHours()).padStart(2, "0");
  const mins = String(date.getMinutes()).padStart(2, "0");
  return `${day}. ${month} ${hours}:${mins}`;
}

/** A date in full: in a tooltip and the details, as the graph's columns read it with its year, `11. Sep 2026 13:26` (24-hour clock). */
export function formatDateTime(dateStr: string | number): string {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  if (!Number.isFinite(date.getTime())) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const mins = String(date.getMinutes()).padStart(2, "0");
  return `${day}. ${MONTHS[date.getMonth()]} ${date.getFullYear()} ${hours}:${mins}`;
}

// Cache for formatRelativeDate — avoids repeated Date parsing and arithmetic.
// Entries are keyed by date string. When the cache exceeds MAX entries,
// the oldest half is evicted (Map preserves insertion order) to avoid
// cliff-eviction where the entire cache is lost at once.
const dateFormatCache = new Map<
  string,
  { result: string; cachedAt: number; isStable: boolean; year: number; tier: ClockTier }
>();
const DATE_CACHE_MAX = 1000;
// Recent dates (< 7 days) produce relative text ("5m ago") that needs periodic refresh
const DATE_CACHE_RECENT_TTL = 60_000;

/** Evict the oldest half of entries when the cache is full. */
function evictDateCache(): void {
  const evictCount = Math.floor(dateFormatCache.size / 2);
  let removed = 0;
  for (const key of dateFormatCache.keys()) {
    if (removed >= evictCount) break;
    dateFormatCache.delete(key);
    removed++;
  }
}

/**
 * Format a date string as a human-friendly relative or absolute date.
 *
 * Recent dates: "just now", "5m ago", "3h ago", "Yesterday", "4d ago"
 * Older dates (same year): "15. Jun 10:30"
 * Older dates (different year): "15. Jun 2023"
 *
 * Future dates (clock skew, a future-dated commit) show as absolute dates instead of "just now".
 *
 * Results are cached; stable (absolute) dates are cached until the year changes, since the absolute format
 * depends on the current year; recent dates are refreshed every 60 seconds.
 */
export function formatRelativeDate(dateStr: string): string {
  if (!dateStr) return "";

  const cached = dateFormatCache.get(dateStr);
  if (cached) {
    const now = clockNow(cached.tier);
    const year = new Date(now).getFullYear();
    // Absolute dates only change with the current year (`15. Jun 10:30` → `15. Jun 2026`)
    if (cached.isStable && cached.year === year) return cached.result;
    // Recent (and future) dates need periodic refresh for relative text accuracy, within the same year
    if (!cached.isStable && cached.year === year && now - cached.cachedAt < DATE_CACHE_RECENT_TTL) return cached.result;
  }

  const probeNow = Date.now();
  const date = new Date(dateStr);
  const diffMs = probeNow - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  const tier: ClockTier = diffMs < -60_000 || diffHours < 1 ? "minute" : diffDays < 7 ? "coarse" : "day";
  // Subscribe only to the clock tier that can actually change this date's formatted string.
  const now = cached?.tier === tier ? probeNow : clockNow(tier);
  const year = new Date(now).getFullYear();

  let result: string;
  let isStable = false;

  if (diffMs < -60_000) {
    // In the future by more than a minute: say when, not "just now". Not stable: once it has passed it becomes
    // "5m ago" like any recent date.
    result = formatGraphDate(dateStr);
  } else if (diffMins < 1) result = "just now";
  else if (diffHours < 1) result = `${diffMins}m ago`;
  else if (diffDays < 1) result = `${diffHours}h ago`;
  else if (diffDays === 1) result = "Yesterday";
  else if (diffDays < 7) result = `${diffDays}d ago`;
  else {
    isStable = true; // Absolute format — won't change on subsequent calls
    result = formatGraphDate(dateStr);
  }

  // Evict the oldest entries if cache is full
  if (dateFormatCache.size >= DATE_CACHE_MAX) {
    evictDateCache();
  }
  dateFormatCache.set(dateStr, { result, cachedAt: now, isStable, year, tier });
  return result;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * A day as the dashboard's divider names it, day first as every date on screen: `Today · Mon, 2 Mar`,
 * `Yesterday · Sun, 1 Mar`, else `Wed, 11 Feb`, with the year when it is another one.
 */
export function formatDayLabel(time: number, now: number = clockNow("day")): string {
  const date = new Date(time);
  const today = new Date(now);
  const year = date.getFullYear() === today.getFullYear() ? "" : ` ${date.getFullYear()}`;
  const label = `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}${year}`;
  if (sameDay(date, today)) return `Today · ${label}`;
  if (sameDay(date, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)))
    return `Yesterday · ${label}`;
  return label;
}

/** The local clock time, `09:05`. */
export function formatClock(time: number): string {
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
