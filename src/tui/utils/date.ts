import { type ClockTier, COARSE_BUCKET_MS, clockNow, clockTick } from "./clock";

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
  { result: string; cachedAt: number; year: number; tier: ClockTier; tick: number }
>();
const DATE_CACHE_MAX = 1000;
/** How long an entry holds without a tick of its tier (a test, the demo before its clock moves). */
const TIER_TTL: Readonly<Record<ClockTier, number>> = {
  minute: 60_000,
  coarse: COARSE_BUCKET_MS,
  day: 24 * 60 * 60_000,
};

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
 * Each result follows the clock's tier that can change it (clock.ts): an age in minutes each minute, one in hours or
 * days every few minutes, an absolute date each day (its year may go). It is kept until that tier ticks, or for the
 * tier's length when the clock doesn't tick.
 */
export function formatRelativeDate(dateStr: string): string {
  if (!dateStr) return "";

  const now = Date.now();
  const year = new Date(now).getFullYear();
  const cached = dateFormatCache.get(dateStr);
  // Another year changes an absolute date's form (`15. Jun 10:30` → `15. Jun 2026`), and ends any entry made in the old.
  if (
    cached &&
    clockTick(cached.tier) === cached.tick &&
    cached.year === year &&
    now - cached.cachedAt < TIER_TTL[cached.tier]
  )
    return cached.result;

  const date = new Date(dateStr);
  const diffMs = now - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  // The tier that can change this text: read, so it draws again when that tier ticks.
  const tier: ClockTier = diffMs < -60_000 || diffHours < 1 ? "minute" : diffDays < 7 ? "coarse" : "day";
  const tick = clockTick(tier);

  let result: string;
  if (diffMs < -60_000) {
    // In the future by more than a minute: say when, not "just now". Once it has passed it becomes "5m ago" like any
    // recent date.
    result = formatGraphDate(dateStr);
  } else if (diffMins < 1) result = "just now";
  else if (diffHours < 1) result = `${diffMins}m ago`;
  else if (diffDays < 1) result = `${diffHours}h ago`;
  else if (diffDays === 1) result = "Yesterday";
  else if (diffDays < 7) result = `${diffDays}d ago`;
  else result = formatGraphDate(dateStr);

  // Evict the oldest entries if cache is full
  if (dateFormatCache.size >= DATE_CACHE_MAX) {
    evictDateCache();
  }
  dateFormatCache.set(dateStr, { result, cachedAt: now, year, tier, tick });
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
